-- =========================================================================
-- 38: STAGE TIMER FOR THE BAYS
-- MotoCare Workshop Management System
--
-- The Bays page shows how long each job has been in each stage
-- (Check-in, Inspection, Repair, Testing, Ready), so the shop can see where work slows down.
--
-- The database itself writes one row every time a job starts a stage:
--   - when a motorcycle is checked in or a walk-in is created (status becomes IN_PROGRESS),
--   - every time its stage changes while it is at the shop (IN_PROGRESS or READY_FOR_PICKUP).
-- Nobody can add, change or delete these rows from the app; only the trigger writes them.
--
-- The app counts only the shop's open hours (Mon–Sat, the hours in Website content),
-- so the timer pauses by itself at closing time and on Sundays. Nothing is stored for that.
--
-- Jobs already at the shop when this runs get one row for their current stage,
-- starting at their last update (best guess).
--
-- Safe to re-run. Run in the Supabase SQL Editor after migration 37.
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.ticket_stage_events (
  id BIGSERIAL PRIMARY KEY,
  ticket_id UUID NOT NULL REFERENCES public.service_tickets(id) ON DELETE CASCADE,
  stage INTEGER NOT NULL CHECK (stage BETWEEN 1 AND 5),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_stage_events_ticket
  ON public.ticket_stage_events (ticket_id, started_at);

-- Staff and the owner can read; nobody writes from the app (no insert/update/delete policy)
ALTER TABLE public.ticket_stage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ticket_stage_events FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.ticket_stage_events FROM authenticated;
GRANT SELECT ON public.ticket_stage_events TO authenticated;

DROP POLICY IF EXISTS "Workshop reads stage events" ON public.ticket_stage_events;
CREATE POLICY "Workshop reads stage events" ON public.ticket_stage_events
  FOR SELECT TO authenticated USING (public.is_workshop_user());

-- One row each time a job at the shop starts a stage
CREATE OR REPLACE FUNCTION public.log_ticket_stage_event()
RETURNS TRIGGER AS $$
DECLARE
  is_at_shop BOOLEAN := NEW.status IN ('IN_PROGRESS', 'READY_FOR_PICKUP');
BEGIN
  IF is_at_shop AND (
    TG_OP = 'INSERT'
    OR OLD.stage IS DISTINCT FROM NEW.stage
    OR OLD.status NOT IN ('IN_PROGRESS', 'READY_FOR_PICKUP')
  ) THEN
    INSERT INTO public.ticket_stage_events (ticket_id, stage, started_at)
    VALUES (NEW.id, NEW.stage, now());
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.log_ticket_stage_event() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_log_ticket_stage_event ON public.service_tickets;
CREATE TRIGGER trigger_log_ticket_stage_event
AFTER INSERT OR UPDATE OF stage, status ON public.service_tickets
FOR EACH ROW EXECUTE FUNCTION public.log_ticket_stage_event();

-- Jobs already at the shop: start their current stage at their last update
INSERT INTO public.ticket_stage_events (ticket_id, stage, started_at)
SELECT t.id, t.stage, COALESCE(t.updated_at, t.created_at)
FROM public.service_tickets t
WHERE t.status IN ('IN_PROGRESS', 'READY_FOR_PICKUP')
  AND NOT EXISTS (SELECT 1 FROM public.ticket_stage_events e WHERE e.ticket_id = t.id);

NOTIFY pgrst, 'reload schema';
