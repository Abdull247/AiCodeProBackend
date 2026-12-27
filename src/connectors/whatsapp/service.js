// WhatsApp link lifecycle: create (link), connect, status, list, disconnect and
// delete. A link belongs to one user and one device (Firebase installation ID)
// and stores its Baileys session on disk or in Postgres (sessionStorage).

const { ApiError } = require("../../plugins/errors");
const { normalizeFid, ensureUuid, asObject, truncate } = require("../validate");
const { runTool, listTools } = require("./tools");

const STORAGE_MODES = ["disk", "db"];

// Pairing codes need the full number with the country code, digits only.
function normalizePhoneNumber(value) {
  const digits = String(value === undefined || value === null ? "" : value).replace(/[^\d]/g, "");
  if (digits.length < 8 || digits.length > 15) {
    throw new ApiError(
      400,
      "INVALID_PHONE_NUMBER",
      "phoneNumber must be the full number with the country code (8 to 15 digits)"
    );
  }
  return digits;
}

class WhatsAppService {
  constructor({ repo, manager, agent, config, logger }) {
    this.repo = repo;
    this.manager = manager;
    this.agent = agent;
    this.config = config;
    this.logger = logger;
    this.defaultSessionStorage = config.connectors.whatsapp.defaultSessionStorage;
  }

  resolveSessionStorage(value) {
    if (value === undefined || value === null || value === "") {
      return this.defaultSessionStorage;
    }
    const mode = String(value).trim().toLowerCase();
    if (!STORAGE_MODES.includes(mode)) {
      throw new ApiError(400, "INVALID_SESSION_STORAGE", 'sessionStorage must be "disk" or "db"');
    }
    return mode;
  }

  async resolveDevice(auth, deviceFid) {
    const fid = deviceFid ? normalizeFid(deviceFid, "deviceFid") : auth.device && auth.device.fid;
    if (!fid) {
      throw new ApiError(
        400,
        "DEVICE_REQUIRED",
        "provide deviceFid in the body, or authenticate with the x-firebase-fid header"
      );
    }
    const device = await this.repo.getDeviceForUser(auth.user.id, fid);
    if (!device) {
      throw new ApiError(404, "DEVICE_NOT_FOUND", "this device is not attached to the current user");
    }
    return device;
  }

  async getOwnedLink(auth, rawId) {
    const id = ensureUuid(rawId, { code: "INVALID_LINK_ID", message: "link id must be a UUID" });
    const link = await this.repo.getLink(id);
    if (!link || link.userId !== auth.user.id) {
      throw new ApiError(404, "LINK_NOT_FOUND", "this WhatsApp link does not exist");
    }
    return link;
  }

  serialize(link, { includeQr = true } = {}) {
    const snap = this.manager.snapshot(link.id);
    const qr = includeQr && link.status !== "linked" ? snap.qr : null;
    return {
      id: link.id,
      provider: link.provider,
      status: link.status,
      sessionStorage: link.sessionStorage,
      device: link.device || null,
      phoneNumber: link.phoneNumber,
      jid: link.jid,
      lastError: link.lastError,
      qr,
      qrUpdatedAt: qr ? snap.qrUpdatedAt : null,
      pairingCode: link.status === "linked" ? null : snap.pairingCode,
      pairingCodeUpdatedAt: link.status === "linked" ? null : snap.pairingCodeUpdatedAt,
      loginFailure: snap.loginFailure,
      connected: snap.connected,
      active: snap.active,
      createdAt: link.createdAt,
      updatedAt: link.updatedAt,
      linkedAt: link.linkedAt
    };
  }

  async list(auth, query) {
    const q = query || {};
    const deviceFid = q.deviceFid ? normalizeFid(q.deviceFid, "deviceFid") : null;
    const links = await this.repo.listLinks(auth.user.id, { deviceFid });
    return { links: links.map((link) => this.serialize(link, { includeQr: false })) };
  }

  // POST /whatsapp/links: create the link and start pairing (QR code).
  async create(auth, body) {
    const input = asObject(body);
    const device = await this.resolveDevice(auth, input.deviceFid);
    const sessionStorage = this.resolveSessionStorage(input.sessionStorage);

    const link = await this.repo.createLink({
      userId: auth.user.id,
      deviceId: device.id,
      provider: "whatsapp",
      sessionStorage
    });

    await this.startSafely(link, { wait: true });
    const fresh = await this.repo.getLink(link.id);
    return this.serialize(fresh);
  }

  async get(auth, rawId) {
    const link = await this.getOwnedLink(auth, rawId);
    return this.serialize(link);
  }

  // POST /whatsapp/links/:id/connect: start or restart the socket for a link.
  async connect(auth, rawId) {
    const link = await this.getOwnedLink(auth, rawId);
    if (link.status === "linked" && this.manager.isActive(link.id)) {
      return this.serialize(link);
    }
    await this.startSafely(link, { wait: true });
    const fresh = await this.repo.getLink(link.id);
    return this.serialize(fresh);
  }

  // POST /whatsapp/links/:id/pairing-code: pair with a phone number instead of a
  // QR code. Body: { phoneNumber: "2348012345678" }. The link status stays
  // pending until the phone enters the code.
  async requestPairingCode(auth, rawId, body) {
    const input = asObject(body);
    const phoneNumber = normalizePhoneNumber(input.phoneNumber || input.phone);
    const link = await this.getOwnedLink(auth, rawId);
    if (link.status === "linked") {
      throw new ApiError(409, "LINK_ALREADY_LINKED", "this WhatsApp link is already paired; unlink it first");
    }
    try {
      await this.manager.requestPairingCode(link, phoneNumber);
    } catch (err) {
      this.logger.warn({ linkId: link.id, err: err.message }, "whatsapp pairing code failed");
      const raw = String((err && err.message) || "");
      const message = /bad-request/i.test(raw)
        ? "WhatsApp did not accept this phone number. Check the country code and try again."
        : /rate-overlimit|too many/i.test(raw)
          ? "WhatsApp is limiting code requests. Wait a minute, then try again."
          : truncate(raw || "WhatsApp refused the pairing code");
      throw new ApiError(502, "PAIRING_CODE_FAILED", message);
    }
    const fresh = await this.repo.getLink(link.id);
    return this.serialize(fresh);
  }

  // POST /whatsapp/links/:id/disconnect: close the socket but keep the session
  // so a later connect() can resume without a new QR code.
  async disconnect(auth, rawId) {
    const link = await this.getOwnedLink(auth, rawId);
    await this.manager.stop(link.id, { logout: false });
    if (link.status !== "logged_out") {
      await this.repo.updateLink(link.id, { status: "disconnected", lastError: null });
    }
    const fresh = await this.repo.getLink(link.id);
    return this.serialize(fresh);
  }

  // DELETE /whatsapp/links/:id: unlink the WhatsApp device (when connected),
  // wipe the session, and remove the link row.
  async remove(auth, rawId) {
    const link = await this.getOwnedLink(auth, rawId);
    await this.manager.stop(link.id, { logout: link.status === "linked" });
    try {
      await this.manager.clearAuthState(link);
    } catch (err) {
      this.logger.warn({ linkId: link.id, err: err.message }, "whatsapp session cleanup failed");
    }
    await this.repo.deleteLink(link.id);
    return { ok: true, id: link.id };
  }

  // ---- agent tools -------------------------------------------------------

  // POST /whatsapp/links/:id/tools/:tool : run one tool on the live socket.
  async runTool(auth, rawId, toolName, body) {
    const link = await this.getOwnedLink(auth, rawId);
    const inst = this.manager.getInstance(link.id);
    const args = asObject(body);
    try {
      return await runTool(
        {
          sock: inst && inst.sock,
          link,
          inst,
          manager: this.manager,
          repo: this.repo,
          logger: this.logger
        },
        String(toolName || ""),
        args
      );
    } catch (err) {
      if (err.code === "TOOL_NOT_FOUND") throw new ApiError(404, "TOOL_NOT_FOUND", err.message);
      throw new ApiError(502, "TOOL_FAILED", truncate(err.message || "the WhatsApp tool failed"));
    }
  }

  // ---- connector settings (auto-reply agent) ------------------------------

  async getSettings(auth, rawId) {
    const link = await this.getOwnedLink(auth, rawId);
    const row = await this.repo.getSettings(link.id);
    return {
      linkId: link.id,
      settings: await this.agent.readSettings(link.id),
      updatedAt: row.updatedAt,
      defaults: {
        model: this.config.agent.model,
        llmConfigured: Boolean(this.config.agent.apiKey),
        maxHistory: this.config.agent.maxHistory
      },
      tools: listTools().map((tool) => ({
        name: tool.name,
        category: tool.category,
        description: tool.description
      }))
    };
  }

  async saveSettings(auth, rawId, body) {
    const link = await this.getOwnedLink(auth, rawId);
    await this.agent.saveSettings(link.id, asObject(body));
    return this.getSettings(auth, rawId);
  }

  // ---- agent chats --------------------------------------------------------

  async listAgentChats(auth, rawId) {
    const link = await this.getOwnedLink(auth, rawId);
    return { linkId: link.id, chats: await this.repo.listAgentChats(link.id) };
  }

  async getAgentChatMessages(auth, rawId, rawChatId, query) {
    const link = await this.getOwnedLink(auth, rawId);
    const chatId = ensureUuid(rawChatId, { code: "INVALID_CHAT_ID", message: "chat id must be a UUID" });
    const chat = await this.repo.getAgentChat(link.id, chatId);
    if (!chat) throw new ApiError(404, "CHAT_NOT_FOUND", "this agent chat does not exist");
    const limit = Math.min(Math.max(Number(query && query.limit) || 100, 1), 500);
    return { chat, messages: await this.repo.listAgentMessages(chatId, limit) };
  }

  // Re-open saved sessions at startup (linked and disconnected links).
  async restore() {
    const links = await this.repo.listRestorableLinks();
    if (links.length > 0) {
      this.logger.info({ links: links.length }, "whatsapp sessions restoring");
    }
    for (const link of links) {
      this.manager.start(link).catch((err) => {
        this.logger.warn({ linkId: link.id, err: err.message }, "whatsapp session restore failed");
      });
    }
  }

  async startSafely(link, options) {
    try {
      await this.manager.start(link, options);
    } catch (err) {
      this.logger.warn({ linkId: link.id, err: err.message }, "whatsapp socket start failed");
      await this.repo
        .updateLink(link.id, { status: "disconnected", lastError: truncate(err.message) })
        .catch(() => {});
    }
  }
}

module.exports = { WhatsAppService, normalizePhoneNumber };
