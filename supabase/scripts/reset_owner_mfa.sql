-- EMERGENCY: nawala ang phone ng owner at walang backup phone.
-- Palitan ang email sa ibaba, tapos i-run sa Supabase SQL Editor. Dapat may lumabas na row;
-- kung wala, mali ang email. Sa susunod na sign in, mag-set up agad ng bagong phone.
WITH target AS (
  SELECT id FROM auth.users WHERE email = 'OWNER_EMAIL_HERE'
), removed_sessions AS (
  DELETE FROM auth.sessions WHERE user_id IN (SELECT id FROM target)
)
DELETE FROM auth.mfa_factors WHERE user_id IN (SELECT id FROM target)
RETURNING user_id, status;
