-- YouTube connector: OAuth accounts (multiple channels per user), encrypted
-- refresh tokens, and short-lived OAuth state rows for the connect callback.

CREATE TABLE IF NOT EXISTS connector_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('youtube')),
  provider_account_id text NOT NULL,
  display_name text,
  handle text,
  email text,
  avatar_url text,
  status text NOT NULL DEFAULT 'connected'
    CHECK (status IN ('connected', 'reauthorization_required', 'disconnected')),
  granted_scopes text[] NOT NULL DEFAULT '{}',
  is_default boolean NOT NULL DEFAULT false,
  last_error text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  connected_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, provider, provider_account_id)
);

CREATE INDEX IF NOT EXISTS connector_accounts_user_idx ON connector_accounts (user_id, provider, created_at ASC);

CREATE TABLE IF NOT EXISTS connector_credentials (
  account_id uuid PRIMARY KEY REFERENCES connector_accounts (id) ON DELETE CASCADE,
  refresh_token_encrypted bytea NOT NULL,
  encryption_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS connector_oauth_states (
  state text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider text NOT NULL,
  redirect_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS connector_oauth_states_created_idx ON connector_oauth_states (created_at);
