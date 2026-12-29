// Google OAuth 2.0 and YouTube API helpers. Uses plain fetch (Node 20+), so the
// backend needs no extra packages.

const YOUTUBE_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/youtube",
  "https://www.googleapis.com/auth/yt-analytics.readonly"
];

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";

class GoogleOAuthError extends Error {
  constructor(message, code = "OAUTH_ERROR", statusCode = 400) {
    super(message);
    this.name = "GoogleOAuthError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function isYoutubeOAuthConfigured(config) {
  const yt = config && config.youtube;
  return Boolean(yt && yt.clientId && yt.clientSecret && yt.redirectUri);
}

function buildAuthUrl(config, state) {
  const yt = config.youtube;
  const params = new URLSearchParams({
    client_id: yt.clientId,
    redirect_uri: yt.redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

async function readGoogleError(res) {
  const text = await res.text();
  try {
    const data = JSON.parse(text);
    const message = data.error_description || data.error?.message || data.error || `Google answered HTTP ${res.status}`;
    const code = data.error?.status || data.error || `HTTP_${res.status}`;
    return new GoogleOAuthError(String(message), String(code), res.status === 401 ? 401 : 400);
  } catch {
    return new GoogleOAuthError(text.slice(0, 300) || `Google answered HTTP ${res.status}`, `HTTP_${res.status}`, 400);
  }
}

async function tokenRequest(config, body) {
  const yt = config.youtube;
  const params = new URLSearchParams({
    client_id: yt.clientId,
    client_secret: yt.clientSecret,
    ...body
  });
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: params.toString(),
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw await readGoogleError(res);
  return res.json();
}

function exchangeCode(config, code) {
  return tokenRequest(config, {
    code,
    grant_type: "authorization_code",
    redirect_uri: config.youtube.redirectUri
  });
}

function refreshAccessToken(config, refreshToken) {
  return tokenRequest(config, {
    refresh_token: refreshToken,
    grant_type: "refresh_token"
  });
}

async function revokeToken(token) {
  const res = await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw await readGoogleError(res);
}

async function fetchUserInfo(accessToken) {
  const res = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw await readGoogleError(res);
  return res.json();
}

module.exports = {
  YOUTUBE_SCOPES,
  GoogleOAuthError,
  isYoutubeOAuthConfigured,
  buildAuthUrl,
  exchangeCode,
  refreshAccessToken,
  revokeToken,
  fetchUserInfo
};
