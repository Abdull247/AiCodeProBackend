-- Connectors: users, their auth modes/accounts, devices (Firebase
-- installation IDs), WhatsApp links and the optional database-backed Baileys
-- session store.

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handle text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Accounts and auth modes attached to a user.
--   api_key  -> subject = sha256 hex of the API key (never the key itself)
--   firebase -> subject = Firebase Auth uid (verified ID token)
-- Device (Firebase installation ID) auth is resolved through the devices table.
CREATE TABLE IF NOT EXISTS user_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  auth_mode text NOT NULL CHECK (auth_mode IN ('api_key', 'firebase')),
  subject text NOT NULL,
  label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  UNIQUE (auth_mode, subject)
);

CREATE INDEX IF NOT EXISTS user_identities_user_idx ON user_identities (user_id);

-- Mobile app installations, identified by their Firebase Installation ID (FID).
-- A FID belongs to exactly one user.
CREATE TABLE IF NOT EXISTS devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  fid text NOT NULL UNIQUE,
  platform text,
  name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz
);

CREATE INDEX IF NOT EXISTS devices_user_idx ON devices (user_id);

-- One connected account of a provider (currently only WhatsApp), owned by a
-- user and bound to the device that created it.
--   session_storage: 'disk' = Baileys multi-file JSON folder
--                    'db'   = rows in connector_sessions
CREATE TABLE IF NOT EXISTS connector_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('whatsapp')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'linked', 'disconnected', 'logged_out')),
  session_storage text NOT NULL CHECK (session_storage IN ('disk', 'db')),
  phone_number text,
  jid text,
  last_error text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  linked_at timestamptz
);

CREATE INDEX IF NOT EXISTS connector_links_user_idx ON connector_links (user_id);
CREATE INDEX IF NOT EXISTS connector_links_device_idx ON connector_links (device_id);

-- Baileys auth state for session_storage = 'db'.
-- key_type/key_id mirror Baileys' key store: ('creds','creds') holds the
-- credentials, ('session', '<id>'), ('pre-key', '<id>'), ... hold Signal keys.
CREATE TABLE IF NOT EXISTS connector_sessions (
  link_id uuid NOT NULL REFERENCES connector_links (id) ON DELETE CASCADE,
  key_type text NOT NULL,
  key_id text NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (link_id, key_type, key_id)
);
