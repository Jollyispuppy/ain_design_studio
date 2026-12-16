/* =====================================================================
 * 아인 디자인 스튜디오 견적서 — 화면 로직 (quote-app.js)
 * ---------------------------------------------------------------------
 * 미니앱(mini-apps/ain-quote/index.html)과 관리자 페이지의 견적서 화면
 * (websites/.../admin/quote/index.html)이 같은 파일을 함께 씁니다.
 *
 * 화면 구성은 지현님이 쓰던 '엠브레인 견적서' 프로그램을 따랐습니다.
 *   상단 평수 선택(14/17/21/24/32/37/42 + 직접입력) → 공종 카드 16개
 *   각 카드: 안함/진행 토글 · 공종별 드롭다운/개수·치수 입력 · 항목 체크
 *
 * 저장 규칙 (localStorage, "ainquote:v2:" 접두사):
 *   meta / opts                 JSON
 *   on:{itemId}                 "1" | "0"
 *   qty:{itemId} / price:{itemId} / note:{itemId}
 *   cat:{catId}                 "on" | "off"     (공종 진행 여부)
 *   catnote:{catId}             공종 메모 (욕실 크기 등)
 *   ctl:{catId}:{n}             공종 컨트롤 선택값(JSON)
 *   slot:window:{n}             창호 실측 칸(JSON)
 *   custom:{itemId}             사용자가 추가한 항목
 *   sessionStorage "ainquote:ui:v2" — 검색어·필터·접힘(기기 화면 상태)
 * → 페이지가 뜰 때 저장 값을 덮어쓰지 않고, 입력·탭할 때만 저장합니다.
 * ===================================================================== */
(function (root) {
  "use strict";

  var CORE = root.AINQuoteCore;
  var DATA = root.AIN_QUOTE_DATA;

  var STORE = "ainquote:v2:";
  var SESSION_KEY = "ainquote:ui:v2";
  var M_PER_JA = 1 / 3.3;   /* 1자 = 약 30.3cm */

  var KEYS = {
    meta: STORE + "meta",
    opts: STORE + "opts",
    on: STORE + "on:",
    qty: STORE + "qty:",
    price: STORE + "price:",
    note: STORE + "note:",
    cat: STORE + "cat:",
    catnote: STORE + "catnote:",
    ctl: STORE + "ctl:",
    slot: STORE + "slot:",
    custom: STORE + "custom:"
  };

  var state = null;
  var itemMap = {};
  var catMap = {};
  var ui = { query: "", activeOnly: false, noPriceOnly: false, collapsed: {} };
  var els = {};
  var appRoot = null;
  var toastEl = null;
  var mounted = false;

  /* ------------------------------ 저장 ------------------------------ */

  function lsGet(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { root.localStorage.setItem(k, String(v)); } catch (e) {} }
  function lsRemove(k) { try { root.localStorage.removeItem(k); } catch (e) {} }

  function readStore() {
    var map = {};
    try {
      for (var i = 0; i < root.localStorage.length; i++) {
        var k = root.localStorage.key(i);
        if (k && k.indexOf(STORE) === 0) map[k.slice(STORE.length)] = root.localStorage.getItem(k);
      }
    } catch (e) {}
    return map;
  }

  function saveMeta() { lsSet(KEYS.meta, JSON.stringify(state.meta)); }
  function saveOpts() { lsSet(KEYS.opts, JSON.stringify(state.opts)); }

  function saveUi() {
    try {
      root.sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        query: ui.query, activeOnly: ui.activeOnly, noPriceOnly: ui.noPriceOnly, collapsed: ui.collapsed
      }));
    } catch (e) {}
  }

  function loadUi() {
    try {
      var raw = root.sessionStorage.getItem(SESSION_KEY);
      if (!raw) return;
      var s = JSON.parse(raw);
      if (s && typeof s === "object") {
        ui.query = typeof s.query === "string" ? s.query : "";
        ui.activeOnly = !!s.activeOnly;
        ui.noPriceOnly = !!s.noPriceOnly;
        ui.collapsed = s.collapsed && typeof s.collapsed === "object" ? s.collapsed : {};
      }
    } catch (e) {}
  }

  /* ------------------------------ 상태 ------------------------------ */

  function defaultMeta() {
    var p = DATA.profile || {};
    return {
      siteName: "", title: "아파트 리모델링", address: "", area: "",
      date: CORE.formatDate(new Date()),
      manager: p.manager || "아인 디자인 스튜디오",
      phone: p.phone || "010-9838-2440",
      note: "", summary: ""
    };
  }

  function defaultOpts() {
    var d = DATA.defaults || {};
    return {
      overheadRate: d.overheadRate == null ? 5 : d.overheadRate,
      vatRate: d.vatRate == null ? 10 : d.vatRate,
      vatMode: d.vatMode === "included" ? "included" : "excluded",
      serviceMode: d.serviceMode === "manual" ? "manual" : "auto",
      serviceAmount: d.serviceAmount || 0
    };
  }

  function runtimeItem(raw) {
    return {
      id: String(raw.id),
      name: String(raw.name || ""),
      spec: String(raw.spec || ""), baseSpec: String(raw.spec || ""),
      unit: String(raw.unit || ""),
      qty: CORE.num(raw.qty, 0), baseQty: CORE.num(raw.qty, 0),
      price: CORE.num(raw.price, 0), basePrice: CORE.num(raw.price, 0),
      note: String(raw.note || ""), baseNote: String(raw.note || ""),
      unset: !!raw.unset, floor1000: !!raw.floor1000, extra: !!raw.extra,
      parent: raw.parent || null,
      on: false, isCustom: false, priceEdited: false
    };
  }

  function loadState() {
    var store = readStore();
    var meta = defaultMeta();
    if (store.meta) {
      try {
        var m = JSON.parse(store.meta);
        Object.keys(meta).forEach(function (k) { if (typeof m[k] === "string") meta[k] = m[k]; });
      } catch (e) {}
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) meta.date = CORE.formatDate(new Date());

    var opts = defaultOpts();
    if (store.opts) {
      try {
        var o = JSON.parse(store.opts);
        if (o && typeof o === "object") {
          opts.overheadRate = Math.max(0, CORE.num(o.overheadRate, 5));
          opts.vatRate = Math.max(0, CORE.num(o.vatRate, 10));
          opts.vatMode = o.vatMode === "included" ? "included" : "excluded";
          opts.serviceMode = o.serviceMode === "manual" ? "manual" : "auto";
          opts.serviceAmount = CORE.num(o.serviceAmount, 0);
        }
      } catch (e) {}
    }

    var cats = ((DATA && DATA.categories) || []).map(function (c) {
      return {
        id: c.id, code: c.code, name: c.name, twName: c.twName, tone: c.tone,
        desc: c.desc, controls: c.controls || [], slots: c.slots || null,
        status: "off", note: "",
        items: (c.items || []).map(runtimeItem)
      };
    });
    var byId = {};
    cats.forEach(function (c) { byId[c.id] = c; });

    /* 공종 상태 */
    cats.forEach(function (cat) {
      var v = store["cat:" + cat.id];
      if (v === "on" || v === "off") cat.status = v;
      var n = store["catnote:" + cat.id];
      if (n != null) cat.note = n;
    });

    /* 공종 컨트롤 선택값 → 항목 규격·단가·수량에 반영 */
    cats.forEach(function (cat) {
      (cat.controls || []).forEach(function (ctl, i) {
        var raw = store["ctl:" + cat.id + ":" + i];
        if (raw == null) return;
        var val;
        try { val = JSON.parse(raw); } catch (e) { return; }
        applyControl(cat, ctl, val, true);
      });
    });

    /* 사용자 추가 항목 */
    Object.keys(store).forEach(function (k) {
      if (k.indexOf("custom:") !== 0) return;
      try {
        var raw = JSON.parse(store[k]);
        if (!raw || !raw.id || !raw.name) return;
        var cat = byId[raw.catId] || cats[cats.length - 1];
        if (!cat) return;
        var it = runtimeItem(raw);
        it.on = true;
        it.isCustom = true;
        cat.items.push(it);
      } catch (e) {}
    });

    /* 항목별 저장값 (컨트롤 반영값보다 우선) */
    cats.forEach(function (cat) {
      cat.items.forEach(function (it) {
        var on = store["on:" + it.id];
        if (on === "1") it.on = true;
        else if (on === "0") it.on = false;
        var q = store["qty:" + it.id];
        if (q != null && q !== "") it.qty = Math.max(0, CORE.num(q, it.baseQty));
        var p = store["price:" + it.id];
        if (p != null && p !== "") {
          it.price = Math.max(0, CORE.num(p, it.basePrice));
          it.priceEdited = it.price !== it.basePrice;
          if (it.price > 0) it.unset = false;
        }
        var n = store["note:" + it.id];
        if (n != null) it.note = n;
      });
    });

    return { meta: meta, opts: opts, cats: cats };
  }

  function indexState() {
    itemMap = {};
    catMap = {};
    state.cats.forEach(function (cat) {
      catMap[cat.id] = cat;
      cat.items.forEach(function (it) { itemMap[it.id] = { item: it, cat: cat }; });
    });
  }

  function findItem(cat, index) { return cat.items[index - 1] || null; }

  /* 공종 컨트롤 값 적용 */
  function applyControl(cat, ctl, value, silent) {
    if (!ctl) return;
    var target = ctl.target ? findItem(cat, ctl.target) : null;

    if (ctl.kind === "select") {
      if (!ctl.target) {
        if (ctl.field === "catnote" && value) cat.note = ctl.label + ": " + value;
        return;
      }
      if (!target) return;
      if (ctl.pick) {
        var opt = null;
        (ctl.options || []).forEach(function (o) {
          if (o && o.label === value) opt = o;
        });
        if (!value) opt = { off: true };
        if (!opt) return;
        if (opt.off) {
          target.on = false;
          target.spec = target.baseSpec;
          target.price = target.basePrice;
          target.unset = CORE.num(target.basePrice) === 0;
        } else {
          target.spec = opt.label;
          target.price = opt.price == null ? target.basePrice : opt.price;
          target.unset = !!opt.unset || target.price === 0;
          target.on = true;
        }
      } else {
        target.spec = value ? String(value) : target.baseSpec;
      }
      return;
    }

    if (ctl.kind === "qty" || ctl.kind === "qtyM") {
      if (!target) return;
      var v = CORE.num(value, 0);
      var q = ctl.kind === "qtyM" ? Math.round(v * 3.3 * 10) / 10 : Math.max(0, v);
      target.qty = Math.max(0, q);
      if (!silent && target.qty > 0) target.on = true;
      return;
    }

    if (ctl.kind === "multi") {
      var picked = Array.isArray(value) ? value : [];
      if (target) {
        if (ctl.field === "note") {
          var rest = target.baseNote ? [target.baseNote] : [];
          target.note = rest.concat(picked).join(" · ");
        } else {
          var baseParts = target.baseSpec ? target.baseSpec.split(" · ") : [];
          target.spec = baseParts.concat(picked).join(" · ");
        }
        if (ctl.qtyCount) {
          var n = 0;
          picked.forEach(function (label) {
            (ctl.options || []).forEach(function (o) {
              if (o && o.label === label) n += o.count == null ? 1 : o.count;
            });
          });
          if (n > 0) target.qty = n;
        }
        if (picked.length && !silent) target.on = true;
      } else if (ctl.field === "catnote") {
        cat.note = picked.join(", ");
      }
      return;
    }

    if (ctl.kind === "toggle") {
      if (!target) return;
      if (value) {
        target.note = target.baseNote ? target.baseNote + " · " + ctl.note : (ctl.note || "");
      } else {
        target.note = target.baseNote;
      }
    }
  }

  /* ------------------------------ 유틸 ------------------------------ */

  function esc(s) { return CORE.escHtml(s); }

  function toast(msg, bad) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.className = "toast show" + (bad ? " bad" : "");
    clearTimeout(toast._tm);
    toast._tm = setTimeout(function () { toastEl.className = "toast"; }, 3200);
  }

  function catChecked(cat) { return cat.items.filter(function (i) { return i.on; }); }
  function catSum(cat) {
    var s = 0;
    cat.items.forEach(function (i) { if (i.on) s += CORE.lineAmount(i); });
    return s;
  }
  function isActive(cat) { return cat.status !== "off"; }

  function itemMatches(it, cat, q) {
    if (!q) return true;
    var hay = (it.name + " " + it.spec + " " + it.note + " " + it.unit + " " + cat.name).toLowerCase();
    return hay.indexOf(q) >= 0;
  }

  function visibleItems(cat) {
    var q = ui.query.trim().toLowerCase();
    var list = cat.items.filter(function (it) {
      if (ui.activeOnly && !isActive(cat)) return false;
      if (ui.noPriceOnly && !(it.on && CORE.num(it.price) === 0)) return false;
      if (q) {
        if (itemMatches(it, cat, q)) return true;
        if (it.parent) {
          var p = itemMap[it.parent];
          if (p && itemMatches(p.item, cat, q)) return true;
        }
        return false;
      }
      return true;
    });
    /* 하위 항목의 부모도 함께 보여 준다 */
    var ids = {};
    list.forEach(function (it) { ids[it.id] = true; });
    cat.items.forEach(function (it) {
      if (it.parent && ids[it.id]) ids[it.parent] = true;
    });
    return cat.items.filter(function (it) { return ids[it.id]; });
  }

  function noPriceCount() {
    var n = 0;
    state.cats.forEach(function (cat) {
      if (!isActive(cat)) return;
      cat.items.forEach(function (it) { if (it.on && CORE.num(it.price) === 0) n++; });
    });
    return n;
  }

  /* ------------------------------ 화면 골격 ------------------------------ */

  function appTemplate() {
    var presets = (DATA.defaults && DATA.defaults.areaPresets) || [14, 17, 21, 24, 32, 37, 42];
    var areaBtns = presets.map(function (a) {
      return '<button type="button" class="area-btn" data-area="' + a + '">' + a + "</button>";
    }).join("");
    var catOptions = state.cats.map(function (c) {
      return '<option value="' + esc(c.id) + '">' + esc(c.code + ". " + c.name) + "</option>";
    }).join("");

    return "" +
      '<header class="app-head">' +
        '<div class="app-head-in">' +
          '<div class="brand">' +
            '<span class="brand-mark" aria-hidden="true">AIN</span>' +
            '<div class="brand-text">' +
              '<span class="eyebrow">Ain Design Studio<span class="eb-more"> · Estimate</span></span>' +
              "<h1>견적서 작성</h1>" +
            "</div>" +
          "</div>" +
          '<div class="head-note"><span class="dot" aria-hidden="true"></span>입력 내용 자동 저장</div>' +
        "</div>" +
      "</header>" +

      '<div class="layout">' +
        '<main class="main">' +

          '<section class="sheet" aria-labelledby="metaTitle">' +
            '<div class="sheet-head"><span class="sheet-index">Project</span><h2 id="metaTitle">현장 정보</h2></div>' +
            '<div class="meta-grid">' +
              '<label class="fld"><span>고객명 <em>CLIENT</em></span><input class="inp" data-meta="siteName" placeholder="예: 미도 아파트 502동 906호" autocomplete="off"></label>' +
              '<label class="fld"><span>공사명 <em>PROJECT</em></span><input class="inp" data-meta="title" placeholder="아파트 리모델링" autocomplete="off"></label>' +
              '<label class="fld"><span>작성일</span><input class="inp mono" type="date" data-meta="date"></label>' +
              '<label class="fld"><span>연락처</span><input class="inp mono" data-meta="phone" inputmode="tel" autocomplete="off"></label>' +
              '<div class="fld fld-wide"><span>평수</span>' +
                '<div class="area-row" id="areaRow">' + areaBtns +
                  '<div class="area-custom"><input class="inp mono" type="text" inputmode="decimal" data-meta="area" placeholder="직접입력" autocomplete="off"><span class="unit">평</span></div>' +
                "</div>" +
                '<span class="area-hint" id="areaHint"></span>' +
              "</div>" +
              '<label class="fld fld-wide"><span>주소</span><input class="inp" data-meta="address" placeholder="현장 주소" autocomplete="off"></label>' +
              '<label class="fld fld-wide"><span>비고</span><input class="inp" data-meta="note" placeholder="현장 특이사항" autocomplete="off"></label>' +
              '<label class="fld fld-wide"><span>견적서 간단정리 <em>비우면 체크한 항목으로 자동 작성</em></span>' +
                '<textarea class="inp txt" data-meta="summary" rows="3" id="summaryBox" placeholder="예) 철거 : 신발장, 씽크대, 바닥, 욕실" autocomplete="off"></textarea>' +
                '<span class="area-hint" id="summaryHint"></span>' +
              "</label>" +
            "</div>" +
          "</section>" +

          '<section class="sheet" aria-labelledby="optTitle">' +
            '<div class="sheet-head"><span class="sheet-index">Options</span><h2 id="optTitle">금액 옵션</h2></div>' +
            '<div class="opt-grid">' +
              '<label class="fld"><span>식대및 공과잡비 <em>기업이윤 포함</em></span><div class="pct-wrap"><input class="inp mono" type="text" inputmode="decimal" data-opt="overheadRate" autocomplete="off"><span class="unit">%</span></div></label>' +
              '<div class="fld"><span>부가세</span><div class="seg" role="group" aria-label="부가세 적용 방식">' +
                '<button type="button" class="seg-btn on" data-vat="excluded" aria-pressed="true">별도</button>' +
                '<button type="button" class="seg-btn" data-vat="included" aria-pressed="false">포함</button>' +
              "</div></div>" +
              '<div class="fld"><span>서비스 <em>견적서 3번 줄</em></span><div class="seg" role="group" aria-label="서비스 금액 방식">' +
                '<button type="button" class="seg-btn on" data-service="auto" aria-pressed="true">자동</button>' +
                '<button type="button" class="seg-btn" data-service="manual" aria-pressed="false">직접</button>' +
              "</div></div>" +
              '<label class="fld" id="serviceField" hidden><span>서비스 금액</span><div class="pct-wrap"><input class="inp mono" type="text" inputmode="numeric" data-opt="serviceAmount" autocomplete="off"><span class="unit">원</span></div></label>' +
            "</div>" +
            '<p class="hint">식대및 공과잡비는 순수공사비의 %로 더하고, 서비스는 「서비스」 공종 합계를 빼는 값입니다(음수). 견적서에서 뺄 금액을 직접 적을 수도 있습니다.</p>' +
          "</section>" +

          '<div class="toolbar">' +
            '<label class="search"><svg class="search-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>' +
              '<input class="search-inp" id="searchInput" type="search" placeholder="품목 · 규격 · 비고 검색" aria-label="견적 항목 검색" autocomplete="off" enterkeyhint="search">' +
            "</label>" +
            '<div class="toolbar-acts">' +
              '<button type="button" class="chip-btn" id="activeOnly" aria-pressed="false"><span class="chip-dot" aria-hidden="true"></span>진행 공종만</button>' +
              '<button type="button" class="chip-btn" id="noPriceOnly" aria-pressed="false">단가 미설정</button>' +
              '<button type="button" class="chip-btn" id="toggleAllCats">모두 접기</button>' +
              '<button type="button" class="chip-btn chip-danger" id="resetBtn">초기화</button>' +
              '<button type="button" class="btn-add" id="addItemBtn">＋ 항목 추가</button>' +
            "</div>" +
            '<div class="reset-confirm" id="resetConfirm" hidden>' +
              "<span>체크·수량·단가·공종 선택을 모두 지우고 기본값으로 되돌립니다. 되돌릴 수 없습니다.</span>" +
              '<div><button type="button" class="chip-btn" id="resetCancel">취소</button><button type="button" class="chip-btn chip-danger-solid" id="resetGo">초기화</button></div>' +
            "</div>" +
          "</div>" +

          '<div class="cat-list" id="catList"></div>' +
          '<div class="list-foot">엑셀(.xlsx)은 체크한 항목만, 진행으로 표시한 공종 순서대로 담깁니다.</div>' +
        "</main>" +

        '<aside class="side" aria-label="견적 합계">' +
          '<div class="summary" id="summary">' +
            '<div class="sum-top"><span class="eyebrow">Estimate Total</span><span class="sum-count" id="sumCount">선택 0개</span></div>' +
            '<div class="sum-rows">' +
              '<div class="sum-row"><span>1. 순수공사비</span><b id="sumPure">0</b></div>' +
              '<div class="sum-row"><span id="sumOverheadLabel">2. 식대및 공과잡비 (5%)</span><b id="sumOverhead">0</b></div>' +
              '<div class="sum-row"><span id="sumServiceLabel">3. 서비스</span><b id="sumService">0</b></div>' +
              '<div class="sum-row"><span id="sumVatLabel">4. 부가세 (10%, 별도)</span><b id="sumVat">0</b></div>' +
            "</div>" +
            '<div class="sum-total"><span>합계</span><b id="sumTotal">0<span class="won">원</span></b></div>' +
            '<button type="button" class="btn-export" id="exportBtn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"></path><path d="M7 10l5 5 5-5"></path><path d="M4 20h16"></path></svg>엑셀(.xlsx) 저장</button>' +
            '<p class="sum-note" id="sumNote">체크한 항목만 엑셀에 담깁니다.</p>' +
          "</div>" +
        "</aside>" +
      "</div>" +

      '<div class="modal" id="addModal" hidden>' +
        '<div class="modal-veil" data-close-modal></div>' +
        '<form class="modal-sheet" id="addForm" novalidate>' +
          '<div class="modal-head"><div><span class="eyebrow">New Item</span><h3>새 항목 추가</h3></div><button type="button" class="modal-x" data-close-modal aria-label="닫기">✕</button></div>' +
          '<label class="fld"><span>공종</span><select class="inp" id="addCat">' + catOptions + "</select></label>" +
          '<label class="fld"><span>품명</span><input class="inp" id="addName" placeholder="예: 거실 폴리싱" autocomplete="off" maxlength="80"></label>' +
          '<div class="modal-two">' +
            '<label class="fld"><span>규격</span><input class="inp" id="addSpec" placeholder="예: 600x600" autocomplete="off" maxlength="60"></label>' +
            '<label class="fld"><span>단위</span><input class="inp" id="addUnit" placeholder="예: 식" autocomplete="off" maxlength="10"></label>' +
          "</div>" +
          '<div class="modal-two">' +
            '<label class="fld"><span>수량</span><input class="inp mono" id="addQty" type="text" inputmode="decimal" value="1" autocomplete="off"></label>' +
            '<label class="fld"><span>단가 <em>원</em></span><input class="inp mono" id="addPrice" type="text" inputmode="numeric" placeholder="0" autocomplete="off"></label>' +
          "</div>" +
          '<label class="fld"><span>비고</span><input class="inp" id="addNote" placeholder="선택 입력" autocomplete="off" maxlength="120"></label>' +
          '<p class="form-err" id="addErr" role="alert"></p>' +
          '<div class="modal-actions"><button type="button" class="btn-ghost" data-close-modal>취소</button><button type="submit" class="btn-solid">항목 추가</button></div>' +
        "</form>" +
      "</div>";
  }

  /* ------------------------------ 카드 · 행 ------------------------------ */

  function itemNameInner(it) {
    return esc(it.name) +
      (it.isCustom ? ' <span class="tag-custom">추가</span>' : "") +
      (it.extra ? ' <span class="tag-extra">보조</span>' : "") +
      (it.priceEdited ? ' <span class="tag-edited">단가 수정</span>' : "");
  }

  function itemToolsInner(it) {
    var h = "";
    if (it.priceEdited) {
      h += '<button type="button" class="tool-btn" data-act="reset-price" aria-label="기본 단가로" title="기본 단가로">↺</button>';
    }
    if (it.isCustom) {
      h += '<button type="button" class="tool-btn tool-del" data-act="del-item" aria-label="추가한 항목 삭제" title="삭제">✕</button>';
    }
    return h;
  }

  function priceValue(it) {
    if (CORE.num(it.price) === 0 && it.unset) return "";
    return CORE.plainNum(it.price);
  }

  function itemRowHtml(it, isChild) {
    var amount = CORE.lineAmount(it);
    return "" +
      '<div class="item-row' + (it.on ? " on" : "") + (isChild ? " child" : "") + '" data-id="' + esc(it.id) + '">' +
        '<label class="chk"><input type="checkbox" data-act="check"' + (it.on ? " checked" : "") + ' aria-label="' + esc(it.name) + ' 선택"><span class="chk-box" aria-hidden="true"></span></label>' +
        '<div class="item-main">' +
          '<div class="item-name">' + itemNameInner(it) +
            (it.unset && CORE.num(it.price) === 0 ? ' <span class="tag-unset">미설정</span>' : "") +
          "</div>" +
          '<div class="item-meta">' +
            (it.spec ? '<span class="spec">' + esc(it.spec) + "</span>" : "") +
            (it.unit ? '<span class="unit-tag">' + esc(it.unit) + "</span>" : "") +
          "</div>" +
        "</div>" +
        '<div class="item-qty">' +
          '<button type="button" class="step" data-act="minus" aria-label="수량 줄이기" tabindex="-1">−</button>' +
          '<input type="text" inputmode="decimal" data-field="qty" value="' + esc(CORE.plainNum(it.qty)) + '" aria-label="수량" autocomplete="off">' +
          '<button type="button" class="step" data-act="plus" aria-label="수량 늘리기" tabindex="-1">＋</button>' +
        "</div>" +
        '<div class="item-price"><span class="won-p" aria-hidden="true">₩</span><input type="text" inputmode="numeric" data-field="price" value="' + esc(priceValue(it)) + '" placeholder="단가" aria-label="단가" autocomplete="off"></div>' +
        '<div class="item-amount">' + (amount ? CORE.formatNumber(amount) : "—") + "</div>" +
        '<div class="item-note"><input type="text" data-field="note" value="' + esc(it.note || "") + '" aria-label="비고" autocomplete="off"></div>' +
        '<div class="item-tools">' + itemToolsInner(it) + "</div>" +
      "</div>";
  }

  function controlHtml(cat, ctl, i) {
    var target = ctl.target ? findItem(cat, ctl.target) : null;
    var id = "ctl-" + cat.id + "-" + i;

    if (ctl.kind === "select") {
      var current = "";
      if (target) {
        if (ctl.pick) {
          current = target.on ? target.spec : "";
          if (!current && !target.on) current = "";
        } else {
          current = target.spec || "";
        }
      } else if (ctl.field === "catnote") {
        var prefix = ctl.label + ": ";
        current = (cat.note || "").indexOf(prefix) === 0 ? cat.note.slice(prefix.length) : "";
      }
      var opts = ['<option value="">' + (ctl.pick ? "선택안함" : "선택") + "</option>"];
      (ctl.options || []).forEach(function (o) {
        var label = typeof o === "string" ? o : o.label;
        if (ctl.pick && o && o.label === "선택안함") return;
        opts.push('<option value="' + esc(label) + '"' + (label === current ? " selected" : "") + ">" + esc(label) + "</option>");
      });
      return '<label class="ctl" for="' + id + '"><span>' + esc(ctl.label) + "</span>" +
        '<select class="ctl-sel" id="' + id + '" data-ctl="' + i + '">' + opts.join("") + "</select></label>";
    }

    if (ctl.kind === "qty") {
      var q = target ? CORE.plainNum(target.qty) : "0";
      return '<label class="ctl ctl-num"><span>' + esc(ctl.label) + "</span>" +
        '<span class="ctl-in"><input class="ctl-inp mono" type="text" inputmode="decimal" data-ctlqty="' + i + '" value="' + esc(q) + '" autocomplete="off"><em>' + esc(ctl.unit || "") + "</em></span></label>";
    }

    if (ctl.kind === "qtyM") {
      var meters = target ? Math.round((CORE.num(target.qty) * M_PER_JA) * 100) / 100 : "";
      return '<label class="ctl ctl-num"><span>' + esc(ctl.label) + "</span>" +
        '<span class="ctl-in"><input class="ctl-inp mono" type="text" inputmode="decimal" data-ctlm="' + i + '" value="' + esc(meters === 0 ? "" : meters) + '" placeholder="0" autocomplete="off"><em>m</em></span>' +
        (target ? '<b class="ctl-ja">' + esc(CORE.formatQty(target.qty)) + "자</b>" : "") + "</label>";
    }

    if (ctl.kind === "multi") {
      var picked = [];
      if (target) {
        var src = ctl.field === "note" ? target.note : target.spec;
        var baseSrc = ctl.field === "note" ? target.baseNote : target.baseSpec;
        var parts = String(src || "").split(" · ");
        var baseParts = String(baseSrc || "").split(" · ");
        picked = parts.filter(function (p) { return p && baseParts.indexOf(p) < 0; });
      }
      var chips = (ctl.options || []).map(function (o, k) {
        var label = typeof o === "string" ? o : o.label;
        var on = picked.indexOf(label) >= 0;
        return '<button type="button" class="mchip' + (on ? " on" : "") + '" data-ctlmulti="' + i + '" data-val="' + esc(label) + '" aria-pressed="' + on + '">' + esc(label) + "</button>";
      }).join("");
      return '<div class="ctl ctl-wide"><span>' + esc(ctl.label) + "</span><div class=\"mchips\">" + chips + "</div></div>";
    }

    if (ctl.kind === "toggle") {
      var tOn = target && ctl.note ? String(target.note || "").indexOf(ctl.note) >= 0 : false;
      return '<label class="ctl ctl-toggle"><input type="checkbox" data-ctltoggle="' + i + '"' + (tOn ? " checked" : "") + "><span>" + esc(ctl.label) + "</span></label>";
    }
    return "";
  }

  function slotsHtml(cat) {
    if (!cat.slots) return "";
    var count = cat.slots.count || 6;
    var html = ['<div class="slots"><div class="slots-head"><span>창호 실측</span><em>공간·제품·치수를 적으면 견적서 비고에 함께 들어갑니다</em></div><div class="slot-grid">'];
    for (var i = 0; i < count; i++) {
      var s = cat.slotsData && cat.slotsData[i] ? cat.slotsData[i] : {};
      html.push(
        '<div class="slot" data-slot="' + i + '">' +
          '<input class="slot-inp" type="text" data-slotf="space" value="' + esc(s.space || "") + '" placeholder="공간 (거실)" aria-label="창호 공간">' +
          '<input class="slot-inp" type="text" data-slotf="product" list="winProductList" value="' + esc(s.product || "") + '" placeholder="제품" aria-label="창호 제품">' +
          '<input class="slot-inp mono" type="text" inputmode="numeric" data-slotf="w" value="' + esc(s.w || "") + '" placeholder="가로mm" aria-label="가로(mm)">' +
          '<input class="slot-inp mono" type="text" inputmode="numeric" data-slotf="h" value="' + esc(s.h || "") + '" placeholder="세로mm" aria-label="세로(mm)">' +
        "</div>");
    }
    html.push("</div>");
    html.push('<datalist id="winProductList">' + (cat.slots.products || []).map(function (p) {
      return '<option value="' + esc(p) + '"></option>';
    }).join("") + "</datalist>");
    html.push("</div>");
    return html.join("");
  }

  function catHtml(cat) {
    var items = visibleItems(cat);
    var checked = catChecked(cat);
    var sum = catSum(cat);
    var active = isActive(cat);
    var collapsed = !!ui.collapsed[cat.id];
    var allOn = items.length > 0 && items.every(function (i) {
      return i.parent ? i.on : i.on;
    });

    var controls = (cat.controls || []).map(function (ctl, i) { return controlHtml(cat, ctl, i); }).join("");

    var body = "";
    if (controls) body += '<div class="ctl-row">' + controls + "</div>";
    body += slotsHtml(cat);

    if (cat.items.length === 0) {
      body += '<div class="cat-empty"><span>이 공종에 등록된 항목이 없습니다.</span><button type="button" class="link-btn" data-act="add-item">＋ 첫 항목 추가</button></div>';
    } else if (items.length === 0) {
      body += '<div class="cat-empty"><span>조건에 맞는 항목이 없습니다.</span></div>';
    } else {
      body += '<div class="item-row item-head" aria-hidden="true"><span></span><span>품명 · 규격</span><span>수량</span><span>단가</span><span>금액</span><span>비고</span><span></span></div>';
      body += items.map(function (it) { return itemRowHtml(it, !!it.parent); }).join("");
    }

    return '<section class="cat' + (collapsed ? " collapsed" : "") + (active ? " active" : " off") +
      '" data-cat="' + esc(cat.id) + '" data-status="' + cat.status + '" style="--tone:' + esc(cat.tone || "#8A6A4F") + '">' +
      '<header class="cat-head">' +
        '<span class="cat-no">' + esc(cat.code) + "</span>" +
        '<h2 class="cat-name">' + esc(cat.name) + "</h2>" +
        '<span class="cat-count">' + (checked.length ? "선택 " + checked.length + " / " : "") + cat.items.length + "개</span>" +
        '<span class="cat-sum">' + (active && sum > 0 ? CORE.formatNumber(sum) : "") + "</span>" +
        '<div class="cat-status" role="group" aria-label="' + esc(cat.name) + ' 진행 여부">' +
          '<button type="button" class="st' + (active ? "" : " on") + '" data-act="status-off" aria-pressed="' + (active ? "false" : "true") + '">안함</button>' +
          '<button type="button" class="st' + (active ? " on" : "") + '" data-act="status-on" aria-pressed="' + (active ? "true" : "false") + '">진행</button>' +
        "</div>" +
        (items.length ? '<button type="button" class="cat-btn cat-all' + (allOn ? " on" : "") + '" data-act="toggle-all">' + (allOn ? "해제" : "전체") + "</button>" : "") +
        '<button type="button" class="cat-btn cat-toggle" data-act="collapse" aria-expanded="' + (!collapsed) + '" aria-label="' + esc(cat.name) + ' 접기"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg></button>' +
      "</header>" +
      '<div class="cat-body">' + body + "</div>" +
    "</section>";
  }

  /* ------------------------------ 렌더 ------------------------------ */

  function renderMeta() {
    var inputs = appRoot.querySelectorAll("[data-meta]");
    for (var i = 0; i < inputs.length; i++) {
      var k = inputs[i].dataset.meta;
      if (document.activeElement !== inputs[i]) {
        inputs[i].value = state.meta[k] == null ? "" : state.meta[k];
      }
    }
    var areaVal = CORE.num(state.meta.area, 0);
    var btns = appRoot.querySelectorAll("[data-area]");
    for (var b = 0; b < btns.length; b++) {
      btns[b].classList.toggle("on", areaVal > 0 && CORE.num(btns[b].dataset.area) === areaVal);
    }
    updateAreaHint();
    updateSummaryHint();
  }

  function updateAreaHint() {
    var a = CORE.num(state.meta.area, 0);
    els.areaHint.textContent = a > 0
      ? "약 " + (a * CORE.PYEONG_TO_M2).toFixed(1) + "㎡ · 입주청소 수량은 평수를 그대로 씁니다"
      : "평수를 고르면 입주청소 수량에 반영됩니다";
  }

  function updateSummaryHint() {
    if (!els.summaryHint) return;
    var auto = autoSummary();
    if (state.meta.summary.trim()) {
      els.summaryHint.textContent = "직접 쓴 문장이 견적서에 들어갑니다 (" + state.meta.summary.split(/\r?\n/).filter(Boolean).length + "줄)";
    } else if (auto.length) {
      els.summaryHint.textContent = "자동: " + auto[0] + (auto.length > 1 ? " 외 " + (auto.length - 1) + "줄" : "");
    } else {
      els.summaryHint.textContent = "체크한 항목으로 자동 작성됩니다";
    }
  }

  function autoSummary() {
    var lines = [];
    state.cats.forEach(function (cat) {
      if (!isActive(cat)) return;
      var names = cat.items.filter(function (it) { return it.on && !it.parent; }).map(function (it) { return it.name; });
      if (names.length) lines.push(cat.name + " : " + CORE.shortList(names, 6));
    });
    return lines;
  }

  function renderOptions() {
    var btns = appRoot.querySelectorAll("[data-vat]");
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].dataset.vat === state.opts.vatMode;
      btns[i].classList.toggle("on", on);
      btns[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
    var sBtns = appRoot.querySelectorAll("[data-service]");
    for (var j = 0; j < sBtns.length; j++) {
      var sOn = sBtns[j].dataset.service === state.opts.serviceMode;
      sBtns[j].classList.toggle("on", sOn);
      sBtns[j].setAttribute("aria-pressed", sOn ? "true" : "false");
    }
    els.serviceField.hidden = state.opts.serviceMode !== "manual";
    var optIns = appRoot.querySelectorAll("[data-opt]");
    for (var k = 0; k < optIns.length; k++) {
      var key = optIns[k].dataset.opt;
      if (document.activeElement === optIns[k]) continue;
      optIns[k].value = key === "serviceAmount"
        ? (state.opts.serviceAmount ? CORE.plainNum(state.opts.serviceAmount) : "")
        : CORE.plainNum(state.opts[key]);
    }
  }

  function renderCategories() {
    if (!els.catList) return;
    var q = ui.query.trim().toLowerCase();
    var html = [];
    var any = false;
    state.cats.forEach(function (cat) {
      if ((q || ui.activeOnly || ui.noPriceOnly) && visibleItems(cat).length === 0) return;
      any = true;
      html.push(catHtml(cat));
    });
    els.catList.innerHTML = any ? html.join("") : '<div class="cat"><div class="cat-empty"><span>조건에 맞는 항목이 없습니다.</span></div></div>';
    updateToolbar();
  }

  function updateToolbar() {
    if (!els.activeOnly) return;
    els.activeOnly.setAttribute("aria-pressed", ui.activeOnly ? "true" : "false");
    els.noPriceOnly.setAttribute("aria-pressed", ui.noPriceOnly ? "true" : "false");
    var anyExpanded = state.cats.some(function (c) { return !ui.collapsed[c.id]; });
    els.toggleAllCats.textContent = anyExpanded ? "모두 접기" : "모두 펼치기";
  }

  function refreshSummary() {
    var t = CORE.computeTotals(state.cats, state.opts);
    els.sumCount.textContent = "선택 " + t.count + "개";
    els.sumPure.textContent = CORE.formatNumber(t.pure);
    els.sumOverheadLabel.textContent = "2. 식대및 공과잡비 (" + CORE.plainNum(t.overheadRate) + "%)";
    els.sumOverhead.textContent = CORE.formatNumber(t.overhead);
    els.sumServiceLabel.textContent = state.opts.serviceMode === "manual" ? "3. 서비스 (직접)" : "3. 서비스";
    els.sumService.textContent = CORE.formatNumber(t.service);
    els.sumVatLabel.textContent = "4. 부가세 (" + CORE.plainNum(t.vatRate) + "%, " + (t.vatIncluded ? "포함" : "별도") + ")";
    els.sumVat.textContent = t.vatIncluded ? "—" : CORE.formatNumber(t.vat);
    els.sumTotal.innerHTML = CORE.formatNumber(t.total) + '<span class="won">원</span>';
    var np = noPriceCount();
    if (els.sumNote) {
      els.sumNote.textContent = np
        ? "단가 미설정 " + np + "개 — 금액 0원으로 계산 중"
        : "체크한 항목만 엑셀에 담깁니다.";
    }
    updateSummaryHint();
  }

  function refreshCatHead(cat) {
    var sec = els.catList ? els.catList.querySelector('[data-cat="' + cat.id + '"]') : null;
    if (!sec) return;
    var checked = catChecked(cat);
    var sum = catSum(cat);
    var c = sec.querySelector(".cat-count");
    if (c) c.textContent = (checked.length ? "선택 " + checked.length + " / " : "") + cat.items.length + "개";
    var s = sec.querySelector(".cat-sum");
    if (s) s.textContent = (isActive(cat) && sum > 0) ? CORE.formatNumber(sum) : "";
    sec.classList.toggle("active", isActive(cat));
    sec.classList.toggle("off", !isActive(cat));
    sec.dataset.status = cat.status;
    var offBtn = sec.querySelector('[data-act="status-off"]');
    var onBtn = sec.querySelector('[data-act="status-on"]');
    if (offBtn && onBtn) {
      offBtn.classList.toggle("on", !isActive(cat));
      onBtn.classList.toggle("on", isActive(cat));
      offBtn.setAttribute("aria-pressed", isActive(cat) ? "false" : "true");
      onBtn.setAttribute("aria-pressed", isActive(cat) ? "true" : "false");
    }
  }

  function updateRow(row, it) {
    var amt = row.querySelector(".item-amount");
    if (amt) {
      var v = CORE.lineAmount(it);
      amt.textContent = v ? CORE.formatNumber(v) : "—";
    }
    row.classList.toggle("on", !!it.on);
    var nameEl = row.querySelector(".item-name");
    if (nameEl) {
      nameEl.innerHTML = itemNameInner(it) + (it.unset && CORE.num(it.price) === 0 ? ' <span class="tag-unset">미설정</span>' : "");
    }
    var toolsEl = row.querySelector(".item-tools");
    if (toolsEl) toolsEl.innerHTML = itemToolsInner(it);
    var meta = row.querySelector(".item-meta");
    if (meta) {
      meta.innerHTML = (it.spec ? '<span class="spec">' + esc(it.spec) + "</span>" : "") +
        (it.unit ? '<span class="unit-tag">' + esc(it.unit) + "</span>" : "");
    }
  }

  function renderAll() {
    renderMeta();
    renderOptions();
    renderCategories();
    refreshSummary();
  }

  /* ------------------------------ 동작 ------------------------------ */

  function setStatus(cat, status) {
    cat.status = status === "on" ? "on" : "off";
    lsSet(KEYS.cat + cat.id, cat.status);
    refreshCatHead(cat);
    refreshSummary();
  }

  function ensureActive(cat) {
    if (!cat || isActive(cat)) return false;
    cat.status = "on";
    lsSet(KEYS.cat + cat.id, "on");
    return true;
  }

  function setItemOn(it, on, cat) {
    it.on = !!on;
    lsSet(KEYS.on + it.id, it.on ? "1" : "0");
    if (it.on && cat && !isActive(cat)) {
      cat.status = "on";
      lsSet(KEYS.cat + cat.id, "on");
    }
  }

  function toggleItem(row, on) {
    var rec = itemMap[row.dataset.id];
    if (!rec) return;
    var it = rec.item, cat = rec.cat;
    setItemOn(it, on, cat);
    /* 부모 항목이면 하위 행도 함께 */
    var kids = cat.items.filter(function (x) { return x.parent === it.id; });
    if (kids.length) {
      kids.forEach(function (kid) {
        setItemOn(kid, on, cat);
        var krow = els.catList.querySelector('.item-row[data-id="' + kid.id + '"]');
        if (krow) {
          var box = krow.querySelector('input[data-act="check"]');
          if (box) box.checked = !!on;
          updateRow(krow, kid);
        }
      });
    }
    updateRow(row, it);
    refreshCatHead(cat);
    refreshSummary();
    if (row && isActive(cat) !== true) renderCategories();
  }

  function toggleCatAll(btn) {
    var sec = btn.closest(".cat");
    if (!sec) return;
    var cat = catMap[sec.dataset.cat];
    if (!cat) return;
    var vis = visibleItems(cat);
    if (!vis.length) return;
    var allOn = vis.every(function (i) { return i.on; });
    vis.forEach(function (it) { setItemOn(it, !allOn, cat); });
    renderCategories();
    refreshSummary();
  }

  function stepQty(btn) {
    var row = btn.closest(".item-row");
    if (!row) return;
    var rec = itemMap[row.dataset.id];
    if (!rec) return;
    var it = rec.item;
    var delta = btn.dataset.act === "plus" ? 1 : -1;
    var next = Math.max(0, Math.round((CORE.num(it.qty) + delta) * 100) / 100);
    it.qty = next;
    if (next > 0 && !it.on) setItemOn(it, true, rec.cat);
    lsSet(KEYS.qty + it.id, String(next));
    var inp = row.querySelector('[data-field="qty"]');
    if (inp) inp.value = CORE.plainNum(next);
    updateRow(row, it);
    refreshCatHead(rec.cat);
    refreshSummary();
  }

  function resetPrice(btn) {
    var row = btn.closest(".item-row");
    if (!row) return;
    var rec = itemMap[row.dataset.id];
    if (!rec) return;
    var it = rec.item;
    lsRemove(KEYS.price + it.id);
    it.price = it.basePrice;
    it.priceEdited = false;
    it.unset = CORE.num(it.basePrice) === 0;
    var inp = row.querySelector('[data-field="price"]');
    if (inp) inp.value = priceValue(it);
    updateRow(row, it);
    refreshCatHead(rec.cat);
    refreshSummary();
    toast("기본 단가로 되돌렸습니다.");
  }

  function deleteCustom(btn) {
    var row = btn.closest(".item-row");
    if (!row) return;
    var rec = itemMap[row.dataset.id];
    if (!rec || !rec.item.isCustom) return;
    if (!btn.classList.contains("armed")) {
      btn.classList.add("armed");
      toast("한 번 더 누르면 삭제됩니다.");
      clearTimeout(btn._tm);
      btn._tm = setTimeout(function () { if (btn) btn.classList.remove("armed"); }, 3000);
      return;
    }
    var it = rec.item;
    ["custom:", "on:", "qty:", "price:", "note:"].forEach(function (p) { lsRemove(STORE + p + it.id); });
    rec.cat.items = rec.cat.items.filter(function (x) { return x.id !== it.id; });
    delete itemMap[it.id];
    renderCategories();
    refreshSummary();
    toast("「" + it.name + "」 항목을 삭제했습니다.");
  }

  function toggleCollapse(sec) {
    if (!sec) return;
    var cid = sec.dataset.cat;
    var next = !sec.classList.contains("collapsed");
    if (next) ui.collapsed[cid] = true; else delete ui.collapsed[cid];
    saveUi();
    sec.classList.toggle("collapsed", next);
    var b = sec.querySelector('[data-act="collapse"]');
    if (b) b.setAttribute("aria-expanded", next ? "false" : "true");
    updateToolbar();
  }

  function toggleAllCats() {
    var anyExpanded = state.cats.some(function (c) { return !ui.collapsed[c.id]; });
    if (anyExpanded) state.cats.forEach(function (c) { ui.collapsed[c.id] = true; });
    else ui.collapsed = {};
    saveUi();
    renderCategories();
  }

  /* 컨트롤 조작 */
  function onControlSelect(sel) {
    var sec = sel.closest(".cat");
    if (!sec) return;
    var cat = catMap[sec.dataset.cat];
    var idx = Number(sel.dataset.ctl);
    var ctl = (cat.controls || [])[idx];
    if (!ctl) return;
    applyControl(cat, ctl, sel.value);
    lsSet(KEYS.ctl + cat.id + ":" + idx, JSON.stringify(sel.value));
    if (ctl.field === "catnote") lsSet(KEYS.catnote + cat.id, cat.note);
    /* 반영된 항목을 저장 */
    var target = ctl.target ? findItem(cat, ctl.target) : null;
    if (target) {
      lsSet(KEYS.on + target.id, target.on ? "1" : "0");
      lsSet(KEYS.price + target.id, String(target.price));
      lsSet(KEYS.qty + target.id, String(target.qty));
      if (target.on && !isActive(cat)) {
        cat.status = "on";
        lsSet(KEYS.cat + cat.id, "on");
      }
    }
    renderCategories();
    refreshSummary();
  }

  function onControlQty(input, isMeters) {
    var sec = input.closest(".cat");
    if (!sec) return;
    var cat = catMap[sec.dataset.cat];
    var idx = Number(input.dataset.ctlqty != null ? input.dataset.ctlqty : input.dataset.ctlm);
    var ctl = (cat.controls || [])[idx];
    if (!ctl) return;
    applyControl(cat, ctl, input.value);
    lsSet(KEYS.ctl + cat.id + ":" + idx, JSON.stringify(input.value));
    var target = ctl.target ? findItem(cat, ctl.target) : null;
    if (target) {
      lsSet(KEYS.qty + target.id, String(target.qty));
      lsSet(KEYS.on + target.id, target.on ? "1" : "0");
      if (target.on) ensureActive(cat);
      var row = els.catList.querySelector('.item-row[data-id="' + target.id + '"]');
      if (row) {
        var inp = row.querySelector('[data-field="qty"]');
        if (inp) inp.value = CORE.plainNum(target.qty);
        var box = row.querySelector('input[data-act="check"]');
        if (box) box.checked = !!target.on;
        updateRow(row, target);
      }
    }
    if (isMeters) {
      var ja = input.parentNode.parentNode.querySelector(".ctl-ja");
      if (ja && target) ja.textContent = CORE.formatQty(target.qty) + "자";
    }
    refreshCatHead(cat);
    refreshSummary();
  }

  function onMultiChip(btn) {
    var sec = btn.closest(".cat");
    if (!sec) return;
    var cat = catMap[sec.dataset.cat];
    var idx = Number(btn.dataset.ctlmulti);
    var ctl = (cat.controls || [])[idx];
    if (!ctl) return;
    var target = ctl.target ? findItem(cat, ctl.target) : null;
    var val = btn.dataset.val;
    var picked = [];
    if (target) {
      var src = ctl.field === "note" ? target.note : target.spec;
      var baseSrc = ctl.field === "note" ? target.baseNote : target.baseSpec;
      var baseParts = String(baseSrc || "").split(" · ");
      picked = String(src || "").split(" · ").filter(function (p) { return p && baseParts.indexOf(p) < 0; });
    }
    var at = picked.indexOf(val);
    if (at >= 0) picked.splice(at, 1); else picked.push(val);
    applyControl(cat, ctl, picked);
    lsSet(KEYS.ctl + cat.id + ":" + idx, JSON.stringify(picked));
    if (target) {
      lsSet(KEYS.qty + target.id, String(target.qty));
      lsSet(KEYS.on + target.id, target.on ? "1" : "0");
      ensureActive(cat);
    }
    renderCategories();
    refreshSummary();
  }

  function onToggleCtl(input) {
    var sec = input.closest(".cat");
    if (!sec) return;
    var cat = catMap[sec.dataset.cat];
    var idx = Number(input.dataset.ctltoggle);
    var ctl = (cat.controls || [])[idx];
    if (!ctl) return;
    applyControl(cat, ctl, input.checked);
    lsSet(KEYS.ctl + cat.id + ":" + idx, JSON.stringify(!!input.checked));
    var target = ctl.target ? findItem(cat, ctl.target) : null;
    if (target) {
      lsSet(KEYS.note + target.id, target.note || "");
      var row = els.catList.querySelector('.item-row[data-id="' + target.id + '"]');
      if (row) {
        var inp = row.querySelector('[data-field="note"]');
        if (inp) inp.value = target.note || "";
      }
    }
  }

  function onSlotInput(input) {
    var box = input.closest(".slot");
    var sec = input.closest(".cat");
    if (!box || !sec) return;
    var cat = catMap[sec.dataset.cat];
    if (!cat) return;
    var i = Number(box.dataset.slot);
    if (!cat.slotsData) cat.slotsData = [];
    cat.slotsData[i] = cat.slotsData[i] || {};
    cat.slotsData[i][input.dataset.slotf] = input.value;
    lsSet(KEYS.slot + "window:" + i, JSON.stringify(cat.slotsData[i]));
  }

  function openAddModal(catId) {
    els.addForm.reset();
    els.addQty.value = "1";
    els.addErr.textContent = "";
    if (catId && catMap[catId]) els.addCat.value = catId;
    els.addModal.hidden = false;
    document.body.style.overflow = "hidden";
    setTimeout(function () { try { els.addName.focus(); } catch (e) {} }, 60);
  }

  function closeAddModal() {
    els.addModal.hidden = true;
    document.body.style.overflow = "";
  }

  function onAddSubmit(e) {
    e.preventDefault();
    var name = els.addName.value.trim();
    if (!name) {
      els.addErr.textContent = "품명을 입력해 주세요.";
      els.addName.focus();
      return;
    }
    var qty = CORE.num(els.addQty.value, 1);
    if (!(qty > 0)) qty = 1;
    var price = Math.max(0, CORE.num(els.addPrice.value, 0));
    var cat = catMap[els.addCat.value] || state.cats[0];
    if (!cat) return;

    var id = "x" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    var raw = {
      id: id, catId: cat.id, name: name,
      spec: els.addSpec.value.trim(), unit: els.addUnit.value.trim() || "식",
      qty: qty, price: price, note: els.addNote.value.trim(),
      createdAt: new Date().toISOString()
    };
    lsSet(KEYS.custom + id, JSON.stringify(raw));
    lsSet(KEYS.on + id, "1");

    var it = runtimeItem(raw);
    it.on = true;
    it.isCustom = true;
    cat.items.push(it);
    itemMap[id] = { item: it, cat: cat };
    if (!isActive(cat)) {
      cat.status = "on";
      lsSet(KEYS.cat + cat.id, "on");
    }
    delete ui.collapsed[cat.id];
    ui.query = "";
    if (els.searchInput) els.searchInput.value = "";
    saveUi();
    closeAddModal();
    renderCategories();
    refreshSummary();
    var rowEl = els.catList.querySelector('.item-row[data-id="' + id + '"]');
    if (rowEl && rowEl.scrollIntoView) {
      try { rowEl.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (err) { rowEl.scrollIntoView(); }
    }
    toast("「" + name + "」 항목을 추가했습니다.");
  }

  function doReset() {
    try {
      var del = [];
      for (var i = 0; i < root.localStorage.length; i++) {
        var k = root.localStorage.key(i);
        if (k && k.indexOf(STORE) === 0) del.push(k);
      }
      del.forEach(function (key) { root.localStorage.removeItem(key); });
    } catch (e) {}
    state = loadState();
    indexState();
    state.cats.forEach(function (cat) { loadSlots(cat); });
    ui.query = "";
    ui.activeOnly = false;
    ui.noPriceOnly = false;
    ui.collapsed = {};
    saveUi();
    if (els.searchInput) els.searchInput.value = "";
    els.resetConfirm.hidden = true;
    renderAll();
    toast("기본값으로 되돌렸습니다.");
  }

  function loadSlots(cat) {
    if (!cat.slots) return;
    cat.slotsData = [];
    var count = cat.slots.count || 6;
    for (var i = 0; i < count; i++) {
      var raw = lsGet(KEYS.slot + "window:" + i);
      if (!raw) continue;
      try { cat.slotsData[i] = JSON.parse(raw); } catch (e) {}
    }
  }

  function slotText(cat) {
    if (!cat || !cat.slotsData) return "";
    var parts = [];
    cat.slotsData.forEach(function (s) {
      if (!s) return;
      var dim = (s.w || "") && (s.h || "") ? s.w + "×" + s.h : "";
      var bits = [s.space, dim, s.product].filter(Boolean);
      if (bits.length) parts.push(bits.join(" "));
    });
    return parts.length ? "실측: " + parts.join(", ") : "";
  }

  function exportXlsx() {
    if (!root.XLSX) { toast("엑셀 라이브러리를 불러오지 못했습니다.", true); return; }
    var cats = state.cats.map(function (cat) {
      var copy = {
        id: cat.id, code: cat.code, name: cat.name, twName: cat.twName, tone: cat.tone,
        desc: cat.desc, status: cat.status, note: cat.note,
        items: cat.items.map(function (it) { return it; })
      };
      if (cat.id === "window") {
        var t = slotText(cat);
        if (t) {
          copy.items = copy.items.map(function (it) {
            if (it.name !== "가견적") return it;
            var c2 = Object.create(it);
            c2.note = it.note ? it.note + " · " + t : t;
            return c2;
          });
        }
      }
      return copy;
    });

    var model = CORE.buildQuoteModel({ meta: state.meta, opts: state.opts, cats: cats });
    if (!model.categories.length) {
      toast("체크된 항목이 없습니다. 견적에 넣을 항목을 먼저 체크해 주세요.", true);
      return;
    }
    try {
      var wb = CORE.buildWorkbook(root.XLSX, model, DATA);
      var out = root.XLSX.write(wb, { bookType: "xlsx", type: "array", compression: true });
      var blob = new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      var filename = CORE.makeFileName(state.meta);
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        try { URL.revokeObjectURL(url); } catch (e) {}
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 5000);
      toast("엑셀 파일을 저장했습니다 · " + filename);
    } catch (err) {
      toast("엑셀 파일을 만들지 못했습니다." + (err && err.message ? " (" + err.message + ")" : ""), true);
    }
  }

  /* ------------------------------ 이벤트 ------------------------------ */

  function onInput(e) {
    var t = e.target;
    if (!t || !t.dataset) return;

    if (t.dataset.meta) {
      state.meta[t.dataset.meta] = t.value;
      saveMeta();
      if (t.dataset.meta === "area") {
        updateAreaHint();
        syncAreaToCleaning();
      }
      if (t.dataset.meta === "summary") updateSummaryHint();
      return;
    }
    if (t.dataset.opt) {
      var key = t.dataset.opt;
      state.opts[key] = Math.max(0, CORE.num(t.value, 0));
      saveOpts();
      refreshSummary();
      return;
    }
    if (t.dataset.slotf) { onSlotInput(t); return; }
    if (t.dataset.ctlqty != null) { onControlQty(t, false); return; }
    if (t.dataset.ctlm != null) { onControlQty(t, true); return; }

    if (t.id === "searchInput") {
      ui.query = t.value;
      saveUi();
      renderCategories();
      return;
    }
    if (t.dataset.field) {
      var row = t.closest(".item-row");
      if (!row) return;
      var rec = itemMap[row.dataset.id];
      if (!rec) return;
      var it = rec.item;
      var f = t.dataset.field;
      if (f === "qty") {
        it.qty = Math.max(0, CORE.num(t.value, 0));
        lsSet(KEYS.qty + it.id, String(it.qty));
      } else if (f === "price") {
        var pv = Math.max(0, CORE.num(t.value, 0));
        it.price = pv;
        it.unset = pv === 0;
        it.priceEdited = pv !== it.basePrice;
        if (pv === it.basePrice) lsRemove(KEYS.price + it.id);
        else lsSet(KEYS.price + it.id, String(pv));
        updateRow(row, it);
      } else if (f === "note") {
        it.note = t.value;
        lsSet(KEYS.note + it.id, t.value);
      }
      updateRow(row, it);
      refreshCatHead(rec.cat);
      refreshSummary();
    }
  }

  /* 평수를 고르면 입주청소(평 단가) 수량을 맞춘다 — 엑셀에서 32평 현장 = 32평 청소 */
  function syncAreaToCleaning() {
    var a = CORE.num(state.meta.area, 0);
    if (!(a > 0)) return;
    var etc = catMap["etc"];
    if (!etc) return;
    var it = etc.items.filter(function (x) { return x.name === "입주청소"; })[0];
    if (!it || it.qty === a) return;
    it.qty = a;
    lsSet(KEYS.qty + it.id, String(a));
    var row = els.catList.querySelector('.item-row[data-id="' + it.id + '"]');
    if (row) {
      var inp = row.querySelector('[data-field="qty"]');
      if (inp) inp.value = CORE.plainNum(a);
      updateRow(row, it);
    }
    refreshCatHead(etc);
    refreshSummary();
  }

  function onChange(e) {
    var t = e.target;
    if (!t || !t.dataset) return;

    if (t.dataset.act === "check") {
      var row = t.closest(".item-row");
      if (!row) return;
      toggleItem(row, t.checked);
      return;
    }
    if (t.dataset.field === "qty") {
      var r1 = t.closest(".item-row");
      if (!r1) return;
      t.value = CORE.plainNum(itemMap[r1.dataset.id].item.qty);
      return;
    }
    if (t.dataset.field === "price") {
      var r2 = t.closest(".item-row");
      if (!r2) return;
      var it = itemMap[r2.dataset.id].item;
      t.value = priceValue(it);
      return;
    }
    if (t.dataset.opt) {
      t.value = CORE.plainNum(state.opts[t.dataset.opt]);
      return;
    }
    if (t.dataset.ctl != null) {
      onControlSelect(t);
      return;
    }
    if (t.dataset.ctltoggle != null) {
      onToggleCtl(t);
      return;
    }
  }

  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;

    if (t.closest("[data-close-modal]")) { closeAddModal(); return; }

    var btn = t.closest("button");

    if (btn) {
      if (btn.dataset.area != null) {
        var a = CORE.num(btn.dataset.area, 0);
        state.meta.area = CORE.plainNum(a);
        saveMeta();
        var inp = appRoot.querySelector('[data-meta="area"]');
        if (inp) inp.value = state.meta.area;
        renderMeta();
        syncAreaToCleaning();
        return;
      }
      if (btn.dataset.vat) {
        state.opts.vatMode = btn.dataset.vat === "included" ? "included" : "excluded";
        saveOpts(); renderOptions(); refreshSummary();
        return;
      }
      if (btn.dataset.service) {
        state.opts.serviceMode = btn.dataset.service === "manual" ? "manual" : "auto";
        saveOpts(); renderOptions(); refreshSummary();
        return;
      }
      if (btn.dataset.ctlmulti != null) { onMultiChip(btn); return; }
      if (btn.id === "activeOnly") {
        ui.activeOnly = !ui.activeOnly; saveUi(); renderCategories(); return;
      }
      if (btn.id === "noPriceOnly") {
        ui.noPriceOnly = !ui.noPriceOnly; saveUi(); renderCategories(); return;
      }
      if (btn.id === "toggleAllCats") { toggleAllCats(); return; }
      if (btn.id === "resetBtn") { els.resetConfirm.hidden = false; return; }
      if (btn.id === "resetCancel") { els.resetConfirm.hidden = true; return; }
      if (btn.id === "resetGo") { doReset(); return; }
      if (btn.id === "addItemBtn") { openAddModal(""); return; }
      if (btn.id === "exportBtn") { exportXlsx(); return; }

      var act = btn.dataset.act;
      if (act === "status-off" || act === "status-on") {
        var secS = btn.closest(".cat");
        var catS = secS && catMap[secS.dataset.cat];
        if (catS) setStatus(catS, act === "status-on" ? "on" : "off");
        return;
      }
      if (act === "collapse") { toggleCollapse(btn.closest(".cat")); return; }
      if (act === "toggle-all") { toggleCatAll(btn); return; }
      if (act === "minus" || act === "plus") { stepQty(btn); return; }
      if (act === "reset-price") { resetPrice(btn); return; }
      if (act === "del-item") { deleteCustom(btn); return; }
      if (act === "add-item") {
        var secA = btn.closest(".cat");
        openAddModal(secA ? secA.dataset.cat : "");
        return;
      }
    }

    var head = t.closest(".cat-head");
    if (head && !btn) { toggleCollapse(head.closest(".cat")); return; }
  }

  function bind() {
    appRoot.addEventListener("input", onInput);
    appRoot.addEventListener("change", onChange);
    appRoot.addEventListener("click", onClick);
    els.addForm.addEventListener("submit", onAddSubmit);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && els.addModal && !els.addModal.hidden) closeAddModal();
    });
  }

  function cacheEls() {
    els = {
      areaHint: appRoot.querySelector("#areaHint"),
      summaryHint: appRoot.querySelector("#summaryHint"),
      summaryBox: appRoot.querySelector("#summaryBox"),
      searchInput: appRoot.querySelector("#searchInput"),
      activeOnly: appRoot.querySelector("#activeOnly"),
      noPriceOnly: appRoot.querySelector("#noPriceOnly"),
      toggleAllCats: appRoot.querySelector("#toggleAllCats"),
      resetBtn: appRoot.querySelector("#resetBtn"),
      resetConfirm: appRoot.querySelector("#resetConfirm"),
      resetCancel: appRoot.querySelector("#resetCancel"),
      resetGo: appRoot.querySelector("#resetGo"),
      addItemBtn: appRoot.querySelector("#addItemBtn"),
      catList: appRoot.querySelector("#catList"),
      exportBtn: appRoot.querySelector("#exportBtn"),
      sumCount: appRoot.querySelector("#sumCount"),
      sumPure: appRoot.querySelector("#sumPure"),
      sumOverheadLabel: appRoot.querySelector("#sumOverheadLabel"),
      sumOverhead: appRoot.querySelector("#sumOverhead"),
      sumServiceLabel: appRoot.querySelector("#sumServiceLabel"),
      sumService: appRoot.querySelector("#sumService"),
      sumVatLabel: appRoot.querySelector("#sumVatLabel"),
      sumVat: appRoot.querySelector("#sumVat"),
      sumTotal: appRoot.querySelector("#sumTotal"),
      sumNote: appRoot.querySelector("#sumNote"),
      serviceField: appRoot.querySelector("#serviceField"),
      addModal: appRoot.querySelector("#addModal"),
      addForm: appRoot.querySelector("#addForm"),
      addCat: appRoot.querySelector("#addCat"),
      addName: appRoot.querySelector("#addName"),
      addSpec: appRoot.querySelector("#addSpec"),
      addUnit: appRoot.querySelector("#addUnit"),
      addQty: appRoot.querySelector("#addQty"),
      addPrice: appRoot.querySelector("#addPrice"),
      addNote: appRoot.querySelector("#addNote"),
      addErr: appRoot.querySelector("#addErr")
    };
  }

  /* ------------------------------ mount ------------------------------ */

  function mount(options) {
    if (mounted) return;
    options = options || {};
    appRoot = document.getElementById("app");
    if (!appRoot) return;
    if (!CORE || !DATA) {
      appRoot.innerHTML = '<p style="padding:24px;font-family:sans-serif">견적서 데이터를 불러오지 못했습니다.</p>';
      return;
    }
    toastEl = document.getElementById("toast");
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.id = "toast";
      toastEl.className = "toast";
      toastEl.setAttribute("role", "status");
      toastEl.setAttribute("aria-live", "polite");
      document.body.appendChild(toastEl);
    }

    loadUi();
    state = loadState();
    state.cats.forEach(function (cat) { loadSlots(cat); });
    indexState();

    appRoot.innerHTML = appTemplate();
    cacheEls();

    if (options.embed) document.documentElement.classList.add("is-embed");
    if (ui.query && els.searchInput) els.searchInput.value = ui.query;

    bind();
    renderAll();
    mounted = true;
  }

  root.AINQuoteApp = { mount: mount, version: "2.0.0" };
})(typeof window !== "undefined" ? window : globalThis);
