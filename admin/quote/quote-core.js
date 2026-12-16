/* =====================================================================
 * 아인 디자인 스튜디오 견적서 — 계산 · 엑셀 생성 엔진 (quote-core.js)
 * ---------------------------------------------------------------------
 * 브라우저(미니앱·관리자 페이지)와 Node 테스트에서 함께 쓰는 순수 로직.
 *
 * 계산 방식은 지현님 엑셀 'sheet' 시트의 총괄표를 그대로 따릅니다.
 *   1. 순수공사비        = 16개 공종 소계의 합 (서비스 공종 포함)
 *   2. 식대및 공과잡비   = 순수공사비 × 5%   (기업이윤 포함, 비율 수정 가능)
 *   3. 서비스            = −(서비스 공종 소계)  ← 견적서에 보여주고 빼는 값, 직접 입력도 가능
 *   4. 부가세            = (1+2+3) × 10%  (별도) / 0 (포함)
 *   합계                 = 1+2+3+4
 * ===================================================================== */
(function (root) {
  "use strict";

  var PYEONG_TO_M2 = 3.305785;
  var WON = "#,##0";
  var QTY = "#,##0.##";

  /* ------------------------------ 숫자 유틸 ------------------------------ */

  function num(v, def) {
    if (typeof v === "number") return isFinite(v) ? v : (def || 0);
    if (v == null) return def || 0;
    var s = String(v).replace(/[,\s\u00a0₩원%]/g, "");
    if (s === "" || s === "-" || s === "." || s === "-.") return def || 0;
    var n = Number(s);
    return isFinite(n) ? n : (def || 0);
  }

  function roundWon(n) { return Math.round(num(n) + 1e-9); }

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function formatDate(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function compactDate(s) {
    var m = /^(\d{4})[-./]?(\d{1,2})[-./]?(\d{1,2})/.exec(String(s == null ? "" : s).trim());
    if (m) return m[1] + pad2(Number(m[2])) + pad2(Number(m[3]));
    return formatDate(new Date()).replace(/-/g, "");
  }

  /* 엑셀 견적서 DATE 칸 표기: "2026. 12" */
  function periodText(s) {
    var m = /^(\d{4})[-./]?(\d{1,2})/.exec(String(s == null ? "" : s).trim());
    if (!m) return "";
    return m[1] + ". " + Number(m[2]);
  }

  function formatNumber(n, maxFrac) {
    var frac = (maxFrac == null ? 0 : maxFrac);
    var v = num(n);
    var neg = v < 0;
    v = Math.abs(v);
    var parts = v.toFixed(frac).split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    var out = parts[0] + (parts[1] ? "." + parts[1] : "");
    return (neg && out !== "0" ? "-" : "") + out;
  }

  function formatQty(n) {
    var s = formatNumber(n, 2);
    return s.indexOf(".") >= 0 ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
  }

  function plainNum(n) {
    var v = num(n);
    return String(Math.round(v * 100) / 100);
  }

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ------------------------------ 금액 계산 ------------------------------ */

  /* 한 줄 금액 — 엑셀의 =E*F (붙박이장 두 줄은 FLOOR(…,1000)) */
  function lineAmount(item) {
    var v = num(item && item.qty) * num(item && item.price);
    if (item && item.floor1000) v = Math.floor(v / 1000) * 1000;
    return roundWon(v);
  }

  function catActive(cat) { return !cat || cat.status !== "off"; }
  function itemActive(it) { return !!it && it.on === true; }

  function categoryTotal(cat) {
    var sum = 0;
    (cat.items || []).forEach(function (it) { if (itemActive(it)) sum += lineAmount(it); });
    return sum;
  }

  /*
   * cats: [{ id, code, name, status:"off"|"on", items:[{on, qty, price, floor1000}] }]
   * opts: { overheadRate, vatRate, vatMode, serviceMode, serviceAmount }
   */
  function computeTotals(cats, opts) {
    opts = opts || {};
    var vatRate = opts.vatRate == null ? 10 : num(opts.vatRate, 10);
    var overheadRate = opts.overheadRate == null ? 5 : num(opts.overheadRate, 5);

    var pure = 0, count = 0, serviceTotal = 0;
    var catTotals = {};

    (cats || []).forEach(function (cat) {
      var amount = catActive(cat) ? categoryTotal(cat) : 0;
      var n = 0;
      if (catActive(cat)) {
        (cat.items || []).forEach(function (it) { if (itemActive(it)) n++; });
      }
      catTotals[cat.id] = { amount: amount, count: n, active: catActive(cat) };
      pure += amount;
      count += n;
      if (cat.id === "service") serviceTotal = amount;
    });

    var overhead = roundWon(pure * overheadRate / 100);
    var serviceDiscount = opts.serviceMode === "manual" ? num(opts.serviceAmount) : serviceTotal;
    var service = -roundWon(serviceDiscount);
    var base = pure + overhead + service;
    var included = opts.vatMode === "included";
    var vat = included ? 0 : roundWon(base * vatRate / 100);
    var total = base + vat;

    return {
      count: count,
      pure: pure,
      overhead: overhead,
      service: service,
      serviceTotal: serviceTotal,
      base: base,
      vat: vat,
      total: total,
      vatIncluded: included,
      vatRate: vatRate,
      overheadRate: overheadRate,
      catTotals: catTotals
    };
  }

  /* ------------------------------ 모델 ------------------------------ */

  function normalizeMeta(meta) {
    meta = meta || {};
    return {
      siteName: String(meta.siteName == null ? "" : meta.siteName),
      title: String(meta.title == null || meta.title === "" ? "아파트 리모델링" : meta.title),
      address: String(meta.address == null ? "" : meta.address),
      area: meta.area == null ? "" : String(meta.area),
      date: String(meta.date || formatDate(new Date())),
      manager: String(meta.manager == null ? "아인 디자인 스튜디오" : meta.manager),
      phone: String(meta.phone == null ? "010-9838-2440" : meta.phone),
      note: String(meta.note == null ? "" : meta.note),
      summary: String(meta.summary == null ? "" : meta.summary)
    };
  }

  function normalizeOpts(opts) {
    opts = opts || {};
    return {
      overheadRate: opts.overheadRate == null ? 5 : num(opts.overheadRate, 5),
      vatRate: opts.vatRate == null ? 10 : num(opts.vatRate, 10),
      vatMode: opts.vatMode === "included" ? "included" : "excluded",
      serviceMode: opts.serviceMode === "manual" ? "manual" : "auto",
      serviceAmount: num(opts.serviceAmount, 0)
    };
  }

  function areaText(area) {
    var a = num(area, 0);
    if (!(a > 0)) return "";
    return formatQty(a) + "평 (약 " + (a * PYEONG_TO_M2).toFixed(1) + "㎡)";
  }

  function shortList(names, max) {
    max = max || 6;
    if (!names.length) return "";
    var head = names.slice(0, max).join(", ");
    return names.length > max ? head + " 외 " + (names.length - max) + "개" : head;
  }

  /*
   * 입력: { meta, opts, cats } — cats의 item은 on/qty/price/note 포함
   * 출력: 진행(on) 상태이고 체크된 항목이 있는 공종만 담은 견적 모델
   */
  function buildQuoteModel(input) {
    input = input || {};
    var meta = normalizeMeta(input.meta);
    var opts = normalizeOpts(input.opts);
    var catsIn = input.cats || input.categories || [];
    var categories = [];

    catsIn.forEach(function (cat) {
      if (!catActive(cat)) return;
      var items = [];
      (cat.items || []).forEach(function (it) {
        if (!itemActive(it)) return;
        items.push({
          id: String(it.id || ""),
          name: String(it.name == null ? "" : it.name),
          spec: String(it.spec == null ? "" : it.spec),
          unit: String(it.unit == null ? "" : it.unit),
          qty: num(it.qty),
          price: num(it.price),
          unset: !!it.unset || num(it.price) === 0,
          floor1000: !!it.floor1000,
          amount: lineAmount(it),
          note: String(it.note == null ? "" : it.note)
        });
      });
      if (items.length) {
        categories.push({
          id: String(cat.id || ""),
          code: String(cat.code == null ? "" : cat.code),
          name: String(cat.name == null ? "" : cat.name),
          twName: String(cat.twName || cat.name || ""),
          tone: String(cat.tone || ""),
          desc: String(cat.desc == null ? "" : cat.desc),
          note: String(cat.note == null ? "" : cat.note),
          items: items
        });
      }
    });

    var totals = computeTotals(catsIn, opts);

    /* 견적서 간단정리 — 사용자가 직접 쓴 문장이 있으면 그것을, 없으면 체크된 항목으로 자동 생성 */
    var summary;
    if (meta.summary.trim()) {
      summary = meta.summary.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    } else {
      summary = categories.map(function (cat) {
        var names = cat.items.filter(function (it) { return !it.parent; }).map(function (it) { return it.name; });
        return cat.name + " : " + shortList(names, 6);
      });
    }

    /* Total Works 표는 체크 여부와 상관없이 16개 공종을 모두 보여 준다 */
    var allCategories = catsIn.map(function (cat) {
      return {
        id: String(cat.id || ""),
        code: String(cat.code == null ? "" : cat.code),
        name: String(cat.name == null ? "" : cat.name),
        twName: String(cat.twName || cat.name || ""),
        desc: String(cat.desc == null ? "" : cat.desc),
        status: cat.status === "off" ? "off" : "on",
        items: (cat.items || []).map(function (it) {
          return { name: String(it.name == null ? "" : it.name), on: !!it.on, parent: it.parent || null };
        })
      };
    });

    return {
      meta: meta, opts: opts, categories: categories, allCategories: allCategories,
      totals: totals, summary: summary
    };
  }

  function makeFileName(meta) {
    meta = meta || {};
    var site = String(meta.siteName == null ? "" : meta.siteName)
      .replace(/[\\/:*?"<>|]/g, " ")
      .replace(/\s+/g, "")
      .trim();
    if (!site) site = "현장";
    return "아인디자인스튜디오_견적서_" + site + "_" + compactDate(meta.date) + ".xlsx";
  }

  /* ------------------------------ 엑셀 시트 (엑셀 'sheet' 양식) ------------------------------ */

  var COLS = [
    { wch: 5 },    /* A 순번 */
    { wch: 17 },   /* B 품명 */
    { wch: 22 },   /* C 규격 */
    { wch: 6 },    /* D 단위 */
    { wch: 8 },    /* E 수량 */
    { wch: 13 },   /* F 단가 */
    { wch: 13 },   /* G 금액 */
    { wch: 11 }    /* H 비고 */
  ];
  var NCOL = 8;

  function ncell(v, z) { return { t: "n", v: num(v), z: z || WON }; }
  function fcell(f, v, z) { return { t: "n", f: f, v: num(v), z: z || WON }; }
  function tcell(s) { return { t: "s", v: String(s == null ? "" : s) }; }

  /*
   * buildSheetData(model, data) → { aoa, merges, cols, rows, layout }
   *   model: buildQuoteModel 의 결과
   *   data : quote-data.js (프로필·기본문구). 없으면 내장 기본값
   */
  function buildSheetData(model, data) {
    var PROFILE = (data && data.profile) || {};
    var DEF = (data && data.defaults) || {};
    var meta = normalizeMeta(model.meta);
    var opts = normalizeOpts(model.opts);
    var totals = model.totals || computeTotals([], opts);
    var cats = model.categories || [];
    var allCats = (model.allCategories || cats);

    var aoa = [];
    var cells = [];
    var merges = [];
    var rows = [];

    /* r, c 는 1부터. v 는 숫자·문자열·셀 객체({t,v,f,z}) */
    function put(r, c, v) {
      if (v === "" || v == null) return;
      if (!aoa[r - 1]) aoa[r - 1] = [];
      var cell;
      if (v !== null && typeof v === "object") {
        cell = v;
        aoa[r - 1][c - 1] = cell.v;
      } else if (typeof v === "number") {
        cell = ncell(v);
        aoa[r - 1][c - 1] = v;
      } else {
        cell = tcell(v);
        aoa[r - 1][c - 1] = cell.v;
      }
      cells.push({ r: r - 1, c: c - 1, cell: cell });
    }
    function merge(r1, c1, r2, c2) { merges.push({ s: { r: r1 - 1, c: c1 - 1 }, e: { r: r2 - 1, c: c2 - 1 } }); }
    function height(r, h) { rows[r - 1] = { hpt: h }; }

    /* ---- 자리 계산 ---- */
    var summaryLines = model.summary && model.summary.length ? model.summary : [];
    var R_TITLE = 1;
    var R_DATE = 4, R_CLIENT = 5, R_PROJ = 6, R_AMOUNT = 7;
    var R_HEAD = 11, R_HEAD_EN = 12, R_STAR = 13;
    var R_PURE = 14, R_OVER = 15, R_SVC = 16, R_VAT = 17, R_SUM = 18;
    var R_GREET = 22;
    var R_REMARK = 28;
    var R_BAND = 32;
    var R_SUM_START = 33;
    var R_TW_HEAD = R_SUM_START + Math.max(summaryLines.length, 1) + 2;
    var R_TW_HEAD_EN = R_TW_HEAD + 1;
    var R_TW_STAR = R_TW_HEAD + 2;
    var R_TW_START = R_TW_STAR + 1;

    var twCats = allCats && allCats.length ? allCats : cats;
    var R_TW_END = R_TW_START + twCats.length - 1;
    var R_SUB = R_TW_END + 2;

    /* ---- 상세 블록 자리 (공종별) ---- */
    var detailRows = {};   /* catId → { header, items:[], first, last, sub, total } */
    var cursor = R_SUB + 2;
    cats.forEach(function (cat) {
      var header = cursor;
      var first = cursor + 1;
      var last = first + cat.items.length - 1;
      var sub = last + 1;
      detailRows[cat.id] = { header: header, first: first, last: last, sub: sub };
      cursor = sub + 2;
    });
    var R_FOOT = cursor;

    /* ---- 제목 ---- */
    put(R_TITLE, 1, "見   積   書   (ESTIMATE)");
    merge(R_TITLE, 1, R_TITLE, NCOL);
    height(R_TITLE, 37.5);

    put(R_DATE, 1, "    ■ DATE");
    put(R_DATE, 3, periodText(meta.date));
    put(R_DATE, 5, PROFILE.companyEn || "AIN Design Studio");
    put(R_CLIENT, 1, "    ■ CLIENT             ");
    put(R_CLIENT, 3, (meta.siteName ? meta.siteName : "ㅇㅇㅇ") + " 고객님");
    put(R_CLIENT, 5, PROFILE.addr1 || "");
    put(R_PROJ, 1, "    ■ PROJECT TITLE");
    put(R_PROJ, 3, meta.title + (num(meta.area) > 0 ? " (" + formatQty(meta.area) + "평)" : ""));
    put(R_PROJ, 5, PROFILE.addr2 || "");
    put(R_AMOUNT, 1, "    ■ TOTAL AMOUNT ");
    put(R_AMOUNT, 3, fcell("G" + R_SUM, totals.total));
    put(R_AMOUNT, 5, PROFILE.president || "");
    put(8, 5, PROFILE.tel || "");
    put(9, 5, PROFILE.email || "");
    [R_DATE, R_CLIENT, R_PROJ, R_AMOUNT].forEach(function (r) { height(r, r === R_DATE ? 18 : 15); });
    height(8, 15); height(9, 15);

    /* ---- 표 머리글 ---- */
    var headNames = ["순번", "품   명", "규  격", "단 위", "수 량", "단 가", "금  액", "비 고"];
    var headEn = ["No.", "DESCRIPTION", "STANDARD", "UNIT", "Q'TY", "PRICE", "AMOUNT", "REMARK"];
    headNames.forEach(function (h, i) { put(R_HEAD, i + 1, h); });
    headEn.forEach(function (h, i) { put(R_HEAD_EN, i + 1, h); });
    put(R_STAR, 1, "*");
    put(R_STAR, 2, "The Statement of The Construction Cost");
    merge(R_STAR, 2, R_STAR, NCOL);
    height(R_HEAD, 15); height(R_HEAD_EN, 15); height(R_STAR, 15);

    /* ---- 총괄표 ---- */
    put(R_PURE, 1, 1);
    put(R_PURE, 2, "순수공사비");
    put(R_PURE, 4, "식");
    put(R_PURE, 7, fcell("G" + R_SUB, totals.pure));

    put(R_OVER, 1, 2);
    put(R_OVER, 2, "식대및 공과잡비");
    put(R_OVER, 3, "기업이윤 포함");
    put(R_OVER, 4, "%");
    put(R_OVER, 5, ncell(totals.overheadRate, "#,##0.##"));
    put(R_OVER, 7, fcell("SUM(G" + R_PURE + "*0.01*E" + R_OVER + ")", totals.overhead));

    put(R_SVC, 1, 3);
    put(R_SVC, 2, "서비스");
    if (opts.serviceMode === "manual") {
      put(R_SVC, 7, ncell(totals.service));
    } else {
      var svcCat = detailRows["service"];
      if (svcCat) put(R_SVC, 7, fcell("0-G" + svcCat.sub, totals.service));
      else put(R_SVC, 7, ncell(0));
    }

    put(R_VAT, 1, 4);
    put(R_VAT, 2, "부가세");
    put(R_VAT, 4, "%");
    put(R_VAT, 5, ncell(totals.vatRate, "#,##0.##"));
    if (totals.vatIncluded) {
      put(R_VAT, 8, "포함");
    } else {
      put(R_VAT, 7, fcell("ROUND((G" + R_PURE + "+G" + R_OVER + "+G" + R_SVC + ")*0.01*E" + R_VAT + ",0)", totals.vat));
      put(R_VAT, 8, "별도");
    }

    put(R_SUM, 2, "합   계");
    put(R_SUM, 7, fcell("SUM(G" + R_PURE + ":G" + R_VAT + ")", totals.total));
    for (var r = R_PURE; r <= R_SUM; r++) height(r, 15);

    /* ---- 인사말 / 비고 ---- */
    (DEF.greeting || []).forEach(function (line, i) {
      put(R_GREET + i, 2, line);
      merge(R_GREET + i, 2, R_GREET + i, NCOL);
      height(R_GREET + i, 15);
    });
    if (DEF.remark) {
      put(R_REMARK, 2, DEF.remark);
      merge(R_REMARK, 2, R_REMARK, NCOL);
      height(R_REMARK, 15);
    }

    /* ---- 견적서 간단정리 ---- */
    put(R_BAND, 2, " 견적서 간단정리 ");
    merge(R_BAND, 2, R_BAND, NCOL);
    height(R_BAND, 18);
    if (summaryLines.length) {
      summaryLines.forEach(function (line, i) {
        var rr = R_SUM_START + i;
        put(rr, 2, " " + line);
        merge(rr, 2, rr, NCOL);
        height(rr, 15);
      });
    } else {
      put(R_SUM_START, 2, " 체크된 공종이 없습니다.");
      merge(R_SUM_START, 2, R_SUM_START, NCOL);
    }

    /* ---- Total Works ---- */
    headNames.forEach(function (h, i) { put(R_TW_HEAD, i + 1, h); });
    headEn.forEach(function (h, i) { put(R_TW_HEAD_EN, i + 1, h); });
    put(R_TW_STAR, 1, "*");
    put(R_TW_STAR, 2, "Total Works");
    merge(R_TW_STAR, 2, R_TW_STAR, NCOL);
    height(R_TW_HEAD, 15); height(R_TW_HEAD_EN, 15); height(R_TW_STAR, 15);

    twCats.forEach(function (cat, i) {
      var rr = R_TW_START + i;
      var info = totals.catTotals[cat.id] || { amount: 0 };
      var names = [];
      (cat.items || []).forEach(function (it) {
        if (cat.status === "off" || !it.on) return;
        if (it.parent) return;
        names.push(it.name);
      });
      var detail = detailRows[cat.id];
      put(rr, 1, i + 1);
      put(rr, 2, cat.twName || cat.name);
      put(rr, 3, names.length ? shortList(names, 8) : "");
      put(rr, 4, "식");
      if (detail) put(rr, 7, fcell("G" + detail.sub, info.amount));
      height(rr, 34);
    });

    put(R_SUB, 2, "Sub Total");
    put(R_SUB, 7, fcell("SUM(G" + R_TW_START + ":G" + R_TW_END + ")", totals.pure));
    merge(R_SUB, 2, R_SUB, 6);
    height(R_SUB, 16);

    /* ---- 공종별 상세 내역 ---- */
    cats.forEach(function (cat) {
      var d = detailRows[cat.id];
      put(d.header, 1, /^\d+$/.test(String(cat.code)) ? Number(cat.code) : cat.code);
      put(d.header, 2, cat.name);
      put(d.header, 3, (cat.desc || "") + (cat.note ? " / " + cat.note : ""));
      merge(d.header, 3, d.header, 7);
      height(d.header, 40);

      cat.items.forEach(function (it, i) {
        var rr = d.first + i;
        put(rr, 2, it.name);
        put(rr, 3, it.spec || "");
        put(rr, 4, it.unit || "");
        put(rr, 5, ncell(it.qty, QTY));
        if (it.unset) put(rr, 6, tcell(""));
        else put(rr, 6, ncell(it.price, WON));
        put(rr, 7, fcell((it.floor1000 ? "FLOOR(E" + rr + "*F" + rr + ",1000)" : "E" + rr + "*F" + rr), it.amount));
        put(rr, 8, it.note || "");
        height(rr, 15);
      });

      put(d.sub, 2, "소   계");
      merge(d.sub, 2, d.sub, 6);
      put(d.sub, 7, fcell("SUM(G" + d.first + ":G" + d.last + ")", categoryTotalById(cat)));
      height(d.sub, 15);
    });

    /* ---- 맨 아래 총 견적금액 (합계 참조) ---- */
    put(R_FOOT, 2, "총 견적금액");
    merge(R_FOOT, 2, R_FOOT, 6);
    put(R_FOOT, 7, fcell("G" + R_SUM, totals.total));
    height(R_FOOT, 18);

    function categoryTotalById(cat) {
      var sum = 0;
      (cat.items || []).forEach(function (it) { sum += num(it.amount != null ? it.amount : lineAmount(it)); });
      return sum;
    }

    var rowsOut = [];
    Object.keys(rows).forEach(function (k) { rowsOut[Number(k)] = rows[k]; });

    /* 빈 행도 배열로 채워 aoa 를 온전하게 만든다 */
    for (var i = 0; i < R_FOOT; i++) {
      if (!aoa[i]) aoa[i] = [];
      for (var j = 0; j < NCOL; j++) if (aoa[i][j] === undefined) aoa[i][j] = "";
    }

    return {
      aoa: aoa,
      cells: cells,
      merges: merges,
      cols: COLS.slice(),
      rows: rowsOut,
      layout: {
        pure: R_PURE, over: R_OVER, svc: R_SVC, vat: R_VAT, sum: R_SUM,
        twStart: R_TW_START, twEnd: R_TW_END, sub: R_SUB,
        detailStart: R_SUB + 2, detailEnd: R_FOOT, foot: R_FOOT,
        detailRows: detailRows
      }
    };
  }

  function buildWorkbook(XLSX, model, data) {
    if (!XLSX || !XLSX.utils) throw new Error("SheetJS(XLSX)를 불러오지 못했습니다.");
    var sd = buildSheetData(model, data);
    var wb = XLSX.utils.book_new();
    var ws = {};
    sd.cells.forEach(function (item) {
      ws[XLSX.utils.encode_cell({ r: item.r, c: item.c })] = item.cell;
    });
    ws["!merges"] = sd.merges;
    ws["!cols"] = sd.cols;
    ws["!rows"] = sd.rows;
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: sd.layout.foot - 1, c: NCOL - 1 } });
    XLSX.utils.book_append_sheet(wb, ws, "견적서");
    wb.Props = {
      Title: "AIN Design Studio 견적서",
      Author: (data && data.profile && data.profile.companyKo) || "아인 디자인 스튜디오",
      Company: (data && data.profile && data.profile.companyEn) || "AIN Design Studio",
      CreatedDate: new Date()
    };
    return wb;
  }

  function writeXlsxArray(XLSX, wb) {
    return XLSX.write(wb, { bookType: "xlsx", type: "array", compression: true });
  }

  /* ------------------------------ 역파서 (내보낸 견적서 다시 읽기) ------------------------------ */

  /*
   * 만들어 낸 견적서를 다시 읽어 공종·품목을 복원한다 (테스트·검증용).
   * 상세 블록 규칙: A열이 숫자이고 B열 품명이 있으면서 G열이 비어 있는 행 = 공종 머리글,
   *                B열이 '소   계' 인 행 = 블록 끝.
   */
  function parseQuoteWorkbook(XLSX, buf) {
    if (!XLSX || !XLSX.read) throw new Error("SheetJS(XLSX)를 불러오지 못했습니다.");
    var wb = XLSX.read(buf, { type: "array" });
    var name = (wb.SheetNames || []).filter(function (n) { return n === "견적서"; })[0] || (wb.SheetNames || [])[0];
    var ws = wb.Sheets[name];
    if (!ws) return { sheetName: "", categories: [] };
    var rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: true });

    /* 총괄표·Total Works 표를 건너뛰고 상세 내역(Sub Total 아래)부터 읽는다 */
    var start = 0;
    for (var q = 0; q < rows.length; q++) {
      var bq = String((rows[q] || [])[1] == null ? "" : (rows[q] || [])[1]).replace(/\s+/g, "");
      if (bq === "SubTotal") { start = q + 1; break; }
    }

    var cats = [];
    var cur = null;
    for (var r = start; r < rows.length; r++) {
      var row = rows[r] || [];
      var a = row[0], b = String(row[1] == null ? "" : row[1]).trim();
      var g = row[6];
      if (/^소\s*계$/.test(b.replace(/\s+/g, ""))) {
        if (cur) { cur.sub = g; cur = null; }
        continue;
      }
      var aNum = typeof a === "number" || /^\d+$/.test(String(a == null ? "" : a).trim());
      if (aNum && b && (g === "" || g == null) && cur === null) {
        cur = { code: String(a), name: b, desc: String(row[2] || ""), items: [] };
        cats.push(cur);
        continue;
      }
      if (!cur) continue;
      if (!b && !row[2]) continue;
      var qty = row[4], price = row[5], amount = row[6];
      if (typeof qty !== "number" && typeof price !== "number") continue;
      cur.items.push({
        name: b,
        spec: String(row[2] == null ? "" : row[2]),
        unit: String(row[3] == null ? "" : row[3]),
        qty: num(qty),
        price: num(price),
        amount: num(amount),
        note: String(row[7] == null ? "" : row[7])
      });
    }
    return { sheetName: name, categories: cats.filter(function (c) { return c.items.length > 0; }) };
  }

  root.AINQuoteCore = {
    PYEONG_TO_M2: PYEONG_TO_M2,
    num: num,
    roundWon: roundWon,
    formatDate: formatDate,
    compactDate: compactDate,
    periodText: periodText,
    formatNumber: formatNumber,
    formatQty: formatQty,
    plainNum: plainNum,
    escHtml: escHtml,
    lineAmount: lineAmount,
    categoryTotal: categoryTotal,
    computeTotals: computeTotals,
    normalizeMeta: normalizeMeta,
    normalizeOpts: normalizeOpts,
    areaText: areaText,
    shortList: shortList,
    buildQuoteModel: buildQuoteModel,
    makeFileName: makeFileName,
    buildSheetData: buildSheetData,
    buildWorkbook: buildWorkbook,
    writeXlsxArray: writeXlsxArray,
    parseQuoteWorkbook: parseQuoteWorkbook
  };

  if (typeof module !== "undefined" && module.exports) module.exports = root.AINQuoteCore;
})(typeof window !== "undefined" ? window : globalThis);
