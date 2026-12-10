# MotoCare email templates (Supabase Auth)

These emails are sent by Supabase Auth, not by the app, so changing these files does nothing
until each one is pasted into the Supabase dashboard:
**Authentication › Emails**.

For each file: copy the **Subject** written in the comment at the top, then paste everything
from `<!doctype html>` down into the body (Source view) and click **Save**.
Keep the `{{ ... }}` parts exactly as they are.

| File | Where in Supabase | Subject |
|---|---|---|
| `confirm_signup.html` | Templates › Confirm sign up | Confirm your MotoCare account |
| `reset_password.html` | Templates › Reset password | Reset your MotoCare password |
| `change_email.html` | Templates › Change email address | Confirm your new MotoCare email |
| `magic_link.html` | Templates › Magic link | Your MotoCare sign-in link |
| `invite_user.html` | Templates › Invite user | You're invited to MotoCare |
| `reauthentication.html` | Templates › Reauthentication | Your MotoCare security code |
| `password_changed.html` | Security notifications › Password changed | Your MotoCare password was changed |

All of them use the same look: MotoCare name on top, a white card, one orange button,
and a short note for people who didn't ask for the email.
