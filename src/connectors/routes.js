// Routes mounted under /api/connectors (see index.js):
//   GET    /providers
//   POST   /users
//   GET    /users/me
//   POST   /users/me/devices
//   POST   /users/me/api-keys
//   GET    /whatsapp/links?deviceFid=
//   POST   /whatsapp/links
//   GET    /whatsapp/links/:id
//   POST   /whatsapp/links/:id/connect
//   POST   /whatsapp/links/:id/pairing-code
//   POST   /whatsapp/links/:id/disconnect
//   DELETE /whatsapp/links/:id
//   GET    /catalog
//   GET    /whatsapp/tools
//   GET    /whatsapp/links/:id/settings
//   PUT    /whatsapp/links/:id/settings
//   POST   /whatsapp/links/:id/tools/:tool
//   GET    /whatsapp/links/:id/agent-chats
//   GET    /whatsapp/links/:id/agent-chats/:chatId/messages
//   POST   /youtube/connect
//   GET    /youtube/callback
//   GET    /youtube/accounts
//   POST   /youtube/accounts/:id/default
//   DELETE /youtube/accounts/:id
//   GET    /youtube/tools
//   POST   /youtube/accounts/:id/tools/:tool
//   POST   /gmail/connect
//   GET    /gmail/callback
//   GET    /gmail/accounts
//   POST   /gmail/accounts/:id/default
//   DELETE /gmail/accounts/:id
//   GET    /gmail/tools
//   POST   /gmail/accounts/:id/tools/:tool

const fs = require("fs");
const path = require("path");
const { listTools } = require("./whatsapp/tools");

let catalogCache = null;
function loadCatalog() {
  if (!catalogCache) {
    catalogCache = JSON.parse(fs.readFileSync(path.join(__dirname, "catalog.json"), "utf8"));
  }
  return catalogCache;
}

async function connectorRoutes(app, options) {
  const { users, whatsapp, youtube, gmail, agent, config, dbEnabled } = options;

  // Every connector the app supports, from the JSON config file.
  app.get("/catalog", async () => loadCatalog());

  // The WhatsApp agent toolset (name, category, description, parameters).
  app.get("/whatsapp/tools", async () => ({ tools: listTools() }));

  app.get("/providers", async () => ({
    providers: [
      {
        id: "whatsapp",
        name: "WhatsApp",
        description:
          "Link a WhatsApp account with a QR code using Baileys. Each link belongs to a user and a device (Firebase installation ID).",
        available: Boolean(dbEnabled),
        library: "@whiskeysockets/baileys",
        sessionStorageModes: ["disk", "db"],
        defaultSessionStorage: config.connectors.whatsapp.defaultSessionStorage
      },
      {
        id: "youtube",
        name: "YouTube",
        description:
          "Connect a YouTube channel with Google OAuth. The agent can read channel details and analytics, upload and manage videos, playlists, comments and live broadcasts.",
        available: Boolean(dbEnabled && youtube.isConfigured()),
        configured: youtube.isConfigured(),
        missingConfig: youtube.missingConfig(),
        auth: "oauth2",
        redirectUri: config.youtube.redirectUri || null,
        toolsEndpoint: "/api/connectors/youtube/tools",
        accountsEndpoint: "/api/connectors/youtube/accounts"
      },
      {
        id: "gmail",
        name: "Gmail",
        description:
          "Connect a Gmail account with Google OAuth. The agent can read, search, send, reply to, label, draft, trash and delete email, and manage labels and threads.",
        available: Boolean(dbEnabled && gmail.isConfigured()),
        configured: gmail.isConfigured(),
        missingConfig: gmail.missingConfig(),
        auth: "oauth2",
        redirectUri: config.gmail.redirectUri || null,
        toolsEndpoint: "/api/connectors/gmail/tools",
        accountsEndpoint: "/api/connectors/gmail/accounts"
      }
    ]
  }));

  // ---- users, auth modes and devices -------------------------------------

  app.post("/users", async (request, reply) => {
    const result = await users.register(request.body, request);
    return reply.code(201).send(result);
  });

  app.get("/users/me", async (request) => {
    const auth = await users.authenticate(request);
    return users.getMe(auth);
  });

  app.post("/users/me/devices", async (request, reply) => {
    const auth = await users.authenticate(request);
    const result = await users.addDevice(auth, request.body);
    return reply.code(201).send(result);
  });

  app.post("/users/me/api-keys", async (request, reply) => {
    const auth = await users.authenticate(request);
    const result = await users.createApiKey(auth, request.body);
    return reply.code(201).send(result);
  });

  // ---- WhatsApp links ------------------------------------------------------

  const linkParams = {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"]
  };

  app.get(
    "/whatsapp/links",
    {
      schema: {
        querystring: {
          type: "object",
          properties: { deviceFid: { type: "string" } }
        }
      }
    },
    async (request) => {
      const auth = await users.authenticate(request);
      return whatsapp.list(auth, request.query || {});
    }
  );

  app.post("/whatsapp/links", async (request, reply) => {
    const auth = await users.authenticate(request);
    const result = await whatsapp.create(auth, request.body);
    return reply.code(201).send(result);
  });

  app.get("/whatsapp/links/:id", { schema: { params: linkParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return whatsapp.get(auth, request.params.id);
  });

  app.post("/whatsapp/links/:id/connect", { schema: { params: linkParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return whatsapp.connect(auth, request.params.id);
  });

  app.post(
    "/whatsapp/links/:id/pairing-code",
    {
      schema: {
        params: linkParams,
        body: {
          type: "object",
          properties: { phoneNumber: { type: "string" }, phone: { type: "string" } }
        }
      }
    },
    async (request) => {
      const auth = await users.authenticate(request);
      return whatsapp.requestPairingCode(auth, request.params.id, request.body);
    }
  );

  app.post("/whatsapp/links/:id/disconnect", { schema: { params: linkParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return whatsapp.disconnect(auth, request.params.id);
  });

  app.delete("/whatsapp/links/:id", { schema: { params: linkParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return whatsapp.remove(auth, request.params.id);
  });

  // ---- agent tools on a link -----------------------------------------------

  app.post(
    "/whatsapp/links/:id/tools/:tool",
    {
      schema: {
        params: {
          type: "object",
          properties: { id: { type: "string" }, tool: { type: "string" } },
          required: ["id", "tool"]
        }
      }
    },
    async (request) => {
      const auth = await users.authenticate(request);
      return whatsapp.runTool(auth, request.params.id, request.params.tool, request.body);
    }
  );

  // ---- YouTube accounts and tools -----------------------------------------

  const accountParams = {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"]
  };

  app.get("/youtube/tools", async () => ({ tools: youtube.listTools() }));

  app.post("/youtube/connect", async (request) => {
    const auth = await users.authenticate(request);
    return youtube.connect(auth, request.body);
  });

  // Google redirects the browser here. No app auth header: the user comes
  // from the one-time state row created by /youtube/connect.
  app.get("/youtube/callback", async (request, reply) => {
    const result = await youtube.callback(request.query || {});
    if (result.redirectUrl) return reply.redirect(result.redirectUrl);
    return reply.code(result.ok ? 200 : 400).type("text/html; charset=utf-8").send(youtube.callbackPage(result));
  });

  app.get("/youtube/accounts", async (request) => {
    const auth = await users.authenticate(request);
    return youtube.listAccounts(auth);
  });

  app.post("/youtube/accounts/:id/default", { schema: { params: accountParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return youtube.setDefault(auth, request.params.id);
  });

  app.delete("/youtube/accounts/:id", { schema: { params: accountParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return youtube.remove(auth, request.params.id);
  });

  app.post(
    "/youtube/accounts/:id/tools/:tool",
    {
      schema: {
        params: {
          type: "object",
          properties: { id: { type: "string" }, tool: { type: "string" } },
          required: ["id", "tool"]
        }
      }
    },
    async (request) => {
      const auth = await users.authenticate(request);
      return youtube.runTool(auth, request.params.id, request.params.tool, request.body);
    }
  );

  // ---- Gmail accounts and tools --------------------------------------------

  app.get("/gmail/tools", async () => ({ tools: gmail.listTools() }));

  app.post("/gmail/connect", async (request) => {
    const auth = await users.authenticate(request);
    return gmail.connect(auth, request.body);
  });

  // Google redirects the browser here. No app auth header: the user comes
  // from the one-time state row created by /gmail/connect.
  app.get("/gmail/callback", async (request, reply) => {
    const result = await gmail.callback(request.query || {});
    if (result.redirectUrl) return reply.redirect(result.redirectUrl);
    return reply.code(result.ok ? 200 : 400).type("text/html; charset=utf-8").send(gmail.callbackPage(result));
  });

  app.get("/gmail/accounts", async (request) => {
    const auth = await users.authenticate(request);
    return gmail.listAccounts(auth);
  });

  app.post("/gmail/accounts/:id/default", { schema: { params: accountParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return gmail.setDefault(auth, request.params.id);
  });

  app.delete("/gmail/accounts/:id", { schema: { params: accountParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return gmail.remove(auth, request.params.id);
  });

  app.post(
    "/gmail/accounts/:id/tools/:tool",
    {
      schema: {
        params: {
          type: "object",
          properties: { id: { type: "string" }, tool: { type: "string" } },
          required: ["id", "tool"]
        }
      }
    },
    async (request) => {
      const auth = await users.authenticate(request);
      return gmail.runTool(auth, request.params.id, request.params.tool, request.body);
    }
  );

  // ---- connector settings (auto-reply agent) -------------------------------

  app.get("/whatsapp/links/:id/settings", { schema: { params: linkParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return whatsapp.getSettings(auth, request.params.id);
  });

  app.put("/whatsapp/links/:id/settings", { schema: { params: linkParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return whatsapp.saveSettings(auth, request.params.id, request.body);
  });

  // ---- agent chats ---------------------------------------------------------

  app.get("/whatsapp/links/:id/agent-chats", { schema: { params: linkParams } }, async (request) => {
    const auth = await users.authenticate(request);
    return whatsapp.listAgentChats(auth, request.params.id);
  });

  app.get(
    "/whatsapp/links/:id/agent-chats/:chatId/messages",
    {
      schema: {
        params: {
          type: "object",
          properties: { id: { type: "string" }, chatId: { type: "string" } },
          required: ["id", "chatId"]
        },
        querystring: {
          type: "object",
          properties: { limit: { type: "string" } }
        }
      }
    },
    async (request) => {
      const auth = await users.authenticate(request);
      return whatsapp.getAgentChatMessages(auth, request.params.id, request.params.chatId, request.query || {});
    }
  );
}

module.exports = connectorRoutes;
