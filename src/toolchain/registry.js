const fs = require("fs");
const path = require("path");
const config = require("../config");
const r2 = require("./r2");

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function listJsonFiles(dir) {
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith(".json"))
      .sort();
  } catch {
    return [];
  }
}

class ToolchainRegistry {
  constructor(logger) {
    this.logger = logger;
    this.channels = new Map();
    this.versions = new Map();
    this.components = new Map();
    this.warnings = [];
  }

  load() {
    this.channels = new Map();
    this.versions = new Map();
    this.components = new Map();
    this.warnings = [];
    this.loadDir(config.toolchain.channelsDir, this.channels, "id");
    this.loadDir(config.toolchain.versionsDir, this.versions, "version");
    this.loadDir(config.toolchain.componentsDir, this.components, "id");
    this.logger.info(
      {
        channels: this.channels.size,
        versions: this.versions.size,
        components: this.components.size,
        warnings: this.warnings.length
      },
      "toolchain registry loaded"
    );
  }

  loadDir(dir, map, keyField) {
    for (const fileName of listJsonFiles(dir)) {
      const filePath = path.join(dir, fileName);
      let entry;
      try {
        entry = readJson(filePath);
      } catch (err) {
        this.warnings.push(`${fileName}: invalid JSON (${err.message})`);
        continue;
      }
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        this.warnings.push(`${fileName}: not a JSON object`);
        continue;
      }
      const key = String(entry[keyField] || "").trim();
      if (!key) {
        this.warnings.push(`${fileName}: missing ${keyField}`);
        continue;
      }
      map.set(key, { ...entry, sourceFile: fileName, sourcePath: filePath });
    }
  }

  listChannels() {
    return [...this.channels.values()].map((item) => ({
      id: item.id,
      version: item.version,
      description: item.description || ""
    }));
  }

  getChannel(id) {
    return this.channels.get(id) || null;
  }

  getVersion(version) {
    return this.versions.get(version) || null;
  }

  getComponent(id) {
    return this.components.get(id) || null;
  }

  listComponents() {
    return [...this.components.values()].map((item) => this.summarizeComponent(item));
  }

  summarizeComponent(item) {
    const artifacts = item.artifacts || {};
    const arches = Object.keys(artifacts);
    const uploaded = arches.filter((arch) => {
      const art = artifacts[arch] || {};
      return Boolean(art.sha256);
    });
    return {
      id: item.id,
      name: item.name,
      version: item.version,
      kind: item.kind || "archive",
      required: Boolean(item.required),
      installPath: item.installPath || "",
      arches,
      uploadedArches: uploaded
    };
  }

  metadataKey(componentId) {
    return `registry/components/${componentId}.json`;
  }

  async overlayFromR2(component) {
    if (!r2.isConfigured()) return component;
    try {
      const buf = await r2.getObjectBuffer(this.metadataKey(component.id));
      if (!buf) return component;
      const overlay = JSON.parse(buf.toString("utf8"));
      if (!overlay || typeof overlay !== "object") return component;
      return {
        ...component,
        artifacts: { ...(component.artifacts || {}), ...(overlay.artifacts || {}) }
      };
    } catch (err) {
      this.logger.warn({ err, id: component.id }, "r2 component overlay failed");
      return component;
    }
  }

  resolveArtifact(component, arch) {
    const artifacts = component.artifacts || {};
    const exact = artifacts[arch];
    if (exact) return { arch, ...exact };
    if (artifacts.any) return { arch: "any", ...artifacts.any };
    const keys = Object.keys(artifacts);
    if (keys.length === 1) return { arch: keys[0], ...artifacts[keys[0]] };
    return null;
  }

  async buildManifest({ channelId, arch, profile }) {
    const channel = this.getChannel(channelId) || this.getChannel(config.toolchain.defaultChannel);
    if (!channel) {
      return null;
    }
    const version = this.getVersion(channel.version);
    if (!version) {
      return null;
    }
    const profileName = profile || config.toolchain.defaultProfile;
    const wanted = (version.profiles && version.profiles[profileName]) || version.components || [];
    const components = [];
    for (const id of wanted) {
      const base = this.getComponent(id);
      if (!base) {
        components.push({
          id,
          required: false,
          url: "",
          sha256: "",
          missing: true
        });
        continue;
      }
      const merged = await this.overlayFromR2(base);
      const artifact = this.resolveArtifact(merged, arch);
      const objectKey = artifact && artifact.objectKey ? artifact.objectKey : "";
      const sha256 = artifact && artifact.sha256 ? artifact.sha256 : "";
      const size = artifact && artifact.size ? artifact.size : 0;
      const url = sha256 && objectKey ? r2.publicUrlFor(objectKey) : "";
      components.push({
        id: merged.id,
        name: merged.name,
        version: merged.version,
        kind: merged.kind || "archive",
        required: Boolean(merged.required),
        installPath: merged.installPath || "",
        arch: artifact ? artifact.arch : arch,
        objectKey,
        url,
        sha256,
        size,
        uploadedAt: artifact && artifact.uploadedAt ? artifact.uploadedAt : null
      });
    }
    return {
      version: version.version,
      channel: channel.id,
      arch,
      profile: profileName,
      compiler: version.compiler || { version: "0.1.0" },
      r2Configured: r2.isConfigured(),
      components
    };
  }

  persistComponent(component) {
    const current = this.getComponent(component.id);
    if (!current || !current.sourcePath) return;
    const { sourceFile, sourcePath, ...rest } = component;
    try {
      writeJson(sourcePath, rest);
    } catch (err) {
      this.logger.warn({ err, id: component.id }, "could not persist component JSON (ephemeral fs is ok; R2 overlay is source of truth)");
    }
    this.components.set(component.id, { ...rest, sourceFile, sourcePath });
  }

  async saveUpload({ componentId, arch, objectKey, sha256, size, filename }) {
    const current = this.getComponent(componentId);
    if (!current) return null;
    const artifacts = { ...(current.artifacts || {}) };
    const prev = artifacts[arch] || artifacts.any || {};
    artifacts[arch] = {
      objectKey: objectKey || prev.objectKey,
      sha256,
      size,
      filename: filename || prev.filename || "",
      uploadedAt: new Date().toISOString()
    };
    const next = { ...current, artifacts };
    this.persistComponent(next);
    if (r2.isConfigured()) {
      const overlay = { id: componentId, artifacts };
      await r2.putObject(this.metadataKey(componentId), Buffer.from(`${JSON.stringify(overlay, null, 2)}\n`), "application/json");
    }
    return next;
  }
}

module.exports = { ToolchainRegistry };
