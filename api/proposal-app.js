"use strict";

/**
 * 아인 디자인 스튜디오 · 제안서 생성기 (/proposal/) 서버 사이드 보호 진입점
 *
 *   GET /proposal/ (vercel.json rewrite → /api/proposal-app)
 *     - 세션 쿠키(ain_proposal)가 유효할 때만 제안서 생성기 HTML 본문을 반환한다.
 *     - 미인증 상태에서는 비밀번호 입력 로그인 화면만 반환한다.
 *   앱 HTML은 정적 파일로 두지 않고 api/_proposal-app-html.js( 비노출 모듈 )에서만 읽는다.
 */

const lib = require("./_proposal-lib");
const APP_HTML = require("./_proposal-app-html");
const LOGIN_HTML = require("./_proposal-login-html");

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Vary": "Cookie"
};

module.exports = async function handler(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.end("Method Not Allowed");
    return;
  }

  const authed = lib.isAuthenticated(req);
  const body = authed ? APP_HTML : LOGIN_HTML;

  res.statusCode = 200;
  Object.keys(HTML_HEADERS).forEach(function (k) { res.setHeader(k, HTML_HEADERS[k]); });
  res.setHeader("Content-Length", String(Buffer.byteLength(body, "utf8")));
  res.end(method === "HEAD" ? undefined : body);
};
