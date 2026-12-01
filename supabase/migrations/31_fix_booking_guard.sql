-- =========================================================================
-- 31: FIX "record "new" has no field "sender_role"" WHEN A RIDER BOOKS
-- MotoCare Workshop Management System
--
-- The guard from migrations 29/30 runs on both service_tickets and messages.
-- It read NEW.sender_role in the same IF as the table check, and PostgreSQL
-- looks up every field in an IF line before running it. service_tickets has no
-- sender_role, so every online booking by a rider failed.
--
-- Fix: read sender_role only through to_jsonb(NEW), which simply gives NULL on
-- a table without that column. Same rules as migration 30 otherwise.
--
-- Safe to re-run. Run in the Supabase SQL Editor after 30.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.guard_rider_account()
RETURNS TRIGGER AS $$
DECLARE
  v_profile RECORD;
BEGIN
  IF NOT public.is_app_request() OR auth.uid() IS NULL OR public.is_workshop_user() THEN
    RETURN NEW;
  END IF;
  -- Chat: only the rider's own messages (shop replies and automatic replies are not riders)
  IF TG_TABLE_NAME = 'messages' AND (to_jsonb(NEW) ->> 'sender_role') IS DISTINCT FROM 'customer' THEN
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

REVOKE EXECUTE ON FUNCTION public.guard_rider_account() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
