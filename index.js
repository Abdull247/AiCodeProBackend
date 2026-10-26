// AiCodeProBackend entry point.
// Run: npm install && npm start  (defaults to 0.0.0.0:8787, override via HOST / PORT)

const Fastify = require("fastify");
const config = require("./src/config");
const { registerErrorHandler } = require("./src/plugins/errors");
const marketplacePlugin = require("./src/marketplace");

const app = Fastify({
  logger: { level: config.log.level }
});

registerErrorHandler(app);

// Liveness probe.
app.get("/api/health", async () => ({
  status: "ok",
  service: "aicode-pro-backend",
  version: "1.0.0",
  time: new Date().toISOString()
}));

// Informational index so anyone hitting the root learns the API shape.
app.get("/", async () => ({
  service: "AiCodeProBackend",
  endpoints: [
    "GET /api/health",
    "GET /api/marketplace/categories",
    "GET /api/marketplace/skills?category=<id>&page=<n>&pageSize=<n>",
    "GET /api/marketplace/skills/:id"
  ]
}));

// All marketplace routes hang off one prefix; agents/prompts marketplaces will
// become siblings later (/api/marketplace/agents, /api/marketplace/prompts).
app.register(marketplacePlugin, { prefix: "/api/marketplace" });

async function start() {
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
