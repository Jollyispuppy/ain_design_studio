"use strict";

/**
 * 아인 디자인 스튜디오 · 인테리어 제안서 생성기 (/proposal/) 인증 라이브러리
 *
 *   - 비밀번호는 Vercel 환경변수 PROPOSAL_PASSWORD 에서만 읽는다.
 *     (저장소·프론트엔드 HTML/JS에는 절대 하드코딩하지 않는다)
 *   - 세션 쿠키: ain_proposal  HttpOnly; Secure(로컬 제외); SameSite=Lax
 *     HMAC-SHA256 서명 토큰(만료 7일). 서명 키는 비밀번호에서 파생되므로
 *     PROPOSAL_PASSWORD를 바꾸면 기존 세션 쿠키도 모두 무효가 된다.
 *   - /api/auth.js(관리자 페이지)의 패턴을 참고해 제안서 전용으로 분리했다.
 */

const crypto = require("crypto");

const COOKIE_NAME = "ain_proposal";
const SESSION_SECONDS = 60 * 60 * 24 * 7; // 7일
const KEY_SUFFIX = "|ain-proposal-session-v1";

function proposalPassword() {
  return String(process.env.PROPOSAL_PASSWORD || "").trim();
}

function isConfigured() {
  return proposalPassword().length > 0;
}

function signKey() {
  return crypto.createHash("sha256").update(proposalPassword() + KEY_SUFFIX).digest();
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
  const payload = b64url(JSON.stringify({ v: 1, exp: exp }));
  return payload + "." + sign(payload);
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return false;
  if (!isConfigured()) return false;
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
  return !!data && data.v === 1 && typeof data.exp === "number" && data.exp > Math.floor(Date.now() / 1000);
}

function samePassword(input) {
  const expected = proposalPassword();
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
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch (e) {
        out[k] = v;
      }
    }
  });
  return out;
}

function isLocalHost(req) {
  const host = String((req && req.headers && (req.headers.host || req.headers["x-forwarded-host"])) || "");
  return host.indexOf("localhost") === 0 || host.indexOf("127.0.0.1") === 0 || host.indexOf("[::1]") === 0;
}

function cookieHeader(req, value, maxAge) {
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

function sendJson(res, status, body, headers) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (headers) Object.keys(headers).forEach(function (k) { res.setHeader(k, headers[k]); });
  res.end(payload);
}

function isAuthenticated(req) {
  return isConfigured() && verifyToken(parseCookies(req)[COOKIE_NAME]);
}

module.exports = {
  COOKIE_NAME: COOKIE_NAME,
  SESSION_SECONDS: SESSION_SECONDS,
  proposalPassword: proposalPassword,
  isConfigured: isConfigured,
  makeToken: makeToken,
  verifyToken: verifyToken,
  samePassword: samePassword,
  parseCookies: parseCookies,
  cookieHeader: cookieHeader,
  readJson: readJson,
  sendJson: sendJson,
  isAuthenticated: isAuthenticated
};
