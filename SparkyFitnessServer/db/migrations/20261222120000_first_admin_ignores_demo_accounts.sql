-- The first real user becomes the admin, even when demo mode created the
-- public demo account (and its family members) before anyone signed up.
--
-- A new user is made admin only when BOTH hold:
--   1. no user has the admin role, and
--   2. every existing user is a demo account: profiles.bio contains
--      'SparkyFitness Demo Account' (DEMO_ACCOUNT_MARKER in
--      services/demoSeedService.ts) or equals 'SparkyFitness Demo Family Member'
--      (DEMO_FAMILY_BIO_MARKER in services/demoSeed/familySeedData.ts).
-- A user with no profile row or a null bio counts as a real user. On an empty
-- table the rule still holds, so a fresh install behaves as before. An install
-- that already has real users and no admin never promotes a later sign-up.
--
-- The demo seed puts the accounts it creates back to the user role in the same
-- transaction (the trigger overrides a role given in the INSERT).
-- Safe to run more than once.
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
                WHERE strpos(COALESCE(p.bio, ''), 'SparkyFitness Demo Account') = 0
                  AND COALESCE(p.bio, '') <> 'SparkyFitness Demo Family Member'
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
