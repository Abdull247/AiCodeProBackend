// Gmail connector service: Google OAuth connect/callback, multiple Google
// accounts per user, default account, disconnection, and the agent toolset.

const crypto = require("crypto");
const { ApiError } = require("../../plugins/errors");
const { asObject, ensureUuid, optionalString, truncate } = require("../validate");
const {
  GMAIL_SCOPES,
  isGmailOAuthConfigured,
  buildAuthUrl,
  exchangeCode,
  revokeToken,
  fetchUserInfo
} = require("./oauth");
const { isTokenVaultConfigured, encryptToken, decryptToken } = require("../youtube/token-vault");
const { createApi, clearTokenCache } = require("./client");
const { runTool, listTools } = require("./tools");

const GMAIL_PROFILE_URL = "https://gmail.googleapis.com/gmail/v1/users/me/profile";

function isHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function buildReturnUrl(target, params) {
  if (!target || !isHttpUrl(target)) return null;
  const url = new URL(target);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function htmlPage(title, message) {
  const safe = (text) =>
    String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe(title)}</title>
<style>body{font-family:system-ui,sans-serif;background:#111;color:#eee;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}main{max-width:420px;padding:24px;text-align:center}p{color:#aaa;line-height:1.5}</style>
</head><body><main><h1>${safe(title)}</h1><p>${safe(message)}</p><p>You can close this tab and return to Vyme.</p></main></body></html>`;
}

class GmailService {
  constructor({ repo, config, logger }) {
    this.repo = repo;
    this.config = config;
    this.logger = logger;
  }

  isConfigured() {
    return isGmailOAuthConfigured(this.config) && isTokenVaultConfigured(this.config);
  }

  missingConfig() {
    const missing = [];
    const g = this.config.gmail || {};
    if (!g.clientId) missing.push("GMAIL_CLIENT_ID or GOOGLE_CLIENT_ID");
    if (!g.clientSecret) missing.push("GMAIL_CLIENT_SECRET or GOOGLE_CLIENT_SECRET");
    if (!g.redirectUri) missing.push("GMAIL_REDIRECT_URI");
    if (!isTokenVaultConfigured(this.config)) missing.push("TOKEN_ENCRYPTION_KEY");
    return missing;
  }

  assertConfigured() {
    if (!isGmailOAuthConfigured(this.config)) {
      throw new ApiError(
        503,
        "GMAIL_NOT_CONFIGURED",
        `Gmail is not configured on the server. Set ${this.missingConfig().join(", ")}.`
      );
    }
    if (!isTokenVaultConfigured(this.config)) {
      throw new ApiError(
        503,
        "TOKEN_ENCRYPTION_KEY_INVALID",
        "TOKEN_ENCRYPTION_KEY is missing or is not a 32-byte base64 key. Generate one with: openssl rand -base64 32"
      );
    }
  }

  serializeAccount(account) {
    return {
      id: account.id,
      provider: account.provider,
      email: account.email || account.providerAccountId || null,
      name: account.displayName || null,
      title: account.email || account.displayName || account.providerAccountId || null,
      avatarUrl: account.avatarUrl || null,
      status: account.status,
      grantedScopes: account.grantedScopes || [],
      isDefault: Boolean(account.isDefault),
      lastError: account.lastError || null,
      messagesTotal: account.metadata?.messagesTotal ?? null,
      threadsTotal: account.metadata?.threadsTotal ?? null,
      connectedAt: account.connectedAt || account.createdAt || null,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt
    };
  }

  // POST /gmail/connect -> { url, state, ... } for the browser to open.
  async connect(auth, body) {
    this.assertConfigured();
    const input = asObject(body);
    const requested = optionalString(input.returnUrl, "returnUrl", { max: 2048 });
    if (requested && !isHttpUrl(requested)) {
      throw new ApiError(400, "INVALID_RETURN_URL", "returnUrl must start with http:// or https://");
    }
    const redirectUrl = requested || this.config.gmail.returnUrl || null;
    const state = crypto.randomBytes(24).toString("hex");
    await this.repo.createOAuthState({
      state,
      userId: auth.user.id,
      provider: "gmail",
      redirectUrl
    });
    return {
      url: buildAuthUrl(this.config, state),
      state,
      expiresInSeconds: 600,
      redirectUri: this.config.gmail.redirectUri,
      scopes: GMAIL_SCOPES
    };
  }

  // GET /gmail/callback?code=...&state=... : never throws for OAuth errors, so
  // the browser gets a clear answer in the redirect or HTML page.
  async callback(query) {
    const q = query || {};
    const state = String(q.state || "").trim();
    let pending = null;
    if (state) {
      try {
        pending = await this.repo.consumeOAuthState(state, "gmail");
      } catch (err) {
        this.logger.warn({ err: { message: err.message } }, "gmail oauth state lookup failed");
      }
    }
    const target = (pending && pending.redirectUrl) || this.config.gmail.returnUrl || null;
    const fail = (code, message) => ({
      ok: false,
      code,
      message,
      redirectUrl: buildReturnUrl(target, { gmail: "error", code, message })
    });

    if (q.error) {
      return fail("access_denied", String(q.error_description || q.error));
    }
    if (!pending) {
      return fail("invalid_state", "The Gmail sign-in expired or was already used. Try again from Connectors.");
    }
    if (!q.code) {
      return fail("missing_code", "Google did not send an authorization code.");
    }
    try {
      if (!isGmailOAuthConfigured(this.config)) {
        throw new Error("Gmail OAuth is not configured on the server.");
      }
      const tokens = await exchangeCode(this.config, String(q.code));
      const accessToken = tokens.access_token;
      if (!accessToken) throw new Error("Google did not return an access token.");

      let info;
      try {
        info = await fetchUserInfo(accessToken);
      } catch (err) {
        throw new Error(`Could not read the Google account details: ${err.message}`);
      }
      const email = String(info?.email || "").trim();
      if (!email) {
        throw new Error("Google did not return an email address. Connect with a Gmail account.");
      }

      // Confirm Gmail is enabled for the account and read the mailbox profile.
      let profile = null;
      try {
        const res = await fetch(GMAIL_PROFILE_URL, {
          headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
          signal: AbortSignal.timeout(20000)
        });
        const text = await res.text();
        let data = null;
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = null;
        }
        if (!res.ok) {
          const message = data?.error?.message || `Gmail answered HTTP ${res.status}`;
          throw new Error(message);
        }
        profile = data;
      } catch (err) {
        throw new Error(`This Google account cannot use Gmail: ${err.message}`);
      }

      let encrypted = null;
      if (tokens.refresh_token) {
        encrypted = encryptToken(tokens.refresh_token, this.config);
      } else {
        // Google may skip the refresh token on reauthorization. That is fine
        // only when this email already has stored credentials.
        const accounts = await this.repo.listAccounts(pending.userId, "gmail");
        const existing = accounts.find((account) => account.providerAccountId === email.toLowerCase());
        if (!existing) {
          throw new Error(
            "Google did not return a refresh token. Remove Vyme from the Google account permissions, then connect again."
          );
        }
      }

      const scopes = String(tokens.scope || "")
        .split(/\s+/)
        .map((scope) => scope.trim())
        .filter(Boolean);
      await this.repo.upsertAccountWithCredentials({
        userId: pending.userId,
        provider: "gmail",
        providerAccountId: email.toLowerCase(),
        displayName: info?.name || email,
        handle: null,
        email,
        avatarUrl: info?.picture || null,
        grantedScopes: scopes,
        metadata: {
          messagesTotal: profile?.messagesTotal ?? null,
          threadsTotal: profile?.threadsTotal ?? null,
          historyId: profile?.historyId ?? null
        },
        refreshTokenEncrypted: encrypted
      });
      clearTokenCache();
      return { ok: true, redirectUrl: buildReturnUrl(target, { gmail: "connected" }) };
    } catch (err) {
      this.logger.warn({ err: { message: err.message } }, "gmail oauth callback failed");
      return fail(err.code || "callback_failed", err.message || "Gmail connection failed.");
    }
  }

  callbackPage(result) {
    if (result.ok) {
      return htmlPage("Gmail connected", "Vyme can now manage this Gmail account.");
    }
    return htmlPage("Gmail connection failed", result.message || "The Gmail connection failed.");
  }

  async listAccounts(auth) {
    const accounts = await this.repo.listAccounts(auth.user.id, "gmail");
    return { accounts: accounts.map((account) => this.serializeAccount(account)) };
  }

  async getOwnedAccount(auth, rawId) {
    const id = ensureUuid(rawId, { code: "INVALID_ACCOUNT_ID", message: "account id must be a UUID" });
    const account = await this.repo.getAccount(id);
    if (!account || account.userId !== auth.user.id || account.provider !== "gmail") {
      throw new ApiError(404, "ACCOUNT_NOT_FOUND", "this Gmail account does not exist");
    }
    return account;
  }

  async setDefault(auth, rawId) {
    const account = await this.getOwnedAccount(auth, rawId);
    const updated = await this.repo.setDefaultAccount(auth.user.id, "gmail", account.id);
    return { account: this.serializeAccount(updated || account) };
  }

  async remove(auth, rawId) {
    const account = await this.getOwnedAccount(auth, rawId);
    try {
      const encrypted = await this.repo.getAccountCredential(account.id);
      if (encrypted) {
        const refreshToken = decryptToken(encrypted, this.config);
        await revokeToken(refreshToken);
      }
    } catch (err) {
      this.logger.warn({ accountId: account.id, err: { message: err.message } }, "gmail token revoke failed");
    }
    await this.repo.deleteAccount(account.id);
    clearTokenCache(account.id);
    return { ok: true, id: account.id };
  }

  // POST /gmail/accounts/:id/tools/:tool
  async runTool(auth, rawId, toolName, body) {
    const account = await this.getOwnedAccount(auth, rawId);
    if (account.status === "reauthorization_required") {
      throw new ApiError(
        409,
        "GMAIL_REAUTH_REQUIRED",
        "Gmail access expired. Open Connectors in the sidebar and reconnect the account."
      );
    }
    const api = createApi({ account, config: this.config, repo: this.repo, logger: this.logger });
    try {
      return await runTool(
        { api, account, config: this.config, repo: this.repo, logger: this.logger },
        String(toolName || ""),
        asObject(body)
      );
    } catch (err) {
      if (err.code === "TOOL_NOT_FOUND") {
        throw new ApiError(404, "TOOL_NOT_FOUND", err.message);
      }
      if (err instanceof ApiError) throw err;
      throw new ApiError(502, "TOOL_FAILED", truncate(err.message || "the Gmail tool failed"));
    }
  }

  listTools() {
    return listTools();
  }
}

module.exports = { GmailService };
