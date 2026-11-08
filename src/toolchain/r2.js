const crypto = require("crypto");
const https = require("https");
const { URL } = require("url");
const config = require("../config");

function isConfigured() {
  const r2 = config.r2;
  return Boolean(r2.accessKeyId && r2.secretAccessKey && r2.bucket && r2.endpoint);
}

function publicUrlFor(objectKey) {
  const key = String(objectKey || "").replace(/^\/+/, "");
  if (!key) return "";
  if (config.r2.publicUrl) return `${config.r2.publicUrl}/${key}`;
  const endpoint = String(config.r2.endpoint || "").replace(/\/+$/, "");
  if (!endpoint || !config.r2.bucket) return "";
  return `${endpoint}/${config.r2.bucket}/${key}`;
}

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function amzDate(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

function objectUrl(objectKey) {
  const endpoint = String(config.r2.endpoint || "").replace(/\/+$/, "");
  const key = String(objectKey || "").replace(/^\/+/, "");
  return new URL(`${endpoint}/${config.r2.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`);
}

function signHeaders({ method, objectKey, body, contentType, extraHeaders }) {
  const url = objectUrl(objectKey);
  const now = new Date();
  const amz = amzDate(now);
  const datestamp = amz.slice(0, 8);
  const region = config.r2.region || "auto";
  const service = "s3";
  const payloadHash = sha256Hex(body || Buffer.alloc(0));
  const headers = {
    host: url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amz,
    ...(contentType ? { "content-type": contentType } : {}),
    ...(extraHeaders || {})
  };
  if (body && body.length) {
    headers["content-length"] = String(body.length);
  }
  const signedNames = Object.keys(headers)
    .map((name) => name.toLowerCase())
    .sort();
  const canonicalHeaders = signedNames.map((name) => `${name}:${headers[name]}\n`).join("");
  const signedHeaders = signedNames.join(";");
  const canonical = [
    method,
    url.pathname,
    url.searchParams.toString(),
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join("\n");
  const credentialScope = `${datestamp}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amz, credentialScope, sha256Hex(canonical)].join("\n");
  const kDate = hmac(`AWS4${config.r2.secretAccessKey}`, datestamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${config.r2.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { url, headers };
}

function request({ method, objectKey, body, contentType }) {
  const { url, headers } = signHeaders({ method, objectKey, body, contentType });
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method,
        headers
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          resolve({ status: res.statusCode || 0, headers: res.headers, body: buf });
        });
      }
    );
    req.on("error", reject);
    if (body && body.length) req.write(body);
    req.end();
  });
}

async function putObject(objectKey, body, contentType) {
  if (!isConfigured()) {
    const err = new Error("Cloudflare R2 is not configured");
    err.code = "R2_NOT_CONFIGURED";
    throw err;
  }
  const result = await request({
    method: "PUT",
    objectKey,
    body,
    contentType: contentType || "application/octet-stream"
  });
  if (result.status >= 300) {
    const err = new Error(`R2 PUT failed (${result.status}): ${result.body.toString("utf8").slice(0, 400)}`);
    err.code = "R2_PUT_FAILED";
    throw err;
  }
  return publicUrlFor(objectKey);
}

async function getObjectBuffer(objectKey) {
  if (!isConfigured()) return null;
  const result = await request({ method: "GET", objectKey, body: Buffer.alloc(0) });
  if (result.status === 404) return null;
  if (result.status >= 300) {
    const err = new Error(`R2 GET failed (${result.status})`);
    err.code = "R2_GET_FAILED";
    throw err;
  }
  return result.body;
}

async function headObject(objectKey) {
  if (!isConfigured()) return null;
  const result = await request({ method: "HEAD", objectKey, body: Buffer.alloc(0) });
  if (result.status === 404) return null;
  if (result.status >= 300) return null;
  return { contentLength: result.headers["content-length"] };
}

module.exports = {
  isConfigured,
  publicUrlFor,
  putObject,
  getObjectBuffer,
  headObject
};
