-- =========================================================================
-- 49: A MAINTENANCE RECORD CAN ONLY BE ASKED FOR A MOTORCYCLE WITH HISTORY
-- The app already hides "Request maintenance record" until a motorcycle has a
-- Released service. This makes the database say the same, so a request can't
-- be sent straight to the database for a motorcycle with nothing to print.
-- The shop (staff / owner) is not affected. Run after 42.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.guard_record_request()
RETURNS TRIGGER AS $$
DECLARE
  v_request JSONB;
  v_bike UUID;
BEGIN
  IF NOT public.is_app_request() OR public.is_workshop_user() THEN
    RETURN NEW;
  END IF;
  IF NEW.message IS NULL OR NEW.message NOT LIKE '[HARDCOPY\_REQUEST]%' THEN
    RETURN NEW;
  END IF;

  BEGIN
    v_request := substr(NEW.message, length('[HARDCOPY_REQUEST]') + 1)::jsonb;
    v_bike := (v_request ->> 'motorcycleId')::uuid;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Please choose a motorcycle for the maintenance record.';
  END;

  IF v_bike IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.motorcycles m
    JOIN public.service_tickets t ON t.motorcycle_id = m.id
    WHERE m.id = v_bike
      AND m.user_id = auth.uid()
      AND t.status = 'COMPLETED'
  ) THEN
    RAISE EXCEPTION 'A maintenance record needs at least one released service on this motorcycle.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.guard_record_request() FROM PUBLIC, anon, authenticated;

-- Runs after trigger_guard_customer_messages (triggers run in name order)
DROP TRIGGER IF EXISTS trigger_guard_record_request ON public.messages;
CREATE TRIGGER trigger_guard_record_request
BEFORE INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.guard_record_request();
