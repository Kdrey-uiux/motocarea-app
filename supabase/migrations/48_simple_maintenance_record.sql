-- =========================================================================
-- 48: SIMPLER MAINTENANCE RECORD
-- The shop just prints the record of the motorcycle the rider asked for:
-- no odometer, no OR/CR check, no editing of the motorcycle at the counter.
-- The model, plate and year come from the rider's motorcycle as saved.
-- Run after 42 (and 47).
-- =========================================================================

-- Old records keep their odometer; new ones have none
ALTER TABLE public.maintenance_records ALTER COLUMN odometer_km DROP NOT NULL;

-- The old version took the model, plate, year and odometer typed at the counter
DROP FUNCTION IF EXISTS public.issue_maintenance_record(UUID, TEXT, UUID, TEXT, TEXT, TEXT, INTEGER);

CREATE OR REPLACE FUNCTION public.issue_maintenance_record(
  p_owner_id UUID,
  p_request_id TEXT,
  p_motorcycle_id UUID
)
RETURNS JSON AS $$
DECLARE
  v_bike public.motorcycles;
  v_plate TEXT;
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
  SELECT * INTO v_bike FROM public.motorcycles WHERE id = p_motorcycle_id AND user_id = p_owner_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This motorcycle is not in the rider''s account anymore.';
  END IF;
  v_plate := upper(trim(COALESCE(v_bike.plate_number, '')));
  IF length(trim(COALESCE(v_bike.model, ''))) < 2 OR v_plate = '' THEN
    RAISE EXCEPTION 'This motorcycle has no model or plate saved.';
  END IF;

  -- Released services of this motorcycle, plus walk-in visits saved under the same plate
  -- (only when the plate is a real one, so short plates like "123" don't pick up other motorcycles).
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
        m.id = v_bike.id
        OR (
          m.user_id IS NULL
          AND public.is_real_plate(v_plate)
          AND public.clean_plate(m.plate_number) = public.clean_plate(v_plate)
        )
      )
  ) s;

  IF v_services IS NULL THEN
    RAISE EXCEPTION 'This motorcycle has no released service yet.';
  END IF;

  -- Printing again for the same request keeps the same record number
  INSERT INTO public.maintenance_records
    (owner_id, request_id, motorcycle_id, model, plate_number, year_model, odometer_km, services, issued_by)
  VALUES
    (p_owner_id, trim(p_request_id), v_bike.id, trim(v_bike.model), v_plate, NULLIF(trim(COALESCE(v_bike.year_model, '')), ''), NULL, v_services, auth.uid())
  ON CONFLICT (owner_id, request_id) DO UPDATE SET
    motorcycle_id = EXCLUDED.motorcycle_id,
    model = EXCLUDED.model,
    plate_number = EXCLUDED.plate_number,
    year_model = EXCLUDED.year_model,
    odometer_km = NULL,
    services = EXCLUDED.services,
    issued_by = EXCLUDED.issued_by,
    issued_at = now()
  RETURNING * INTO v_record;

  RETURN public.get_maintenance_record(v_record.record_no);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.issue_maintenance_record(UUID, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_maintenance_record(UUID, TEXT, UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
