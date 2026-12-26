// AiCodeProBackend entry point.
// Run: npm install && npm start  (defaults to 0.0.0.0:8787, override via HOST / PORT)

const Fastify = require("fastify");
const config = require("./src/config");
const { registerErrorHandler } = require("./src/plugins/errors");
const marketplacePlugin = require("./src/marketplace");
const toolchainPlugin = require("./src/toolchain");
const connectorsPlugin = require("./src/connectors");

const app = Fastify({
  logger: { level: config.log.level },
  bodyLimit: config.toolchain.maxUploadBytes
});

registerErrorHandler(app);

// Liveness probe.
app.get("/api/health", async () => ({
  status: "ok",
  service: "aicode-pro-backend",
  version: "1.1.0",
  time: new Date().toISOString()
}));

// Informational index so anyone hitting the root learns the API shape.
app.get("/", async () => ({
  service: "AiCodeProBackend",
  endpoints: [
    "GET /api/health",
    "GET /api/marketplace/categories",
    "GET /api/marketplace/skills?category=<id>&page=<n>&pageSize=<n>",
    "GET /api/marketplace/skills/:id",
    "GET /api/marketplace/prompts",
    "GET /api/marketplace/subagents",
    "GET /api/toolchain/status",
    "GET /api/toolchain/manifest?channel=stable&arch=linux-arm64&profile=minimal",
    "PUT /api/toolchain/upload?component=<id>&arch=<arch>&filename=<name>",
    "GET /api/connectors/providers",
    "POST /api/connectors/users",
    "GET /api/connectors/users/me",
    "POST /api/connectors/users/me/devices",
    "POST /api/connectors/users/me/api-keys",
    "GET /api/connectors/whatsapp/links?deviceFid=<fid>",
    "POST /api/connectors/whatsapp/links",
    "GET /api/connectors/whatsapp/links/:id",
    "POST /api/connectors/whatsapp/links/:id/connect",
    "POST /api/connectors/whatsapp/links/:id/disconnect",
    "DELETE /api/connectors/whatsapp/links/:id"
  ]
}));

app.register(marketplacePlugin, { prefix: "/api/marketplace" });
app.register(toolchainPlugin, { prefix: "/api/toolchain" });
app.register(connectorsPlugin, { prefix: "/api/connectors" });

async function start() {
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
