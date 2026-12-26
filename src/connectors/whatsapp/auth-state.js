// Baileys auth state in two modes, chosen per link (connector_links.session_storage):
//
//   "disk": the normal Baileys folder with one JSON file per credential/key
//           (useMultiFileAuthState). Simple, good for local runs and hosts
//           with a persistent disk.
//   "db":   every credential/key is a row in connector_sessions, so sessions
//           survive restarts and redeploys on hosts with ephemeral disks
//           (Render free tier). Each keys.set() call is one transaction.
//
// Both return { state, saveCreds, clear }: `clear` wipes the stored session
// (used on logout and when a link is deleted).

const fs = require("fs");
const path = require("path");
const { ApiError } = require("../../plugins/errors");

function toJsonValue(value, BufferJSON) {
  // BufferJSON turns Buffer/Uint8Array into plain JSON-safe values.
  return JSON.parse(JSON.stringify(value, BufferJSON.replacer));
}

function fromJsonValue(value, BufferJSON) {
  return JSON.parse(JSON.stringify(value), BufferJSON.reviver);
}

async function createDiskAuthState({ link, baileys, sessionsDir }) {
  const dir = path.join(sessionsDir, link.id);
  const { state, saveCreds } = await baileys.useMultiFileAuthState(dir);
  return {
    state,
    saveCreds,
    storage: "disk",
    location: dir,
    clear: async () => {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  };
}

async function createDbAuthState({ link, baileys, repo }) {
  const { BufferJSON, initAuthCreds, proto } = baileys;
  const saved = await repo.sessionRead(link.id, "creds", "creds");
  const creds = saved ? fromJsonValue(saved, BufferJSON) : initAuthCreds();

  const state = {
    creds,
    keys: {
      async get(type, ids) {
        const found = {};
        const rows = await repo.sessionReadMany(link.id, type, ids);
        for (const [id, raw] of Object.entries(rows)) {
          let value = fromJsonValue(raw, BufferJSON);
          // Baileys requires app-state-sync-key values as protobuf objects.
          if (type === "app-state-sync-key" && value) {
            value = proto.Message.AppStateSyncKeyData.fromObject(value);
          }
          found[id] = value;
        }
        return found;
      },

      async set(data) {
        const rows = [];
        for (const [type, entries] of Object.entries(data || {})) {
          for (const [id, value] of Object.entries(entries || {})) {
            rows.push({
              type,
              id,
              value: value === null || value === undefined ? null : toJsonValue(value, BufferJSON)
            });
          }
        }
        if (rows.length > 0) await repo.sessionWrite(link.id, rows);
      },

      async *listIds(type) {
        const ids = await repo.sessionListIds(link.id, type);
        for (const id of ids) yield id;
      }
    }
  };

  const saveCreds = async () => {
    await repo.sessionWrite(link.id, [
      { type: "creds", id: "creds", value: toJsonValue(creds, BufferJSON) }
    ]);
  };

  return {
    state,
    saveCreds,
    storage: "db",
    location: "connector_sessions",
    clear: async () => {
      await repo.sessionClear(link.id);
    }
  };
}

async function createAuthState({ link, baileys, repo, sessionsDir }) {
  if (link.sessionStorage === "disk") {
    return createDiskAuthState({ link, baileys, sessionsDir });
  }
  if (link.sessionStorage === "db") {
    return createDbAuthState({ link, baileys, repo });
  }
  throw new ApiError(
    400,
    "INVALID_SESSION_STORAGE",
    'sessionStorage must be "disk" or "db"'
  );
}

module.exports = { createAuthState };
