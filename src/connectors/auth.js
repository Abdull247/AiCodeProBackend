// Request -> user resolution for connector routes. Four ways to authenticate:
//   1. x-web-token: <aicw_...>  -> user_identities (auth_mode = "web", sha256 of token)
//      Server-issued token for browser clients that keep it in localStorage.
//   2. x-api-key: <key>        -> user_identities (auth_mode = "api_key", sha256 of key)
//   3. x-firebase-fid: <FID>   -> devices (Firebase installation ID registered to a user)
//   4. Authorization: Bearer <Firebase ID token> -> verified uid tied to the user
//      Authorization: Bearer aicw_... is accepted as a web token too.
// A request with none of them gets 401 on authenticated routes.

const crypto = require("crypto");
const { ApiError } = require("../plugins/errors");
const { verifyFirebaseIdToken } = require("./firebase");

function hashApiKey(apiKey) {
  return crypto.createHash("sha256").update(String(apiKey), "utf8").digest("hex");
}

function generateApiKey() {
  return `aic_${crypto.randomBytes(24).toString("hex")}`;
}

const WEB_TOKEN_PREFIX = "aicw_";

// Web client tokens are random, opaque and only stored as a sha256 hash.
function generateWebToken() {
  return `${WEB_TOKEN_PREFIX}${crypto.randomBytes(32).toString("hex")}`;
}

function isWebToken(value) {
  return typeof value === "string" && value.startsWith(WEB_TOKEN_PREFIX);
}

// A browser has no Firebase installation ID, so every web client gets its own
// device row. It satisfies the same format rules (8-128 of [A-Za-z0-9_.:-]).
function generateWebFid() {
  return `web_${crypto.randomBytes(16).toString("hex")}`;
}

function headerValue(headers, name) {
  const value = (headers || {})[name.toLowerCase()];
  return typeof value === "string" ? value.trim() : "";
}

function extractBearerToken(request) {
  const header = headerValue(request.headers, "authorization");
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : "";
}

function unauthorized(message) {
  return new ApiError(401, "UNAUTHORIZED", message);
}

// Resolves the current user. `request` is a Fastify request.
async function resolveUser(request, { repo, config, required = true }) {
  const headers = request.headers || {};

  const bearerToken = extractBearerToken(request);
  const webToken = headerValue(headers, "x-web-token") || (isWebToken(bearerToken) ? bearerToken : "");
  if (webToken) {
    if (!isWebToken(webToken)) {
      throw unauthorized("web client tokens start with aicw_");
    }
    const identity = await repo.findIdentity("web", hashApiKey(webToken));
    if (!identity) throw unauthorized("unknown web client token");
    const user = await repo.getUser(identity.userId);
    if (!user) throw unauthorized("the user for this web client token no longer exists");
    await repo.touchIdentity(identity.id).catch(() => {});
    // Attach the browser device so link routes work without deviceFid.
    const devices = await repo.listDevices(user.id);
    const device = devices.find((entry) => entry.platform === "web") || devices[0] || null;
    if (device) await repo.touchDevice(device.id).catch(() => {});
    return { user, authMode: "web", device };
  }

  const apiKey = headerValue(headers, "x-api-key");
  if (apiKey) {
    const identity = await repo.findIdentity("api_key", hashApiKey(apiKey));
    if (!identity) throw unauthorized("unknown API key");
    const user = await repo.getUser(identity.userId);
    if (!user) throw unauthorized("the user for this API key no longer exists");
    await repo.touchIdentity(identity.id).catch(() => {});
    return { user, authMode: "api_key", device: null };
  }

  const fid = headerValue(headers, "x-firebase-fid");
  if (fid) {
    const device = await repo.findDeviceByFid(fid);
    if (!device) throw unauthorized("this Firebase installation ID is not registered");
    const user = await repo.getUser(device.userId);
    if (!user) throw unauthorized("the user for this device no longer exists");
    await repo.touchDevice(device.id).catch(() => {});
    return { user, authMode: "device", device };
  }

  const bearer = bearerToken;
  if (bearer) {
    const projectId = config.connectors.firebase.projectId;
    if (!projectId) {
      throw new ApiError(503, "AUTH_MODE_DISABLED", "FIREBASE_PROJECT_ID is not set");
    }
    const decoded = await verifyFirebaseIdToken(bearer, projectId);
    let identity = await repo.findIdentity("firebase", decoded.sub);
    let user = identity ? await repo.getUser(identity.userId) : null;
    if (identity) await repo.touchIdentity(identity.id).catch(() => {});
    if (!user) {
      // First verified sign-in for this Firebase account: create the user.
      user = await repo.createUser(null);
      try {
        identity = await repo.createIdentity({
          userId: user.id,
          authMode: "firebase",
          subject: decoded.sub,
          label: decoded.email || decoded.name || null
        });
      } catch (err) {
        // Another request created the identity at the same time.
        if (err instanceof ApiError && err.statusCode === 409) {
          identity = await repo.findIdentity("firebase", decoded.sub);
          user = identity ? await repo.getUser(identity.userId) : null;
        }
        if (!user) throw err;
      }
    }
    return { user, authMode: "firebase", device: null };
  }

  if (required) {
    throw unauthorized(
      "authenticate with x-web-token, x-api-key, x-firebase-fid, or a Firebase bearer token"
    );
  }
  return null;
}

module.exports = {
  resolveUser,
  hashApiKey,
  generateApiKey,
  generateWebToken,
  generateWebFid,
  isWebToken,
  extractBearerToken
};
