-- Authenticator apps for administrators. The secret is encrypted; recovery codes are hashed.
CREATE TABLE IF NOT EXISTS public.user_two_factor (
    user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    secret text,
    pending_secret text, -- shown as a QR code, waiting for its first correct code
    enabled_at timestamptz,
    last_step bigint NOT NULL DEFAULT 0, -- the newest code used, so no code works twice
    attempts integer NOT NULL DEFAULT 0,
    attempts_since timestamptz NOT NULL DEFAULT clock_timestamp(),
    recovery_codes text[] NOT NULL DEFAULT '{}'
);

-- When this session passed the second step. Empty means it never did.
ALTER TABLE public.user_sessions ADD COLUMN IF NOT EXISTS two_factor_at timestamptz;
