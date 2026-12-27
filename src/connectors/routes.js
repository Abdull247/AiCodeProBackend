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

async function connectorRoutes(app, options) {
  const { users, whatsapp, config, dbEnabled } = options;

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
}

module.exports = connectorRoutes;
