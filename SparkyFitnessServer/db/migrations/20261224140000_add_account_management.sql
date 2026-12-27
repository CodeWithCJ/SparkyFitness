-- Account management (#3006): admin invites, child accounts, account recovery,
-- account history and accept-first Family Access. Re-runnable.

CREATE TABLE IF NOT EXISTS public.account_invites (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    email text NOT NULL,
    token_hash text NOT NULL UNIQUE,
    email_sent boolean NOT NULL DEFAULT false,
    created_by uuid REFERENCES public."user"(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    accepted_at timestamptz,
    revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.child_accounts (
    child_user_id uuid PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
    ends_at timestamptz NOT NULL,
    dob_editable_until timestamptz NOT NULL,
    created_by uuid REFERENCES public."user"(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.child_account_parents (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    child_user_id uuid NOT NULL REFERENCES public.child_accounts(child_user_id) ON DELETE CASCADE,
    parent_user_id uuid REFERENCES public."user"(id) ON DELETE CASCADE,
    parent_email text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active')),
    created_at timestamptz NOT NULL DEFAULT now(),
    accepted_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS child_account_parents_email_idx
    ON public.child_account_parents (child_user_id, lower(parent_email));
CREATE INDEX IF NOT EXISTS child_account_parents_parent_idx
    ON public.child_account_parents (parent_user_id);

CREATE TABLE IF NOT EXISTS public.account_recovery_codes (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    code_hash text NOT NULL,
    used_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_recovery_codes_user_idx
    ON public.account_recovery_codes (user_id);

CREATE TABLE IF NOT EXISTS public.account_recovery_contacts (
    user_id uuid PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
    contact_user_id uuid REFERENCES public."user"(id) ON DELETE CASCADE,
    contact_email text NOT NULL,
    wait_days integer NOT NULL DEFAULT 7 CHECK (wait_days IN (3, 7, 14)),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active')),
    created_at timestamptz NOT NULL DEFAULT now(),
    accepted_at timestamptz
);

-- A person may choose up to three trusted contacts, so the contact has its own id
-- (the table first held one row per person).
ALTER TABLE public.account_recovery_contacts
    ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.account_recovery_contacts
    DROP CONSTRAINT IF EXISTS account_recovery_contacts_pkey;
ALTER TABLE public.account_recovery_contacts
    ADD CONSTRAINT account_recovery_contacts_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX IF NOT EXISTS account_recovery_contacts_email_idx
    ON public.account_recovery_contacts (user_id, lower(contact_email));

CREATE TABLE IF NOT EXISTS public.account_recovery_requests (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    contact_user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'cancelled', 'completed')),
    available_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS account_recovery_requests_waiting_idx
    ON public.account_recovery_requests (user_id) WHERE status = 'waiting';

CREATE TABLE IF NOT EXISTS public.account_security_events (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    actor_user_id uuid REFERENCES public."user"(id) ON DELETE SET NULL,
    event_type text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    event_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_security_events_user_idx
    ON public.account_security_events (user_id, created_at DESC);
-- "Who opened the account" is one row per person per day.
CREATE UNIQUE INDEX IF NOT EXISTS account_security_events_daily_idx
    ON public.account_security_events (user_id, actor_user_id, event_type, event_day)
    WHERE event_type IN ('account_opened', 'admin_signed_in');

-- 'accepted': the invited account could not be verified, so it waits to be
-- confirmed and grants nothing yet.
ALTER TABLE public.child_account_parents
    DROP CONSTRAINT IF EXISTS child_account_parents_status_check;
ALTER TABLE public.child_account_parents
    ADD CONSTRAINT child_account_parents_status_check
    CHECK (status IN ('pending', 'accepted', 'active'));
ALTER TABLE public.account_recovery_contacts
    DROP CONSTRAINT IF EXISTS account_recovery_contacts_status_check;
ALTER TABLE public.account_recovery_contacts
    ADD CONSTRAINT account_recovery_contacts_status_check
    CHECK (status IN ('pending', 'accepted', 'active'));

ALTER TABLE public.global_settings
    ADD COLUMN IF NOT EXISTS enable_child_accounts boolean NOT NULL DEFAULT false;

ALTER TABLE public.family_access ALTER COLUMN family_user_id DROP NOT NULL;
ALTER TABLE public.family_access
    ADD COLUMN IF NOT EXISTS is_parent_link boolean NOT NULL DEFAULT false;
ALTER TABLE public.family_access DROP CONSTRAINT IF EXISTS family_access_status_check;
ALTER TABLE public.family_access ADD CONSTRAINT family_access_status_check
    CHECK (status = ANY (ARRAY['pending', 'accepted', 'active', 'inactive']));
-- Access checks never read status, so a row that is on today keeps working and
-- must not be shown as waiting for an answer.
UPDATE public.family_access SET status = 'active'
 WHERE status = 'pending' AND is_active AND family_user_id IS NOT NULL;

-- A child account is restricted until it turns 18, while a parent is linked.
CREATE OR REPLACE FUNCTION public.is_restricted_child(p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.child_accounts c
    JOIN public.child_account_parents p ON p.child_user_id = c.child_user_id
    WHERE c.child_user_id = p_user_id AND c.ends_at > now() AND p.status = 'active'
  );
$$;

-- The child cannot change their own date of birth; a parent does it through the
-- server.
CREATE OR REPLACE FUNCTION public.keep_child_date_of_birth()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth
     AND public.authenticated_user_id() = NEW.id
     AND public.is_restricted_child(NEW.id) THEN
    NEW.date_of_birth := OLD.date_of_birth;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS keep_child_date_of_birth ON public.profiles;
CREATE TRIGGER keep_child_date_of_birth
    BEFORE UPDATE OF date_of_birth ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.keep_child_date_of_birth();

-- The calorie safety floor cannot be switched off or lowered for a child.
CREATE OR REPLACE FUNCTION public.keep_child_calorie_floor()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF public.is_restricted_child(NEW.user_id) THEN
    NEW.calorie_safety_floor_mode := 'standard';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS keep_child_calorie_floor ON public.user_preferences;
CREATE TRIGGER keep_child_calorie_floor
    BEFORE INSERT OR UPDATE ON public.user_preferences
    FOR EACH ROW EXECUTE FUNCTION public.keep_child_calorie_floor();

-- A child account cannot be an admin, whatever tries to promote it.
CREATE OR REPLACE FUNCTION public.keep_child_non_admin()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role = 'admin' AND OLD.role IS DISTINCT FROM 'admin'
     AND public.is_restricted_child(NEW.id) THEN
    NEW.role := OLD.role;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS keep_child_non_admin ON public."user";
CREATE TRIGGER keep_child_non_admin
    BEFORE UPDATE OF role ON public."user"
    FOR EACH ROW EXECUTE FUNCTION public.keep_child_non_admin();
