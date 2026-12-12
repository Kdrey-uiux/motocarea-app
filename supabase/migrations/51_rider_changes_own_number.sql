-- =========================================================================
-- 51: RIDERS CHANGE THEIR OWN MOBILE NUMBER (while the SMS code is OFF)
-- MotoCare Workshop Management System
--
-- The number is only how the shop contacts the rider. While there is no SMS code
-- (feature_flags 'phone_verification' OFF, migration 30), the rider changes it
-- right away in Profile; no request, no owner approval.
--
-- When the SMS code is turned ON, the old rule comes back by itself: a number that
-- is already set changes only through a request the owner approves (migration 20).
--
-- Same as migration 25 otherwise. A number that isn't a PH mobile is ignored (the
-- old one stays). Changing the number clears "Verified" (migration 29 trigger).
-- Safe to re-run. Run in the Supabase SQL Editor after 50.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.protect_profile_privileges()
RETURNS TRIGGER AS $$
BEGIN
  IF public.is_app_request() AND NOT public.is_admin() THEN
    -- Booking emails go to this address, so it is always the verified sign-in email
    NEW.email := COALESCE((SELECT u.email FROM auth.users u WHERE u.id = NEW.id), NEW.email);

    IF TG_OP = 'INSERT' THEN
      NEW.role := 'customer';
      NEW.is_active := true;
    ELSE
      NEW.role := OLD.role;
      NEW.is_active := OLD.is_active;
      NEW.position := OLD.position;
      IF public.canonical_ph_mobile(OLD.phone_number) IS NOT NULL THEN
        IF public.phone_verification_required()
           OR public.canonical_ph_mobile(NEW.phone_number) IS NULL THEN
          -- SMS code ON (change goes through a request), or not a PH mobile: keep the old one
          NEW.phone_number := OLD.phone_number;
        ELSE
          -- Saved the same way the owner's approval saves it (+639XXXXXXXXX)
          NEW.phone_number := public.canonical_ph_mobile(NEW.phone_number);
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

REVOKE EXECUTE ON FUNCTION public.protect_profile_privileges() FROM PUBLIC, anon, authenticated;
