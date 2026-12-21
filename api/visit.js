"use strict";

/**
 * 아인 디자인 스튜디오 방문자 통계 API
 *   POST /api/visit  → 공개. 페이지 방문 1회 집계 (봇 제외, KST 일별 UV/PV)
 *   GET  /api/visit  → 관리자 세션 필요. 최근 30일 통계 반환
 *
 * 저장소: Upstash Redis (REST)
 *   Vercel Storage Marketplace(Upstash for Redis) 연동 환경변수
 *   UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
 *   (구 Vercel KV 형식 KV_REST_API_URL / KV_REST_API_TOKEN 도 함께 지원)
 *
 * 개인정보: IP 원문은 저장하지 않고 SHA-256 해시만 일별 Set에 남긴다.
 * 키 구조:
 *   ain:uv:YYYY-MM-DD  (Set)  그날의 고유 방문자 해시 · TTL 45일
 *   ain:pv:YYYY-MM-DD  (Str)  그날의 조회수          · TTL 45일
 *   ain:uv:total       (Str)  누적 고유 방문자 수
 *   ain:pv:total       (Str)  누적 조회수
 */

const crypto = require("crypto");
const auth = require("./auth.js");

const KST_OFFSET_MS = 9 * 60 * 60 * 1000; // Asia/Seoul은 서머타임 없음
const TTL_SECONDS = 45 * 24 * 60 * 60;   // 45일
const DAYS = 30;
const PREFIX = "ain";
const TOTAL_UV = PREFIX + ":uv:total";
const TOTAL_PV = PREFIX + ":pv:total";

// 봇·크롤러·모니터링·스크립트 접근은 집계하지 않는다.
const BOT_RE = /bot|crawler|spider|slurp|headless|phantomjs|puppeteer|playwright|lighthouse|pagespeed|bingpreview|facebookexternalhit|twitterbot|slackbot|whatsapp|telegrambot|discordbot|applebot|curl\/|wget\/|python-requests|python-urllib|aiohttp|httpx|axios\/|node-fetch|undici|go-http-client|java\/|okhttp|libwww-perl|scrapy|postman|insomnia|uptime|pingdom|statuscake|better ?uptime|monitoring|check_http|nagios|zabbix/i;

function redisConfig() {
  const url = String(
    process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || ""
  ).trim().replace(/\/+$/, "");
  const token = String(
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || ""
  ).trim();
  return { url: url, token: token, configured: !!(url && token) };
}

async function redisPipeline(commands) {
  const cfg = redisConfig();
  if (!cfg.configured) throw new Error("REDIS_NOT_CONFIGURED");
  const res = await fetch(cfg.url + "/pipeline", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + cfg.token,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(commands),
    cache: "no-store"
  });
  if (!res.ok) throw new Error("REDIS_HTTP_" + res.status);
  const json = await res.json();
  if (!Array.isArray(json)) throw new Error("REDIS_BAD_RESPONSE");
  return json;
}

function kstDateString(ts) {
  const t = ts == null ? Date.now() : ts;
  return new Date(t + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(dateStr, delta) {
  const t = Date.parse(dateStr + "T00:00:00Z");
  return new Date(t + delta * 86400000).toISOString().slice(0, 10);
}

function uvKey(date) { return PREFIX + ":uv:" + date; }
function pvKey(date) { return PREFIX + ":pv:" + date; }

function clientIp(req) {
  const h = (req && req.headers) || {};
  // Vercel이 붙이는 헤더를 우선 사용해 클라이언트가 x-forwarded-for를 위조하지 못하게 한다.
  const vercelFwd = String(h["x-vercel-forwarded-for"] || "").trim();
  if (vercelFwd) return vercelFwd.split(",")[0].trim();
  const real = String(h["x-real-ip"] || "").trim();
  if (real) return real;
  const xff = String(h["x-forwarded-for"] || "").trim();
  if (xff) return xff.split(",")[0].trim();
  return String((req && req.socket && req.socket.remoteAddress) || "unknown");
}

function visitorHash(ip, ua, date) {
  return crypto.createHash("sha256").update(ip + "|" + ua + "|" + date, "utf8").digest("hex");
}

function numOf(entry) {
  if (!entry || entry.error) return 0;
  const n = Number(entry.result);
  return isFinite(n) && n > 0 ? n : 0;
}

async function handlePost(req, res) {
  const ua = String((req && req.headers && req.headers["user-agent"]) || "").trim();
  if (!ua || BOT_RE.test(ua)) {
    return auth.send(res, 200, { ok: true, counted: false });
  }

  if (!redisConfig().configured) {
    return auth.send(res, 503, {
      error: "REDIS_NOT_CONFIGURED",
      message: "방문자 저장소(Upstash Redis)가 아직 연결되지 않았습니다."
    });
  }

  const date = kstDateString();
  const hash = visitorHash(clientIp(req), ua, date);

  try {
    const out = await redisPipeline([
      ["SADD", uvKey(date), hash],
      ["EXPIRE", uvKey(date), TTL_SECONDS],
      ["INCR", pvKey(date)],
      ["EXPIRE", pvKey(date), TTL_SECONDS],
      ["INCR", TOTAL_PV]
    ]);
    const isNew = !!(out[0] && Number(out[0].result) === 1);
    if (isNew) {
      await redisPipeline([["INCR", TOTAL_UV]]);
    }
    return auth.send(res, 200, { ok: true, counted: true });
  } catch (e) {
    return auth.send(res, 502, {
      error: "REDIS_WRITE_FAILED",
      message: "방문자를 기록하지 못했습니다."
    });
  }
}

async function handleGet(req, res) {
  const passwordSet = !!String(process.env.ADMIN_PASSWORD || "").trim();
  const authed = passwordSet && auth.verifyToken(auth.parseCookies(req)[auth.COOKIE_NAME]);
  if (!authed) {
    return auth.send(res, 401, { error: "UNAUTHORIZED", message: "관리자 로그인이 필요합니다." });
  }

  if (!redisConfig().configured) {
    return auth.send(res, 503, {
      error: "REDIS_NOT_CONFIGURED",
      message: "방문자 저장소(Upstash Redis)가 아직 연결되지 않았습니다."
    });
  }

  const today = kstDateString();
  const dates = [];
  for (let i = DAYS - 1; i >= 0; i--) dates.push(addDays(today, -i));

  const cmds = [];
  dates.forEach(function (d) {
    cmds.push(["SCARD", uvKey(d)]);
    cmds.push(["GET", pvKey(d)]);
  });
  cmds.push(["GET", TOTAL_UV]);
  cmds.push(["GET", TOTAL_PV]);

  try {
    const out = await redisPipeline(cmds);
    const days = dates.map(function (d, i) {
      return {
        date: d,
        visitors: numOf(out[i * 2]),
        views: numOf(out[i * 2 + 1])
      };
    });

    function summarize(list) {
      let visitors = 0, views = 0;
      list.forEach(function (x) { visitors += x.visitors; views += x.views; });
      return {
        from: list[0].date,
        to: list[list.length - 1].date,
        visitors: visitors,
        views: views
      };
    }

    return auth.send(res, 200, {
      ok: true,
      timezone: "Asia/Seoul",
      generatedAt: new Date().toISOString(),
      today: days[days.length - 1],
      yesterday: days[days.length - 2],
      last7Days: summarize(days.slice(-7)),
      last30Days: summarize(days),
      total: {
        visitors: numOf(out[DAYS * 2]),
        views: numOf(out[DAYS * 2 + 1])
      },
      days: days
    });
  } catch (e) {
    return auth.send(res, 502, {
      error: "REDIS_READ_FAILED",
      message: "방문자 통계를 불러오지 못했습니다."
    });
  }
}

module.exports = async function handler(req, res) {
  const method = String((req && req.method) || "GET").toUpperCase();
  if (method === "POST") return handlePost(req, res);
  if (method === "GET") return handleGet(req, res);
  return auth.send(res, 405, { error: "METHOD_NOT_ALLOWED" });
};

module.exports.kstDateString = kstDateString;
module.exports.addDays = addDays;
module.exports.visitorHash = visitorHash;
module.exports.BOT_RE = BOT_RE;
