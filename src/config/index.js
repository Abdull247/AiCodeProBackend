const path = require("path");

// Marketplace data lives under data/marketplace. Categories are declared in a
// single JSON file, while every skill is its own JSON file in the skills folder.
const dataRoot = path.join(__dirname, "..", "..", "data", "marketplace");
const toolchainRoot = path.join(__dirname, "..", "..", "data", "toolchain");

module.exports = {
  env: process.env.NODE_ENV || "development",
  host: process.env.HOST || "0.0.0.0",
  port: Number(process.env.PORT) || 8787,
  log: {
    level: process.env.LOG_LEVEL || "info"
  },
  marketplace: {
    dataRoot,
    skills: {
      // Folder holding one JSON file per skill.
      dir: path.join(dataRoot, "skills"),
      // Single source of truth for marketplace categories.
      categoriesFile: path.join(dataRoot, "categories.json"),
      // Scope attached to skills that do not declare one themselves.
      defaultScope: "project",
      pagination: {
        defaultPageSize: 20,
        maxPageSize: 100
      },
      limits: {
        maxInstructionsLength: 200000
      }
    },
    // Prompt fragments: the app turns them into `<NN>-<title>.md` files.
    prompts: {
      dir: path.join(dataRoot, "prompts"),
      pagination: {
        defaultPageSize: 20,
        maxPageSize: 100
      },
      limits: {
        maxBodyLength: 100000
      }
    },
    // Sub-agent definitions: app writes them as `agents/<name>.md` frontmatter files.
    subagents: {
      dir: path.join(dataRoot, "subagents"),
      pagination: {
        defaultPageSize: 20,
        maxPageSize: 100
      },
      limits: {
        maxPromptLength: 100000
      }
    }
  },
  toolchain: {
    dataRoot: toolchainRoot,
    channelsDir: path.join(toolchainRoot, "channels"),
    versionsDir: path.join(toolchainRoot, "versions"),
    componentsDir: path.join(toolchainRoot, "components"),
    defaultChannel: "stable",
    defaultArch: "linux-arm64",
    defaultProfile: "minimal",
    uploadToken: process.env.TOOLCHAIN_UPLOAD_TOKEN || "",
    maxUploadBytes: Number(process.env.TOOLCHAIN_MAX_UPLOAD_BYTES) || 512 * 1024 * 1024
  },
  r2: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || "",
    bucket: process.env.R2_BUCKET_NAME || "",
    endpoint: process.env.R2_ENDPOINT || "",
    publicUrl: (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, ""),
    region: process.env.R2_REGION || "auto"
  }
};
