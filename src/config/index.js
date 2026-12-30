require("./load-env");
const path = require("path");

function envFlag(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return !["0", "false", "no", "off"].includes(String(raw).trim().toLowerCase());
}

// Marketplace data lives under data/marketplace. Categories are declared in a
// single JSON file, while every skill is its own JSON file in the skills folder.
const dataRoot = path.join(__dirname, "..", "..", "data", "marketplace");
const toolchainRoot = path.join(__dirname, "..", "..", "data", "toolchain");

const databaseUrl = process.env.DATABASE_URL || "";

// Session storage for WhatsApp (Baileys) sessions: "disk" keeps the normal
// JSON files in a folder, "db" keeps every key in the connector_sessions table
// (survives restarts on hosts with ephemeral disks such as Render free tier).
// Default to "db" when a database is configured, "disk" otherwise.
const requestedStorage = String(process.env.CONNECTOR_SESSION_STORAGE || "")
  .trim()
  .toLowerCase();
const defaultSessionStorage = ["disk", "db"].includes(requestedStorage)
  ? requestedStorage
  : databaseUrl
    ? "db"
    : "disk";

module.exports = {
  env: process.env.NODE_ENV || "development",
  host: process.env.HOST || "0.0.0.0",
  port: Number(process.env.PORT) || 8787,
  log: {
    level: process.env.LOG_LEVEL || "info"
  },
  cors: {
    // Browser clients (the Vyme web app) call this API directly. "*" allows
    // any origin; set CORS_ORIGINS to a comma separated list to lock it down.
    allowedOrigins: process.env.CORS_ORIGINS || "*",
    // Extra request headers allowed in preflight requests.
    allowedHeaders: process.env.CORS_ALLOWED_HEADERS || "",
    allowCredentials: envFlag("CORS_ALLOW_CREDENTIALS", false),
    maxAge: Number(process.env.CORS_MAX_AGE) || 86400
  },
  database: {
    url: databaseUrl,
    migrationsDir: path.join(__dirname, "..", "..", "migrations"),
    // Apply pending SQL migrations when the server starts (disabled for the
    // standalone `npm run migrate` path only if you set DB_AUTO_MIGRATE=false).
    autoMigrate: envFlag("DB_AUTO_MIGRATE", true),
    ssl: envFlag("DATABASE_SSL", false) ? { rejectUnauthorized: false } : undefined
  },
  connectors: {
    firebase: {
      // Needed only for Bearer Firebase ID token auth (authMode "firebase").
      projectId: process.env.FIREBASE_PROJECT_ID || ""
    },
    whatsapp: {
      // Folder holding one JSON auth folder per link (sessionStorage "disk").
      sessionsDir:
        process.env.CONNECTOR_SESSIONS_DIR ||
        path.join(__dirname, "..", "..", "data", "connectors", "sessions"),
      defaultSessionStorage,
      // How long a link/connect request waits for the first QR code or login.
      qrWaitMs: Number(process.env.CONNECTOR_QR_WAIT_MS) || 10000,
      // Re-open saved sessions (linked/disconnected links) at startup.
      restoreOnStart: envFlag("CONNECTOR_RESTORE_SESSIONS", true)
    }
  },
  // YouTube connector: Google OAuth 2.0 client and token encryption key.
  // Redirect URI must be exactly <public backend URL>/api/connectors/youtube/callback.
  youtube: {
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    redirectUri: process.env.GOOGLE_REDIRECT_URI || "",
    returnUrl: process.env.YOUTUBE_RETURN_URL || "",
    tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY || "",
    analyticsEnabled: envFlag("YOUTUBE_ANALYTICS_ENABLED", true)
  },
  // Gmail connector: Google OAuth 2.0 client and token encryption key. The same
  // Google OAuth client as YouTube works; it needs its own redirect URI:
  // <public backend URL>/api/connectors/gmail/callback.
  gmail: {
    clientId: process.env.GMAIL_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GMAIL_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || "",
    redirectUri: process.env.GMAIL_REDIRECT_URI || "",
    returnUrl: process.env.GMAIL_RETURN_URL || "",
    tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY || "",
    sendEnabled: envFlag("GMAIL_SEND_ENABLED", true),
    maxAttachmentBytes: Number(process.env.GMAIL_MAX_ATTACHMENT_BYTES) || 20 * 1024 * 1024
  },
  // Auto-reply agent that runs inside the backend for WhatsApp links. It uses
  // an OpenAI-compatible chat completions API; the model and fallbacks can be
  // overridden per link in the connector settings.
  agent: {
    apiKey: process.env.AGENT_LLM_API_KEY || process.env.OPENAI_API_KEY || "",
    baseUrl: (process.env.AGENT_LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: process.env.AGENT_LLM_MODEL || "gpt-4o-mini",
    maxSteps: Number(process.env.AGENT_MAX_STEPS) || 6,
    maxHistory: Number(process.env.AGENT_MAX_HISTORY) || 20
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
