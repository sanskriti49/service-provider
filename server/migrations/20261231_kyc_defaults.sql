-- An older seed script gave these columns defaults that marked every new provider as
-- verified before anyone had seen a document. Existing rows are not changed.
ALTER TABLE public.providers ALTER COLUMN is_verified SET DEFAULT false;
ALTER TABLE public.providers ALTER COLUMN kyc_status SET DEFAULT 'pending';
ALTER TABLE public.providers ALTER COLUMN verification_badge DROP DEFAULT;
ALTER TABLE public.providers ALTER COLUMN verified_at DROP DEFAULT;
ALTER TABLE public.providers ALTER COLUMN kyc_submitted_at DROP DEFAULT;
