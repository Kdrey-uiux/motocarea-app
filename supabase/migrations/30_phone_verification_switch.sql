-- =========================================================================
-- 30: ON/OFF SWITCH FOR THE SMS CODE (phone verification from migration 29)
-- MotoCare Workshop Management System
--
-- Semaphore needs an approved sender name before it sends any text, which takes
-- up to 5 business days. While the switch is OFF, riders sign up, book and chat as
-- before migration 29 (no SMS step). Everything else from migration 29 stays on:
-- blocking riders, the Verified badge, signing in with a verified number.
--
-- The switch lives in its own table with no policies: only the SQL Editor can
-- change it, never the app (staff or riders).
--
--   Turn the SMS code ON (after the Semaphore sender name is Active):
--     UPDATE public.feature_flags SET enabled = true  WHERE key = 'phone_verification';
--   Turn it OFF again:
--     UPDATE public.feature_flags SET enabled = false WHERE key = 'phone_verification';
--
-- Safe to re-run (keeps the current ON/OFF). Run in the Supabase SQL Editor after 29.
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.feature_flags (
  key TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;
-- No policies: app users can't read or change it directly
REVOKE ALL ON public.feature_flags FROM anon, authenticated;

-- Starts OFF; re-running does not change a switch that was already turned on
INSERT INTO public.feature_flags (key, enabled)
VALUES ('phone_verification', false)
ON CONFLICT (key) DO NOTHING;

-- Is the SMS code required? (the app asks this to show or skip the SMS step)
CREATE OR REPLACE FUNCTION public.phone_verification_required()
RETURNS BOOLEAN AS $$
  SELECT COALESCE((SELECT enabled FROM public.feature_flags WHERE key = 'phone_verification'), false);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.phone_verification_required() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.phone_verification_required() TO authenticated;

-- -------------------------------------------------------------------------
-- Booking: the verified number is needed only while the switch is ON
-- (same as migration 29 otherwise)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rider_profile_complete(p_user_id UUID)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user_id
      AND regexp_replace(COALESCE(phone_number, ''), '[^0-9]', '', 'g') ~ '^(63|0)?9[0-9]{9}$'
      AND terms_accepted_at IS NOT NULL
      AND (phone_verified_at IS NOT NULL OR NOT public.phone_verification_required())
      AND is_active = true
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Blocked riders are always refused; unverified ones only while the switch is ON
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
  IF v_profile.phone_verified_at IS NULL AND public.phone_verification_required() THEN
    RAISE EXCEPTION 'Please verify your mobile number first (Complete your profile).';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.rider_profile_complete(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_rider_account() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
