"use strict";

/**
 * 아인 디자인 스튜디오 사이트 데이터 API
 *   GET  /api/site  → 최신 data/site.json (GitHub 우선, 실패 시 로컬 파일)
 *   POST /api/site  → 관리자 세션 확인 후 GitHub에 data/site.json 커밋
 *
 * 환경변수: GITHUB_TOKEN (커밋/POST에 필수), ADMIN_PASSWORD (세션 검증)
 * 선택 환경변수: GITHUB_OWNER, GITHUB_REPO, GITHUB_BRANCH
 */

const auth = require("./auth.js");

const OWNER = process.env.GITHUB_OWNER || "Jollyispuppy";
const REPO = process.env.GITHUB_REPO || "ain_design_studio";
const BRANCH = process.env.GITHUB_BRANCH || "main";
const FILE_PATH = "data/site.json";
const MAX_BODY = 3.5 * 1024 * 1024;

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

function contentsUrl(path) {
  return "https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" + path;
}

async function ghGetFile(path) {
  const res = await fetch(contentsUrl(path) + "?ref=" + encodeURIComponent(BRANCH) + "&t=" + Date.now(), {
    headers: ghHeaders(),
    cache: "no-store"
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("GITHUB_GET_" + res.status);
  const json = await res.json();
  const text = Buffer.from(String(json.content || "").replace(/\n/g, ""), "base64").toString("utf8");
  return { sha: json.sha, text: text };
}

async function ghPutFile(path, text, message, sha) {
  const body = {
    message: message,
    content: Buffer.from(text, "utf8").toString("base64"),
    branch: BRANCH
  };
  if (sha) body.sha = sha;
  const res = await fetch(contentsUrl(path), {
    method: "PUT",
    headers: ghHeaders(),
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(function () { return {}; });
  if (!res.ok) {
    const err = new Error("GITHUB_PUT_" + res.status);
    err.status = res.status;
    err.detail = json && json.message;
    throw err;
  }
  return json;
}

function localSite() {
  try {
    const fs = require("fs");
    const path = require("path");
    const candidates = [
      path.join(process.cwd(), "data", "site.json"),
      path.join(process.cwd(), "..", "data", "site.json"),
      path.join(__dirname, "..", "data", "site.json")
    ];
    for (let i = 0; i < candidates.length; i++) {
      try {
        return JSON.parse(fs.readFileSync(candidates[i], "utf8"));
      } catch (e) { /* 다음 후보 */ }
    }
  } catch (e) { /* fs 없음 */ }
  return null;
}

function validate(site) {
  if (!site || typeof site !== "object" || Array.isArray(site)) return "사이트 데이터 형식이 올바르지 않습니다.";
  if (!Array.isArray(site.cases)) return "시공 사례 목록(cases)이 없습니다.";
  if (site.cases.length > 300) return "시공 사례가 너무 많습니다.";
  for (let i = 0; i < site.cases.length; i++) {
    const c = site.cases[i];
    if (!c || typeof c !== "object") return "시공 사례 " + (i + 1) + "번 형식이 올바르지 않습니다.";
    if (!c.id) return "시공 사례 " + (i + 1) + "번에 id가 없습니다.";
    if (!c.title) return "시공 사례 " + (i + 1) + "번에 제목이 없습니다.";
  }
  return null;
}

module.exports = async function handler(req, res) {
  const method = String(req.method || "GET").toUpperCase();

  if (method === "GET" || method === "HEAD") {
    if (token()) {
      try {
        const file = await ghGetFile(FILE_PATH);
        if (file) {
          let data = null;
          try { data = JSON.parse(file.text); } catch (e) { data = null; }
          if (data) return auth.send(res, 200, data);
        }
      } catch (e) { /* 아래 로컬 파일로 폴백 */ }
    }
    const local = localSite();
    if (local) return auth.send(res, 200, local);
    return auth.send(res, 502, {
      error: "SITE_DATA_UNAVAILABLE",
      message: "사이트 데이터를 불러오지 못했습니다. GitHub 토큰 또는 data/site.json을 확인해 주세요."
    });
  }

  if (method === "POST") {
    const authed = auth.verifyToken(auth.parseCookies(req)[auth.COOKIE_NAME]);
    if (!authed) return auth.send(res, 401, { error: "UNAUTHORIZED", message: "다시 로그인해 주세요." });
    if (!token()) {
      return auth.send(res, 503, {
        error: "GITHUB_TOKEN_NOT_SET",
        message: "Vercel 환경변수 GITHUB_TOKEN이 설정되지 않아 저장할 수 없습니다."
      });
    }

    let body;
    try {
      body = await auth.readJson(req);
    } catch (e) {
      return auth.send(res, 400, { error: "INVALID_JSON" });
    }

    const site = body && typeof body === "object" && body.site ? body.site : body;
    const problem = validate(site);
    if (problem) return auth.send(res, 400, { error: "INVALID_SITE", message: problem });

    site.updatedAt = new Date().toISOString();
    if (!Array.isArray(site.library)) site.library = [];

    const text = JSON.stringify(site, null, 2) + "\n";
    if (Buffer.byteLength(text, "utf8") > MAX_BODY) {
      return auth.send(res, 413, { error: "SITE_TOO_LARGE", message: "저장할 내용이 너무 큽니다." });
    }

    const message = "admin: 사이트 내용 업데이트 (" + new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC)";

    try {
      let sha = null;
      try {
        const current = await ghGetFile(FILE_PATH);
        sha = current ? current.sha : null;
      } catch (e) { sha = null; }

      let result;
      try {
        result = await ghPutFile(FILE_PATH, text, message, sha);
      } catch (e) {
        if (e.status === 409 || e.status === 422) {
          const fresh = await ghGetFile(FILE_PATH);
          result = await ghPutFile(FILE_PATH, text, message, fresh ? fresh.sha : null);
        } else {
          throw e;
        }
      }

      const commit = (result && result.commit) || {};
      return auth.send(res, 200, {
        ok: true,
        updatedAt: site.updatedAt,
        commit: { sha: commit.sha || "", url: commit.html_url || "" }
      });
    } catch (e) {
      return auth.send(res, 502, {
        error: "GITHUB_WRITE_FAILED",
        message: "GitHub에 저장하지 못했습니다. " + (e.detail || e.message || "")
      });
    }
  }

  return auth.send(res, 405, { error: "METHOD_NOT_ALLOWED" });
};
