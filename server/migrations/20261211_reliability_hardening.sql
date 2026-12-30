ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS booking_payment_state;
ALTER TABLE public.bookings ADD CONSTRAINT booking_payment_state
    CHECK (payment_status IS NOT NULL AND payment_status IN ('pending','failed','paid','refund_pending','refund_failed','refunded','partially_refunded','disputed','chargeback_lost')) NOT VALID;

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS booking_capture;
ALTER TABLE public.bookings ADD CONSTRAINT booking_capture
    CHECK (payment_method <> 'online' OR payment_status NOT IN ('paid','refund_pending','refund_failed','refunded','partially_refunded','disputed','chargeback_lost') OR razorpay_payment_id IS NOT NULL) NOT VALID;

ALTER TABLE public.disputes ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
ALTER TABLE public.disputes ADD COLUMN IF NOT EXISTS gateway_dispute_id text;
ALTER TABLE public.disputes ADD COLUMN IF NOT EXISTS gateway_dispute_status text;
ALTER TABLE public.disputes ADD COLUMN IF NOT EXISTS gateway_event_at bigint;
CREATE UNIQUE INDEX IF NOT EXISTS ux_disputes_gateway_dispute
    ON public.disputes(gateway_dispute_id) WHERE gateway_dispute_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
    event_key text PRIMARY KEY,
    event_type text NOT NULL,
    payment_id text,
    dispute_id text,
    payload_hash text NOT NULL,
    outcome text NOT NULL DEFAULT 'processed',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS outbox_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS ux_notifications_outbox_id
    ON public.notifications(outbox_id) WHERE outbox_id IS NOT NULL;
