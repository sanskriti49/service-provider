-- Additive only: safe to apply while an older API version is still running.

-- What the customer wants the provider to know before the job.
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS customer_note text;

-- A booking can be moved a limited number of times; the count is what enforces it.
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS reschedule_count smallint NOT NULL DEFAULT 0;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS rescheduled_at timestamptz;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_customer_note_length' AND conrelid = 'public.bookings'::regclass) THEN
        ALTER TABLE public.bookings ADD CONSTRAINT bookings_customer_note_length CHECK (char_length(customer_note) <= 500);
    END IF;
END $$;

-- Moving a booking is history too, so the same trigger records it. Nothing else about
-- the trigger changes.
ALTER TABLE public.booking_events DROP CONSTRAINT IF EXISTS booking_events_kind_check;
ALTER TABLE public.booking_events ADD CONSTRAINT booking_events_kind_check CHECK (kind IN ('created', 'status', 'payment', 'rescheduled'));

CREATE OR REPLACE FUNCTION public.record_booking_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.booking_events (booking_id, kind, to_value, actor)
        VALUES (NEW.booking_id, 'created', NEW.status, 'customer');
        RETURN NULL;
    END IF;
    IF (NEW.date, NEW.start_time) IS DISTINCT FROM (OLD.date, OLD.start_time) THEN
        INSERT INTO public.booking_events (booking_id, kind, from_value, to_value, actor)
        VALUES (NEW.booking_id, 'rescheduled', TO_CHAR(OLD.date + OLD.start_time, 'YYYY-MM-DD HH24:MI'), TO_CHAR(NEW.date + NEW.start_time, 'YYYY-MM-DD HH24:MI'),
            -- Only customers move bookings through the API. A change made by hand in SQL is not theirs.
            CASE WHEN NEW.reschedule_count > OLD.reschedule_count THEN 'customer' ELSE 'system' END);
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
CREATE TRIGGER trg_booking_events AFTER INSERT OR UPDATE OF status, payment_status, date, start_time ON public.bookings
    FOR EACH ROW EXECUTE FUNCTION public.record_booking_event();
