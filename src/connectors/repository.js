// SQL data access for connectors. All row <-> API field mapping lives here so
// the services work with camelCase objects only.

const { ApiError } = require("../plugins/errors");

const UUID_COLUMNS = new Set(["user_id", "device_id"]);

const LINK_UPDATE_COLUMNS = {
  status: "status",
  phoneNumber: "phone_number",
  jid: "jid",
  lastError: "last_error",
  linkedAt: "linked_at",
  metadata: "metadata"
};

const LINK_SELECT = `
  SELECT l.*, d.fid AS device_fid, d.name AS device_name, d.platform AS device_platform
  FROM connector_links l
  JOIN devices d ON d.id = l.device_id
`;

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    handle: row.handle,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapIdentity(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    authMode: row.auth_mode,
    label: row.label,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at
  };
}

function mapDevice(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    fid: row.fid,
    name: row.name,
    platform: row.platform,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at
  };
}

function publicDevice(device) {
  if (!device) return null;
  return {
    id: device.id,
    fid: device.fid,
    name: device.name,
    platform: device.platform
  };
}

function mapAgentChat(row) {
  if (!row) return null;
  return {
    id: row.id,
    linkId: row.link_id,
    jid: row.jid,
    name: row.name,
    isGroup: row.is_group,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    messageCount: row.message_count,
    createdAt: row.created_at
  };
}

function mapAgentMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    chatId: row.chat_id,
    direction: row.direction,
    senderJid: row.sender_jid,
    senderName: row.sender_name,
    text: row.text,
    createdAt: row.created_at
  };
}

function mapAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider,
    providerAccountId: row.provider_account_id,
    channelId: row.provider_account_id,
    displayName: row.display_name,
    title: row.display_name,
    handle: row.handle,
    email: row.email,
    avatarUrl: row.avatar_url,
    status: row.status,
    grantedScopes: row.granted_scopes || [],
    isDefault: Boolean(row.is_default),
    lastError: row.last_error,
    metadata: row.metadata || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    connectedAt: row.connected_at
  };
}

function mapLink(row) {
  if (!row) return null;
  const link = {
    id: row.id,
    userId: row.user_id,
    deviceId: row.device_id,
    provider: row.provider,
    status: row.status,
    sessionStorage: row.session_storage,
    phoneNumber: row.phone_number,
    jid: row.jid,
    lastError: row.last_error,
    metadata: row.metadata || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    linkedAt: row.linked_at
  };
  if (row.device_fid !== undefined) {
    link.device = {
      id: row.device_id,
      fid: row.device_fid,
      name: row.device_name,
      platform: row.device_platform
    };
  }
  return link;
}

function translateUniqueViolation(err, byConstraint) {
  if (!err || err.code !== "23505") return null;
  const mapped = byConstraint[err.constraint];
  if (!mapped) return new ApiError(409, "CONFLICT", "resource already exists");
  return new ApiError(409, mapped.code, mapped.message);
}

class ConnectorRepository {
  constructor(db) {
    this.db = db;
  }

  // ---- users -------------------------------------------------------------

  async createUser(handle = null) {
    try {
      const { rows } = await this.db.query(
        "INSERT INTO users (handle) VALUES ($1) RETURNING *",
        [handle]
      );
      return mapUser(rows[0]);
    } catch (err) {
      const mapped = translateUniqueViolation(err, {
        users_handle_key: { code: "HANDLE_TAKEN", message: "this handle is already in use" }
      });
      if (mapped) throw mapped;
      throw err;
    }
  }

  async getUser(id) {
    const { rows } = await this.db.query("SELECT * FROM users WHERE id = $1", [id]);
    return mapUser(rows[0]);
  }

  // ---- identities (auth modes/accounts) ----------------------------------

  async findIdentity(authMode, subject) {
    const { rows } = await this.db.query(
      "SELECT * FROM user_identities WHERE auth_mode = $1 AND subject = $2",
      [authMode, subject]
    );
    return mapIdentity(rows[0]);
  }

  async createIdentity({ userId, authMode, subject, label = null }) {
    try {
      const { rows } = await this.db.query(
        `INSERT INTO user_identities (user_id, auth_mode, subject, label)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [userId, authMode, subject, label]
      );
      return mapIdentity(rows[0]);
    } catch (err) {
      const mapped = translateUniqueViolation(err, {
        user_identities_auth_mode_subject_key: {
          code: "IDENTITY_EXISTS",
          message: "this account/auth mode is already registered"
        }
      });
      if (mapped) throw mapped;
      throw err;
    }
  }

  async touchIdentity(id) {
    await this.db.query("UPDATE user_identities SET last_used_at = now() WHERE id = $1", [id]);
  }

  async listIdentities(userId) {
    const { rows } = await this.db.query(
      "SELECT * FROM user_identities WHERE user_id = $1 ORDER BY created_at ASC",
      [userId]
    );
    return rows.map(mapIdentity);
  }

  // ---- devices (Firebase installation IDs) -------------------------------

  async findDeviceByFid(fid) {
    const { rows } = await this.db.query("SELECT * FROM devices WHERE fid = $1", [fid]);
    return mapDevice(rows[0]);
  }

  async getDeviceForUser(userId, fid) {
    const { rows } = await this.db.query(
      "SELECT * FROM devices WHERE user_id = $1 AND fid = $2",
      [userId, fid]
    );
    return mapDevice(rows[0]);
  }

  async createDevice({ userId, fid, platform = null, name = null }) {
    try {
      const { rows } = await this.db.query(
        `INSERT INTO devices (user_id, fid, platform, name)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [userId, fid, platform, name]
      );
      return mapDevice(rows[0]);
    } catch (err) {
      const mapped = translateUniqueViolation(err, {
        devices_fid_key: { code: "DEVICE_TAKEN", message: "this Firebase installation ID is already registered" }
      });
      if (mapped) throw mapped;
      throw err;
    }
  }

  async touchDevice(id) {
    await this.db.query("UPDATE devices SET last_seen_at = now() WHERE id = $1", [id]);
  }

  async listDevices(userId) {
    const { rows } = await this.db.query(
      "SELECT * FROM devices WHERE user_id = $1 ORDER BY created_at ASC",
      [userId]
    );
    return rows.map(mapDevice);
  }

  // ---- connector links ---------------------------------------------------

  async createLink({ userId, deviceId, provider, sessionStorage }) {
    const { rows } = await this.db.query(
      `INSERT INTO connector_links (user_id, device_id, provider, session_storage)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [userId, deviceId, provider, sessionStorage]
    );
    return this.getLink(rows[0].id);
  }

  async getLink(id) {
    const { rows } = await this.db.query(`${LINK_SELECT} WHERE l.id = $1`, [id]);
    return mapLink(rows[0]);
  }

  async listLinks(userId, { deviceFid = null } = {}) {
    const params = [userId];
    let sql = `${LINK_SELECT} WHERE l.user_id = $1`;
    if (deviceFid) {
      params.push(deviceFid);
      sql += ` AND d.fid = $${params.length}`;
    }
    sql += " ORDER BY l.created_at DESC";
    const { rows } = await this.db.query(sql, params);
    return rows.map(mapLink);
  }

  async listRestorableLinks() {
    const { rows } = await this.db.query(
      `SELECT id, user_id, device_id, provider, status, session_storage
       FROM connector_links
       WHERE status IN ('linked', 'disconnected')
       ORDER BY created_at ASC`
    );
    return rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      deviceId: row.device_id,
      provider: row.provider,
      status: row.status,
      sessionStorage: row.session_storage
    }));
  }

  async updateLink(id, fields) {
    const sets = [];
    const params = [id];
    for (const [key, value] of Object.entries(fields)) {
      const column = LINK_UPDATE_COLUMNS[key];
      if (!column) continue;
      params.push(value);
      sets.push(key === "metadata" ? `${column} = $${params.length}::jsonb` : `${column} = $${params.length}`);
    }
    if (sets.length === 0) return this.getLink(id);
    sets.push("updated_at = now()");
    await this.db.query(
      `UPDATE connector_links SET ${sets.join(", ")} WHERE id = $1`,
      params
    );
    return this.getLink(id);
  }

  async deleteLink(id) {
    await this.db.query("DELETE FROM connector_links WHERE id = $1", [id]);
  }

  // ---- connector settings (agent, auto-reply, ...) ------------------------

  async getSettings(linkId) {
    const { rows } = await this.db.query(
      "SELECT settings, updated_at FROM connector_settings WHERE link_id = $1",
      [linkId]
    );
    return rows[0]
      ? { settings: rows[0].settings || {}, updatedAt: rows[0].updated_at }
      : { settings: {}, updatedAt: null };
  }

  async saveSettings(linkId, settings) {
    const { rows } = await this.db.query(
      `INSERT INTO connector_settings (link_id, settings, updated_at)
       VALUES ($1, $2::jsonb, now())
       ON CONFLICT (link_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()
       RETURNING settings, updated_at`,
      [linkId, JSON.stringify(settings)]
    );
    return { settings: rows[0].settings || {}, updatedAt: rows[0].updated_at };
  }

  // ---- agent chats (auto-reply conversations) -----------------------------

  async upsertAgentChat(linkId, { jid, name = null, isGroup = false, preview = null }) {
    const { rows } = await this.db.query(
      `INSERT INTO whatsapp_agent_chats (link_id, jid, name, is_group, last_message_at, last_message_preview, message_count)
       VALUES ($1, $2, $3, $4, now(), $5, 0)
       ON CONFLICT (link_id, jid) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, whatsapp_agent_chats.name),
         is_group = EXCLUDED.is_group,
         last_message_at = now(),
         last_message_preview = EXCLUDED.last_message_preview
       RETURNING *`,
      [linkId, jid, name, isGroup, preview]
    );
    return mapAgentChat(rows[0]);
  }

  async addAgentMessage(chatId, { direction, senderJid = null, senderName = null, text = "" }) {
    const body = String(text || "");
    const { rows } = await this.db.query(
      `INSERT INTO whatsapp_agent_messages (chat_id, direction, sender_jid, sender_name, text)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [chatId, direction, senderJid, senderName, body]
    );
    await this.db.query(
      `UPDATE whatsapp_agent_chats
       SET message_count = message_count + 1, last_message_at = now(), last_message_preview = $2
       WHERE id = $1`,
      [chatId, body.slice(0, 160)]
    );
    return mapAgentMessage(rows[0]);
  }

  async listAgentChats(linkId) {
    const { rows } = await this.db.query(
      "SELECT * FROM whatsapp_agent_chats WHERE link_id = $1 ORDER BY last_message_at DESC",
      [linkId]
    );
    return rows.map(mapAgentChat);
  }

  async getAgentChat(linkId, chatId) {
    const { rows } = await this.db.query(
      "SELECT * FROM whatsapp_agent_chats WHERE link_id = $1 AND id = $2",
      [linkId, chatId]
    );
    return mapAgentChat(rows[0]);
  }

  async listAgentMessages(chatId, limit = 100) {
    const { rows } = await this.db.query(
      `SELECT * FROM (
         SELECT * FROM whatsapp_agent_messages WHERE chat_id = $1 ORDER BY created_at DESC LIMIT $2
       ) recent ORDER BY created_at ASC`,
      [chatId, limit]
    );
    return rows.map(mapAgentMessage);
  }

  // ---- OAuth accounts (YouTube) and encrypted credentials -----------------

  async createOAuthState({ state, userId, provider, redirectUrl = null }) {
    await this.db.query(
      "INSERT INTO connector_oauth_states (state, user_id, provider, redirect_url) VALUES ($1, $2, $3, $4)",
      [state, userId, provider, redirectUrl]
    );
  }

  // One-time state: removes the row and returns it only when it is fresh.
  async consumeOAuthState(state, provider) {
    const { rows } = await this.db.query(
      `DELETE FROM connector_oauth_states
       WHERE state = $1 AND provider = $2 AND created_at > now() - interval '10 minutes'
       RETURNING *`,
      [state, provider]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      state: row.state,
      userId: row.user_id,
      provider: row.provider,
      redirectUrl: row.redirect_url,
      createdAt: row.created_at
    };
  }

  async upsertAccountWithCredentials({
    userId,
    provider,
    providerAccountId,
    displayName = null,
    handle = null,
    email = null,
    avatarUrl = null,
    grantedScopes = [],
    metadata = {},
    refreshTokenEncrypted = null
  }) {
    return this.db.withTransaction(async (tx) => {
      const existing = await tx.query(
        "SELECT id FROM connector_accounts WHERE user_id = $1 AND provider = $2 AND provider_account_id = $3",
        [userId, provider, providerAccountId]
      );
      let row;
      if (existing.rows[0]) {
        const updated = await tx.query(
          `UPDATE connector_accounts
           SET display_name = $2, handle = $3, email = $4, avatar_url = $5,
               status = 'connected', granted_scopes = $6::text[], last_error = NULL,
               metadata = $7::jsonb, updated_at = now(), connected_at = now()
           WHERE id = $1 RETURNING *`,
          [existing.rows[0].id, displayName, handle, email, avatarUrl, grantedScopes, JSON.stringify(metadata)]
        );
        row = updated.rows[0];
      } else {
        const any = await tx.query(
          "SELECT 1 FROM connector_accounts WHERE user_id = $1 AND provider = $2 LIMIT 1",
          [userId, provider]
        );
        const inserted = await tx.query(
          `INSERT INTO connector_accounts
             (user_id, provider, provider_account_id, display_name, handle, email, avatar_url,
              granted_scopes, is_default, metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10::jsonb)
           RETURNING *`,
          [
            userId,
            provider,
            providerAccountId,
            displayName,
            handle,
            email,
            avatarUrl,
            grantedScopes,
            any.rows.length === 0,
            JSON.stringify(metadata)
          ]
        );
        row = inserted.rows[0];
      }
      if (refreshTokenEncrypted) {
        await tx.query(
          `INSERT INTO connector_credentials (account_id, refresh_token_encrypted)
           VALUES ($1, $2)
           ON CONFLICT (account_id) DO UPDATE
           SET refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
               encryption_version = connector_credentials.encryption_version + 1,
               updated_at = now()`,
          [row.id, refreshTokenEncrypted]
        );
      }
      return mapAccount(row);
    });
  }

  async listAccounts(userId, provider) {
    const { rows } = await this.db.query(
      "SELECT * FROM connector_accounts WHERE user_id = $1 AND provider = $2 ORDER BY created_at ASC",
      [userId, provider]
    );
    return rows.map(mapAccount);
  }

  async getAccount(id) {
    const { rows } = await this.db.query("SELECT * FROM connector_accounts WHERE id = $1", [id]);
    return mapAccount(rows[0]);
  }

  async getAccountCredential(accountId) {
    const { rows } = await this.db.query(
      "SELECT refresh_token_encrypted FROM connector_credentials WHERE account_id = $1",
      [accountId]
    );
    return rows[0] ? rows[0].refresh_token_encrypted : null;
  }

  async updateAccount(id, fields) {
    const columns = {
      displayName: "display_name",
      handle: "handle",
      email: "email",
      avatarUrl: "avatar_url",
      status: "status",
      grantedScopes: "granted_scopes",
      isDefault: "is_default",
      lastError: "last_error",
      metadata: "metadata"
    };
    const sets = [];
    const params = [id];
    for (const [key, value] of Object.entries(fields)) {
      const column = columns[key];
      if (!column) continue;
      params.push(value);
      if (column === "metadata") sets.push(`${column} = $${params.length}::jsonb`);
      else if (column === "granted_scopes") sets.push(`${column} = $${params.length}::text[]`);
      else sets.push(`${column} = $${params.length}`);
    }
    if (sets.length === 0) return this.getAccount(id);
    sets.push("updated_at = now()");
    const { rows } = await this.db.query(
      `UPDATE connector_accounts SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      params
    );
    return mapAccount(rows[0]);
  }

  async setDefaultAccount(userId, provider, accountId) {
    return this.db.withTransaction(async (tx) => {
      await tx.query(
        "UPDATE connector_accounts SET is_default = false, updated_at = now() WHERE user_id = $1 AND provider = $2 AND id <> $3",
        [userId, provider, accountId]
      );
      const { rows } = await tx.query(
        "UPDATE connector_accounts SET is_default = true, updated_at = now() WHERE id = $1 AND user_id = $2 AND provider = $3 RETURNING *",
        [accountId, userId, provider]
      );
      return mapAccount(rows[0]);
    });
  }

  async deleteAccount(id) {
    await this.db.query("DELETE FROM connector_accounts WHERE id = $1", [id]);
  }

  // ---- database-backed Baileys auth state --------------------------------
  // key_type/key_id mirror Baileys' key store: ("creds","creds") plus
  // ("<signal type>", "<id>") rows. Values are jsonb already processed through
  // BufferJSON, so they are stored as plain JSON objects.

  async sessionRead(linkId, keyType, keyId) {
    const { rows } = await this.db.query(
      "SELECT value FROM connector_sessions WHERE link_id = $1 AND key_type = $2 AND key_id = $3",
      [linkId, keyType, keyId]
    );
    return rows[0] ? rows[0].value : null;
  }

  async sessionReadMany(linkId, keyType, keyIds) {
    if (!keyIds || keyIds.length === 0) return {};
    const { rows } = await this.db.query(
      `SELECT key_id, value FROM connector_sessions
       WHERE link_id = $1 AND key_type = $2 AND key_id = ANY($3::text[])`,
      [linkId, keyType, keyIds]
    );
    const out = {};
    for (const row of rows) out[row.key_id] = row.value;
    return out;
  }

  // Every upsert/delete of one keys.set() call happens in one transaction.
  async sessionWrite(linkId, rows) {
    if (!rows || rows.length === 0) return;
    await this.db.withTransaction(async (tx) => {
      for (const row of rows) {
        if (row.value === null || row.value === undefined) {
          await tx.query(
            "DELETE FROM connector_sessions WHERE link_id = $1 AND key_type = $2 AND key_id = $3",
            [linkId, row.type, row.id]
          );
        } else {
          await tx.query(
            `INSERT INTO connector_sessions (link_id, key_type, key_id, value, updated_at)
             VALUES ($1, $2, $3, $4::jsonb, now())
             ON CONFLICT (link_id, key_type, key_id)
             DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
            [linkId, row.type, row.id, JSON.stringify(row.value)]
          );
        }
      }
    });
  }

  async sessionListIds(linkId, keyType) {
    const { rows } = await this.db.query(
      "SELECT key_id FROM connector_sessions WHERE link_id = $1 AND key_type = $2",
      [linkId, keyType]
    );
    return rows.map((row) => row.key_id);
  }

  async sessionClear(linkId) {
    await this.db.query("DELETE FROM connector_sessions WHERE link_id = $1", [linkId]);
  }
}

module.exports = { ConnectorRepository, publicDevice, UUID_COLUMNS };
