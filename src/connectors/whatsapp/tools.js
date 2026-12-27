// WhatsApp agent toolset. Every tool maps to one Baileys socket action.
//
// TOOL_SPECS is the catalogue the agent (and the API) sees: name, category,
// description and parameters. HANDLERS runs a tool against a live socket.
// Tools that need a stored message (reply, edit, delete, react, forward, media)
// look the message up in the per-link message cache first.

const { loadBaileys } = require("./baileys");
const { truncate } = require("../validate");

const p = (type, required, description) => ({ type, required, description });
const P = (name, type, required, description) => ({ name, type, required, description });

const TOOL_SPECS = [
  // ---- Messaging -----------------------------------------------------------
  { name: "send_text", category: "messaging", description: "Send a text message to a person or group.", parameters: [P("jid", "string", true, "Chat JID (for example 2348012345678@s.whatsapp.net or 123@g.us)"), P("text", "string", true, "Message text")] },
  { name: "send_image", category: "messaging", description: "Send an image from a URL or base64 data.", parameters: [P("jid", "string", true, "Chat JID"), P("url", "string", false, "Public image URL or data URL"), P("caption", "string", false, "Caption")] },
  { name: "send_video", category: "messaging", description: "Send a video from a URL or base64 data.", parameters: [P("jid", "string", true, "Chat JID"), P("url", "string", false, "Public video URL or data URL"), P("caption", "string", false, "Caption")] },
  { name: "send_audio", category: "messaging", description: "Send an audio clip or a voice note.", parameters: [P("jid", "string", true, "Chat JID"), P("url", "string", false, "Public audio URL or data URL"), P("ptt", "boolean", false, "true for a voice note")] },
  { name: "send_document", category: "messaging", description: "Send a file.", parameters: [P("jid", "string", true, "Chat JID"), P("url", "string", false, "Public file URL or data URL"), P("filename", "string", false, "File name"), P("caption", "string", false, "Caption")] },
  { name: "send_sticker", category: "messaging", description: "Send a sticker from a URL or base64 data.", parameters: [P("jid", "string", true, "Chat JID"), P("url", "string", false, "Public sticker URL or data URL")] },
  { name: "send_location", category: "messaging", description: "Send a location pin.", parameters: [P("jid", "string", true, "Chat JID"), P("lat", "number", true, "Latitude"), P("lng", "number", true, "Longitude"), P("name", "string", false, "Place name"), P("address", "string", false, "Address")] },
  { name: "send_contact", category: "messaging", description: "Send a contact card (vCard).", parameters: [P("jid", "string", true, "Chat JID"), P("vcard", "string", true, "vCard text"), P("name", "string", false, "Display name")] },
  { name: "send_poll", category: "messaging", description: "Send a poll.", parameters: [P("jid", "string", true, "Chat JID"), P("question", "string", true, "Question"), P("options", "array", true, "Answer options")] },
  { name: "send_reaction", category: "messaging", description: "React to a message with an emoji. Send an empty emoji to remove the reaction.", parameters: [P("jid", "string", true, "Chat JID"), P("msg_key", "object", true, "Message key {id, remoteJid, fromMe, participant}"), P("emoji", "string", true, "Emoji")] },
  { name: "reply_message", category: "messaging", description: "Reply to a message with quoted text.", parameters: [P("jid", "string", true, "Chat JID"), P("text", "string", true, "Reply text"), P("quoted_msg", "object", true, "Quoted message key or id from the message cache")] },
  { name: "edit_message", category: "messaging", description: "Edit a message the account sent.", parameters: [P("jid", "string", true, "Chat JID"), P("msg_key", "object", true, "Message key"), P("new_text", "string", true, "New text")] },
  { name: "delete_message", category: "messaging", description: "Delete a message for everyone.", parameters: [P("jid", "string", true, "Chat JID"), P("msg_key", "object", true, "Message key")] },
  { name: "forward_message", category: "messaging", description: "Forward a cached message to another chat.", parameters: [P("jid", "string", true, "Target chat JID"), P("msg", "object", true, "Message key or id from the message cache")] },
  { name: "send_scheduled", category: "messaging", description: "Send a text message later. Runs while the server stays up.", parameters: [P("jid", "string", true, "Chat JID"), P("content", "string", true, "Text to send"), P("timestamp", "number", true, "Unix time in seconds")] },
  { name: "send_view_once", category: "messaging", description: "Send a view-once text or image message.", parameters: [P("jid", "string", true, "Chat JID"), P("content", "object", true, "Message content, for example {text} or {image:{url}, caption}")] },

  // ---- Chat management -----------------------------------------------------
  { name: "archive_chat", category: "chats", description: "Archive a chat.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "unarchive_chat", category: "chats", description: "Unarchive a chat.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "mute_chat", category: "chats", description: "Mute a chat for a number of hours, or forever with 0.", parameters: [P("jid", "string", true, "Chat JID"), P("duration", "number", false, "Hours; 0 = forever (default 8)")] },
  { name: "unmute_chat", category: "chats", description: "Unmute a chat.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "mark_read", category: "chats", description: "Mark a chat or one message as read.", parameters: [P("jid", "string", true, "Chat JID"), P("msg_key", "object", false, "Message key; all unread inbound messages when omitted")] },
  { name: "mark_unread", category: "chats", description: "Mark a chat as unread.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "pin_chat", category: "chats", description: "Pin or unpin a chat.", parameters: [P("jid", "string", true, "Chat JID"), P("pin", "boolean", false, "false to unpin")] },
  { name: "star_message", category: "chats", description: "Star or unstar a message.", parameters: [P("jid", "string", true, "Chat JID"), P("msg_key", "object", true, "Message key"), P("star", "boolean", false, "false to unstar")] },
  { name: "clear_chat", category: "chats", description: "Clear the messages of a chat.", parameters: [P("jid", "string", true, "Chat JID"), P("keep_starred", "boolean", false, "Keep starred messages")] },
  { name: "delete_chat", category: "chats", description: "Delete a chat from the chat list.", parameters: [P("jid", "string", true, "Chat JID")] },

  // ---- Message query and history ------------------------------------------
  { name: "get_chat_list", category: "queries", description: "List known chats and groups with the last message preview.", parameters: [] },
  { name: "get_messages", category: "queries", description: "Get cached messages of a chat, newest last.", parameters: [P("jid", "string", true, "Chat JID"), P("limit", "number", false, "How many messages (default 30)")] },
  { name: "search_messages", category: "queries", description: "Search cached messages by text.", parameters: [P("query", "string", true, "Text to find"), P("jid", "string", false, "Limit to one chat")] },
  { name: "get_message_by_id", category: "queries", description: "Get one cached message by its id.", parameters: [P("jid", "string", true, "Chat JID"), P("msg_id", "string", true, "Message id")] },
  { name: "fetch_history", category: "queries", description: "Ask WhatsApp for older messages of a chat. They arrive asynchronously and join the cache.", parameters: [P("jid", "string", true, "Chat JID"), P("count", "number", false, "How many (default 50)")] },
  { name: "export_chat", category: "queries", description: "Export the cached messages of a chat as JSON text.", parameters: [P("jid", "string", true, "Chat JID"), P("with_media", "boolean", false, "Include media descriptions")] },

  // ---- Contacts ------------------------------------------------------------
  { name: "check_number", category: "contacts", description: "Check if a phone number has a WhatsApp account.", parameters: [P("phone", "string", true, "Phone number with country code")] },
  { name: "get_profile", category: "contacts", description: "Get the profile info of a contact.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "get_profile_picture", category: "contacts", description: "Get the avatar URL of a contact or group.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "block_contact", category: "contacts", description: "Block a contact.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "unblock_contact", category: "contacts", description: "Unblock a contact.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "find_contact_by_name", category: "contacts", description: "Find cached chats whose name matches a text.", parameters: [P("name", "string", true, "Name or part of it")] },

  // ---- Groups --------------------------------------------------------------
  { name: "create_group", category: "groups", description: "Create a group and add members.", parameters: [P("subject", "string", true, "Group name"), P("participants", "array", true, "Phone numbers or JIDs")] },
  { name: "get_group_metadata", category: "groups", description: "Get group info and participants.", parameters: [P("jid", "string", true, "Group JID")] },
  { name: "add_participants", category: "groups", description: "Add members to a group.", parameters: [P("jid", "string", true, "Group JID"), P("participants", "array", true, "Phone numbers or JIDs")] },
  { name: "remove_participants", category: "groups", description: "Remove members from a group.", parameters: [P("jid", "string", true, "Group JID"), P("participants", "array", true, "JIDs")] },
  { name: "promote_participant", category: "groups", description: "Make a member a group admin.", parameters: [P("jid", "string", true, "Group JID"), P("participant", "string", true, "JID or phone")] },
  { name: "demote_participant", category: "groups", description: "Remove admin rights from a member.", parameters: [P("jid", "string", true, "Group JID"), P("participant", "string", true, "JID or phone")] },
  { name: "leave_group", category: "groups", description: "Leave a group.", parameters: [P("jid", "string", true, "Group JID")] },
  { name: "update_group_subject", category: "groups", description: "Rename a group (admin only).", parameters: [P("jid", "string", true, "Group JID"), P("new_name", "string", true, "New name")] },
  { name: "update_group_description", category: "groups", description: "Change the group description (admin only).", parameters: [P("jid", "string", true, "Group JID"), P("desc", "string", true, "New description")] },
  { name: "get_group_invite_code", category: "groups", description: "Get the invite link of a group (admin only).", parameters: [P("jid", "string", true, "Group JID")] },
  { name: "revoke_group_invite", category: "groups", description: "Revoke the invite link and get a new one (admin only).", parameters: [P("jid", "string", true, "Group JID")] },
  { name: "join_group", category: "groups", description: "Join a group with an invite code or link.", parameters: [P("invite_code", "string", true, "Invite code or link")] },
  { name: "set_group_announcement", category: "groups", description: "Turn announcement mode on or off (admin only). On = only admins can send messages.", parameters: [P("jid", "string", true, "Group JID"), P("on", "boolean", true, "true to turn on")] },
  { name: "set_group_locked", category: "groups", description: "Lock or unlock the group settings (admin only).", parameters: [P("jid", "string", true, "Group JID"), P("on", "boolean", true, "true to lock")] },
  { name: "set_member_add_mode", category: "groups", description: "Choose who can add members: admins only or all members.", parameters: [P("jid", "string", true, "Group JID"), P("mode", "string", true, "\"admin\" or \"all\"")] },
  { name: "get_pending_join_requests", category: "groups", description: "List pending join requests (admin only).", parameters: [P("jid", "string", true, "Group JID")] },
  { name: "approve_join_request", category: "groups", description: "Approve a pending join request (admin only).", parameters: [P("jid", "string", true, "Group JID"), P("participant", "string", true, "JID or phone")] },

  // ---- Media ---------------------------------------------------------------
  { name: "download_media", category: "media", description: "Download the media of a cached message. Small files return a data URL.", parameters: [P("msg", "object", true, "Message key or id from the cache")] },
  { name: "update_media_message", category: "media", description: "Ask WhatsApp to re-upload cached media so it can be downloaded again.", parameters: [P("msg", "object", true, "Message key or id from the cache")] },
  { name: "get_media_type", category: "media", description: "Detect the media type of a cached message.", parameters: [P("msg", "object", true, "Message key or id from the cache")] },

  // ---- Presence and status -------------------------------------------------
  { name: "set_presence", category: "presence", description: "Set the account online status.", parameters: [P("state", "string", true, "\"available\" or \"unavailable\"")] },
  { name: "send_typing", category: "presence", description: "Show the typing indicator in a chat.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "send_recording", category: "presence", description: "Show the recording audio indicator in a chat.", parameters: [P("jid", "string", true, "Chat JID")] },
  { name: "post_status", category: "presence", description: "Post a status update (text or image).", parameters: [P("content", "object", true, "Status content, for example {text} or {image:{url}, caption}"), P("status_jid_list", "array", false, "JIDs that see the status")] },

  // ---- Connection and account ---------------------------------------------
  { name: "get_connection_status", category: "connection", description: "Check if the WhatsApp link is connected.", parameters: [] },
  { name: "request_pairing_code", category: "connection", description: "Ask for a pairing code for a phone number (not linked links only).", parameters: [P("phone", "string", true, "Phone number with country code")] },
  { name: "logout", category: "connection", description: "Log out the linked device from WhatsApp. The phone must pair again.", parameters: [] },
  { name: "get_account_info", category: "connection", description: "Get the linked account info.", parameters: [] },

  // ---- Labels and catalog (business accounts) ------------------------------
  { name: "get_labels", category: "business", description: "List the business labels of the account.", parameters: [] },
  { name: "add_label", category: "business", description: "Add a label to a chat.", parameters: [P("jid", "string", true, "Chat JID"), P("label", "string", true, "Label name or id")] },
  { name: "get_catalog", category: "business", description: "Get the product catalog of a business account.", parameters: [] },
  { name: "send_catalog", category: "business", description: "Send the product catalog to a chat.", parameters: [P("jid", "string", true, "Chat JID")] }
];

const TOOL_NAMES = new Set(TOOL_SPECS.map((t) => t.name));

// Tools the auto-reply agent may call when the user leaves allowedTools empty.
const DEFAULT_AUTO_TOOLS = [
  "send_text",
  "reply_message",
  "send_reaction",
  "get_messages",
  "get_chat_list",
  "get_group_metadata",
  "check_number",
  "get_connection_status"
];

function str(v) {
  return v === undefined || v === null ? "" : String(v);
}

function need(args, key) {
  const value = args[key];
  if (value === undefined || value === null || value === "") throw new Error(`${key} is required`);
  return value;
}

function jidOf(value) {
  const raw = str(value).trim();
  if (!raw) throw new Error("jid is required");
  if (raw.includes("@")) return raw;
  const digits = raw.replace(/\D/g, "");
  if (!digits) throw new Error(`'${raw}' is not a phone number or JID`);
  return `${digits}@s.whatsapp.net`;
}

function listOf(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value.trim()) return value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  return [];
}

function mediaValue(args) {
  const raw = args.url || args.media || args.data || args.buffer || "";
  const text = str(raw).trim();
  if (!text) throw new Error("url or a data URL is required");
  if (text.startsWith("data:")) {
    const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(text);
    if (!match) throw new Error("data URL is not valid");
    return match[2] ? Buffer.from(match[3], "base64") : Buffer.from(decodeURIComponent(match[3]));
  }
  return { url: text };
}

// A message key from {id, remoteJid, fromMe, participant}, a JSON string or a plain id.
function keyOf(args, jid) {
  const raw = args.msg_key || args.key || args.quoted_msg || args.msg;
  if (!raw) throw new Error("msg_key is required");
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.startsWith("{")) {
      try {
        return keyOf({ msg_key: JSON.parse(trimmed) }, jid);
      } catch {
        /* fall through to id */
      }
    }
    // Cache-only tools (forward, media) look a message up by id alone.
    return { id: trimmed, remoteJid: jid ? jidOf(jid) : "", fromMe: false };
  }
  const key = {
    id: str(raw.id || raw.msg_id || raw.messageId),
    remoteJid: raw.remoteJid || raw.jid ? jidOf(raw.remoteJid || raw.jid) : jid ? jidOf(jid) : "",
    fromMe: Boolean(raw.fromMe)
  };
  if (raw.participant) key.participant = str(raw.participant);
  if (!key.id) throw new Error("msg_key needs an id");
  if (!key.remoteJid) throw new Error("msg_key needs remoteJid, or pass jid");
  return key;
}

function unsupported(name, message) {
  return { supported: false, tool: name, message: message || "This account or Baileys version does not offer this action." };
}

function messageText(msg) {
  if (!msg || !msg.message) return "";
  const m = msg.message;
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

function summarize(msg) {
  return {
    id: msg.key?.id || null,
    jid: msg.key?.remoteJid || null,
    fromMe: Boolean(msg.key?.fromMe),
    participant: msg.key?.participant || null,
    sender: msg.pushName || null,
    timestamp: msg.messageTimestamp ? Number(msg.messageTimestamp) : null,
    text: truncate(messageText(msg), 2000),
    key: msg.key || null
  };
}

function buildHandlers(ctx) {
  const { sock, link, inst, manager, repo, logger } = ctx;

  const live = () => {
    if (!sock || !sock.user) throw new Error("The WhatsApp link is not connected. Connect it from the Connectors page.");
    return sock;
  };
  const remember = (sent, jid) => {
    if (sent && sent.key && inst && inst.messageCache) {
      inst.messageCache.set(sent.key.id, sent);
      if (inst.chatCache && jid) {
        const chat = inst.chatCache.get(jid) || { jid, isGroup: jid.endsWith("@g.us"), name: jid };
        chat.lastAt = new Date().toISOString();
        chat.preview = truncate(messageText(sent), 120);
        inst.chatCache.set(jid, chat);
      }
    }
    return sent;
  };
  const send = async (jid, content, options) => {
    const s = await live().sendMessage(jid, content, options);
    return remember(s, jid);
  };
  const cached = (args, jid) => {
    const key = keyOf(args, jid);
    const msg = inst && inst.messageCache ? inst.messageCache.get(key.id) : null;
    if (!msg) throw new Error("Message is not in the cache. Use get_messages or fetch_history first.");
    return msg;
  };
  const handle = (args, jid) => (typeof jid === "string" ? jidOf(jid) : jid);
  const lastMessages = (jid) => {
    const out = [];
    if (inst && inst.messageCache) {
      for (const msg of inst.messageCache.values()) {
        if (msg.key && msg.key.remoteJid === jid) out.push({ key: msg.key, messageTimestamp: msg.messageTimestamp || Math.floor(Date.now() / 1000) });
      }
    }
    return out.slice(-5);
  };

  return {
    // ---- messaging ---------------------------------------------------------
    send_text: async (args) => {
      const sent = await send(jidOf(args.jid), { text: str(need(args, "text")) });
      return { sent: true, id: sent?.key?.id || null, jid: jidOf(args.jid) };
    },
    send_image: async (args) => {
      const sent = await send(jidOf(args.jid), { image: mediaValue(args), caption: str(args.caption) || undefined });
      return { sent: true, id: sent?.key?.id || null };
    },
    send_video: async (args) => {
      const sent = await send(jidOf(args.jid), { video: mediaValue(args), caption: str(args.caption) || undefined });
      return { sent: true, id: sent?.key?.id || null };
    },
    send_audio: async (args) => {
      const ptt = args.ptt === true || args.ptt === "true";
      const sent = await send(jidOf(args.jid), { audio: mediaValue(args), ptt, mimetype: "audio/mp4" });
      return { sent: true, id: sent?.key?.id || null, ptt };
    },
    send_document: async (args) => {
      const sent = await send(jidOf(args.jid), {
        document: mediaValue(args),
        fileName: str(args.filename) || "file",
        caption: str(args.caption) || undefined
      });
      return { sent: true, id: sent?.key?.id || null };
    },
    send_sticker: async (args) => {
      const sent = await send(jidOf(args.jid), { sticker: mediaValue(args) });
      return { sent: true, id: sent?.key?.id || null };
    },
    send_location: async (args) => {
      const lat = Number(need(args, "lat"));
      const lng = Number(need(args, "lng"));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error("lat and lng must be numbers");
      const sent = await send(jidOf(args.jid), {
        location: { degreesLatitude: lat, degreesLongitude: lng, name: str(args.name) || undefined, address: str(args.address) || undefined }
      });
      return { sent: true, id: sent?.key?.id || null };
    },
    send_contact: async (args) => {
      const vcard = str(need(args, "vcard"));
      const sent = await send(jidOf(args.jid), {
        contacts: { displayName: str(args.name) || "Contact", contacts: [{ vcard }] }
      });
      return { sent: true, id: sent?.key?.id || null };
    },
    send_poll: async (args) => {
      const options = listOf(args.options);
      if (options.length < 2) throw new Error("options needs at least two answers");
      const sent = await send(jidOf(args.jid), {
        poll: { name: str(need(args, "question")), values: options.map(String), selectableCount: 1 }
      });
      return { sent: true, id: sent?.key?.id || null };
    },
    send_reaction: async (args) => {
      const jid = jidOf(args.jid);
      const key = keyOf(args, jid);
      const emoji = str(args.emoji);
      const sent = await send(jid, { react: { text: emoji || "", key } });
      return { sent: true, id: sent?.key?.id || null, emoji };
    },
    reply_message: async (args) => {
      const jid = jidOf(args.jid);
      const quoted = cached({ quoted_msg: need(args, "quoted_msg") }, jid);
      const sent = await send(jid, { text: str(need(args, "text")) }, { quoted });
      return { sent: true, id: sent?.key?.id || null };
    },
    edit_message: async (args) => {
      const jid = jidOf(args.jid);
      const key = keyOf(args, jid);
      await send(jid, { text: str(need(args, "new_text")), edit: key });
      return { edited: true, id: key.id };
    },
    delete_message: async (args) => {
      const jid = jidOf(args.jid);
      const key = keyOf(args, jid);
      await send(jid, { delete: key });
      return { deleted: true, id: key.id };
    },
    forward_message: async (args) => {
      const jid = jidOf(args.jid);
      const msg = cached({ msg: need(args, "msg") }, null);
      const sent = await send(jid, { forward: msg }, {});
      return { sent: true, id: sent?.key?.id || null };
    },
    send_scheduled: async (args) => {
      const jid = jidOf(args.jid);
      const text = str(need(args, "content"));
      const at = Number(need(args, "timestamp"));
      const when = at > 1e12 ? at : at * 1000;
      const delay = when - Date.now();
      if (!Number.isFinite(delay) || delay < 0) throw new Error("timestamp must be in the future (unix seconds)");
      if (delay > 7 * 24 * 3600 * 1000) throw new Error("timestamp must be within 7 days");
      const timer = setTimeout(() => {
        send(jid, { text }).catch((err) => logger && logger.warn({ err: err.message }, "whatsapp scheduled send failed"));
        if (inst && inst.timers) inst.timers.delete(timer);
      }, delay);
      if (inst && inst.timers) inst.timers.add(timer);
      return { scheduled: true, jid, at: new Date(when).toISOString() };
    },
    send_view_once: async (args) => {
      const jid = jidOf(args.jid);
      let content = args.content;
      if (typeof content === "string") content = { text: content };
      if (!content || typeof content !== "object") throw new Error("content must be a message object or text");
      if (content.image) content = { image: mediaValue(content), caption: content.caption };
      else if (content.text) content = { text: str(content.text) };
      const sent = await send(jid, { ...content, viewOnce: true });
      return { sent: true, id: sent?.key?.id || null };
    },

    // ---- chat management ---------------------------------------------------
    archive_chat: async (args) => {
      const jid = jidOf(args.jid);
      await live().chatModify({ archive: true, lastMessages: lastMessages(jid) }, jid);
      return { archived: true, jid };
    },
    unarchive_chat: async (args) => {
      const jid = jidOf(args.jid);
      await live().chatModify({ archive: false, lastMessages: lastMessages(jid) }, jid);
      return { archived: false, jid };
    },
    mute_chat: async (args) => {
      const jid = jidOf(args.jid);
      const hours = args.duration === undefined || args.duration === null || args.duration === "" ? 8 : Number(args.duration);
      if (!Number.isFinite(hours) || hours < 0) throw new Error("duration must be hours (0 = forever)");
      await live().chatModify({ mute: hours === 0 ? 0 : Math.round(hours * 3600 * 1000) }, jid);
      return { muted: true, jid, hours };
    },
    unmute_chat: async (args) => {
      const jid = jidOf(args.jid);
      await live().chatModify({ mute: null }, jid);
      return { muted: false, jid };
    },
    mark_read: async (args) => {
      const jid = jidOf(args.jid);
      const keys = args.msg_key ? [keyOf(args, jid)] : [];
      if (keys.length === 0 && inst && inst.messageCache) {
        for (const msg of inst.messageCache.values()) {
          if (msg.key && msg.key.remoteJid === jid && !msg.key.fromMe) keys.push(msg.key);
        }
      }
      if (keys.length === 0) return { marked: 0, jid };
      await live().readMessages(keys);
      return { marked: keys.length, jid };
    },
    mark_unread: async (args) => {
      const jid = jidOf(args.jid);
      await live().chatModify({ markRead: false, lastMessages: lastMessages(jid) }, jid);
      return { unread: true, jid };
    },
    pin_chat: async (args) => {
      const jid = jidOf(args.jid);
      const pin = args.pin === undefined ? true : Boolean(args.pin);
      await live().chatModify({ pin }, jid);
      return { pinned: pin, jid };
    },
    star_message: async (args) => {
      const jid = jidOf(args.jid);
      const key = keyOf(args, jid);
      if (typeof live().star !== "function") return unsupported("star_message");
      const star = args.star === undefined ? true : Boolean(args.star);
      await live().star(jid, [{ id: key.id, fromMe: Boolean(key.fromMe) }], star);
      return { starred: star, id: key.id };
    },
    clear_chat: async (args) => {
      const jid = jidOf(args.jid);
      const messages = [];
      if (inst && inst.messageCache) {
        for (const msg of inst.messageCache.values()) {
          if (msg.key && msg.key.remoteJid === jid) messages.push({ key: msg.key, messageTimestamp: msg.messageTimestamp || Math.floor(Date.now() / 1000) });
        }
      }
      await live().chatModify({ clear: { messages } }, jid);
      return { cleared: true, jid, messages: messages.length };
    },
    delete_chat: async (args) => {
      const jid = jidOf(args.jid);
      await live().chatModify({ deleteChat: true, lastMessages: [] }, jid);
      return { deleted: true, jid };
    },

    // ---- message query and history -----------------------------------------
    get_chat_list: async () => {
      const chats = inst && inst.chatCache ? [...inst.chatCache.values()] : [];
      let stored = [];
      try {
        stored = repo ? await repo.listAgentChats(link.id) : [];
      } catch {
        stored = [];
      }
      return {
        chats: chats
          .map((c) => ({ jid: c.jid, name: c.name || null, isGroup: Boolean(c.isGroup), lastAt: c.lastAt || null, preview: c.preview || "" }))
          .sort((a, b) => String(b.lastAt || "").localeCompare(String(a.lastAt || ""))),
        agentChats: stored.map((c) => ({ jid: c.jid, name: c.name, isGroup: c.isGroup, lastMessageAt: c.lastMessageAt, preview: c.lastMessagePreview }))
      };
    },
    get_messages: async (args) => {
      const jid = jidOf(args.jid);
      const limit = Math.min(Math.max(Number(args.limit) || 30, 1), 200);
      const out = [];
      if (inst && inst.messageCache) {
        for (const msg of inst.messageCache.values()) {
          if (msg.key && msg.key.remoteJid === jid) out.push(summarize(msg));
        }
      }
      return { jid, count: Math.min(out.length, limit), messages: out.slice(-limit), note: out.length === 0 ? "The cache has no messages for this chat. Use fetch_history to ask WhatsApp for older messages." : undefined };
    },
    search_messages: async (args) => {
      const query = str(need(args, "query")).toLowerCase();
      const jid = args.jid ? jidOf(args.jid) : null;
      const out = [];
      if (inst && inst.messageCache) {
        for (const msg of inst.messageCache.values()) {
          if (jid && msg.key.remoteJid !== jid) continue;
          if (messageText(msg).toLowerCase().includes(query)) out.push(summarize(msg));
          if (out.length >= 50) break;
        }
      }
      return { query, count: out.length, messages: out };
    },
    get_message_by_id: async (args) => {
      const jid = jidOf(args.jid);
      const id = str(need(args, "msg_id"));
      const msg = inst && inst.messageCache ? inst.messageCache.get(id) : null;
      if (!msg || msg.key.remoteJid !== jid) throw new Error("Message not found in the cache.");
      return { message: summarize(msg) };
    },
    fetch_history: async (args) => {
      const jid = jidOf(args.jid);
      const count = Math.min(Math.max(Number(args.count) || 50, 1), 500);
      const s = live();
      if (typeof s.fetchMessageHistory !== "function") return unsupported("fetch_history");
      const newest = [...(inst.messageCache ? inst.messageCache.values() : [])].filter((m) => m.key.remoteJid === jid).pop();
      if (!newest) throw new Error("Send or receive one message in this chat first; WhatsApp anchors history on a message.");
      await s.fetchMessageHistory(count, newest.key, newest.messageTimestamp || Math.floor(Date.now() / 1000));
      return { requested: count, jid, note: "WhatsApp sends older messages asynchronously. They join the cache when they arrive." };
    },
    export_chat: async (args) => {
      const jid = jidOf(args.jid);
      const withMedia = Boolean(args.with_media);
      const messages = [];
      if (inst && inst.messageCache) {
        for (const msg of inst.messageCache.values()) {
          if (msg.key && msg.key.remoteJid === jid) {
            const row = summarize(msg);
            if (!withMedia) delete row.key;
            messages.push(row);
          }
        }
      }
      return { jid, count: messages.length, json: truncate(JSON.stringify(messages), 50000) };
    },

    // ---- contacts ----------------------------------------------------------
    check_number: async (args) => {
      const digits = str(need(args, "phone")).replace(/\D/g, "");
      if (digits.length < 8) throw new Error("phone must include the country code");
      const res = await live().onWhatsApp(`${digits}@s.whatsapp.net`);
      const hit = Array.isArray(res) ? res[0] : null;
      return { phone: digits, exists: Boolean(hit && hit.exists), jid: hit?.jid || null };
    },
    get_profile: async (args) => {
      const jid = jidOf(args.jid);
      let status = null;
      let setAt = null;
      try {
        const res = await live().fetchStatus(jid);
        const hit = Array.isArray(res) ? res[0] : res;
        status = (hit && (hit.status || hit.statusText)) || null;
        setAt = (hit && (hit.setAt || hit.set_at)) || null;
      } catch {
        /* hidden status */
      }
      const chat = inst && inst.chatCache ? inst.chatCache.get(jid) : null;
      return { jid, name: chat?.name || null, status, statusSetAt: setAt };
    },
    get_profile_picture: async (args) => {
      const jid = jidOf(args.jid);
      let url = null;
      try {
        url = await live().profilePictureUrl(jid, "image");
      } catch {
        url = null;
      }
      return { jid, url: url || null };
    },
    block_contact: async (args) => {
      const jid = jidOf(args.jid);
      await live().updateBlockStatus(jid, "block");
      return { blocked: true, jid };
    },
    unblock_contact: async (args) => {
      const jid = jidOf(args.jid);
      await live().updateBlockStatus(jid, "unblock");
      return { blocked: false, jid };
    },
    find_contact_by_name: async (args) => {
      const name = str(need(args, "name")).toLowerCase();
      const out = [];
      if (inst && inst.chatCache) {
        for (const chat of inst.chatCache.values()) {
          if (str(chat.name).toLowerCase().includes(name) || chat.jid.includes(name)) {
            out.push({ jid: chat.jid, name: chat.name || null, isGroup: Boolean(chat.isGroup) });
          }
        }
      }
      return { name, count: out.length, contacts: out.slice(0, 50) };
    },

    // ---- groups ------------------------------------------------------------
    create_group: async (args) => {
      const participants = listOf(need(args, "participants")).map(jidOf);
      if (participants.length === 0) throw new Error("participants needs at least one member");
      const group = await live().groupCreate(str(need(args, "subject")), participants);
      return { created: true, jid: group?.id || null, subject: args.subject };
    },
    get_group_metadata: async (args) => {
      const jid = jidOf(args.jid);
      const meta = await live().groupMetadata(jid);
      return {
        jid: meta.id,
        subject: meta.subject,
        description: meta.desc || null,
        owner: meta.owner || null,
        announce: Boolean(meta.announce),
        locked: Boolean(meta.restrict),
        size: (meta.participants || []).length,
        participants: (meta.participants || []).map((m) => ({ jid: m.id, admin: m.admin || null, name: m.name || null }))
      };
    },
    add_participants: async (args) => groupUpdate(args, "add"),
    remove_participants: async (args) => groupUpdate(args, "remove"),
    promote_participant: async (args) => groupUpdate(args, "promote"),
    demote_participant: async (args) => groupUpdate(args, "demote"),
    leave_group: async (args) => {
      const jid = jidOf(args.jid);
      await live().groupLeave(jid);
      return { left: true, jid };
    },
    update_group_subject: async (args) => {
      const jid = jidOf(args.jid);
      await live().groupUpdateSubject(jid, str(need(args, "new_name")));
      return { updated: true, jid, subject: args.new_name };
    },
    update_group_description: async (args) => {
      const jid = jidOf(args.jid);
      await live().groupUpdateDescription(jid, str(need(args, "desc")));
      return { updated: true, jid };
    },
    get_group_invite_code: async (args) => {
      const jid = jidOf(args.jid);
      const code = await live().groupInviteCode(jid);
      return { jid, code, link: `https://chat.whatsapp.com/${code}` };
    },
    revoke_group_invite: async (args) => {
      const jid = jidOf(args.jid);
      const code = await live().groupRevokeInvite(jid);
      return { jid, code, link: `https://chat.whatsapp.com/${code}` };
    },
    join_group: async (args) => {
      const raw = str(need(args, "invite_code"));
      const code = raw.replace(/^https?:\/\/chat\.whatsapp\.com\//i, "").split("?")[0].trim();
      const jid = await live().groupAcceptInvite(code);
      return { joined: true, code, jid: jid || null };
    },
    set_group_announcement: async (args) => {
      const jid = jidOf(args.jid);
      const on = args.on === true || args.on === "true";
      await live().groupSettingUpdate(jid, on ? "announcement" : "not_announcement");
      return { jid, announcement: on };
    },
    set_group_locked: async (args) => {
      const jid = jidOf(args.jid);
      const on = args.on === true || args.on === "true";
      await live().groupSettingUpdate(jid, on ? "locked" : "unlocked");
      return { jid, locked: on };
    },
    set_member_add_mode: async (args) => {
      const jid = jidOf(args.jid);
      const mode = str(need(args, "mode")).toLowerCase();
      if (!["admin", "all"].includes(mode)) throw new Error('mode must be "admin" or "all"');
      const s = live();
      if (typeof s.groupMemberAddMode !== "function") return unsupported("set_member_add_mode");
      await s.groupMemberAddMode(jid, mode === "all" ? "all_member_add" : "admin_add");
      return { jid, mode };
    },
    get_pending_join_requests: async (args) => {
      const jid = jidOf(args.jid);
      const s = live();
      if (typeof s.groupRequestParticipantsList !== "function") return unsupported("get_pending_join_requests");
      const list = await s.groupRequestParticipantsList(jid);
      return { jid, requests: list || [] };
    },
    approve_join_request: async (args) => {
      const jid = jidOf(args.jid);
      const participant = jidOf(need(args, "participant"));
      const s = live();
      if (typeof s.groupRequestParticipantsUpdate !== "function") return unsupported("approve_join_request");
      const res = await s.groupRequestParticipantsUpdate(jid, [participant], "approve");
      return { jid, participant, result: res || [] };
    },

    // ---- media -------------------------------------------------------------
    get_media_type: async (args) => {
      const msg = cached(args, null);
      const baileys = await loadBaileys();
      const type = typeof baileys.getContentType === "function" ? baileys.getContentType(msg.message) : Object.keys(msg.message || {})[0] || null;
      return { id: msg.key.id, type, caption: messageText(msg) || null };
    },
    download_media: async (args) => {
      const msg = cached(args, null);
      const baileys = await loadBaileys();
      if (typeof baileys.downloadMediaMessage !== "function") return unsupported("download_media");
      const buffer = await baileys.downloadMediaMessage(msg, "buffer", {}, { logger, reuploadRequest: live().updateMediaMessage });
      const type = typeof baileys.getContentType === "function" ? baileys.getContentType(msg.message) : "application/octet-stream";
      const inner = msg.message?.imageMessage || msg.message?.videoMessage || msg.message?.audioMessage || msg.message?.documentMessage || msg.message?.stickerMessage || {};
      const mimetype = inner.mimetype || "application/octet-stream";
      const base = {
        id: msg.key.id,
        type,
        mimetype,
        fileName: inner.fileName || null,
        size: buffer.length
      };
      if (buffer.length > 2 * 1024 * 1024) {
        return { ...base, note: "File is larger than 2 MB, so the data is not inlined." };
      }
      return { ...base, dataUrl: `data:${mimetype};base64,${buffer.toString("base64")}` };
    },
    update_media_message: async (args) => {
      const msg = cached(args, null);
      const s = live();
      if (typeof s.updateMediaMessage !== "function") return unsupported("update_media_message");
      await s.updateMediaMessage(msg);
      return { updated: true, id: msg.key.id };
    },

    // ---- presence and status -----------------------------------------------
    set_presence: async (args) => {
      const state = str(need(args, "state")).toLowerCase();
      if (!["available", "unavailable"].includes(state)) throw new Error('state must be "available" or "unavailable"');
      await live().sendPresenceUpdate(state);
      return { presence: state };
    },
    send_typing: async (args) => {
      const jid = jidOf(args.jid);
      await live().sendPresenceUpdate("composing", jid);
      return { typing: true, jid };
    },
    send_recording: async (args) => {
      const jid = jidOf(args.jid);
      await live().sendPresenceUpdate("recording", jid);
      return { recording: true, jid };
    },
    post_status: async (args) => {
      let content = args.content;
      if (typeof content === "string") content = { text: content };
      if (!content || typeof content !== "object") throw new Error("content must be a message object or text");
      if (content.image) content = { image: mediaValue(content), caption: content.caption };
      const list = listOf(args.status_jid_list).map(jidOf);
      const options = list.length > 0 ? { statusJidList: list, broadcast: true } : { broadcast: true };
      const sent = await live().sendMessage("status@broadcast", content, options);
      return { posted: true, id: sent?.key?.id || null };
    },

    // ---- connection and account --------------------------------------------
    get_connection_status: async () => ({
      linkId: link.id,
      status: link.status,
      connected: Boolean(sock && sock.user && manager.socketStatus(inst) === "open"),
      active: manager.isActive(link.id),
      phoneNumber: link.phoneNumber || null,
      jid: (sock && sock.user && sock.user.id) || link.jid || null
    }),
    request_pairing_code: async (args) => {
      if (link.status === "linked") throw new Error("This link is already paired.");
      const code = await manager.requestPairingCode(link, str(need(args, "phone")).replace(/\D/g, ""));
      return { pairingCode: code };
    },
    logout: async () => {
      if (typeof live().logout !== "function") return unsupported("logout");
      await live().logout();
      return { loggedOut: true, linkId: link.id };
    },
    get_account_info: async () => {
      const user = live().user || {};
      return {
        jid: user.id || null,
        name: user.name || sock.authState?.creds?.me?.name || null,
        phoneNumber: link.phoneNumber || null,
        platform: sock.authState?.creds?.platform || null,
        device: sock.authState?.creds?.device || null
      };
    },

    // ---- labels and catalog (business accounts) -----------------------------
    get_labels: async () => {
      const s = live();
      const fn = s.labelsGet || s.getLabels || s.fetchLabels;
      if (typeof fn !== "function") return unsupported("get_labels", "Labels need a WhatsApp Business account. This account does not list labels.");
      return { labels: await fn.call(s) };
    },
    add_label: async (args) => {
      const jid = jidOf(args.jid);
      const label = str(need(args, "label"));
      const s = live();
      const fn = s.addLabel || s.updateLabel;
      if (typeof fn !== "function") return unsupported("add_label", "Labels need a WhatsApp Business account. This account does not support labels.");
      await fn.call(s, jid, label);
      return { jid, label, added: true };
    },
    get_catalog: async () => {
      const s = live();
      const fn = s.getCatalog || s.fetchCatalog;
      if (typeof fn !== "function") return unsupported("get_catalog", "The product catalog needs a WhatsApp Business account.");
      return { catalog: await fn.call(s) };
    },
    send_catalog: async (args) => {
      const jid = jidOf(args.jid);
      const s = live();
      const fn = s.sendCatalog;
      if (typeof fn !== "function") return unsupported("send_catalog", "The product catalog needs a WhatsApp Business account.");
      const sent = await fn.call(s, jid);
      return { sent: true, jid, id: sent?.key?.id || null };
    }
  };

  async function groupUpdate(args, action) {
    const jid = jidOf(args.jid);
    const raw = action === "promote" || action === "demote" ? [need(args, "participant")] : listOf(need(args, "participants"));
    const participants = raw.map(jidOf);
    if (participants.length === 0) throw new Error("No participants given.");
    const res = await live().groupParticipantsUpdate(jid, participants, action);
    return { jid, action, participants, result: res || [] };
  }
}

// Run one tool for a link. Returns { tool, result } or throws.
async function runTool(context, name, args) {
  if (!TOOL_NAMES.has(name)) {
    const err = new Error(`Unknown WhatsApp tool '${name}'.`);
    err.statusCode = 404;
    err.code = "TOOL_NOT_FOUND";
    throw err;
  }
  const handlers = buildHandlers(context);
  const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const result = await handlers[name](input);
  return { tool: name, result };
}

function listTools() {
  return TOOL_SPECS;
}

module.exports = { TOOL_SPECS, TOOL_NAMES, DEFAULT_AUTO_TOOLS, runTool, listTools };
