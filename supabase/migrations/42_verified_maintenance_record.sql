-- =========================================================================
-- 42: VERIFIED MAINTENANCE RECORD (with QR)
-- MotoCare Workshop Management System
--
-- A paper a rider can show when selling their motorcycle: the services the shop really did on it.
-- Riders only request it. Staff or the owner check the motorcycle and its OR/CR at the counter,
-- write the odometer, then print, sign and stamp it.
--
--   1. maintenance_records: a copy of what was printed. No owner name, number or email, no mechanic,
--      no ticket code and no prices. Only the function below writes it.
--   2. issue_maintenance_record(): staff and owner only. The services come from the shop's own
--      Released tickets, so nothing can be typed in by hand.
--   3. get_maintenance_record(): what the QR code opens. Anyone holding the paper can read it.
--   4. A rider can't change the model, plate or year of a motorcycle the shop already serviced
--      (else a record could be moved to another motorcycle). The shop can still correct them.
--      A plate saved as TEMP can still be replaced with the real one.
--
-- Safe to re-run. Run in the Supabase SQL Editor after migration 41.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. RECORDS
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.maintenance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- MR- + 10 random characters (about a trillion combinations, so it can't be guessed)
  record_no TEXT NOT NULL UNIQUE
    DEFAULT ('MR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))),
  -- Request ids are only unique per rider, so both are needed
  owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  motorcycle_id UUID REFERENCES public.motorcycles(id) ON DELETE SET NULL,
  model TEXT NOT NULL,
  plate_number TEXT NOT NULL,
  year_model TEXT,
  odometer_km INTEGER NOT NULL CHECK (odometer_km BETWEEN 1 AND 999999),
  -- [{"date": "2026-11-20", "service": "Change Oil"}], oldest first
  services JSONB NOT NULL,
  issued_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, request_id)
);

ALTER TABLE public.maintenance_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.maintenance_records FROM anon;
REVOKE ALL ON public.maintenance_records FROM authenticated;
GRANT SELECT ON public.maintenance_records TO authenticated;

DROP POLICY IF EXISTS "Workshop reads maintenance records" ON public.maintenance_records;
CREATE POLICY "Workshop reads maintenance records" ON public.maintenance_records
  FOR SELECT TO authenticated USING (public.is_workshop_user());

-- "nd 4582-1" -> "ND45821"
CREATE OR REPLACE FUNCTION public.clean_plate(p_plate TEXT)
RETURNS TEXT AS $$
  SELECT upper(regexp_replace(COALESCE(p_plate, ''), '[^A-Za-z0-9]', '', 'g'));
$$ LANGUAGE sql IMMUTABLE SET search_path = public;

-- A real plate or MV file number, not a placeholder such as TEMP
CREATE OR REPLACE FUNCTION public.is_real_plate(p_plate TEXT)
RETURNS BOOLEAN AS $$
  SELECT length(public.clean_plate(p_plate)) >= 4 AND p_plate ~ '[0-9]';
$$ LANGUAGE sql IMMUTABLE SET search_path = public;

-- -------------------------------------------------------------------------
-- 2. ISSUE (staff and owner)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_maintenance_record(
  p_owner_id UUID,
  p_request_id TEXT,
  p_motorcycle_id UUID,
  p_model TEXT,
  p_plate TEXT,
  p_year TEXT,
  p_odometer_km INTEGER
)
RETURNS JSON AS $$
DECLARE
  v_model TEXT := trim(COALESCE(p_model, ''));
  v_plate TEXT := upper(trim(COALESCE(p_plate, '')));
  v_year TEXT := trim(COALESCE(p_year, ''));
  v_services JSONB;
  v_record public.maintenance_records;
BEGIN
  IF NOT public.is_workshop_user() THEN
    RAISE EXCEPTION 'Only the shop can print a maintenance record.';
  END IF;
  IF p_owner_id IS NULL OR COALESCE(trim(p_request_id), '') = '' THEN
    RAISE EXCEPTION 'A record needs a rider request.';
  END IF;
  -- The motorcycle must belong to the rider who asked
  IF NOT EXISTS (SELECT 1 FROM public.motorcycles WHERE id = p_motorcycle_id AND user_id = p_owner_id) THEN
    RAISE EXCEPTION 'This motorcycle is not in the rider''s account.';
  END IF;
  IF length(v_model) < 2 THEN
    RAISE EXCEPTION 'Please enter the motorcycle model.';
  END IF;
  IF NOT public.is_real_plate(v_plate) THEN
    RAISE EXCEPTION 'Please enter the plate or MV file number on the OR/CR.';
  END IF;
  IF p_odometer_km IS NULL OR p_odometer_km NOT BETWEEN 1 AND 999999 THEN
    RAISE EXCEPTION 'Please enter the odometer reading.';
  END IF;

  -- Released services of this motorcycle, plus walk-in visits saved under the same plate.
  -- "Something else" is the rider's own words, so it is not printed as the shop's.
  SELECT jsonb_agg(jsonb_build_object('date', s.done_on, 'service', s.service) ORDER BY s.done_on, s.service)
  INTO v_services
  FROM (
    SELECT
      (COALESCE(t.paid_at, t.updated_at, t.created_at) AT TIME ZONE 'Asia/Manila')::date AS done_on,
      regexp_replace(t.service_type, 'Something else(: [^,]*)?', 'Other repair', 'g') AS service
    FROM public.service_tickets t
    JOIN public.motorcycles m ON m.id = t.motorcycle_id
    WHERE t.status = 'COMPLETED'
      AND (
        m.id = p_motorcycle_id
        OR (m.user_id IS NULL AND public.clean_plate(m.plate_number) = public.clean_plate(v_plate))
      )
  ) s;

  IF v_services IS NULL THEN
    RAISE EXCEPTION 'This motorcycle has no released service yet.';
  END IF;

  -- Keep the rider's motorcycle the same as its OR/CR
  UPDATE public.motorcycles
  SET model = v_model,
      plate_number = v_plate,
      year_model = v_year,
      odometer = p_odometer_km || ' km'
  WHERE id = p_motorcycle_id;

  -- Printing again for the same request keeps the same record number
  INSERT INTO public.maintenance_records
    (owner_id, request_id, motorcycle_id, model, plate_number, year_model, odometer_km, services, issued_by)
  VALUES
    (p_owner_id, trim(p_request_id), p_motorcycle_id, v_model, v_plate, v_year, p_odometer_km, v_services, auth.uid())
  ON CONFLICT (owner_id, request_id) DO UPDATE SET
    motorcycle_id = EXCLUDED.motorcycle_id,
    model = EXCLUDED.model,
    plate_number = EXCLUDED.plate_number,
    year_model = EXCLUDED.year_model,
    odometer_km = EXCLUDED.odometer_km,
    services = EXCLUDED.services,
    issued_by = EXCLUDED.issued_by,
    issued_at = now()
  RETURNING * INTO v_record;

  RETURN public.get_maintenance_record(v_record.record_no);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -------------------------------------------------------------------------
-- 3. CHECK (what the QR code opens, no sign-in)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_maintenance_record(p_record_no TEXT)
RETURNS JSON AS $$
  SELECT json_build_object(
    'record_no', r.record_no,
    'model', r.model,
    'plate_number', r.plate_number,
    'year_model', r.year_model,
    'odometer_km', r.odometer_km,
    'services', r.services,
    'issued_at', r.issued_at
  )
  FROM public.maintenance_records r
  WHERE r.record_no = upper(trim(p_record_no))
  LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.issue_maintenance_record(UUID, TEXT, UUID, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_maintenance_record(UUID, TEXT, UUID, TEXT, TEXT, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_maintenance_record(TEXT) TO anon, authenticated;

-- -------------------------------------------------------------------------
-- 4. A SERVICED MOTORCYCLE KEEPS ITS MODEL, PLATE AND YEAR
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_serviced_motorcycle()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT public.is_app_request() OR public.is_workshop_user() THEN
    RETURN NEW;
  END IF;

  IF (
    trim(COALESCE(NEW.model, '')) IS DISTINCT FROM trim(COALESCE(OLD.model, ''))
    OR (public.is_real_plate(OLD.plate_number)
        AND public.clean_plate(NEW.plate_number) IS DISTINCT FROM public.clean_plate(OLD.plate_number))
    OR (trim(COALESCE(OLD.year_model, '')) <> ''
        AND trim(COALESCE(NEW.year_model, '')) IS DISTINCT FROM trim(OLD.year_model))
  ) AND EXISTS (
    SELECT 1 FROM public.service_tickets WHERE motorcycle_id = OLD.id AND status = 'COMPLETED'
  ) THEN
    RAISE EXCEPTION 'The shop already serviced this motorcycle, so only the shop can change its details. Please message us.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.guard_serviced_motorcycle() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_guard_serviced_motorcycle ON public.motorcycles;
CREATE TRIGGER trigger_guard_serviced_motorcycle
BEFORE UPDATE ON public.motorcycles
FOR EACH ROW EXECUTE FUNCTION public.guard_serviced_motorcycle();

NOTIFY pgrst, 'reload schema';
