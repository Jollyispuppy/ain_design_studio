"use strict";

/**
 * 아인 디자인 스튜디오 · 제안서 생성기(/proposal/) 인증 API
 *
 *   POST   /api/proposal-auth  { password }  → 세션 쿠키(ain_proposal) 발급
 *   GET    /api/proposal-auth                → 로그인 상태 확인
 *   DELETE /api/proposal-auth                → 로그아웃(세션 쿠키 삭제)
 *
 * 환경변수: PROPOSAL_PASSWORD (필수) — Vercel 프로젝트 환경변수에만 저장
 * 세션 쿠키: HttpOnly; Secure; SameSite=Lax, HMAC-SHA256 서명
 */

const lib = require("./_proposal-lib");

module.exports = async function handler(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  const configured = lib.isConfigured();

  if (method === "GET") {
    const authed = configured && lib.verifyToken(lib.parseCookies(req)[lib.COOKIE_NAME]);
    return lib.sendJson(res, 200, { ok: true, configured: configured, authenticated: !!authed });
  }

  if (method === "DELETE") {
    return lib.sendJson(
      res,
      200,
      { ok: true, authenticated: false },
      { "Set-Cookie": lib.cookieHeader(req, "", 0) }
    );
  }

  if (method === "POST") {
    if (!configured) {
      return lib.sendJson(res, 503, {
        error: "PROPOSAL_PASSWORD_NOT_SET",
        message: "아직 비밀번호가 설정되지 않았습니다. 관리자에게 문의해 주세요."
      });
    }
    let body;
    try {
      body = await lib.readJson(req);
    } catch (e) {
      return lib.sendJson(res, 400, { error: "INVALID_JSON" });
    }
    const input = body && typeof body === "object" ? body.password : "";
    if (!lib.samePassword(input)) {
      // 무차별 대입 완화: 실패 시 잠깐 지연
      await new Promise(function (r) { setTimeout(r, 600); });
      return lib.sendJson(res, 401, {
        error: "INVALID_PASSWORD",
        message: "비밀번호가 올바르지 않습니다."
      });
    }
    return lib.sendJson(
      res,
      200,
      { ok: true, authenticated: true },
      { "Set-Cookie": lib.cookieHeader(req, lib.makeToken(lib.SESSION_SECONDS), lib.SESSION_SECONDS) }
    );
  }

  return lib.sendJson(res, 405, { error: "METHOD_NOT_ALLOWED" });
};
