-- =========================================================================
-- 29: VERIFIED MOBILE NUMBER (SMS code) + OWNER CAN BLOCK A RIDER
-- MotoCare Workshop Management System
--
--   1. profiles.phone_verified_at: set ONLY by the database, when Supabase Auth confirms
--      the number with an SMS code (auth.users.phone_confirmed_at). The app and the
--      rider can never write it. It clears again when the number on the profile changes
--      to one that was not confirmed (e.g. an approved phone change, migration 20).
--   2. A rider must have a verified number to book or send chat messages.
--      Existing riders verify on their next sign-in (Complete your profile).
--   3. Owner blocks a rider: profiles.is_active = false (+ blocked_at, blocked_reason).
--      Blocked riders cannot book or send chat messages. Only the owner can block/unblock.
--   4. sms_send_log: the send-sms Edge Function writes one row per code sent so it can
--      cap texts per number and per account each day. Nobody else can read or write it.
--
-- Supabase Dashboard settings are also needed (see the steps in the commit/README):
--   Auth > Providers > Phone ON, Auth > Hooks > Send SMS hook -> Edge Function send-sms.
--
-- Safe to re-run. Run in the Supabase SQL Editor after migration 28.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. New profile columns
-- -------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS blocked_reason TEXT;

-- -------------------------------------------------------------------------
-- 2. Verification is decided by the database only
-- -------------------------------------------------------------------------

-- Is this number the one Supabase Auth confirmed for the account?
CREATE OR REPLACE FUNCTION public.auth_phone_matches(p_user_id UUID, p_phone TEXT)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_user_id
      AND u.phone_confirmed_at IS NOT NULL
      AND public.canonical_ph_mobile(u.phone) IS NOT NULL
      AND public.canonical_ph_mobile(u.phone) = public.canonical_ph_mobile(p_phone)
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth;

-- Runs after protect_profile_privileges (trigger names run in alphabetical order)
CREATE OR REPLACE FUNCTION public.protect_profile_verification()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF public.is_app_request() THEN
      NEW.phone_verified_at := NULL;
      NEW.blocked_at := NULL;
      NEW.blocked_reason := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF public.is_app_request() THEN
    -- Nobody sets "verified" from the app; only the SMS code does (trigger on auth.users)
    NEW.phone_verified_at := OLD.phone_verified_at;
    -- Only the owner blocks or unblocks
    IF NOT public.is_admin() THEN
      NEW.blocked_at := OLD.blocked_at;
      NEW.blocked_reason := OLD.blocked_reason;
    END IF;
  END IF;

  -- A different number on the profile is verified only if Auth confirmed that number
  IF public.canonical_ph_mobile(NEW.phone_number) IS DISTINCT FROM public.canonical_ph_mobile(OLD.phone_number) THEN
    NEW.phone_verified_at := CASE WHEN public.auth_phone_matches(NEW.id, NEW.phone_number) THEN now() ELSE NULL END;
  END IF;

  -- Keep the block details in step with is_active for riders
  IF NEW.role = 'customer' AND NEW.is_active AND NOT OLD.is_active THEN
    NEW.blocked_at := NULL;
    NEW.blocked_reason := NULL;
  ELSIF NEW.role = 'customer' AND NOT NEW.is_active AND NEW.blocked_at IS NULL THEN
    NEW.blocked_at := now();
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

DROP TRIGGER IF EXISTS trigger_protect_profile_verification ON public.profiles;
CREATE TRIGGER trigger_protect_profile_verification
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_profile_verification();

-- When Supabase Auth confirms a number (SMS code), mark the profile verified.
-- A rider who was never verified gets the confirmed number on the profile. A verified
-- rider is only re-verified for the number already on the profile (an approved change),
-- so a verified number can't be swapped without the owner (migration 20).
CREATE OR REPLACE FUNCTION public.sync_confirmed_phone()
RETURNS TRIGGER AS $$
DECLARE
  v_phone TEXT := public.canonical_ph_mobile(NEW.phone);
  v_profile RECORD;
BEGIN
  IF NEW.phone_confirmed_at IS NULL OR v_phone IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.phone IS NOT DISTINCT FROM OLD.phone
     AND NEW.phone_confirmed_at IS NOT DISTINCT FROM OLD.phone_confirmed_at THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT phone_number, phone_verified_at INTO v_profile FROM public.profiles WHERE id = NEW.id;
    IF FOUND AND (
      v_profile.phone_verified_at IS NULL
      OR public.canonical_ph_mobile(v_profile.phone_number) = v_phone
    ) THEN
      UPDATE public.profiles SET phone_number = v_phone, phone_verified_at = now() WHERE id = NEW.id;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Never break the sign-in itself; the rider can verify again
    RAISE WARNING 'sync_confirmed_phone failed for %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

DROP TRIGGER IF EXISTS on_auth_user_phone_confirmed ON auth.users;
CREATE TRIGGER on_auth_user_phone_confirmed
AFTER INSERT OR UPDATE OF phone, phone_confirmed_at ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.sync_confirmed_phone();

-- -------------------------------------------------------------------------
-- 3. Booking needs a verified number and an account that is not blocked
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rider_profile_complete(p_user_id UUID)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user_id
      AND regexp_replace(COALESCE(phone_number, ''), '[^0-9]', '', 'g') ~ '^(63|0)?9[0-9]{9}$'
      AND terms_accepted_at IS NOT NULL
      AND phone_verified_at IS NOT NULL
      AND is_active = true
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Clear messages for blocked or unverified riders (bookings and chat), checked first
CREATE OR REPLACE FUNCTION public.guard_rider_account()
RETURNS TRIGGER AS $$
DECLARE
  v_profile RECORD;
BEGIN
  IF NOT public.is_app_request() OR auth.uid() IS NULL OR public.is_workshop_user() THEN
    RETURN NEW;
  END IF;
  -- Chat: only the rider's own messages (shop replies and automatic replies are not riders)
  IF TG_TABLE_NAME = 'messages' AND NEW.sender_role IS DISTINCT FROM 'customer' THEN
    RETURN NEW;
  END IF;

  SELECT is_active, phone_verified_at INTO v_profile FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NOT v_profile.is_active THEN
    RAISE EXCEPTION 'Your account is blocked. Please visit or call the shop.';
  END IF;
  IF v_profile.phone_verified_at IS NULL THEN
    RAISE EXCEPTION 'Please verify your mobile number first (Complete your profile).';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trigger_a_guard_rider_account ON public.service_tickets;
CREATE TRIGGER trigger_a_guard_rider_account
BEFORE INSERT ON public.service_tickets
FOR EACH ROW EXECUTE FUNCTION public.guard_rider_account();

DROP TRIGGER IF EXISTS trigger_a_guard_rider_account ON public.messages;
CREATE TRIGGER trigger_a_guard_rider_account
BEFORE INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.guard_rider_account();

-- -------------------------------------------------------------------------
-- 4. SMS send log (Edge Function send-sms only; service role bypasses RLS)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sms_send_log (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID,
  phone TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sms_send_log_phone ON public.sms_send_log (phone, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_sms_send_log_user ON public.sms_send_log (user_id, sent_at DESC);
ALTER TABLE public.sms_send_log ENABLE ROW LEVEL SECURITY;
-- No policies: app users can't read or write it
REVOKE ALL ON public.sms_send_log FROM anon, authenticated;

-- -------------------------------------------------------------------------
-- 5. Permissions (same approach as migration 27)
-- -------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.auth_phone_matches(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.protect_profile_verification() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_confirmed_phone() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_rider_account() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.rider_profile_complete(UUID) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
