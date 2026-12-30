-- Some older databases store bookings.action_by as an enum without 'system', the actor for
-- automatic changes. Use the baseline's type everywhere. Existing values are kept.
DO $$
BEGIN
    IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.bookings'::regclass AND attname = 'action_by')
        <> 'varchar'::regtype THEN
        ALTER TABLE public.bookings ALTER COLUMN action_by TYPE varchar(20) USING action_by::text;
    END IF;
END $$;
