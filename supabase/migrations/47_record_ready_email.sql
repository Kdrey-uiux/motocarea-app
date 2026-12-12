-- =========================================================================
-- 47: EMAIL WHEN A MAINTENANCE RECORD IS READY
-- MotoCare Workshop Management System
--
-- When staff or the owner marks a rider's maintenance record request "Ready for pickup"
-- (Records > the request), the rider now also gets an email, not only the chat message:
--   "Your maintenance record is ready. Bring your motorcycle and its OR/CR to the shop..."
--
-- How: the status change is saved as a shop message starting with [HARDCOPY_STATUS_UPDATE]
-- (src/lib/hardcopyService.ts). This trigger sees that message and asks notify-customer
-- ({ "kind": "record_ready", "message_id": ... }) to send the email. The function checks the
-- message again, sends only once per request (marking it ready twice sends one email), and
-- skips blocked riders. No table changes.
--
-- ORDER: run this, then deploy the new notify-customer
--   (Dashboard > Edge Functions > notify-customer > Code: paste the new file, Deploy; keep "Verify JWT" OFF).
--   If this runs first, the old function answers "Unknown kind" and nothing else breaks.
--
-- Safe to re-run. Run in the Supabase SQL Editor after migration 46.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.queue_record_ready_email()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.sender_role IN ('admin', 'staff')
     AND NEW.message LIKE '[HARDCOPY\_STATUS\_UPDATE]%'
     AND NEW.message LIKE '%"status":"READY\_FOR\_PICKUP"%' THEN
    -- Async HTTP call: never blocks or fails the message itself
    PERFORM net.http_post(
      url := 'https://cqkwlyqajtajkvctgdeu.supabase.co/functions/v1/notify-customer',
      headers := public.notify_customer_headers(),
      body := jsonb_build_object('kind', 'record_ready', 'message_id', NEW.id)
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

REVOKE EXECUTE ON FUNCTION public.queue_record_ready_email() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_record_ready_email ON public.messages;
CREATE TRIGGER trigger_record_ready_email
  AFTER INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.queue_record_ready_email();

NOTIFY pgrst, 'reload schema';
