const crypto = require("crypto");
const { ApiError } = require("../plugins/errors");
const config = require("../config");
const r2 = require("./r2");

const ALLOWED_ARCH = new Set(["linux-arm64", "linux-x64", "any"]);
const ALLOWED_PROFILES = new Set(["minimal", "full"]);

function sanitizeArch(value) {
  const arch = String(value || config.toolchain.defaultArch).trim();
  if (!ALLOWED_ARCH.has(arch)) {
    throw new ApiError(400, "INVALID_ARCH", `arch must be one of ${[...ALLOWED_ARCH].join(", ")}`);
  }
  return arch;
}

function sanitizeProfile(value) {
  const profile = String(value || config.toolchain.defaultProfile).trim();
  if (!ALLOWED_PROFILES.has(profile)) {
    throw new ApiError(400, "INVALID_PROFILE", `profile must be one of ${[...ALLOWED_PROFILES].join(", ")}`);
  }
  return profile;
}

function sanitizeChannel(value, registry) {
  const id = String(value || config.toolchain.defaultChannel).trim();
  if (!registry.getChannel(id)) {
    throw new ApiError(404, "CHANNEL_NOT_FOUND", `channel "${id}" does not exist`);
  }
  return id;
}

function sha256Of(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function contentTypeFor(filename) {
  const lower = String(filename || "").toLowerCase();
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".zip")) return "application/zip";
  if (lower.endsWith(".tar.zst") || lower.endsWith(".tzst")) return "application/zstd";
  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) return "application/gzip";
  if (lower.endsWith(".tar")) return "application/x-tar";
  return "application/octet-stream";
}

class ToolchainService {
  constructor(registry) {
    this.registry = registry;
  }

  status() {
    return {
      r2Configured: r2.isConfigured(),
      defaultChannel: config.toolchain.defaultChannel,
      defaultArch: config.toolchain.defaultArch,
      channels: this.registry.listChannels(),
      components: this.registry.listComponents()
    };
  }

  async manifest(query) {
    const channel = sanitizeChannel(query.channel, this.registry);
    const arch = sanitizeArch(query.arch);
    const profile = sanitizeProfile(query.profile);
    const manifest = await this.registry.buildManifest({ channelId: channel, arch, profile });
    if (!manifest) {
      throw new ApiError(404, "MANIFEST_NOT_FOUND", "toolchain manifest could not be built");
    }
    return manifest;
  }

  listComponents() {
    return { components: this.registry.listComponents() };
  }

  async getComponent(id) {
    const base = this.registry.getComponent(id);
    if (!base) {
      throw new ApiError(404, "COMPONENT_NOT_FOUND", `component "${id}" does not exist`);
    }
    const merged = await this.registry.overlayFromR2(base);
    const { sourceFile, sourcePath, ...rest } = merged;
    return rest;
  }

  assertUploadAuth(request) {
    const expected = config.toolchain.uploadToken;
    if (!expected) {
      throw new ApiError(503, "UPLOAD_DISABLED", "TOOLCHAIN_UPLOAD_TOKEN is not set");
    }
    const header = String(request.headers["x-toolchain-token"] || request.headers.authorization || "");
    const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : header.trim();
    if (!token || token !== expected) {
      throw new ApiError(401, "UNAUTHORIZED", "invalid toolchain upload token");
    }
  }

  async upload(request) {
    this.assertUploadAuth(request);
    if (!r2.isConfigured()) {
      throw new ApiError(503, "R2_NOT_CONFIGURED", "set R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, R2_ENDPOINT, R2_PUBLIC_URL");
    }

    const query = request.query || {};
    const componentId = String(query.component || "").trim();
    if (!componentId) {
      throw new ApiError(400, "INVALID_COMPONENT", "query component is required");
    }
    const component = this.registry.getComponent(componentId);
    if (!component) {
      throw new ApiError(404, "COMPONENT_NOT_FOUND", `component "${componentId}" does not exist`);
    }
    const arch = sanitizeArch(query.arch || "any");
    const expectedSha = String(query.sha256 || "").trim().toLowerCase();

    let buffer = request.body;
    if (buffer && typeof buffer.then === "function") {
      buffer = await buffer;
    }
    if (typeof buffer === "string") {
      buffer = Buffer.from(buffer);
    }
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new ApiError(400, "EMPTY_BODY", "request body is empty");
    }
    if (buffer.length > config.toolchain.maxUploadBytes) {
      throw new ApiError(413, "PAYLOAD_TOO_LARGE", `body exceeds ${config.toolchain.maxUploadBytes} bytes`);
    }

    const sha256 = sha256Of(buffer);
    if (expectedSha && expectedSha !== sha256) {
      throw new ApiError(400, "SHA256_MISMATCH", `sha256 mismatch (got ${sha256})`);
    }

    const filename = String(query.filename || `${componentId}-${component.version || "0"}.bin`);
    const objectKey = `toolchain/${componentId}/${component.version || "0"}/${arch}/${filename}`;
    const url = await r2.putObject(objectKey, buffer, contentTypeFor(filename));
    const saved = await this.registry.saveUpload({
      componentId,
      arch,
      objectKey,
      sha256,
      size: buffer.length,
      filename
    });

    return {
      ok: true,
      component: componentId,
      arch,
      sha256,
      size: buffer.length,
      objectKey,
      url,
      uploadedAt: saved.artifacts[arch].uploadedAt
    };
  }
}

module.exports = { ToolchainService };
