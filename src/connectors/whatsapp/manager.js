// WhatsApp socket lifecycle (one Baileys socket per active link).
//
// Uses Baileys' autoConnect:false mode: the socket is created idle, connect()
// opens it, and Baileys reconnects by itself after network/server drops while
// the account is paired. The manager writes the link status to Postgres so the
// API (and the agent) can inspect links even when the socket is not open.

const fs = require("fs");
const path = require("path");
const pino = require("pino");
const { loadBaileys } = require("./baileys");
const { createAuthState } = require("./auth-state");
const { truncate } = require("../validate");

// Baileys expects a pino logger; keep it silent (our own logs carry the events).
const baileysLogger = pino({ level: "silent" });

const ACTIVE_SOCKET_STATES = new Set(["connecting", "open", "reconnecting"]);
const DEAD_SOCKET_STATES = new Set(["closed", "destroyed"]);

function phoneNumberFromJid(jid) {
  if (!jid) return null;
  const userPart = String(jid).split("@")[0] || "";
  const digits = userPart.split(":")[0];
  return /^\d+$/.test(digits) ? digits : null;
}

class WhatsAppManager {
  constructor({ repo, config, logger }) {
    this.repo = repo;
    this.logger = logger;
    this.sessionsDir = config.connectors.whatsapp.sessionsDir;
    this.qrWaitMs = config.connectors.whatsapp.qrWaitMs;
    this.instances = new Map();
  }

  socketStatus(inst) {
    return (inst && inst.sock && inst.sock.status) || "unknown";
  }

  isActive(linkId) {
    const inst = this.instances.get(linkId);
    return Boolean(inst && ACTIVE_SOCKET_STATES.has(this.socketStatus(inst)));
  }

  getInstance(linkId) {
    return this.instances.get(linkId) || null;
  }

  // Keep the last ~600 messages and the chat list in memory for the agent tools.
  rememberMessages(inst, messages) {
    if (!Array.isArray(messages)) return;
    for (const msg of messages) {
      const key = msg && msg.key;
      if (!key || !key.id || !key.remoteJid) continue;
      inst.messageCache.delete(key.id);
      inst.messageCache.set(key.id, msg);
      if (inst.messageCache.size > 600) {
        inst.messageCache.delete(inst.messageCache.keys().next().value);
      }
      const jid = key.remoteJid;
      const text =
        (msg.message &&
          (msg.message.conversation ||
            (msg.message.extendedTextMessage && msg.message.extendedTextMessage.text) ||
            (msg.message.imageMessage && msg.message.imageMessage.caption) ||
            (msg.message.videoMessage && msg.message.videoMessage.caption) ||
            (msg.message.documentMessage && msg.message.documentMessage.caption))) ||
        "";
      const chat = inst.chatCache.get(jid) || {
        jid,
        name: jid.endsWith("@g.us") ? jid : msg.pushName || jid,
        isGroup: jid.endsWith("@g.us"),
        lastAt: null,
        preview: ""
      };
      if (!chat.name || chat.name === jid) chat.name = msg.pushName || chat.name;
      chat.lastAt = new Date().toISOString();
      chat.preview = String(text).slice(0, 120);
      inst.chatCache.delete(jid);
      inst.chatCache.set(jid, chat);
      if (inst.chatCache.size > 300) inst.chatCache.delete(inst.chatCache.keys().next().value);
    }
  }

  // In-memory details that are not stored in Postgres.
  snapshot(linkId) {
    const inst = this.instances.get(linkId);
    if (!inst) {
      return {
        qr: null,
        qrUpdatedAt: null,
        pairingCode: null,
        pairingCodeUpdatedAt: null,
        connected: false,
        active: false,
        loginFailure: null
      };
    }
    return {
      qr: inst.qr,
      qrUpdatedAt: inst.qrUpdatedAt,
      pairingCode: inst.pairingCode,
      pairingCodeUpdatedAt: inst.pairingCodeUpdatedAt,
      connected: this.socketStatus(inst) === "open",
      active: ACTIVE_SOCKET_STATES.has(this.socketStatus(inst)),
      loginFailure: inst.loginFailure
    };
  }

  notify(inst) {
    for (const done of [...inst.waiters]) done();
  }

  hasSignal(inst) {
    return Boolean(
      inst.qr ||
        inst.closed ||
        inst.intentionalStop ||
        [ "open", ...DEAD_SOCKET_STATES ].includes(this.socketStatus(inst))
    );
  }

  waitForSignal(inst, timeoutMs) {
    if (this.hasSignal(inst)) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        inst.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      inst.waiters.add(done);
    });
  }

  // Start (or reuse) the socket for a link. With wait:true it resolves after
  // the first QR code, a login, or qrWaitMs - whichever comes first.
  async start(link, { wait = false } = {}) {
    let inst = this.instances.get(link.id);
    if (inst) {
      if (!DEAD_SOCKET_STATES.has(this.socketStatus(inst)) && !inst.intentionalStop) {
        if (wait) await this.waitForSignal(inst, this.qrWaitMs);
        return inst;
      }
      this.instances.delete(link.id);
    }

    const baileys = await loadBaileys();
    const authState = await createAuthState({
      link,
      baileys,
      repo: this.repo,
      sessionsDir: this.sessionsDir
    });

    const sock = baileys.makeWASocket({
      auth: {
        creds: authState.state.creds,
        keys: baileys.makeCacheableSignalKeyStore(authState.state.keys, baileysLogger)
      },
      autoConnect: false,
      logger: baileysLogger
    });

    inst = {
      linkId: link.id,
      sock,
      authState,
      qr: null,
      qrUpdatedAt: null,
      pairingCode: null,
      pairingCodeUpdatedAt: null,
      loginFailure: null,
      closed: false,
      intentionalStop: false,
      waiters: new Set(),
      updateChain: Promise.resolve(),
      // Recent messages and chats for the agent tools (bounded, memory only).
      messageCache: new Map(),
      chatCache: new Map(),
      timers: new Set()
    };
    this.instances.set(link.id, inst);

    // Feed the tool caches and the auto-reply agent with incoming history.
    sock.ev.on("messages.upsert", (event) => {
      this.rememberMessages(inst, event && event.messages);
      if (typeof this.onMessage === "function") {
        Promise.resolve(this.onMessage(link.id, event)).catch((err) => {
          this.logger.warn({ linkId: link.id, err: err.message }, "whatsapp message hook failed");
        });
      }
    });
    for (const historyEvent of ["messages.set", "messaging-history.set"]) {
      sock.ev.on(historyEvent, (event) => this.rememberMessages(inst, event && event.messages));
    }

    sock.ev.on("creds.update", () => {
      Promise.resolve(authState.saveCreds()).catch((err) => {
        this.logger.warn({ linkId: link.id, err: err.message }, "whatsapp creds save failed");
      });
    });

    sock.ev.on("connection.update", (update) => {
      // Serialize updates so an "open" and a later "close" cannot be written
      // to Postgres in the wrong order.
      inst.updateChain = inst.updateChain
        .then(() => this.handleUpdate(inst, update || {}))
        .catch((err) => {
          this.logger.warn({ linkId: link.id, err: err.message }, "whatsapp connection update failed");
        });
    });

    Promise.resolve()
      .then(() => sock.connect())
      .catch((err) => {
        // connect() rejects when the connection closes without a reconnect;
        // the close event has already recorded the reason.
        this.logger.debug({ linkId: link.id, err: err.message }, "whatsapp connect ended");
        this.notify(inst);
      });

    if (wait) await this.waitForSignal(inst, this.qrWaitMs);
    return inst;
  }

  async handleUpdate(inst, update) {
    const linkId = inst.linkId;
    const { connection, qr, lastDisconnect, loginFailure } = update;

    if (qr) {
      inst.qr = qr;
      inst.qrUpdatedAt = new Date().toISOString();
      inst.loginFailure = null;
      this.notify(inst);
    }

    if (loginFailure) {
      inst.loginFailure = {
        kind: loginFailure.kind || "unknown",
        reason: loginFailure.reason === undefined ? null : loginFailure.reason,
        message: loginFailure.message || "WhatsApp refused the login"
      };
    }

    if (connection === "open") {
      inst.qr = null;
      inst.qrUpdatedAt = null;
      inst.pairingCode = null;
      inst.pairingCodeUpdatedAt = null;
      inst.loginFailure = null;
      inst.closed = false;
      const jid = (inst.sock.user && inst.sock.user.id) || null;
      const phoneNumber = phoneNumberFromJid(jid);
      try {
        await this.repo.updateLink(linkId, {
          status: "linked",
          jid,
          phoneNumber,
          lastError: null,
          linkedAt: new Date()
        });
      } catch (err) {
        this.logger.warn({ linkId, err: err.message }, "whatsapp link status update failed");
      }
      this.notify(inst);
      return;
    }

    if (connection === "close") {
      inst.qr = null;
      inst.qrUpdatedAt = null;
      inst.pairingCode = null;
      inst.pairingCodeUpdatedAt = null;
      inst.closed = true;

      if (inst.intentionalStop) {
        // stop()/logout already updated the link; do not overwrite it.
        this.notify(inst);
        return;
      }

      const error = lastDisconnect && lastDisconnect.error;
      const statusCode = error && error.output && error.output.statusCode;
      const logOut = this.isLoggedOut(statusCode);

      if (logOut) {
        inst.intentionalStop = true;
        this.instances.delete(linkId);
        try {
          if (typeof inst.sock.destroy === "function") await inst.sock.destroy();
        } catch {
          // socket is already closing
        }
        try {
          await inst.authState.clear();
        } catch (err) {
          this.logger.warn({ linkId, err: err.message }, "whatsapp session clear failed");
        }
        try {
          await this.repo.updateLink(linkId, {
            status: "logged_out",
            lastError: "WhatsApp removed this device. Connect again to get a new QR code.",
            phoneNumber: null,
            jid: null
          });
        } catch (err) {
          this.logger.warn({ linkId, err: err.message }, "whatsapp link status update failed");
        }
      } else {
        const reason = truncate(
          statusCode
            ? `connection closed (${statusCode})${error && error.message ? `: ${error.message}` : ""}`
            : (error && error.message) || "connection closed"
        );
        try {
          await this.repo.updateLink(linkId, { status: "disconnected", lastError: reason });
        } catch (err) {
          this.logger.warn({ linkId, err: err.message }, "whatsapp link status update failed");
        }
        // Baileys reconnects by itself (autoConnect:false) while paired; if it
        // gave up, drop the instance so the next connect call starts fresh.
        if (DEAD_SOCKET_STATES.has(this.socketStatus(inst))) {
          this.instances.delete(linkId);
        }
      }
      this.notify(inst);
    }
  }

  isLoggedOut(statusCode) {
    return statusCode === 401;
  }

  // Pair without a camera: WhatsApp shows an 8 character code that the phone
  // types in (Linked devices -> Link with phone number instead). Baileys only
  // accepts the request once the websocket is open, so start the socket and
  // wait for it. A code replaces the QR view for this link.
  async requestPairingCode(link, phoneNumber) {
    const inst = await this.start(link);
    try {
      await inst.sock.waitForSocketOpen();
      const code = await inst.sock.requestPairingCode(phoneNumber);
      inst.qr = null;
      inst.qrUpdatedAt = null;
      inst.pairingCode = code;
      inst.pairingCodeUpdatedAt = new Date().toISOString();
      this.notify(inst);
      return code;
    } catch (err) {
      throw new Error(truncate(err && err.message ? err.message : "pairing code request failed"));
    }
  }

  // Close the socket. With logout:true the device is also unlinked from the
  // WhatsApp account (used when the link is deleted).
  async stop(linkId, { logout = false } = {}) {
    const inst = this.instances.get(linkId);
    if (!inst) return;
    inst.intentionalStop = true;
    inst.closed = true;
    this.instances.delete(linkId);
    for (const timer of inst.timers) clearTimeout(timer);
    inst.timers.clear();
    this.notify(inst);

    if (logout && inst.sock && this.socketStatus(inst) === "open" && typeof inst.sock.logout === "function") {
      try {
        await inst.sock.logout();
      } catch (err) {
        this.logger.warn({ linkId, err: err.message }, "whatsapp logout request failed");
      }
    }

    try {
      if (inst.sock && typeof inst.sock.destroy === "function") {
        await inst.sock.destroy();
      } else if (inst.sock && typeof inst.sock.end === "function") {
        await inst.sock.end(undefined);
      }
    } catch (err) {
      this.logger.debug({ linkId, err: err.message }, "whatsapp socket close failed");
    }
  }

  // Remove the stored session for a link (disk folder or connector_sessions rows).
  async clearAuthState(link) {
    if (link.sessionStorage === "db") {
      await this.repo.sessionClear(link.id);
      return;
    }
    if (link.sessionStorage === "disk") {
      await fs.promises.rm(path.join(this.sessionsDir, link.id), { recursive: true, force: true });
    }
  }

  async stopAll() {
    const ids = [...this.instances.keys()];
    await Promise.all(ids.map((id) => this.stop(id, { logout: false })));
  }
}

module.exports = { WhatsAppManager, phoneNumberFromJid };
