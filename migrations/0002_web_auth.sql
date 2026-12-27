-- Web clients: the API issues an opaque token (x-web-token, prefix "aicw_")
-- that the browser keeps in localStorage. Allow the new auth mode.

ALTER TABLE user_identities DROP CONSTRAINT IF EXISTS user_identities_auth_mode_check;

ALTER TABLE user_identities
  ADD CONSTRAINT user_identities_auth_mode_check
  CHECK (auth_mode IN ('api_key', 'firebase', 'web'));
