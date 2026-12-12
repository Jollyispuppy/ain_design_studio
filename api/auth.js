"use strict";

/**
 * 아인 디자인 스튜디오 관리자 인증
 *   POST   /api/auth  { password }  → 세션 쿠키 발급
 *   GET    /api/auth                → 로그인 상태 확인
 *   DELETE /api/auth                → 로그아웃
 *
 * 환경변수: ADMIN_PASSWORD (필수)
 * 세션 쿠키: HttpOnly; Secure; SameSite=Lax, HMAC-SHA256 서명
 */

const crypto = require("crypto");

const COOKIE_NAME = "ain_admin";
const SESSION_SECONDS = 60 * 60 * 24 * 7; // 7일
const KEY_SUFFIX = "|ain-admin-session-v1";

function adminPassword() {
  return (process.env.ADMIN_PASSWORD || "").trim();
}

function signKey() {
  return crypto.createHash("sha256").update(adminPassword() + KEY_SUFFIX).digest();
}

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(str) {
  const s = String(str).replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(s + "===".slice((s.length + 3) % 4), "base64");
}

function sign(payload) {
  return b64url(crypto.createHmac("sha256", signKey()).update(payload).digest());
}

function makeToken(ttlSeconds) {
  const exp = Math.floor(Date.now() / 1000) + Math.floor(ttlSeconds || SESSION_SECONDS);
  const payload = b64url(JSON.stringify({ exp }));
  return payload + "." + sign(payload);
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expected = sign(parts[0]);
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  let data;
  try {
    data = JSON.parse(fromB64url(parts[0]).toString("utf8"));
  } catch (e) {
    return false;
  }
  return !!data && typeof data.exp === "number" && data.exp > Math.floor(Date.now() / 1000);
}

function samePassword(input) {
  const expected = adminPassword();
  if (!expected) return false;
  const a = crypto.createHash("sha256").update(String(input == null ? "" : input), "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

function parseCookies(req) {
  const out = {};
  const raw = (req && req.headers && req.headers.cookie) || "";
  raw.split(";").forEach(function (part) {
    const i = part.indexOf("=");
    if (i < 0) return;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

function isLocalHost(req) {
  const host = String((req && req.headers && (req.headers.host || req.headers["x-forwarded-host"])) || "");
  return host.indexOf("localhost") === 0 || host.indexOf("127.0.0.1") === 0 || host.indexOf("[::1]") === 0;
}

function cookie(req, value, maxAge) {
  const bits = [
    COOKIE_NAME + "=" + encodeURIComponent(value),
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=" + String(maxAge)
  ];
  if (!isLocalHost(req)) bits.push("Secure");
  return bits.join("; ");
}

async function readJson(req) {
  if (req.body !== undefined && req.body !== null && req.body !== "") {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
    const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body);
    return raw ? JSON.parse(raw) : {};
  }
  const chunks = [];
  for await (const c of req) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function send(res, status, body, headers) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  if (headers) Object.keys(headers).forEach(function (k) { res.setHeader(k, headers[k]); });
  res.end(payload);
}

module.exports = async function handler(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  const configured = !!adminPassword();

  if (method === "GET") {
    const authed = configured && verifyToken(parseCookies(req)[COOKIE_NAME]);
    return send(res, 200, { ok: true, configured: configured, authenticated: !!authed });
  }

  if (method === "DELETE") {
    return send(res, 200, { ok: true, authenticated: false }, { "Set-Cookie": cookie(req, "", 0) });
  }

  if (method === "POST") {
    if (!configured) {
      return send(res, 503, {
        error: "ADMIN_PASSWORD_NOT_SET",
        message: "Vercel 환경변수 ADMIN_PASSWORD가 아직 설정되지 않았습니다."
      });
    }
    let body;
    try {
      body = await readJson(req);
    } catch (e) {
      return send(res, 400, { error: "INVALID_JSON" });
    }
    const input = body && typeof body === "object" ? body.password : "";
    if (!samePassword(input)) {
      // 무차별 대입 완화: 실패 시 잠깐 지연
      await new Promise(function (r) { setTimeout(r, 600); });
      return send(res, 401, { error: "INVALID_PASSWORD", message: "비밀번호가 올바르지 않습니다." });
    }
    return send(res, 200, { ok: true, authenticated: true },
      { "Set-Cookie": cookie(req, makeToken(SESSION_SECONDS), SESSION_SECONDS) });
  }

  return send(res, 405, { error: "METHOD_NOT_ALLOWED" });
};

module.exports.verifyToken = verifyToken;
module.exports.parseCookies = parseCookies;
module.exports.readJson = readJson;
module.exports.send = send;
module.exports.COOKIE_NAME = COOKIE_NAME;
