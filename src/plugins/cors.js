// CORS for browser clients (the Vyme web app, dashboards and docs pages).
// Browsers call this API directly, so every response needs the CORS headers and
// preflight (OPTIONS) requests must be answered without a matching route.
//
// Configuration: CORS_ORIGINS="https://app.example.com,http://localhost:3000"
// or "*" (default) to allow any origin. Credentials (cookies) stay off because
// every auth mode uses headers, never cookies.

const DEFAULT_ALLOWED_HEADERS = [
  "content-type",
  "authorization",
  "x-api-key",
  "x-firebase-fid",
  "x-web-token",
  "x-requested-with"
];

const ALLOWED_METHODS = "GET,POST,PUT,PATCH,DELETE,OPTIONS";

function normalizeOrigins(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || "").split(",");
  const origins = list.map((value) => String(value).trim()).filter(Boolean);
  return origins.length > 0 ? origins : ["*"];
}

function normalizeList(raw, fallback) {
  const list = Array.isArray(raw) ? raw : String(raw || "").split(",");
  const values = list
    .map((value) => String(value).trim().toLowerCase())
    .filter(Boolean);
  return values.length > 0 ? values : fallback;
}

// Registers the hooks on the root instance, so every route registered after
// this call gets the headers. No plugin dependency: plain hooks.
function addCors(app, options = {}) {
  const origins = normalizeOrigins(options.allowedOrigins);
  const allowAnyOrigin = origins.includes("*");
  const allowCredentials = Boolean(options.allowCredentials);
  const maxAge = Number(options.maxAge) || 86400;
  const exposedHeaders = normalizeList(options.exposedHeaders, []);
  const extraHeaders = normalizeList(options.allowedHeaders, []);
  const allowedHeaders = Array.from(new Set([...DEFAULT_ALLOWED_HEADERS, ...extraHeaders]));

  function resolveOrigin(requestOrigin) {
    if (!requestOrigin) return null;
    if (allowAnyOrigin) return "*";
    return origins.includes(requestOrigin) ? requestOrigin : null;
  }

  app.addHook("onRequest", async (request, reply) => {
    const requestOrigin = request.headers.origin;
    const origin = resolveOrigin(requestOrigin);

    if (requestOrigin && !origin) {
      // Unknown origin: answer without CORS headers, so the browser blocks it.
      if (request.method === "OPTIONS") {
        return reply
          .code(403)
          .send({ error: { code: "CORS_ORIGIN_DENIED", message: "this origin is not allowed" } });
      }
      return;
    }

    if (origin) {
      reply.header("access-control-allow-origin", origin);
      if (!allowAnyOrigin) reply.header("vary", "Origin");
      if (allowCredentials) reply.header("access-control-allow-credentials", "true");
      if (exposedHeaders.length > 0) {
        reply.header("access-control-expose-headers", exposedHeaders.join(", "));
      }
    }

    if (request.method === "OPTIONS") {
      const requested = normalizeList(request.headers["access-control-request-headers"], []);
      reply.header(
        "access-control-allow-headers",
        Array.from(new Set([...allowedHeaders, ...requested])).join(", ")
      );
      reply.header("access-control-allow-methods", ALLOWED_METHODS);
      reply.header("access-control-max-age", String(maxAge));
      return reply.code(204).send();
    }
  });
}

module.exports = { addCors, DEFAULT_ALLOWED_HEADERS };
