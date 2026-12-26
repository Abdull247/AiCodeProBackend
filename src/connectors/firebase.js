// Firebase Auth ID token verification without extra dependencies:
// RS256 signature check against Google's securetoken JWKS, plus issuer,
// audience, expiry and subject checks. Only used for authMode "firebase";
// set FIREBASE_PROJECT_ID to enable it.

const crypto = require("crypto");
const { ApiError } = require("../plugins/errors");

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const DEFAULT_CACHE_MS = 60 * 60 * 1000;

let jwksCache = { keys: new Map(), expiresAt: 0 };

function invalidToken(message = "invalid Firebase ID token") {
  return new ApiError(401, "INVALID_TOKEN", message);
}

async function refreshJwks() {
  let response;
  try {
    response = await fetch(JWKS_URL);
  } catch {
    throw new ApiError(503, "FIREBASE_UNAVAILABLE", "could not reach Google signing keys");
  }
  if (!response.ok) {
    throw new ApiError(503, "FIREBASE_UNAVAILABLE", `Google signing keys returned HTTP ${response.status}`);
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new ApiError(503, "FIREBASE_UNAVAILABLE", "Google signing keys response is not JSON");
  }
  const keys = new Map();
  for (const jwk of Array.isArray(body.keys) ? body.keys : []) {
    if (!jwk || !jwk.kid || jwk.kty !== "RSA") continue;
    try {
      keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: "jwk" }));
    } catch {
      // skip unusable key
    }
  }
  const cacheControl = String(response.headers.get("cache-control") || "");
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : DEFAULT_CACHE_MS;
  jwksCache = { keys, expiresAt: Date.now() + (maxAgeMs > 0 ? maxAgeMs : DEFAULT_CACHE_MS) };
}

async function getSigningKey(kid) {
  if (!kid) throw invalidToken("token has no key id");
  if (Date.now() >= jwksCache.expiresAt || !jwksCache.keys.has(kid)) {
    await refreshJwks();
  }
  const key = jwksCache.keys.get(kid);
  if (!key) throw invalidToken("token was signed with an unknown key");
  return key;
}

function decodeJsonPart(part) {
  try {
    const parsed = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

async function verifyFirebaseIdToken(idToken, projectId) {
  if (!projectId) {
    throw new ApiError(503, "AUTH_MODE_DISABLED", "FIREBASE_PROJECT_ID is not set");
  }
  const token = String(idToken || "").trim();
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    throw invalidToken("token is malformed");
  }
  const header = decodeJsonPart(parts[0]);
  const payload = decodeJsonPart(parts[1]);
  if (!header || !payload) throw invalidToken("token is malformed");
  if (header.alg !== "RS256") throw invalidToken("token algorithm is not RS256");

  const key = await getSigningKey(header.kid);
  const signature = Buffer.from(parts[2], "base64url");
  const signed = Buffer.from(`${parts[0]}.${parts[1]}`, "utf8");
  let valid = false;
  try {
    valid = crypto.verify("RSA-SHA256", signed, key, signature);
  } catch {
    valid = false;
  }
  if (!valid) throw invalidToken("token signature is invalid");

  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw invalidToken("token issuer does not match FIREBASE_PROJECT_ID");
  }
  if (payload.aud !== projectId) {
    throw invalidToken("token audience does not match FIREBASE_PROJECT_ID");
  }
  if (typeof payload.exp !== "number" || payload.exp <= now) {
    throw invalidToken("token has expired");
  }
  if (typeof payload.iat !== "number" || payload.iat > now + 60) {
    throw invalidToken("token was issued in the future");
  }
  if (typeof payload.sub !== "string" || payload.sub.length === 0 || payload.sub.length > 128) {
    throw invalidToken("token has no valid subject");
  }
  return payload;
}

module.exports = { verifyFirebaseIdToken };
