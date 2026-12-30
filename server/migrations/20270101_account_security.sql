-- Additive only: safe to apply while an older API version is still running.

-- One row per sign-in. A signed token alone can't be taken back; this row can.
CREATE TABLE IF NOT EXISTS public.user_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    device text NOT NULL DEFAULT 'Unknown device',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS ix_user_sessions_user ON public.user_sessions (user_id, last_seen_at DESC);

-- Tokens issued before this table existed carry no session. This moment ends them.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS tokens_valid_after timestamptz;
-- Set once the person has proved they own the address (Google, reset link or emailed code).
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
-- A deleted person's row stays, emptied, because bookings and the ledger point at it.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- Without this every reset link reads the whole users table.
CREATE INDEX IF NOT EXISTS ix_users_reset_token ON public.users (reset_password_token) WHERE reset_password_token IS NOT NULL;

-- What administrators did. Written before the action runs, then closed with its result.
CREATE TABLE IF NOT EXISTS public.admin_audit_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id uuid NOT NULL, -- no foreign key: the record must outlive the account
    method text NOT NULL,
    path text NOT NULL,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    request_id text,
    status_code integer,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS ix_admin_audit_actor ON public.admin_audit_log (actor_id, id DESC);

-- The only change allowed is filling in the result, once.
CREATE OR REPLACE FUNCTION public.protect_admin_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.finished_at IS NULL
        AND (NEW.id, NEW.actor_id, NEW.method, NEW.path, NEW.payload, NEW.request_id, NEW.created_at)
        IS NOT DISTINCT FROM (OLD.id, OLD.actor_id, OLD.method, OLD.path, OLD.payload, OLD.request_id, OLD.created_at) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'admin_audit_log is append-only';
END $$;
DROP TRIGGER IF EXISTS trg_protect_admin_audit ON public.admin_audit_log;
CREATE TRIGGER trg_protect_admin_audit BEFORE UPDATE OR DELETE ON public.admin_audit_log
    FOR EACH ROW EXECUTE FUNCTION public.protect_admin_audit();
