const { ApiError } = require("../../plugins/errors");
const {
  resolveUser,
  hashApiKey,
  generateApiKey,
  generateWebToken,
  generateWebFid,
  extractBearerToken
} = require("../auth");
const { verifyFirebaseIdToken } = require("../firebase");
const { publicDevice } = require("../repository");
const {
  asObject,
  requireString,
  optionalString,
  normalizeFid
} = require("../validate");

const AUTH_MODES = ["api_key", "device", "firebase", "web"];

class UsersService {
  constructor({ repo, config }) {
    this.repo = repo;
    this.config = config;
  }

  authenticate(request) {
    return resolveUser(request, { repo: this.repo, config: this.config });
  }

  // POST /api/connectors/users
  // Creates a user and attaches its first auth mode / device.
  async register(body, request) {
    const input = asObject(body);
    const authMode = requireString(input.authMode, "authMode", { max: 32 }).toLowerCase();
    if (!AUTH_MODES.includes(authMode)) {
      throw new ApiError(
        400,
        "INVALID_AUTH_MODE",
        'authMode must be "api_key", "device", "firebase" or "web"'
      );
    }
    const handle = optionalString(input.handle, "handle", { max: 64 });

    if (authMode === "api_key") {
      const user = await this.repo.createUser(handle);
      const apiKey = generateApiKey();
      const identity = await this.repo.createIdentity({
        userId: user.id,
        authMode: "api_key",
        subject: hashApiKey(apiKey),
        label: optionalString(input.label, "label", { max: 100 }) || "default"
      });
      return {
        user,
        authMode,
        identity,
        apiKey,
        note: "Store apiKey now. It is not shown again. Send it as the x-api-key header."
      };
    }

    if (authMode === "device") {
      const fid = normalizeFid(input.firebaseFid);
      const platform = optionalString(input.platform, "platform", { max: 32 });
      const name = optionalString(input.deviceName, "deviceName", { max: 100 });
      const user = await this.repo.createUser(handle);
      const device = await this.repo.createDevice({ userId: user.id, fid, platform, name });
      return {
        user,
        authMode,
        device: publicDevice(device),
        note: "Send the Firebase installation ID as the x-firebase-fid header."
      };
    }

    // authMode === "web": browser client. The server issues an opaque token
    // (x-web-token) plus a web device row, so link routes work without a
    // Firebase installation ID. The browser keeps the token in localStorage.
    if (authMode === "web") {
      const deviceName =
        optionalString(input.deviceName, "deviceName", { max: 100 }) || "Web browser";
      const platform = optionalString(input.platform, "platform", { max: 32 }) || "web";
      const user = await this.repo.createUser(handle);
      const token = generateWebToken();
      const identity = await this.repo.createIdentity({
        userId: user.id,
        authMode: "web",
        subject: hashApiKey(token),
        label: deviceName
      });
      const device = await this.repo.createDevice({
        userId: user.id,
        fid: generateWebFid(),
        platform,
        name: deviceName
      });
      return {
        user,
        authMode,
        token,
        tokenType: "x-web-token",
        identity: {
          id: identity.id,
          authMode: identity.authMode,
          label: identity.label,
          createdAt: identity.createdAt
        },
        device: publicDevice(device),
        note:
          "Store token in the browser (localStorage) and send it as the x-web-token header. It is not shown again."
      };
    }

    // authMode === "firebase": requires a verified Firebase ID token.
    const projectId = this.config.connectors.firebase.projectId;
    if (!projectId) {
      throw new ApiError(503, "AUTH_MODE_DISABLED", "FIREBASE_PROJECT_ID is not set");
    }
    const token = extractBearerToken(request);
    if (!token) {
      throw new ApiError(401, "UNAUTHORIZED", "authMode firebase needs an Authorization: Bearer <Firebase ID token> header");
    }
    const decoded = await verifyFirebaseIdToken(token, projectId);
    const existing = await this.repo.findIdentity("firebase", decoded.sub);
    if (existing) {
      throw new ApiError(409, "IDENTITY_EXISTS", "this Firebase account is already registered; authenticate directly");
    }
    const user = await this.repo.createUser(handle);
    const identity = await this.repo.createIdentity({
      userId: user.id,
      authMode: "firebase",
      subject: decoded.sub,
      label: decoded.email || decoded.name || null
    });
    return { user, authMode, identity };
  }

  // GET /api/connectors/users/me
  async getMe(auth) {
    const [identities, devices] = await Promise.all([
      this.repo.listIdentities(auth.user.id),
      this.repo.listDevices(auth.user.id)
    ]);
    return {
      user: auth.user,
      authMode: auth.authMode,
      identities: identities.map((identity) => ({
        id: identity.id,
        authMode: identity.authMode,
        label: identity.label,
        createdAt: identity.createdAt,
        lastUsedAt: identity.lastUsedAt
      })),
      devices: devices.map(publicDevice)
    };
  }

  // POST /api/connectors/users/me/devices
  async addDevice(auth, body) {
    const input = asObject(body);
    const fid = normalizeFid(input.firebaseFid);
    const platform = optionalString(input.platform, "platform", { max: 32 });
    const name = optionalString(input.name, "name", { max: 100 });
    const device = await this.repo.createDevice({
      userId: auth.user.id,
      fid,
      platform,
      name
    });
    return { device: publicDevice(device) };
  }

  // POST /api/connectors/users/me/api-keys
  async createApiKey(auth, body) {
    const input = asObject(body);
    const apiKey = generateApiKey();
    const identity = await this.repo.createIdentity({
      userId: auth.user.id,
      authMode: "api_key",
      subject: hashApiKey(apiKey),
      label: optionalString(input.label, "label", { max: 100 }) || "api key"
    });
    return {
      apiKey,
      identity: {
        id: identity.id,
        authMode: identity.authMode,
        label: identity.label,
        createdAt: identity.createdAt
      },
      note: "Store apiKey now. It is not shown again. Send it as the x-api-key header."
    };
  }
}

module.exports = { UsersService };
