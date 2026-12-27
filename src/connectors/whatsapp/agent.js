// Auto-reply agent for a WhatsApp link.
//
// When a link has autoReply on, new incoming messages are queued per link. The
// agent runs an OpenAI-compatible chat loop with the WhatsApp toolset, then
// sends the final text back. Every chat and message it handles is stored in
// Postgres, so the app can show the agent chats with a bubble view.

const { TOOL_SPECS, TOOL_NAMES, DEFAULT_AUTO_TOOLS, runTool } = require("./tools");

const DEFAULT_SYSTEM_PROMPT = [
  "You are the owner's personal WhatsApp assistant. You read and answer messages on their behalf.",
  "Keep replies short, natural and helpful. Match the language of the sender.",
  "Use the WhatsApp tools when a task needs them: read a chat, check a group, send media, react, manage groups.",
  "Never promise something you did not do. If a tool fails, say so in simple words.",
  "Do not share private data from other chats."
].join(" ");

const MAX_TOOLS_PER_STEP = 8;

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n), min), max);
}

// Turn stored settings (any shape) into the full settings object the API returns.
function normalizeSettings(input, config) {
  const raw = input && typeof input === "object" ? input : {};
  const autoReply = raw.autoReply === true || raw.autoReply === "true";
  const replyTo = ["dm", "groups", "all"].includes(raw.replyTo) ? raw.replyTo : "dm";
  const model = String(raw.model || "").trim().slice(0, 160) || config.agent.model;
  const fallbackModels = (Array.isArray(raw.fallbackModels) ? raw.fallbackModels : [])
    .map((m) => String(m).trim())
    .filter((m) => m && m !== model)
    .slice(0, 6);
  const allowedTools = (Array.isArray(raw.allowedTools) ? raw.allowedTools : [])
    .map(String)
    .filter((name) => TOOL_NAMES.has(name));
  return {
    autoReply,
    replyTo,
    model,
    fallbackModels,
    systemPrompt: String(raw.systemPrompt || "").slice(0, 8000),
    allowedTools,
    workspace: String(raw.workspace || "").trim().slice(0, 200),
    historyLimit: clampInt(raw.historyLimit, 1, 60, config.agent.maxHistory),
    replyDelayMs: clampInt(raw.replyDelayMs, 0, 60000, 0),
    ignorePrefix: String(raw.ignorePrefix || "").slice(0, 20)
  };
}

function extractText(msg) {
  const m = msg && msg.message;
  if (!m) return "";
  const inner =
    m.ephemeralMessage?.message ||
    m.viewOnceMessage?.message ||
    m.viewOnceMessageV2?.message ||
    m.documentWithCaptionMessage?.message ||
    m;
  return (
    inner.conversation ||
    inner.extendedTextMessage?.text ||
    inner.imageMessage?.caption ||
    inner.videoMessage?.caption ||
    inner.documentMessage?.caption ||
    ""
  );
}

function toolParameters(spec) {
  const properties = {};
  const required = [];
  for (const param of spec.parameters || []) {
    properties[param.name] = { type: param.type === "array" ? "array" : param.type, items: param.type === "array" ? { type: "string" } : undefined, description: param.description };
    if (param.required) required.push(param.name);
  }
  return { type: "object", properties, required };
}

function llmTools(settings) {
  const allowed = settings.allowedTools.length > 0 ? settings.allowedTools : DEFAULT_AUTO_TOOLS;
  const set = new Set(allowed);
  set.add("send_text");
  return TOOL_SPECS.filter((spec) => set.has(spec.name)).map((spec) => ({
    type: "function",
    function: { name: spec.name, description: spec.description, parameters: toolParameters(spec) }
  }));
}

function buildSystemPrompt(settings, link, jid) {
  const parts = [DEFAULT_SYSTEM_PROMPT];
  if (settings.workspace) parts.push(`Default workspace: ${settings.workspace}. Use it as the name of the place where your files and notes live.`);
  if (settings.systemPrompt.trim()) parts.push(`Owner instructions:\n${settings.systemPrompt.trim()}`);
  parts.push(`You are answering the chat ${jid} for the account ${link.phoneNumber ? `+${link.phoneNumber}` : link.jid || "linked"}.`);
  return parts.join("\n\n");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class WhatsAppAgent {
  constructor({ repo, manager, config, logger }) {
    this.repo = repo;
    this.manager = manager;
    this.config = config;
    this.logger = logger;
    this.seen = new Set();
    this.queues = new Map();
    this.groupNames = new Map();
    this.warnedNoKey = false;
  }

  async readSettings(linkId) {
    const row = await this.repo.getSettings(linkId);
    return normalizeSettings(row.settings, this.config);
  }

  async saveSettings(linkId, input) {
    const current = await this.repo.getSettings(linkId);
    const merged = normalizeSettings({ ...current.settings, ...input }, this.config);
    return this.repo.saveSettings(linkId, merged);
  }

  // Called by the manager for every messages.upsert event.
  handleIncoming(linkId, event) {
    if (!event || event.type !== "notify" || !Array.isArray(event.messages)) return;
    for (const msg of event.messages) {
      const key = msg && msg.key;
      if (!key || key.fromMe || !key.remoteJid) continue;
      const jid = key.remoteJid;
      if (jid === "status@broadcast" || jid.endsWith("@broadcast") || jid.endsWith("@newsletter")) continue;
      const id = key.id || "";
      if (id) {
        if (this.seen.has(id)) continue;
        this.seen.add(id);
        if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value);
      }
      const text = extractText(msg).trim();
      if (!text) continue;
      const previous = this.queues.get(linkId) || Promise.resolve();
      const next = previous
        .then(() => this.handleOne(linkId, msg, text))
        .catch((err) => {
          this.logger.warn({ linkId, err: err.message }, "whatsapp agent message failed");
        });
      this.queues.set(linkId, next);
      next.finally(() => {
        if (this.queues.get(linkId) === next) this.queues.delete(linkId);
      });
    }
  }

  async groupName(inst, jid) {
    if (this.groupNames.has(jid)) return this.groupNames.get(jid);
    try {
      const meta = await inst.sock.groupMetadata(jid);
      const name = meta && meta.subject ? meta.subject : null;
      if (name) this.groupNames.set(jid, name);
      return name;
    } catch {
      return null;
    }
  }

  async handleOne(linkId, msg, text) {
    const link = await this.repo.getLink(linkId);
    if (!link || link.status !== "linked") return;
    const inst = this.manager.getInstance(linkId);
    if (!inst || !inst.sock) return;
    const settings = await this.readSettings(linkId);
    if (!settings.autoReply) return;
    const jid = msg.key.remoteJid;
    const isGroup = jid.endsWith("@g.us");
    if (isGroup && settings.replyTo === "dm") return;
    if (!isGroup && settings.replyTo === "groups") return;
    if (settings.ignorePrefix && text.startsWith(settings.ignorePrefix)) return;

    if (!this.config.agent.apiKey) {
      if (!this.warnedNoKey) {
        this.warnedNoKey = true;
        this.logger.warn("whatsapp auto-reply: AGENT_LLM_API_KEY is not set, replies are skipped");
      }
      return;
    }

    const senderJid = isGroup ? msg.key.participant || jid : jid;
    const senderName = msg.pushName || null;
    const name = isGroup ? await this.groupName(inst, jid) : senderName;
    const chat = await this.repo.upsertAgentChat(linkId, { jid, name, isGroup, preview: text.slice(0, 160) });
    await this.repo.addAgentMessage(chat.id, { direction: "in", senderJid, senderName, text });

    if (settings.replyDelayMs > 0) await sleep(settings.replyDelayMs);
    try {
      await inst.sock.sendPresenceUpdate("composing", jid);
    } catch {
      /* presence is optional */
    }

    const reply = await this.run({ link, inst, chat, settings, jid });
    if (reply) {
      let sent = null;
      try {
        sent = await inst.sock.sendMessage(jid, { text: reply });
      } catch (err) {
        this.logger.warn({ linkId, err: err.message }, "whatsapp agent reply send failed");
      }
      if (sent) this.manager.rememberMessages(inst, [sent]);
      await this.repo.addAgentMessage(chat.id, {
        direction: "out",
        senderJid: (inst.sock.user && inst.sock.user.id) || null,
        senderName: (inst.sock.user && inst.sock.user.name) || null,
        text: reply
      });
    }
    try {
      await inst.sock.sendPresenceUpdate("paused", jid);
    } catch {
      /* presence is optional */
    }
  }

  // Run the model loop for one chat and return the final reply text.
  async run({ link, inst, chat, settings, jid }) {
    const agentCfg = this.config.agent;
    const models = [settings.model, ...settings.fallbackModels, agentCfg.model].filter((m, i, all) => m && all.indexOf(m) === i);
    const history = await this.repo.listAgentMessages(chat.id, settings.historyLimit);
    const messages = [{ role: "system", content: buildSystemPrompt(settings, link, jid) }];
    for (const row of history) {
      if (row.direction === "in") {
        const who = chat.isGroup && row.senderName ? `${row.senderName}: ` : "";
        messages.push({ role: "user", content: `${who}${row.text}` });
      } else {
        messages.push({ role: "assistant", content: row.text });
      }
    }
    const tools = llmTools(settings);
    const context = { sock: inst.sock, link, inst, manager: this.manager, repo: this.repo, logger: this.logger };

    for (let step = 0; step < agentCfg.maxSteps; step++) {
      const data = await this.chatCompletion(models, { messages, tools });
      const choice = data && Array.isArray(data.choices) ? data.choices[0] && data.choices[0].message : null;
      if (!choice) throw new Error("The model returned no message.");
      const calls = Array.isArray(choice.tool_calls) ? choice.tool_calls.slice(0, MAX_TOOLS_PER_STEP) : [];
      if (calls.length > 0) {
        messages.push({ role: "assistant", content: choice.content || "", tool_calls: calls });
        for (const call of calls) {
          const name = call.function && call.function.name;
          let args = {};
          try {
            args = call.function && call.function.arguments ? JSON.parse(call.function.arguments) : {};
          } catch {
            args = {};
          }
          let output;
          try {
            output = await runTool(context, name, { ...args, jid: args.jid || jid });
          } catch (err) {
            output = { tool: name, error: err.message };
          }
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(output).slice(0, 6000) });
        }
        continue;
      }
      const text = String(choice.content || "").trim();
      return text || null;
    }
    return null;
  }

  // Try each model in order; the first one that answers wins.
  async chatCompletion(models, { messages, tools }) {
    let lastError = null;
    for (const model of models) {
      try {
        const body = {
          model,
          messages,
          temperature: 0.4,
          ...(tools.length > 0 ? { tools, tool_choice: "auto" } : {})
        };
        const res = await fetch(`${this.config.agent.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.config.agent.apiKey}`
          },
          body: JSON.stringify(body)
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error((json && json.error && json.error.message) || `LLM request failed (${res.status})`);
        }
        return json;
      } catch (err) {
        lastError = err;
        this.logger.warn({ model, err: err.message }, "whatsapp agent model failed, trying next model");
      }
    }
    throw lastError || new Error("No model could answer.");
  }
}

module.exports = { WhatsAppAgent, normalizeSettings, DEFAULT_SYSTEM_PROMPT, extractText };
