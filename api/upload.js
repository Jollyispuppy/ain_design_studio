"use strict";

/**
 * 아인 디자인 스튜디오 이미지 업로드 API
 *   POST /api/upload  { filename, data }  → GitHub uploads/ 에 커밋, 상대 경로 반환
 *
 * data 는 "data:image/jpeg;base64,..." 형식의 data URL 또는 순수 base64.
 * 클라이언트에서 1MB 이하 JPEG로 압축해 보내고, 서버에서도 1.5MB를 넘으면 거절합니다.
 *
 * 환경변수: GITHUB_TOKEN (필수), ADMIN_PASSWORD (세션 검증)
 * 선택 환경변수: GITHUB_OWNER, GITHUB_REPO, GITHUB_BRANCH
 */

const auth = require("./auth.js");

const OWNER = process.env.GITHUB_OWNER || "Jollyispuppy";
const REPO = process.env.GITHUB_REPO || "ain_design_studio";
const BRANCH = process.env.GITHUB_BRANCH || "main";
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const MAX_BODY = 4 * 1024 * 1024;

const MIME_EXT = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif"
};

function token() {
  return (process.env.GITHUB_TOKEN || "").trim();
}

function ghHeaders() {
  return {
    Authorization: "Bearer " + token(),
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ain-design-studio-admin",
    "Content-Type": "application/json"
  };
}

async function ghPutFile(path, base64, message) {
  const res = await fetch(
    "https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" + path,
    {
      method: "PUT",
      headers: ghHeaders(),
      body: JSON.stringify({ message: message, content: base64, branch: BRANCH })
    }
  );
  const json = await res.json().catch(function () { return {}; });
  if (!res.ok) {
    const err = new Error("GITHUB_PUT_" + res.status);
    err.status = res.status;
    err.detail = json && json.message;
    throw err;
  }
  return json;
}

function safeName(name) {
  const base = String(name || "photo")
    .replace(/\.[a-zA-Z0-9]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9가-힣._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return base || "photo";
}

function stamp() {
  const d = new Date();
  function p(n) { return (n < 10 ? "0" : "") + n; }
  return String(d.getFullYear()) + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function random(n) {
  return Math.random().toString(36).slice(2, 2 + (n || 5));
}

module.exports = async function handler(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  if (method === "OPTIONS") return auth.send(res, 204, {});

  if (method !== "POST") {
    return auth.send(res, 405, { error: "METHOD_NOT_ALLOWED" });
  }

  const authed = auth.verifyToken(auth.parseCookies(req)[auth.COOKIE_NAME]);
  if (!authed) return auth.send(res, 401, { error: "UNAUTHORIZED", message: "다시 로그인해 주세요." });
  if (!token()) {
    return auth.send(res, 503, {
      error: "GITHUB_TOKEN_NOT_SET",
      message: "Vercel 환경변수 GITHUB_TOKEN이 설정되지 않아 사진을 올릴 수 없습니다."
    });
  }

  let body;
  try {
    body = await auth.readJson(req);
  } catch (e) {
    return auth.send(res, 400, { error: "INVALID_JSON" });
  }

  let data = body && typeof body === "object" ? String(body.data || "") : "";
  const filename = body && typeof body === "object" ? body.filename : "";

  // base64만 와도 받아준다.
  if (!/^data:/.test(data) && data && !/^[A-Za-z0-9+/=\s]+$/.test(data)) {
    return auth.send(res, 400, { error: "INVALID_IMAGE", message: "이미지 데이터 형식이 올바르지 않습니다." });
  }

  let mime = "image/jpeg";
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,(.*)$/s.exec(data);
  if (match) {
    mime = match[1].toLowerCase();
    data = match[2];
  } else if (/^data:/.test(data)) {
    return auth.send(res, 400, { error: "INVALID_IMAGE", message: "base64 이미지가 아닙니다." });
  }

  const ext = MIME_EXT[mime];
  if (!ext) {
    return auth.send(res, 400, { error: "UNSUPPORTED_TYPE", message: "JPEG · PNG · WEBP 이미지만 올릴 수 있습니다." });
  }

  const clean = data.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
    return auth.send(res, 400, { error: "INVALID_IMAGE", message: "이미지 데이터가 손상되었습니다." });
  }

  const buf = Buffer.from(clean, "base64");
  if (!buf.length) return auth.send(res, 400, { error: "EMPTY_IMAGE" });
  if (buf.length > MAX_IMAGE_BYTES) {
    return auth.send(res, 413, {
      error: "IMAGE_TOO_LARGE",
      message: "사진 한 장은 1MB 이하로 압축해 주세요. (현재 " + Math.round(buf.length / 1024) + "KB)"
    });
  }
  if (Buffer.byteLength(clean, "utf8") > MAX_BODY) {
    return auth.send(res, 413, { error: "UPLOAD_TOO_LARGE" });
  }

  const path = "uploads/" + stamp() + "-" + safeName(filename) + "-" + random(5) + "." + ext;
  const message = "admin: 사진 업로드 (" + path + ")";

  try {
    const result = await ghPutFile(path, clean, message);
    const commit = (result && result.commit) || {};
    return auth.send(res, 200, {
      ok: true,
      path: "/" + path,
      file: path,
      size: buf.length,
      mime: mime,
      commit: { sha: commit.sha || "", url: commit.html_url || "" }
    });
  } catch (e) {
    return auth.send(res, 502, {
      error: "GITHUB_WRITE_FAILED",
      message: "사진을 GitHub에 올리지 못했습니다. " + (e.detail || e.message || "")
    });
  }
};
