// YouTube API client for one connected channel. Access tokens are cached in
// memory and refreshed with the encrypted refresh token when needed. A failed
// refresh (invalid_grant) marks the account for reauthorization.

const { ApiError } = require("../../plugins/errors");
const { decryptToken } = require("./token-vault");
const { refreshAccessToken, GoogleOAuthError } = require("./oauth");

const YOUTUBE_API_URL = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3";
const ANALYTICS_URL = "https://youtubeanalytics.googleapis.com/v2";

const tokenCache = new Map(); // accountId -> { accessToken, expiresAt }
const refreshLocks = new Map(); // accountId -> Promise

function reauthError(message) {
  return new ApiError(
    409,
    "YOUTUBE_REAUTH_REQUIRED",
    message || "YouTube access expired. Open Connectors in the sidebar and reconnect the channel."
  );
}

async function loadRefreshToken(ctx) {
  const encrypted = await ctx.repo.getAccountCredential(ctx.account.id);
  if (!encrypted) throw reauthError("This YouTube account has no saved credentials. Reconnect it from Connectors.");
  return decryptToken(encrypted, ctx.config);
}

async function refreshAccountToken(ctx) {
  const id = ctx.account.id;
  if (refreshLocks.has(id)) return refreshLocks.get(id);
  const task = (async () => {
    const refreshToken = await loadRefreshToken(ctx);
    let tokens;
    try {
      tokens = await refreshAccessToken(ctx.config, refreshToken);
    } catch (err) {
      if (err instanceof GoogleOAuthError && (err.code === "invalid_grant" || /invalid_grant/i.test(err.message))) {
        await ctx.repo
          .updateAccount(id, {
            status: "reauthorization_required",
            lastError: "Google rejected the refresh token. Reconnect YouTube from Connectors."
          })
          .catch(() => {});
        throw reauthError();
      }
      if (err instanceof GoogleOAuthError) {
        throw new ApiError(502, "YOUTUBE_OAUTH_ERROR", `Google token refresh failed: ${err.message}`);
      }
      throw err;
    }
    if (!tokens || !tokens.access_token) {
      throw new ApiError(502, "YOUTUBE_OAUTH_ERROR", "Google did not return an access token.");
    }
    const expiresIn = Number(tokens.expires_in) || 3600;
    const entry = {
      accessToken: tokens.access_token,
      expiresAt: Date.now() + Math.max(expiresIn - 90, 30) * 1000
    };
    tokenCache.set(id, entry);
    return entry;
  })();
  refreshLocks.set(id, task);
  try {
    return await task;
  } finally {
    refreshLocks.delete(id);
  }
}

async function getAccessToken(ctx) {
  const cached = tokenCache.get(ctx.account.id);
  if (cached && cached.expiresAt > Date.now()) return cached.accessToken;
  const fresh = await refreshAccountToken(ctx);
  return fresh.accessToken;
}

function buildUrl(base, pathPart, params) {
  const url = new URL(`${base}${pathPart}`);
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  return url;
}

function googleError(status, data, text) {
  const error = data && data.error;
  const message =
    (error && typeof error === "object" && error.message) ||
    (typeof error === "string" && error) ||
    (data && (data.error_description || data.message)) ||
    (text && text.trim().slice(0, 300)) ||
    `YouTube answered HTTP ${status}`;
  const reasons = []
    .concat(error && typeof error === "object" ? error.errors || [] : [])
    .map((entry) => entry && entry.reason)
    .filter(Boolean);
  return { message, reasons };
}

async function requestUrl(ctx, method, url, options = {}) {
  const { body, headers = {}, retry = true } = options;
  const token = await getAccessToken(ctx);
  const init = {
    method,
    headers: { Accept: "application/json", Authorization: `Bearer ${token}`, ...headers }
  };
  if (body !== undefined) {
    if (Buffer.isBuffer(body) || typeof body === "string") {
      init.body = body;
    } else {
      init.body = JSON.stringify(body);
      init.headers["Content-Type"] = init.headers["Content-Type"] || "application/json";
    }
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new ApiError(502, "YOUTUBE_NETWORK_ERROR", `Cannot reach YouTube: ${err.message}`);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (res.status === 401 && retry) {
    tokenCache.delete(ctx.account.id);
    return requestUrl(ctx, method, url, { ...options, retry: false });
  }
  if (!res.ok) {
    const { message, reasons } = googleError(res.status, data, text);
    if (res.status === 401) {
      throw new ApiError(401, "YOUTUBE_AUTH_FAILED", "YouTube rejected the account token. Reconnect YouTube from Connectors.");
    }
    if (
      res.status === 403 &&
      reasons.some((reason) => /quotaExceeded|rateLimitExceeded|userRateLimitExceeded|dailyLimitExceeded/i.test(reason))
    ) {
      throw new ApiError(429, "YOUTUBE_RATE_LIMITED", "YouTube is limiting requests for this account. Wait and try again.");
    }
    if (res.status === 403 && /insufficientPermissions|forbidden/i.test(`${message} ${reasons.join(" ")}`)) {
      throw new ApiError(403, "YOUTUBE_FORBIDDEN", `YouTube refused this action: ${message}`);
    }
    if (res.status === 404) {
      throw new ApiError(404, "YOUTUBE_NOT_FOUND", message);
    }
    throw new ApiError(res.status >= 500 ? 502 : res.status, "YOUTUBE_API_ERROR", message);
  }
  return data;
}

function createApi(ctx) {
  const call = (method, base, pathPart, params, body, extraHeaders) =>
    requestUrl(ctx, method, buildUrl(base, pathPart, params), {
      body,
      headers: extraHeaders || {}
    });

  return {
    account: ctx.account,
    get: (pathPart, params) => call("GET", YOUTUBE_API_URL, pathPart, params),
    post: (pathPart, params, body) => call("POST", YOUTUBE_API_URL, pathPart, params, body),
    put: (pathPart, params, body) => call("PUT", YOUTUBE_API_URL, pathPart, params, body),
    del: (pathPart, params) => call("DELETE", YOUTUBE_API_URL, pathPart, params),
    uploadVideo: (params, body, contentType) =>
      call("POST", YOUTUBE_UPLOAD_URL, "/videos", params, body, { "Content-Type": contentType }),
    setThumbnail: (params, body, contentType) =>
      call("POST", YOUTUBE_UPLOAD_URL, "/thumbnails/set", params, body, { "Content-Type": contentType }),
    analytics: (params) => call("GET", ANALYTICS_URL, "/reports", params)
  };
}

function clearTokenCache(accountId) {
  if (accountId) tokenCache.delete(accountId);
  else tokenCache.clear();
}

module.exports = { createApi, clearTokenCache };
