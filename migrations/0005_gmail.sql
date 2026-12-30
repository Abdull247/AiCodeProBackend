-- Gmail connector: allow the 'gmail' provider on the shared OAuth account
-- tables created in 0004_youtube.sql (accounts, encrypted credentials, states).

ALTER TABLE connector_accounts DROP CONSTRAINT IF EXISTS connector_accounts_provider_check;
ALTER TABLE connector_accounts
  ADD CONSTRAINT connector_accounts_provider_check CHECK (provider IN ('youtube', 'gmail'));
