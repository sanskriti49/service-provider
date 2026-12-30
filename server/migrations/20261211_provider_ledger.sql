CREATE TABLE IF NOT EXISTS public.booking_financial_snapshots (
    booking_id uuid PRIMARY KEY REFERENCES public.bookings(booking_id) ON DELETE CASCADE,
    provider_id uuid NOT NULL REFERENCES public.users(id),
    payment_method text NOT NULL CHECK (payment_method IN ('online', 'cod')),
    gross_paise bigint NOT NULL CHECK (gross_paise > 0),
    commission_bps integer NOT NULL CHECK (commission_bps >= 0 AND commission_bps <= 10000),
    min_fee_paise bigint NOT NULL DEFAULT 0 CHECK (min_fee_paise >= 0),
    snapshot_source text NOT NULL DEFAULT 'booking_create',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS public.provider_settlements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id uuid NOT NULL REFERENCES public.users(id),
    idempotency_key text NOT NULL UNIQUE,
    request_hash text NOT NULL,
    amount_paise bigint NOT NULL CHECK (amount_paise > 0),
    status text NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'completed', 'reversed')),
    payout_mode text NOT NULL DEFAULT 'simulated_internal' CHECK (payout_mode = 'simulated_internal'),
    reference_code text NOT NULL UNIQUE,
    notes text,
    created_by uuid REFERENCES public.users(id),
    reversed_by uuid REFERENCES public.users(id),
    reversed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS ix_provider_settlements_provider
    ON public.provider_settlements (provider_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.provider_ledger_entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id uuid NOT NULL REFERENCES public.users(id),
    booking_id uuid REFERENCES public.bookings(booking_id),
    settlement_id uuid REFERENCES public.provider_settlements(id),
    idempotency_key text NOT NULL UNIQUE,
    entry_type text NOT NULL CHECK (entry_type IN (
        'escrow_capture',
        'escrow_release',
        'booking_earning',
        'platform_commission',
        'commission_reversal',
        'refund_debit',
        'dispute_hold_out',
        'dispute_hold_in',
        'dispute_release_out',
        'dispute_release_in',
        'chargeback_loss',
        'settlement_debit',
        'settlement_reversal',
        'manual_adjustment'
    )),
    account_bucket text NOT NULL CHECK (account_bucket IN (
        'pending_escrow',
        'available_payable',
        'disputed_hold',
        'cod_memo'
    )),
    amount_paise bigint NOT NULL CHECK (amount_paise <> 0),
    payment_method text CHECK (payment_method IN ('online', 'cod')),
    commission_bps integer,
    min_fee_paise bigint,
    source_event_type text NOT NULL,
    source_event_id text NOT NULL,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS ix_ledger_provider_created
    ON public.provider_ledger_entries (provider_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_ledger_booking
    ON public.provider_ledger_entries (booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_ledger_provider_bucket
    ON public.provider_ledger_entries (provider_id, account_bucket);

DO $$
DECLARE
    cfg jsonb;
    pct numeric := 15;
    min_fee numeric := 50;
    bps integer := 1500;
    min_paise bigint := 5000;
    rec record;
    gross_p bigint;
    processed_refund_p bigint;
    net_escrow_p bigint;
    open_dispute record;
BEGIN
    SELECT value INTO cfg FROM public.platform_settings WHERE key = 'commission_rate' LIMIT 1;
    IF cfg IS NOT NULL THEN
        IF (cfg->>'percentage') IS NOT NULL THEN pct := GREATEST(0, LEAST(100, (cfg->>'percentage')::numeric)); END IF;
        IF (cfg->>'min_fee') IS NOT NULL THEN min_fee := GREATEST(0, (cfg->>'min_fee')::numeric); END IF;
    END IF;
    bps := round(pct * 100)::integer;
    min_paise := round(min_fee * 100)::bigint;

    -- Snapshot active paid online bookings and backfill their in-flight escrow (never completed historical bookings).
    FOR rec IN
        SELECT b.booking_id, b.provider_id, b.payment_method, b.payment_status, b.price, b.razorpay_payment_id
        FROM public.bookings b
        WHERE b.payment_method = 'online'
          AND b.status IN ('booked', 'confirmed', 'in_progress')
          AND b.payment_status IN ('paid', 'disputed', 'refund_pending', 'refund_failed', 'partially_refunded')
          AND b.razorpay_payment_id IS NOT NULL
    LOOP
        gross_p := round(rec.price::numeric * 100)::bigint;
        IF gross_p <= 0 THEN CONTINUE; END IF;

        INSERT INTO public.booking_financial_snapshots
            (booking_id, provider_id, payment_method, gross_paise, commission_bps, min_fee_paise, snapshot_source)
        VALUES
            (rec.booking_id, rec.provider_id, rec.payment_method, gross_p, bps, min_paise, 'migration_active_booking')
        ON CONFLICT (booking_id) DO NOTHING;

        INSERT INTO public.provider_ledger_entries
            (provider_id, booking_id, idempotency_key, entry_type, account_bucket, amount_paise, payment_method, commission_bps, min_fee_paise, source_event_type, source_event_id)
        VALUES
            (rec.provider_id, rec.booking_id, 'capture:' || rec.booking_id::text || ':' || rec.razorpay_payment_id, 'escrow_capture', 'pending_escrow', gross_p, 'online', bps, min_paise, 'migration_active_capture', rec.razorpay_payment_id)
        ON CONFLICT (idempotency_key) DO NOTHING;

        SELECT COALESCE(SUM(amount_paise), 0) INTO processed_refund_p
        FROM public.booking_refunds
        WHERE booking_id = rec.booking_id AND state = 'processed';

        IF processed_refund_p > 0 THEN
            net_escrow_p := LEAST(processed_refund_p, gross_p);
            INSERT INTO public.provider_ledger_entries
                (provider_id, booking_id, idempotency_key, entry_type, account_bucket, amount_paise, payment_method, source_event_type, source_event_id)
            VALUES
                (rec.provider_id, rec.booking_id, 'migration:refund:' || rec.booking_id::text, 'refund_debit', 'pending_escrow', -net_escrow_p, 'online', 'migration_active_refund', rec.booking_id::text)
            ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;

        IF rec.payment_status = 'disputed' THEN
            SELECT id, gateway_dispute_id INTO open_dispute
            FROM public.disputes
            WHERE booking_id = rec.booking_id AND status IN ('opened', 'reviewing')
            ORDER BY created_at DESC LIMIT 1;
            IF FOUND THEN
                net_escrow_p := GREATEST(0, gross_p - COALESCE(processed_refund_p, 0));
                IF net_escrow_p > 0 THEN
                    INSERT INTO public.provider_ledger_entries
                        (provider_id, booking_id, idempotency_key, entry_type, account_bucket, amount_paise, payment_method, source_event_type, source_event_id)
                    VALUES
                        (rec.provider_id, rec.booking_id, 'dispute:hold_out:' || COALESCE(open_dispute.gateway_dispute_id, open_dispute.id::text), 'dispute_hold_out', 'pending_escrow', -net_escrow_p, 'online', 'migration_active_dispute', COALESCE(open_dispute.gateway_dispute_id, open_dispute.id::text)),
                        (rec.provider_id, rec.booking_id, 'dispute:hold_in:' || COALESCE(open_dispute.gateway_dispute_id, open_dispute.id::text), 'dispute_hold_in', 'disputed_hold', net_escrow_p, 'online', 'migration_active_dispute', COALESCE(open_dispute.gateway_dispute_id, open_dispute.id::text))
                    ON CONFLICT (idempotency_key) DO NOTHING;
                END IF;
            END IF;
        END IF;
    END LOOP;
END $$;
