-- =========================================================================
-- 45: TWO-STEP SIGN-IN (MFA) PARA SA STAFF AT OWNER
-- MotoCare Workshop Management System
--
-- Pagkatapos ng password, kailangan ng 6-digit code mula sa authenticator app
-- (hal. Google Authenticator). Ang Supabase Auth ang gumagawa at nagche-check ng code.
-- Dito sa database ipinapatupad: ang is_admin() at is_workshop_user(), na ginagamit ng
-- lahat ng staff rules, ay FALSE hangga't hindi naibibigay ang code. Kaya kahit alam ang
-- password at laktawan ang screen, walang makukuhang data.
--
--   - Account na nag-set up na: laging kailangan ang code.
--   - Account na hindi pa: depende sa switch na 'staff_mfa' (NAKA-OFF sa simula).
--
--   I-ON (kailangan na ng lahat ng staff at owner; gawin lang PAGKATAPOS ma-deploy ang app
--   at maka-set up ang owner):
--     UPDATE public.feature_flags SET enabled = true  WHERE key = 'staff_mfa';
--   I-OFF ulit:
--     UPDATE public.feature_flags SET enabled = false WHERE key = 'staff_mfa';
--   Nawala ang phone ng owner: supabase/scripts/reset_owner_mfa.sql
--
-- Safe to re-run (hindi binabago ang ON/OFF).
-- =========================================================================

INSERT INTO public.feature_flags (key, enabled) VALUES ('staff_mfa', false)
ON CONFLICT (key) DO NOTHING;

-- -------------------------------------------------------------------------
-- 1. Where the signed-in account is in two-step sign-in
--    'ok'    the code was given in this session
--    'code'  set up, but this session has not given the code yet
--    'setup' not set up, and the switch says everyone must
--    'off'   not set up, and not required
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.staff_mfa_state()
RETURNS TEXT AS $$
  SELECT CASE
    WHEN COALESCE(auth.jwt() ->> 'aal', 'aal1') = 'aal2' THEN 'ok'
    WHEN EXISTS (
      SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified'
    ) THEN 'code'
    WHEN COALESCE((SELECT enabled FROM public.feature_flags WHERE key = 'staff_mfa'), false) THEN 'setup'
    ELSE 'off'
  END;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.staff_mfa_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_mfa_state() TO authenticated;

-- -------------------------------------------------------------------------
-- 2. Every staff and owner rule goes through these two (from migrations 11 and 13)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_workshop_user()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('admin', 'staff') AND is_active = true
  ) AND public.staff_mfa_state() IN ('ok', 'off');
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active = true
  ) AND public.staff_mfa_state() IN ('ok', 'off');
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_workshop_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_workshop_user() TO authenticated;

-- The one rule that checked the role by itself (migration 06). It also let in accounts the
-- owner had turned off.
DROP POLICY IF EXISTS "Allow admin and staff full access to motorcycle models" ON public.motorcycle_models;
CREATE POLICY "Allow admin and staff full access to motorcycle models" ON public.motorcycle_models
  FOR ALL TO authenticated
  USING (public.is_workshop_user())
  WITH CHECK (public.is_workshop_user());

-- -------------------------------------------------------------------------
-- 3. Team page (owner only)
-- -------------------------------------------------------------------------
-- Who has set it up
CREATE OR REPLACE FUNCTION public.list_staff_mfa()
RETURNS TABLE (user_id UUID, enabled BOOLEAN) AS $$
  SELECT p.id, EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = p.id AND f.status = 'verified')
  FROM public.profiles p
  WHERE p.role IN ('admin', 'staff') AND public.is_admin();
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.list_staff_mfa() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_staff_mfa() TO authenticated;

-- A staff member lost their phone: forget it and sign them out everywhere, so they set up
-- again. The owner's own account is never reset from the app.
CREATE OR REPLACE FUNCTION public.reset_staff_mfa(p_user_id UUID)
RETURNS VOID AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the shop owner can reset two-step sign-in.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND role = 'staff') THEN
    RAISE EXCEPTION 'Only staff accounts can be reset here.';
  END IF;
  DELETE FROM auth.mfa_factors WHERE user_id = p_user_id;
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.reset_staff_mfa(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_staff_mfa(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
