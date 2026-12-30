// Google OAuth 2.0 helpers for the Gmail connector. Uses plain fetch (Node
// 20+), so the backend needs no extra packages.

const GMAIL_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://mail.google.com/"
];

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";

class GmailOAuthError extends Error {
  constructor(message, code = "OAUTH_ERROR", statusCode = 400) {
    super(message);
    this.name = "GmailOAuthError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function isGmailOAuthConfigured(config) {
  const g = config && config.gmail;
  return Boolean(g && g.clientId && g.clientSecret && g.redirectUri);
}

function buildAuthUrl(config, state) {
  const g = config.gmail;
  const params = new URLSearchParams({
    client_id: g.clientId,
    redirect_uri: g.redirectUri,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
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
    return new GmailOAuthError(String(message), String(code), res.status === 401 ? 401 : 400);
  } catch {
    return new GmailOAuthError(text.slice(0, 300) || `Google answered HTTP ${res.status}`, `HTTP_${res.status}`, 400);
  }
}

async function tokenRequest(config, body) {
  const g = config.gmail;
  const params = new URLSearchParams({
    client_id: g.clientId,
    client_secret: g.clientSecret,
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
    redirect_uri: config.gmail.redirectUri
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
  GMAIL_SCOPES,
  GmailOAuthError,
  isGmailOAuthConfigured,
  buildAuthUrl,
  exchangeCode,
  refreshAccessToken,
  revokeToken,
  fetchUserInfo
};
