// AES-256-GCM encryption for stored OAuth refresh tokens.
// TOKEN_ENCRYPTION_KEY must be a 32-byte key in base64 (openssl rand -base64 32)
// or 64 hex characters. Tokens are stored as iv(12) + authTag(16) + ciphertext.

const crypto = require("crypto");
const { ApiError } = require("../../plugins/errors");

function parseKey(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  let buf;
  if (/^[0-9a-fA-F]{64}$/.test(text)) {
    buf = Buffer.from(text, "hex");
  } else {
    buf = Buffer.from(text, "base64");
  }
  return buf.length === 32 ? buf : null;
}

function keyOf(config) {
  if (!config) return "";
  return (
    config.tokenEncryptionKey ||
    (config.youtube && config.youtube.tokenEncryptionKey) ||
    (config.gmail && config.gmail.tokenEncryptionKey) ||
    ""
  );
}

function isTokenVaultConfigured(config) {
  return Boolean(parseKey(keyOf(config)));
}

function requireKey(config) {
  const key = parseKey(keyOf(config));
  if (!key) {
    throw new ApiError(
      503,
      "TOKEN_ENCRYPTION_KEY_INVALID",
      "TOKEN_ENCRYPTION_KEY is missing or is not a 32-byte base64 key. Generate one with: openssl rand -base64 32"
    );
  }
  return key;
}

function encryptToken(token, config) {
  const key = requireKey(config);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(String(token), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

function decryptToken(payload, config) {
  const key = requireKey(config);
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload || []);
  if (data.length < 29) {
    throw new ApiError(500, "TOKEN_DECRYPT_FAILED", "Stored OAuth token is not valid.");
  }
  const iv = data.subarray(0, 12);
  const tag = data.subarray(12, 28);
  const encrypted = data.subarray(28);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  } catch {
    throw new ApiError(
      500,
      "TOKEN_DECRYPT_FAILED",
      "Could not decrypt the stored OAuth token. Check that TOKEN_ENCRYPTION_KEY did not change."
    );
  }
}

module.exports = {
  isTokenVaultConfigured,
  encryptToken,
  decryptToken
};
