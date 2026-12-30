// Gmail agent toolset. Every tool maps to one Gmail API v1 request for the
// connected Google account.
//
// TOOL_SPECS is the catalogue the agent (and the API) sees. HANDLERS runs a
// tool with the authenticated account's API client.

const { truncate } = require("../validate");

const P = (name, type, required, description) => ({ name, type, required, description });

const TOOL_SPECS = [
  // ---- Account and profile -------------------------------------------------
  {
    name: "get_account_info",
    category: "account",
    description: "Get the connected Gmail account and status (no API call).",
    parameters: []
  },
  {
    name: "get_profile",
    category: "account",
    description: "Get the Gmail profile: email address, total messages, total threads and current history id.",
    parameters: []
  },

  // ---- Labels --------------------------------------------------------------
  {
    name: "list_labels",
    category: "labels",
    description: "List all Gmail labels (system and custom) with message and thread counts.",
    parameters: []
  },
  {
    name: "create_label",
    category: "labels",
    description: "Create a new custom Gmail label.",
    parameters: [
      P("name", "string", true, "Label name"),
      P("message_list_visibility", "string", false, '"show" (default) or "hide"'),
      P("label_list_visibility", "string", false, '"labelShow" (default), "labelShowIfUnread" or "labelHide"'),
      P("background_color", "string", false, "Hex background color, e.g. #4a86e8"),
      P("text_color", "string", false, "Hex text color, e.g. #ffffff")
    ]
  },
  {
    name: "update_label",
    category: "labels",
    description: "Update a custom label's name, visibility or colors. Only the given fields change.",
    parameters: [
      P("label_id", "string", true, "Label id (from list_labels)"),
      P("name", "string", false, "New label name"),
      P("message_list_visibility", "string", false, '"show" or "hide"'),
      P("label_list_visibility", "string", false, '"labelShow", "labelShowIfUnread" or "labelHide"'),
      P("background_color", "string", false, "Hex background color"),
      P("text_color", "string", false, "Hex text color")
    ]
  },
  {
    name: "delete_label",
    category: "labels",
    description: "Delete a custom label. Messages stay in the mailbox. This cannot be undone.",
    parameters: [P("label_id", "string", true, "Label id (from list_labels)")]
  },

  // ---- Messages ------------------------------------------------------------
  {
    name: "list_messages",
    category: "messages",
    description: "List messages in the mailbox, newest first, with sender, recipients, subject and date.",
    parameters: [
      P("query", "string", false, "Gmail search query, e.g. \"from:alice is:unread\" or \"has:attachment\""),
      P("label_ids", "array", false, "Label ids or names to filter by, e.g. [\"INBOX\"] or [\"Work\"]"),
      P("max_results", "number", false, "How many messages (default 10, max 50)"),
      P("page_token", "string", false, "Page token from a previous call"),
      P("include_spam_trash", "boolean", false, "Also search Spam and Trash")
    ]
  },
  {
    name: "search_messages",
    category: "messages",
    description: "Search messages with a Gmail query, newest first, with sender, recipients, subject and date.",
    parameters: [
      P("query", "string", true, "Gmail search query, e.g. \"from:bob invoice\" or \"after:2026/01/01\""),
      P("max_results", "number", false, "How many messages (default 10, max 50)"),
      P("page_token", "string", false, "Page token from a previous call"),
      P("include_spam_trash", "boolean", false, "Also search Spam and Trash")
    ]
  },
  {
    name: "get_message",
    category: "messages",
    description: "Get one message with headers, text/html body, labels and the attachment list.",
    parameters: [
      P("message_id", "string", true, "Gmail message id (from list_messages)"),
      P("format", "string", false, '"full" (default), "metadata" or "minimal"')
    ]
  },
  {
    name: "send_message",
    category: "messages",
    description: "Send a new email. Supports text or HTML body and attachments from public URLs or data URLs.",
    parameters: [
      P("to", "array", false, "Recipient email addresses (an array of emails, or one string with commas)"),
      P("cc", "array", false, "Cc email addresses"),
      P("bcc", "array", false, "Bcc email addresses"),
      P("subject", "string", false, "Email subject"),
      P("body", "string", false, "Plain text body"),
      P("html", "string", false, "HTML body (used instead of body when set)"),
      P("attachments", "array", false, "Attachments: public http(s) URLs or data URLs"),
      P("thread_id", "string", false, "Thread id to add the message to")
    ]
  },
  {
    name: "reply_message",
    category: "messages",
    description: "Reply to an existing message in the same thread. Sets the subject, In-Reply-To and References headers.",
    parameters: [
      P("message_id", "string", true, "Id of the message to reply to"),
      P("body", "string", false, "Plain text reply body"),
      P("html", "string", false, "HTML reply body"),
      P("reply_all", "boolean", false, "Reply to all original recipients (default false)"),
      P("attachments", "array", false, "Attachments: public http(s) URLs or data URLs")
    ]
  },
  {
    name: "modify_message",
    category: "messages",
    description: "Add or remove labels on a message. Use label ids from list_labels, e.g. UNREAD, STARRED, INBOX, TRASH, SPAM.",
    parameters: [
      P("message_id", "string", true, "Gmail message id"),
      P("add_label_ids", "array", false, "Label ids or names to add"),
      P("remove_label_ids", "array", false, "Label ids or names to remove")
    ]
  },
  {
    name: "trash_message",
    category: "messages",
    description: "Move a message to Trash. It can be restored with untrash_message.",
    parameters: [P("message_id", "string", true, "Gmail message id")]
  },
  {
    name: "untrash_message",
    category: "messages",
    description: "Move a message out of Trash.",
    parameters: [P("message_id", "string", true, "Gmail message id")]
  },
  {
    name: "delete_message",
    category: "messages",
    description: "Delete a message permanently. This cannot be undone. Use trash_message to keep a copy.",
    parameters: [P("message_id", "string", true, "Gmail message id")]
  },

  // ---- Threads -------------------------------------------------------------
  {
    name: "get_thread",
    category: "threads",
    description: "Get a whole email thread with all its messages.",
    parameters: [P("thread_id", "string", true, "Gmail thread id (from list_messages or get_message)")]
  },
  {
    name: "modify_thread",
    category: "threads",
    description: "Add or remove labels on all messages in a thread.",
    parameters: [
      P("thread_id", "string", true, "Gmail thread id"),
      P("add_label_ids", "array", false, "Label ids or names to add"),
      P("remove_label_ids", "array", false, "Label ids or names to remove")
    ]
  },
  {
    name: "trash_thread",
    category: "threads",
    description: "Move all messages in a thread to Trash.",
    parameters: [P("thread_id", "string", true, "Gmail thread id")]
  },
  {
    name: "untrash_thread",
    category: "threads",
    description: "Move all messages in a thread out of Trash.",
    parameters: [P("thread_id", "string", true, "Gmail thread id")]
  },
  {
    name: "delete_thread",
    category: "threads",
    description: "Delete a thread permanently. This cannot be undone.",
    parameters: [P("thread_id", "string", true, "Gmail thread id")]
  },

  // ---- Drafts --------------------------------------------------------------
  {
    name: "list_drafts",
    category: "drafts",
    description: "List saved drafts with their subject, recipients and date.",
    parameters: [
      P("max_results", "number", false, "How many drafts (default 10, max 50)"),
      P("page_token", "string", false, "Page token from a previous call")
    ]
  },
  {
    name: "get_draft",
    category: "drafts",
    description: "Get one saved draft with headers, body and attachment list.",
    parameters: [P("draft_id", "string", true, "Gmail draft id (from list_drafts)")]
  },
  {
    name: "create_draft",
    category: "drafts",
    description: "Save a new email as a draft. Supports text or HTML body and attachments.",
    parameters: [
      P("to", "string", false, "Recipient email address (or comma separated)"),
      P("cc", "string", false, "Cc email addresses"),
      P("bcc", "string", false, "Bcc email addresses"),
      P("subject", "string", false, "Email subject"),
      P("body", "string", false, "Plain text body"),
      P("html", "string", false, "HTML body"),
      P("attachments", "array", false, "Attachments: public http(s) URLs or data URLs"),
      P("thread_id", "string", false, "Thread id to add the draft to")
    ]
  },
  {
    name: "update_draft",
    category: "drafts",
    description: "Update a saved draft. Only the given fields change; old attachments stay unless new ones are given.",
    parameters: [
      P("draft_id", "string", true, "Gmail draft id"),
      P("to", "string", false, "Recipient email address (or comma separated)"),
      P("cc", "string", false, "Cc email addresses"),
      P("bcc", "string", false, "Bcc email addresses"),
      P("subject", "string", false, "Email subject"),
      P("body", "string", false, "Plain text body"),
      P("html", "string", false, "HTML body"),
      P("attachments", "array", false, "New attachments: public http(s) URLs or data URLs")
    ]
  },
  {
    name: "send_draft",
    category: "drafts",
    description: "Send a saved draft.",
    parameters: [P("draft_id", "string", true, "Gmail draft id")]
  },
  {
    name: "delete_draft",
    category: "drafts",
    description: "Delete a saved draft. This cannot be undone.",
    parameters: [P("draft_id", "string", true, "Gmail draft id")]
  }
];

const TOOL_NAMES = new Set(TOOL_SPECS.map((t) => t.name));

const MIME_BY_EXT = {
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".zip": "application/zip",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg"
};

function str(v) {
  return v === undefined || v === null ? "" : String(v);
}

function need(args, key) {
  const value = args[key];
  if (value === undefined || value === null || value === "") throw new Error(`${key} is required`);
  return value;
}

function listOf(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === "string" && value.trim()) {
    return value
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function boolOf(value) {
  return value === true || value === "true" || value === 1 || value === "1";
}

function clampLimit(value, fallback = 10, max = 50) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

function guessMime(url, fallback) {
  const clean = String(url).split("?")[0].split("#")[0].toLowerCase();
  const dot = clean.lastIndexOf(".");
  if (dot >= 0) {
    const mime = MIME_BY_EXT[clean.slice(dot)];
    if (mime) return mime;
  }
  return fallback;
}

function filenameFromUrl(url, fallback) {
  try {
    const path = new URL(String(url).split(",")[0]).pathname;
    const name = path.split("/").filter(Boolean).pop();
    if (name) return decodeURIComponent(name);
  } catch {
    /* ignore */
  }
  return fallback;
}

async function readAttachment(item, index, maxBytes) {
  const entry = typeof item === "string" ? { url: item } : item && typeof item === "object" ? item : null;
  if (!entry) throw new Error("Each attachment must be a URL string or an object with a url.");
  const url = str(entry.url || entry.path).trim();
  if (!url) throw new Error("Each attachment needs a url (http(s) or data URL).");
  let buffer;
  let mimeType = str(entry.mime_type || entry.mimeType).trim();
  let filename = str(entry.filename || entry.name).trim();
  if (url.startsWith("data:")) {
    const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
    if (!match) throw new Error("The attachment data URL is not valid.");
    buffer = match[2] ? Buffer.from(match[3], "base64") : Buffer.from(decodeURIComponent(match[3]));
    mimeType = mimeType || match[1] || "application/octet-stream";
    filename = filename || `attachment-${index + 1}`;
  } else {
    if (!/^https?:\/\//i.test(url)) throw new Error("Attachment url must start with http://, https:// or data:");
    let res;
    try {
      res = await fetch(url, {
        headers: { Accept: "*/*", "User-Agent": "VymeAgent/1.0" },
        redirect: "follow",
        signal: AbortSignal.timeout(60000)
      });
    } catch (err) {
      throw new Error(`Could not download attachment ${index + 1}: ${err.message}`);
    }
    if (!res.ok) throw new Error(`Could not download attachment ${index + 1} (HTTP ${res.status}).`);
    const declared = Number(res.headers.get("content-length") || 0);
    if (declared > maxBytes) throw new Error(`Attachment ${index + 1} is too large (max ${Math.floor(maxBytes / (1024 * 1024))} MB).`);
    buffer = Buffer.from(await res.arrayBuffer());
    const contentType = (res.headers.get("content-type") || "").split(";")[0].trim();
    mimeType = mimeType || (contentType && contentType !== "application/octet-stream" ? contentType : guessMime(url, "application/octet-stream"));
    filename = filename || filenameFromUrl(url, `attachment-${index + 1}`);
  }
  if (buffer.length === 0) throw new Error(`Attachment ${index + 1} is empty.`);
  if (buffer.length > maxBytes) throw new Error(`Attachment ${index + 1} is too large (max ${Math.floor(maxBytes / (1024 * 1024))} MB).`);
  return { filename, mimeType, buffer };
}

function encodeHeader(value) {
  const text = String(value ?? "");
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  return `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function wrap76(base64) {
  return base64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

function buildRawEmail({ to, cc, bcc, subject, body, html, inReplyTo, references, attachments }) {
  if (to.length === 0) throw new Error("to is required (at least one recipient email address).");
  const headers = [];
  headers.push(`To: ${to.join(", ")}`);
  if (cc.length > 0) headers.push(`Cc: ${cc.join(", ")}`);
  if (bcc.length > 0) headers.push(`Bcc: ${bcc.join(", ")}`);
  headers.push(`Subject: ${encodeHeader(subject || "")}`);
  if (inReplyTo) headers.push(`In-Reply-To: ${inReplyTo}`);
  if (references) headers.push(`References: ${references}`);
  headers.push("MIME-Version: 1.0");

  const text = str(body);
  const htmlBody = str(html);
  if (!text && !htmlBody) throw new Error("body or html is required.");

  const boundary = `vyme-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const lines = [];

  if (attachments.length > 0) {
    lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
    lines.push("");
    lines.push(`--${boundary}`);
    if (text && htmlBody) {
      const altBoundary = `${boundary}-alt`;
      lines.push(`Content-Type: multipart/alternative; boundary="${altBoundary}"`);
      lines.push("");
      lines.push(`--${altBoundary}`);
      lines.push("Content-Type: text/plain; charset=UTF-8");
      lines.push("Content-Transfer-Encoding: base64");
      lines.push("");
      lines.push(wrap76(Buffer.from(text, "utf8").toString("base64")));
      lines.push(`--${altBoundary}`);
      lines.push("Content-Type: text/html; charset=UTF-8");
      lines.push("Content-Transfer-Encoding: base64");
      lines.push("");
      lines.push(wrap76(Buffer.from(htmlBody, "utf8").toString("base64")));
      lines.push(`--${altBoundary}--`);
    } else if (htmlBody) {
      lines.push("Content-Type: text/html; charset=UTF-8");
      lines.push("Content-Transfer-Encoding: base64");
      lines.push("");
      lines.push(wrap76(Buffer.from(htmlBody, "utf8").toString("base64")));
    } else {
      lines.push("Content-Type: text/plain; charset=UTF-8");
      lines.push("Content-Transfer-Encoding: base64");
      lines.push("");
      lines.push(wrap76(Buffer.from(text, "utf8").toString("base64")));
    }
    for (const att of attachments) {
      lines.push(`--${boundary}`);
      lines.push(`Content-Type: ${att.mimeType}; name="${encodeHeader(att.filename)}"`);
      lines.push("Content-Transfer-Encoding: base64");
      lines.push(`Content-Disposition: attachment; filename="${encodeHeader(att.filename)}"`);
      lines.push("");
      lines.push(wrap76(att.buffer.toString("base64")));
    }
    lines.push(`--${boundary}--`);
  } else if (text && htmlBody) {
    const altBoundary = `${boundary}-alt`;
    lines.push(`Content-Type: multipart/alternative; boundary="${altBoundary}"`);
    lines.push("");
    lines.push(`--${altBoundary}`);
    lines.push("Content-Type: text/plain; charset=UTF-8");
    lines.push("Content-Transfer-Encoding: base64");
    lines.push("");
    lines.push(wrap76(Buffer.from(text, "utf8").toString("base64")));
    lines.push(`--${altBoundary}`);
    lines.push("Content-Type: text/html; charset=UTF-8");
    lines.push("Content-Transfer-Encoding: base64");
    lines.push("");
    lines.push(wrap76(Buffer.from(htmlBody, "utf8").toString("base64")));
    lines.push(`--${altBoundary}--`);
  } else if (htmlBody) {
    lines.push("Content-Type: text/html; charset=UTF-8");
    lines.push("Content-Transfer-Encoding: base64");
    lines.push("");
    lines.push(wrap76(Buffer.from(htmlBody, "utf8").toString("base64")));
  } else {
    lines.push("Content-Type: text/plain; charset=UTF-8");
    lines.push("Content-Transfer-Encoding: base64");
    lines.push("");
    lines.push(wrap76(Buffer.from(text, "utf8").toString("base64")));
  }

  const raw = `${headers.join("\r\n")}\r\n${lines.join("\r\n")}\r\n`;
  return Buffer.from(raw, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function headerMap(payload) {
  const map = {};
  for (const header of payload?.headers || []) {
    const name = String(header.name || "").toLowerCase();
    if (name) map[name] = header.value || "";
  }
  return map;
}

function decodePart(data) {
  if (!data) return "";
  return Buffer.from(String(data).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function collectParts(payload, out) {
  if (!payload) return;
  const mime = String(payload.mimeType || "");
  if (payload.body?.data && (mime === "text/plain" || mime === "text/html")) {
    if (mime === "text/plain" && !out.text) out.text = decodePart(payload.body.data);
    if (mime === "text/html" && !out.html) out.html = decodePart(payload.body.data);
  }
  if (payload.filename && payload.body?.attachmentId) {
    out.attachments.push({
      filename: payload.filename,
      mimeType: mime || "application/octet-stream",
      size: payload.body.size ?? null,
      attachmentId: payload.body.attachmentId
    });
  }
  for (const part of payload.parts || []) collectParts(part, out);
}

function summarizeMessage(message, { includeBody = true } = {}) {
  if (!message) return null;
  const headers = headerMap(message.payload);
  const out = { text: "", html: "", attachments: [] };
  collectParts(message.payload, out);
  const summary = {
    id: message.id || null,
    threadId: message.threadId || null,
    labelIds: message.labelIds || [],
    snippet: message.snippet || "",
    sizeEstimate: message.sizeEstimate ?? null,
    internalDate: message.internalDate || null,
    headers: {
      from: headers.from || null,
      to: headers.to || null,
      cc: headers.cc || null,
      bcc: headers.bcc || null,
      subject: headers.subject || null,
      date: headers.date || null,
      messageId: headers["message-id"] || null,
      inReplyTo: headers["in-reply-to"] || null,
      references: headers.references || null
    },
    attachments: out.attachments
  };
  if (includeBody) {
    summary.body = truncate(out.text, 20000);
    if (out.html) summary.html = truncate(out.html, 20000);
  }
  return summary;
}

function summaryLabel(message) {
  const headers = headerMap(message?.payload);
  return {
    id: message.id || null,
    threadId: message.threadId || null,
    from: headers.from || null,
    to: headers.to || null,
    subject: headers.subject || null,
    date: headers.date || null,
    snippet: message.snippet || "",
    labelIds: message.labelIds || []
  };
}

function serializeLabel(label) {
  return {
    id: label.id,
    name: label.name,
    type: label.type || null,
    messageListVisibility: label.messageListVisibility || null,
    labelListVisibility: label.labelListVisibility || null,
    color: label.color || null,
    messagesTotal: label.messagesTotal ?? null,
    messagesUnread: label.messagesUnread ?? null,
    threadsTotal: label.threadsTotal ?? null,
    threadsUnread: label.threadsUnread ?? null
  };
}

async function resolveLabelIds(api, values) {
  const names = listOf(values);
  if (names.length === 0) return [];
  const labels = await api.get("/labels");
  const list = labels?.labels || [];
  return names.map((value) => {
    const byId = list.find((label) => label.id === value);
    if (byId) return byId.id;
    const byName = list.find((label) => String(label.name || "").toLowerCase() === value.toLowerCase());
    if (byName) return byName.id;
    return value; // let Gmail accept or reject it
  });
}

async function fetchMetadata(api, id) {
  return api.get(`/messages/${encodeURIComponent(id)}`, {
    format: "metadata",
    metadataHeaders: ["From", "To", "Subject", "Date"]
  });
}

async function hydrateSummaries(api, ids, max) {
  const out = [];
  for (const id of ids.slice(0, max)) {
    try {
      out.push(summaryLabel(await fetchMetadata(api, id)));
    } catch {
      out.push({ id, from: null, to: null, subject: null, date: null, snippet: "", labelIds: [] });
    }
  }
  return out;
}

function buildHandlers(api, account, config) {
  const maxAttachmentBytes = Number(config.gmail?.maxAttachmentBytes) || 20 * 1024 * 1024;
  const sendEnabled = config.gmail?.sendEnabled !== false;

  async function loadAttachments(items) {
    const list = Array.isArray(items) ? items : [];
    const out = [];
    let total = 0;
    for (let i = 0; i < list.length; i++) {
      const att = await readAttachment(list[i], i, maxAttachmentBytes);
      total += att.buffer.length;
      if (total > maxAttachmentBytes) {
        throw new Error(`Attachments are too large together (max ${Math.floor(maxAttachmentBytes / (1024 * 1024))} MB).`);
      }
      out.push(att);
    }
    return out;
  }

  function assertSendEnabled() {
    if (!sendEnabled) throw new Error("Gmail sending is turned off on the connector server.");
  }

  async function listMessages(args, queryOverride) {
    const query = queryOverride !== undefined ? queryOverride : str(args.query).trim();
    const max = clampLimit(args.max_results, 10, 50);
    const labelIds = args.label_ids !== undefined ? await resolveLabelIds(api, args.label_ids) : undefined;
    const listed = await api.get("/messages", {
      q: query || undefined,
      labelIds,
      maxResults: max,
      pageToken: str(args.page_token) || undefined,
      includeSpamTrash: boolOf(args.include_spam_trash) ? "true" : undefined
    });
    const ids = (listed?.messages || []).map((entry) => entry.id).filter(Boolean);
    const messages = await hydrateSummaries(api, ids, max);
    return {
      query: query || null,
      resultSizeEstimate: listed?.resultSizeEstimate ?? messages.length,
      nextPageToken: listed?.nextPageToken || null,
      messages
    };
  }

  function parseDraft(draft) {
    const message = draft?.message || null;
    const summary = message ? summarizeMessage(message) : null;
    return {
      draftId: draft?.id || null,
      message: summary
    };
  }

  async function draftRawFromArgs(args, existing) {
    const to = listOf(args.to).length > 0 ? listOf(args.to) : existing.to;
    const cc = args.cc !== undefined ? listOf(args.cc) : existing.cc;
    const bcc = args.bcc !== undefined ? listOf(args.bcc) : existing.bcc;
    const subject = args.subject !== undefined ? str(args.subject) : existing.subject;
    const body = args.body !== undefined ? str(args.body) : existing.body;
    const html = args.html !== undefined ? str(args.html) : existing.html;
    let attachments;
    if (args.attachments !== undefined) {
      attachments = await loadAttachments(args.attachments);
    } else {
      attachments = existing.attachments || [];
    }
    if (!to.length) throw new Error("to is required (at least one recipient email address).");
    if (!body && !html) throw new Error("body or html is required.");
    return buildRawEmail({
      to,
      cc,
      bcc,
      subject,
      body,
      html,
      inReplyTo: existing.inReplyTo,
      references: existing.references,
      attachments
    });
  }

  return {
    // ---- account and profile ----------------------------------------------
    get_account_info: async () => ({
      accountId: account.id,
      email: account.email || account.displayName || null,
      name: account.displayName || null,
      status: account.status,
      isDefault: Boolean(account.isDefault),
      grantedScopes: account.grantedScopes || [],
      connectedAt: account.connectedAt || account.createdAt || null,
      sendEnabled
    }),
    get_profile: async () => {
      const profile = await api.get("/profile");
      return {
        emailAddress: profile?.emailAddress || account.email || null,
        messagesTotal: profile?.messagesTotal ?? null,
        threadsTotal: profile?.threadsTotal ?? null,
        historyId: profile?.historyId ?? null
      };
    },

    // ---- labels -----------------------------------------------------------
    list_labels: async () => {
      const res = await api.get("/labels");
      return { labels: (res?.labels || []).map(serializeLabel) };
    },
    create_label: async (args) => {
      const name = str(need(args, "name")).trim();
      if (!name) throw new Error("name is required");
      const body = {
        name,
        messageListVisibility: str(args.message_list_visibility) || "show",
        labelListVisibility: str(args.label_list_visibility) || "labelShow"
      };
      const bg = str(args.background_color).trim();
      const fg = str(args.text_color).trim();
      if (bg || fg) body.color = { backgroundColor: bg || "#4a86e8", textColor: fg || "#ffffff" };
      const created = await api.post("/labels", undefined, body);
      return { created: true, label: serializeLabel(created || {}) };
    },
    update_label: async (args) => {
      const labelId = str(need(args, "label_id")).trim();
      const current = await api.get(`/labels/${encodeURIComponent(labelId)}`);
      if (!current || !current.id) throw new Error(`Label ${labelId} was not found.`);
      if (current.type === "system") throw new Error("System labels cannot be changed.");
      const body = {
        id: current.id,
        name: args.name !== undefined ? str(args.name).trim() : current.name,
        messageListVisibility:
          args.message_list_visibility !== undefined
            ? str(args.message_list_visibility)
            : current.messageListVisibility || "show",
        labelListVisibility:
          args.label_list_visibility !== undefined
            ? str(args.label_list_visibility)
            : current.labelListVisibility || "labelShow"
      };
      if (current.color) body.color = { ...current.color };
      const bg = str(args.background_color).trim();
      const fg = str(args.text_color).trim();
      if (bg || fg) {
        body.color = {
          backgroundColor: bg || body.color?.backgroundColor || "#4a86e8",
          textColor: fg || body.color?.textColor || "#ffffff"
        };
      }
      if (!body.name) throw new Error("name cannot be empty.");
      const updated = await api.put(`/labels/${encodeURIComponent(labelId)}`, undefined, body);
      return { updated: true, label: serializeLabel(updated || body) };
    },
    delete_label: async (args) => {
      const labelId = str(need(args, "label_id")).trim();
      await api.del(`/labels/${encodeURIComponent(labelId)}`);
      return { deleted: true, labelId };
    },

    // ---- messages ---------------------------------------------------------
    list_messages: (args) => listMessages(args),
    search_messages: (args) => listMessages(args, str(need(args, "query")).trim()),
    get_message: async (args) => {
      const id = str(need(args, "message_id")).trim();
      const format = ["full", "metadata", "minimal"].includes(str(args.format)) ? str(args.format) : "full";
      const message = await api.get(`/messages/${encodeURIComponent(id)}`, { format });
      if (!message) throw new Error(`Message ${id} was not found.`);
      return { message: summarizeMessage(message, { includeBody: format === "full" }) };
    },
    send_message: async (args) => {
      assertSendEnabled();
      const raw = await draftRawFromArgs(args, { to: [], cc: [], bcc: [], subject: "", body: "", html: "", attachments: [] });
      const payload = { raw };
      const threadId = str(args.thread_id).trim();
      if (threadId) payload.threadId = threadId;
      const sent = await api.post("/messages/send", undefined, payload);
      return {
        sent: true,
        id: sent?.id || null,
        threadId: sent?.threadId || threadId || null,
        labelIds: sent?.labelIds || []
      };
    },
    reply_message: async (args) => {
      assertSendEnabled();
      const originalId = str(need(args, "message_id")).trim();
      const original = await fetchMetadata(api, originalId);
      const headers = headerMap(original?.payload);
      const ownEmail = String(account.email || account.displayName || "").toLowerCase();
      const from = listOf(headers.from);
      const to = from.length > 0 ? from : [];
      if (to.length === 0) throw new Error("The original message has no From address to reply to.");
      const cc = [];
      if (boolOf(args.reply_all)) {
        for (const addr of [...listOf(headers.to), ...listOf(headers.cc)]) {
          if (ownEmail && addr.toLowerCase().includes(ownEmail)) continue;
          if (!to.some((t) => t.toLowerCase() === addr.toLowerCase())) {
            if (!cc.some((c) => c.toLowerCase() === addr.toLowerCase())) cc.push(addr);
          }
        }
      }
      const originalSubject = headers.subject || "";
      const subject = /^re:\s*/i.test(originalSubject) ? originalSubject : `Re: ${originalSubject}`;
      const messageId = headers["message-id"] || "";
      const references = [headers.references || "", messageId].filter(Boolean).join(" ").trim() || undefined;
      const attachments = await loadAttachments(args.attachments);
      const raw = buildRawEmail({
        to,
        cc,
        bcc: [],
        subject,
        body: str(args.body),
        html: str(args.html),
        inReplyTo: messageId || undefined,
        references,
        attachments
      });
      const sent = await api.post("/messages/send", undefined, {
        raw,
        threadId: original.threadId || undefined
      });
      return {
        replied: true,
        id: sent?.id || null,
        threadId: sent?.threadId || original.threadId || null,
        to,
        cc,
        subject
      };
    },
    modify_message: async (args) => {
      const id = str(need(args, "message_id")).trim();
      const addLabelIds = await resolveLabelIds(api, args.add_label_ids);
      const removeLabelIds = await resolveLabelIds(api, args.remove_label_ids);
      if (addLabelIds.length === 0 && removeLabelIds.length === 0) {
        throw new Error("Give add_label_ids or remove_label_ids.");
      }
      const res = await api.post(`/messages/${encodeURIComponent(id)}/modify`, undefined, {
        addLabelIds,
        removeLabelIds
      });
      return { modified: true, id: res?.id || id, threadId: res?.threadId || null, labelIds: res?.labelIds || [] };
    },
    trash_message: async (args) => {
      const id = str(need(args, "message_id")).trim();
      const res = await api.post(`/messages/${encodeURIComponent(id)}/trash`);
      return { trashed: true, id: res?.id || id, threadId: res?.threadId || null };
    },
    untrash_message: async (args) => {
      const id = str(need(args, "message_id")).trim();
      const res = await api.post(`/messages/${encodeURIComponent(id)}/untrash`);
      return { untrashed: true, id: res?.id || id, threadId: res?.threadId || null };
    },
    delete_message: async (args) => {
      const id = str(need(args, "message_id")).trim();
      await api.del(`/messages/${encodeURIComponent(id)}`);
      return { deleted: true, messageId: id };
    },

    // ---- threads ----------------------------------------------------------
    get_thread: async (args) => {
      const id = str(need(args, "thread_id")).trim();
      const thread = await api.get(`/threads/${encodeURIComponent(id)}`, { format: "full" });
      if (!thread) throw new Error(`Thread ${id} was not found.`);
      return {
        id: thread.id || id,
        historyId: thread.historyId ?? null,
        snippet: thread.snippet || "",
        messages: (thread.messages || []).map((message) => summarizeMessage(message))
      };
    },
    modify_thread: async (args) => {
      const id = str(need(args, "thread_id")).trim();
      const addLabelIds = await resolveLabelIds(api, args.add_label_ids);
      const removeLabelIds = await resolveLabelIds(api, args.remove_label_ids);
      if (addLabelIds.length === 0 && removeLabelIds.length === 0) {
        throw new Error("Give add_label_ids or remove_label_ids.");
      }
      const res = await api.post(`/threads/${encodeURIComponent(id)}/modify`, undefined, {
        addLabelIds,
        removeLabelIds
      });
      return { modified: true, id: res?.id || id, labelIds: res?.messages?.[0]?.labelIds || [] };
    },
    trash_thread: async (args) => {
      const id = str(need(args, "thread_id")).trim();
      const res = await api.post(`/threads/${encodeURIComponent(id)}/trash`);
      return { trashed: true, id: res?.id || id };
    },
    untrash_thread: async (args) => {
      const id = str(need(args, "thread_id")).trim();
      const res = await api.post(`/threads/${encodeURIComponent(id)}/untrash`);
      return { untrashed: true, id: res?.id || id };
    },
    delete_thread: async (args) => {
      const id = str(need(args, "thread_id")).trim();
      await api.del(`/threads/${encodeURIComponent(id)}`);
      return { deleted: true, threadId: id };
    },

    // ---- drafts -----------------------------------------------------------
    list_drafts: async (args) => {
      const max = clampLimit(args.max_results, 10, 50);
      const res = await api.get("/drafts", {
        maxResults: max,
        pageToken: str(args.page_token) || undefined
      });
      const drafts = [];
      for (const entry of (res?.drafts || []).slice(0, max)) {
        try {
          const full = await api.get(`/drafts/${encodeURIComponent(entry.id)}`, { format: "metadata" });
          drafts.push({
            draftId: full?.id || entry.id,
            id: full?.message?.id || entry.message?.id || null,
            threadId: full?.message?.threadId || null,
            ...summaryLabel(full?.message || { id: entry.message?.id })
          });
        } catch {
          drafts.push({ draftId: entry.id, id: entry.message?.id || null });
        }
      }
      return {
        resultSizeEstimate: res?.resultSizeEstimate ?? drafts.length,
        nextPageToken: res?.nextPageToken || null,
        drafts
      };
    },
    get_draft: async (args) => {
      const id = str(need(args, "draft_id")).trim();
      const draft = await api.get(`/drafts/${encodeURIComponent(id)}`, { format: "full" });
      if (!draft) throw new Error(`Draft ${id} was not found.`);
      return parseDraft(draft);
    },
    create_draft: async (args) => {
      const raw = await draftRawFromArgs(args, { to: [], cc: [], bcc: [], subject: "", body: "", html: "", attachments: [] });
      const message = { raw };
      const threadId = str(args.thread_id).trim();
      if (threadId) message.threadId = threadId;
      const created = await api.post("/drafts", undefined, { message });
      return {
        created: true,
        draftId: created?.id || null,
        messageId: created?.message?.id || null,
        threadId: created?.message?.threadId || threadId || null
      };
    },
    update_draft: async (args) => {
      const draftId = str(need(args, "draft_id")).trim();
      const draft = await api.get(`/drafts/${encodeURIComponent(draftId)}`, { format: "full" });
      if (!draft?.message) throw new Error(`Draft ${draftId} was not found.`);
      const headers = headerMap(draft.message.payload);
      const parsed = { text: "", html: "", attachments: [] };
      collectParts(draft.message.payload, parsed);
      const existingAttachments = [];
      for (const att of parsed.attachments) {
        try {
          const data = await api.get(
            `/messages/${encodeURIComponent(draft.message.id)}/attachments/${encodeURIComponent(att.attachmentId)}`
          );
          if (data?.data) {
            existingAttachments.push({
              filename: att.filename,
              mimeType: att.mimeType,
              buffer: Buffer.from(String(data.data).replace(/-/g, "+").replace(/_/g, "/"), "base64")
            });
          }
        } catch {
          /* keep updating even if an old attachment cannot be read */
        }
      }
      const existing = {
        to: listOf(headers.to),
        cc: listOf(headers.cc),
        bcc: listOf(headers.bcc),
        subject: headers.subject || "",
        body: parsed.text || "",
        html: parsed.html || "",
        inReplyTo: headers["in-reply-to"] || undefined,
        references: headers.references || undefined,
        attachments: existingAttachments
      };
      const raw = await draftRawFromArgs(args, existing);
      const message = { raw };
      if (draft.message.threadId) message.threadId = draft.message.threadId;
      const updated = await api.put(`/drafts/${encodeURIComponent(draftId)}`, undefined, { message });
      return {
        updated: true,
        draftId: updated?.id || draftId,
        messageId: updated?.message?.id || draft.message.id || null
      };
    },
    send_draft: async (args) => {
      assertSendEnabled();
      const draftId = str(need(args, "draft_id")).trim();
      const sent = await api.post("/drafts/send", undefined, { id: draftId });
      return {
        sent: true,
        draftId,
        id: sent?.id || null,
        threadId: sent?.threadId || null,
        labelIds: sent?.labelIds || []
      };
    },
    delete_draft: async (args) => {
      const draftId = str(need(args, "draft_id")).trim();
      await api.del(`/drafts/${encodeURIComponent(draftId)}`);
      return { deleted: true, draftId };
    }
  };
}

async function runTool(context, name, args) {
  if (!TOOL_NAMES.has(name)) {
    const err = new Error(`Unknown Gmail tool '${name}'.`);
    err.statusCode = 404;
    err.code = "TOOL_NOT_FOUND";
    throw err;
  }
  const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const handlers = buildHandlers(context.api, context.account, context.config);
  const result = await handlers[name](input);
  return { tool: name, result };
}

function listTools() {
  return TOOL_SPECS;
}

module.exports = { TOOL_SPECS, TOOL_NAMES, runTool, listTools };
