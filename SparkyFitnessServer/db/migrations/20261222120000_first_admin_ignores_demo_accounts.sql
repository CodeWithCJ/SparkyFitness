-- The first real user becomes the admin, even when demo mode created the
-- public demo account (and its family members) before anyone signed up.
--
-- A new user is made admin only when BOTH hold:
--   1. no user has the admin role, and
--   2. every existing user is a demo account: profiles.is_demo_account is true.
-- A user with no profile row counts as a real user. On an empty table the rule
-- still holds, so a fresh install behaves as before. An install that already
-- has real users and no admin never promotes a later sign-up.
--
-- is_demo_account is set only by the demo seed, which runs at startup in demo
-- mode and marks the accounts it owns (an existing demo account is marked at
-- its next seed). No profile update writes it, so (unlike profiles.bio, which
-- anyone can edit) a person cannot mark their own account as a demo account,
-- and nothing is guessed from text a person could have written before this
-- migration.
--
-- The demo seed puts the accounts it creates back to the user role in the same
-- transaction (the trigger overrides a role given in the INSERT).
-- Safe to run more than once.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'profiles'
           AND column_name = 'is_demo_account'
    ) THEN
        ALTER TABLE profiles
            ADD COLUMN is_demo_account boolean NOT NULL DEFAULT false;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION set_first_user_as_admin()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM "user" WHERE role = 'admin') THEN
        -- Two first sign-ups at once: the second waits here until the first
        -- commits, then looks again and finds an admin.
        PERFORM pg_advisory_xact_lock(hashtext('sparkyfitness:first-admin'));
        IF NOT EXISTS (SELECT 1 FROM "user" WHERE role = 'admin')
           AND NOT EXISTS (
               SELECT 1
                 FROM "user" u
                 LEFT JOIN profiles p ON p.id = u.id
                WHERE NOT COALESCE(p.is_demo_account, false)
           )
        THEN
            NEW.role := 'admin';
            RAISE NOTICE 'First user detected: %, assigning admin role.', NEW.id;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ensure_first_user_is_admin ON "user";
CREATE TRIGGER ensure_first_user_is_admin
BEFORE INSERT ON "user"
FOR EACH ROW
EXECUTE FUNCTION set_first_user_as_admin();
