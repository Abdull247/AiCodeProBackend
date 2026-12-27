-- Connector settings and the chats/messages the auto-reply agent took part in.

CREATE TABLE IF NOT EXISTS connector_settings (
  link_id uuid PRIMARY KEY REFERENCES connector_links (id) ON DELETE CASCADE,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS whatsapp_agent_chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES connector_links (id) ON DELETE CASCADE,
  jid text NOT NULL,
  name text,
  is_group boolean NOT NULL DEFAULT false,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  last_message_preview text,
  message_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (link_id, jid)
);

CREATE INDEX IF NOT EXISTS whatsapp_agent_chats_link_idx ON whatsapp_agent_chats (link_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_agent_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES whatsapp_agent_chats (id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  sender_jid text,
  sender_name text,
  text text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS whatsapp_agent_messages_chat_idx ON whatsapp_agent_messages (chat_id, created_at ASC);
