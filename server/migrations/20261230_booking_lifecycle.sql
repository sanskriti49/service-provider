-- Additive only: safe to apply while an older API version is still running.

-- A four-digit code needs a limit on guesses, or a provider could try them all.
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS otp_failed_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS otp_locked_until timestamptz;

-- Append-only history. A trigger records it, so no code path can change a booking silently.
CREATE TABLE IF NOT EXISTS public.booking_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    booking_id uuid NOT NULL REFERENCES public.bookings(booking_id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('created', 'status', 'payment')),
    from_value text,
    to_value text NOT NULL,
    actor text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ix_booking_events_booking ON public.booking_events (booking_id, id);

CREATE OR REPLACE FUNCTION public.record_booking_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.booking_events (booking_id, kind, to_value, actor)
        VALUES (NEW.booking_id, 'created', NEW.status, 'customer');
        RETURN NULL;
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO public.booking_events (booking_id, kind, from_value, to_value, actor)
        VALUES (NEW.booking_id, 'status', OLD.status, NEW.status, COALESCE(NEW.action_by, 'system'));
    END IF;
    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
        INSERT INTO public.booking_events (booking_id, kind, from_value, to_value, actor)
        VALUES (NEW.booking_id, 'payment', OLD.payment_status, NEW.payment_status, 'system');
    END IF;
    RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_booking_events ON public.bookings;
CREATE TRIGGER trg_booking_events AFTER INSERT OR UPDATE OF status, payment_status ON public.bookings
    FOR EACH ROW EXECUTE FUNCTION public.record_booking_event();

-- Only the creation of an older booking is known for certain, so only that is backfilled.
INSERT INTO public.booking_events (booking_id, kind, to_value, actor, created_at)
SELECT b.booking_id, 'created', 'pending', 'customer', b.created_at
FROM public.bookings b
WHERE b.created_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.booking_events e WHERE e.booking_id = b.booking_id);

-- One row per reminder. The primary key is what stops two API instances sending it twice.
CREATE TABLE IF NOT EXISTS public.booking_reminders (
    booking_id uuid NOT NULL REFERENCES public.bookings(booking_id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('day_before', 'soon')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (booking_id, kind)
);

-- The sweeper looks these up every minute.
CREATE INDEX IF NOT EXISTS ix_bookings_unanswered ON public.bookings (created_at)
    WHERE status = 'pending' AND payment_method = 'cod';
CREATE INDEX IF NOT EXISTS ix_bookings_accepted_date ON public.bookings (date)
    WHERE status IN ('booked', 'confirmed');
