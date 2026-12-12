-- Removes 4 old test maintenance record requests (Amytha, Bajaj Dominar "123", Dec 9–11)
-- that were made before a Released service was required, so they can never be printed.
-- Deletes the request message and its "ready" / "claimed" updates in the rider's chat.
-- Run step 1 first and check the rows, then run step 2.

-- STEP 1: look first (nothing is changed)
SELECT id, user_id, sender_role, created_at, left(message, 120) AS message
FROM public.messages
WHERE message LIKE '[HARDCOPY%'
  AND (
    message LIKE '%"HR-S97SJA"%'
    OR message LIKE '%"HR-TJV2NC"%'
    OR message LIKE '%"HR-37VJQA"%'
    OR message LIKE '%"HR-7AQPKS"%'
  )
ORDER BY created_at;

-- STEP 2: delete them
-- DELETE FROM public.messages
-- WHERE message LIKE '[HARDCOPY%'
--   AND (
--     message LIKE '%"HR-S97SJA"%'
--     OR message LIKE '%"HR-TJV2NC"%'
--     OR message LIKE '%"HR-37VJQA"%'
--     OR message LIKE '%"HR-7AQPKS"%'
--   );
