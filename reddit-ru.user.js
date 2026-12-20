// ==UserScript==
// @name         Reddit: автоперевод и удобства
// @namespace    rr-reader
// @version      1.4
// @description  Автоперевод постов и комментариев Reddit на русский + функции из Apollo/Boost/RedReader: навигация по комментариям, цветные ветки, фильтры, скрытие рекламы и баннеров «Открыть в приложении».
// @match        https://www.reddit.com/*
// @match        https://reddit.com/*
// @match        https://old.reddit.com/*
// @match        https://new.reddit.com/*
// @match        https://sh.reddit.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      translate.googleapis.com
// @connect      clients5.google.com
// @connect      edge.microsoft.com
// @connect      api-edge.cognitive.microsofttranslator.com
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  /* ---------- настройки ---------- */
  const DEF = {
    autoTr: true, lang: "ru", showOrig: false,
    hideAds: true, hideNags: true, lines: true, nav: true,
    markRead: true, hideRead: false, kw: "", subs: ""
  };
  const get = (k, d) => { try { return GM_getValue(k, d); } catch (e) { return d; } };
  const put = (k, v) => { try { GM_setValue(k, v); } catch (e) {} };
  let S = Object.assign({}, DEF, get("settings", {}));
  const saveS = () => put("settings", S);
  let readIds = new Set(get("read", []));
  const saveRead = () => put("read", [...readIds].slice(-5000));
  const OLD = location.hostname.startsWith("old.");

  /* ---------- стили ---------- */
  const css = `
  .rrt-lab{display:inline-block;margin-left:6px;font:600 11px/1.6 system-ui,sans-serif;color:#3b82f6;cursor:pointer;user-select:none;vertical-align:middle;text-decoration:none!important}
  .rrt-lab.busy{color:#9ca3af}
  .rrt-tr{ }
  #rrt-fab{position:fixed;left:12px;bottom:84px;z-index:2147483000;width:42px;height:42px;border-radius:50%;background:#ff4500;color:#fff;border:0;font:700 15px system-ui;box-shadow:0 3px 12px #0005;cursor:pointer;opacity:.9}
  #rrt-nav{position:fixed;right:12px;bottom:84px;z-index:2147483000;display:none;flex-direction:column;gap:10px}
  #rrt-nav button{width:46px;height:46px;border-radius:50%;border:0;background:#ff4500;color:#fff;font:700 20px system-ui;box-shadow:0 3px 12px #0005;cursor:pointer}
  #rrt-nav button.sec{background:#2a2f38}
  #rrt-panel{position:fixed;inset:auto 10px 140px 10px;max-width:380px;max-height:70vh;overflow:auto;z-index:2147483001;background:#1a1d23;color:#e8eaee;border-radius:16px;padding:14px 16px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 10px 40px #0008;display:none}
  #rrt-panel h4{margin:12px 0 4px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#9aa1ad}
  #rrt-panel label{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid #2a2f38}
  #rrt-panel label.col{flex-direction:column;align-items:stretch}
  #rrt-panel input[type=text],#rrt-panel select{background:#262a32;color:#e8eaee;border:1px solid #363c46;border-radius:8px;padding:6px 8px;font:inherit}
  #rrt-panel input[type=checkbox]{width:20px;height:20px;accent-color:#ff4500}
  #rrt-panel .row{display:flex;gap:8px;margin-top:12px}
  #rrt-panel button.b{flex:1;background:#ff4500;color:#fff;border:0;border-radius:10px;padding:8px;font:600 13px system-ui;cursor:pointer}
  #rrt-panel button.g{background:#2a2f38}
  .rrt-read{opacity:.5}
  .rrt-hidden{display:none!important}
  .rrt-flash{outline:2px solid #ff4500;outline-offset:2px;border-radius:6px;transition:outline-color 1s}
  `;
  let linesCss = "";
  const COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#06b6d4", "#6366f1", "#d946ef"];
  for (let i = 1; i <= 12; i++) {
    const c = COLORS[(i - 1) % COLORS.length];
    linesCss += `shreddit-comment[depth="${i}"]>div[slot="comment"]{border-left:3px solid ${c};padding-left:8px;border-radius:2px}\n`;
    linesCss += `.comment .comment${" .comment".repeat(i - 1)}>.entry{border-left:3px solid ${c};padding-left:6px}\n`;
  }
  const adsCss = `shreddit-ad-post,shreddit-comments-page-ad,shreddit-sidebar-ad,shreddit-comment-tree-ad,[slot="ad"],.promotedlink,.ad-container,#ad_main{display:none!important}`;
  const nagCss = `xpromo-app-selector,xpromo-nsfw-blocking-container,xpromo-untagged-content-blocking-modal,xpromo-new-app-selector,shreddit-experience-tree,#xpromo-bottom-sheet,[bundlename*="xpromo"],faceplate-tracker[noun="xpromo"],.XPromoPopup,.XPromoBottomBar,.xpromo-pill,[class*="xpromo-"],[id*="xpromo"],[data-testid*="xpromo"]{display:none!important}
  body{overflow:auto!important}`;
  const styleEl = document.createElement("style");
  function applyCss() { styleEl.textContent = css + (S.lines ? linesCss : "") + (S.hideAds ? adsCss : "") + (S.hideNags ? nagCss : ""); }
  applyCss();
  (document.head || document.documentElement).appendChild(styleEl);

  /* ---------- перевод ---------- */
  const cache = new Map(Object.entries(get("trc", {})));
  let cacheT;
  const saveCache = () => { clearTimeout(cacheT); cacheT = setTimeout(() => put("trc", Object.fromEntries([...cache.entries()].slice(-2500))), 2000); };
  const queue = []; let active = 0;
  const stats0 = { engine: "", fails: 0, ms: 0 };

  function req(o) {
    const host = (o.url.split("/")[2] || "");
    return new Promise((res, rej) => {
      GM_xmlhttpRequest(Object.assign({ timeout: 7000 }, o, {
        onload: r => (r.status >= 200 && r.status < 300) ? res(r.responseText) : rej(new Error("HTTP " + r.status + " " + host)),
        onerror: () => rej(new Error("сеть " + host)),
        ontimeout: () => rej(new Error("таймаут " + host))
      }));
    });
  }

  /* --- движки; у каждого счётчик сбоев: после 2 сбоев подряд отключаем на 10 минут --- */
  const eng = {
    ms: { fail: 0, off: 0 },
    gb: { fail: 0, off: 0 },
    gt: { fail: 0, off: 0 }
  };
  const alive = k => Date.now() > eng[k].off;
  const ok = k => { eng[k].fail = 0; };
  const bad = (k, e) => { stats.lastErr = e.message; stats0.fails++; if (++eng[k].fail >= 2) { eng[k].off = Date.now() + 10 * 60e3; eng[k].fail = 0; } };

  // Microsoft (переводчик из Edge): пачкой
  let msTok = null, msTokT = 0;
  async function msBatch(texts) {
    if (!msTok || Date.now() - msTokT > 8 * 60e3) {
      msTok = (await req({ method: "GET", url: "https://edge.microsoft.com/translate/auth" })).trim(); msTokT = Date.now();
    }
    const j = JSON.parse(await req({
      method: "POST",
      url: "https://api-edge.cognitive.microsofttranslator.com/translate?api-version=3.0&to=" + encodeURIComponent(S.lang),
      headers: { "Authorization": "Bearer " + msTok, "Content-Type": "application/json" },
      data: JSON.stringify(texts.map(t => ({ Text: t })))
    }));
    return j.map(x => ({ t: x.translations[0].text, src: (x.detectedLanguage && x.detectedLanguage.language) || "" }));
  }
  // Google, пачкой (несколько q в одном запросе)
  async function gBatch(texts) {
    const body = texts.map(t => "q=" + encodeURIComponent(t)).join("&");
    const j = JSON.parse(await req({
      method: "POST",
      url: `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(S.lang)}`,
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" }, data: body
    }));
    const arr = texts.length === 1 && !Array.isArray(j[0]) ? [j] : j;
    return arr.map(x => Array.isArray(x) ? { t: x[0], src: x[1] || "" } : { t: String(x), src: "" });
  }
  // Google, по одному — последний вариант
  async function gOne(text) {
    const j = JSON.parse(await req({
      method: "POST", url: `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(S.lang)}&dt=t`,
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" }, data: "q=" + encodeURIComponent(text)
    }));
    return { t: (j[0] || []).map(x => x[0]).join(""), src: j[2] || "" };
  }

  async function runBatch(texts) {
    if (alive("ms")) {
      try { const r = await msBatch(texts); ok("ms"); stats0.engine = "Microsoft"; return r; }
      catch (e) { msTok = null; bad("ms", e); }
    }
    if (alive("gb")) {
      try { const r = await gBatch(texts); if (r.length !== texts.length) throw new Error("Google: неверный ответ"); ok("gb"); stats0.engine = "Google"; return r; }
      catch (e) { bad("gb", e); }
    }
    if (alive("gt") || (!alive("ms") && !alive("gb"))) {
      const r = await Promise.all(texts.map(t => gOne(t).catch(e => { bad("gt", e); return null; })));
      if (r.some(Boolean)) { ok("gt"); stats0.engine = "Google (по одному)"; }
      return r;
    }
    return texts.map(() => null);
  }

  function translate(text) {
    const key = S.lang + "|" + text;
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    return new Promise((res, rej) => { queue.push({ text, key, res, rej, tries: 0 }); schedule(); });
  }
  let flushT = null;
  function schedule() { if (!flushT) flushT = setTimeout(flush, 60); }
  async function flush() {
    flushT = null;
    if (!queue.length) return;
    if (active >= 3) { schedule(); return; }
    // берём самые свежие (то, что сейчас на экране) — с конца очереди
    const batch = []; let chars = 0;
    while (queue.length && batch.length < 25 && chars + queue[queue.length - 1].text.length < 4500) {
      const j = queue.pop(); chars += j.text.length; batch.push(j);
    }
    if (!batch.length) batch.push(queue.pop());
    active++;
    if (queue.length) schedule();
    try {
      const out = await runBatch(batch.map(j => j.text));
      batch.forEach((j, i) => out[i] ? done(j, out[i]) : retry(j, new Error(stats.lastErr || "нет ответа")));
    } catch (e) { batch.forEach(j => retry(j, e)); }
    finally { active--; if (queue.length) schedule(); }
  }
  function done(j, r) { cache.set(j.key, r); saveCache(); j.res(r); }
  function retry(j, e) {
    if (++j.tries <= 1) setTimeout(() => { queue.unshift(j); schedule(); }, 2000);
    else j.rej(e);
  }
  const sameLang = src => src && src.split("-")[0] === S.lang.split("-")[0];

  /* Разбиваем текст на абзацы и переводим, сохраняя ссылки */
  function blocksOf(root) {
    const sel = "p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote";
    const all = [...root.querySelectorAll(sel)].filter(b => !b.querySelector(sel) && !b.closest("pre,code"));
    return all.length ? all : [root];
  }
  function textNodes(el) {
    const out = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.nodeValue.trim() && !n.parentElement.closest("code,pre,.rrt-lab") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    });
    while (w.nextNode()) out.push(w.currentNode);
    return out;
  }
  async function translateBlock(b) {
    const hasLinks = b.querySelector("a");
    if (!hasLinks) {
      const lab = b.querySelector(":scope > .rrt-lab");
      const txt = textNodes(b).map(n => n.nodeValue).join("").trim();
      if (!txt) return null;
      const r = await translate(txt);
      if (sameLang(r.src)) return { same: true };
      const tr = document.createElement("span"); tr.className = "rrt-tr"; tr.textContent = r.t;
      return { same: false, orig: [...b.childNodes].filter(n => n !== lab), tr: [tr] };
    }
    // с ссылками — переводим по кусочкам, чтобы ссылки остались рабочими
    const nodes = textNodes(b);
    const res = await Promise.all(nodes.map(n => translate(n.nodeValue.trim())));
    if (res.every(r => sameLang(r.src))) return { same: true };
    return { same: false, pieces: nodes.map((n, i) => ({ n, o: n.nodeValue, t: (/^\s/.test(n.nodeValue) ? " " : "") + res[i].t + (/\s$/.test(n.nodeValue) ? " " : "") })) };
  }
  function setBlock(b, info, showTr) {
    if (!info || info.same) return;
    if (info.pieces) { info.pieces.forEach(p => p.n.nodeValue = showTr ? p.t : p.o); return; }
    const lab = b.querySelector(":scope > .rrt-lab");
    const want = showTr ? info.tr : info.orig;
    [...b.childNodes].forEach(n => { if (n !== lab) n.remove(); });
    want.forEach(n => lab ? b.insertBefore(n, lab) : b.appendChild(n));
  }

  /* Подключаем перевод к элементу: заголовок / текст поста / комментарий */
  function hook(el, labelHost, isTitle) {
    if (!el || el.dataset.rrt) return;
    // не подключаем дважды: если этот текст уже обработан снаружи или внутри
    if (el.parentElement && el.parentElement.closest("[data-rrt]")) return;
    if (el.querySelector("[data-rrt]")) return;
    el.dataset.rrt = "1"; stats.hooked++;
    const lab = document.createElement("span");
    lab.className = "rrt-lab"; lab.textContent = "перевести";
    let infos = null, blocks = null, showing = false, busy = false;
    const run = async (auto) => {
      if (busy) return;
      if (infos) { showing = !showing; blocks.forEach((b, i) => setBlock(b, infos[i], showing)); lab.textContent = showing ? "оригинал" : "перевод"; return; }
      busy = true; lab.textContent = "перевожу…"; lab.classList.add("busy");
      try {
        blocks = isTitle ? [el] : blocksOf(el);
        infos = await Promise.all(blocks.map(translateBlock));
        lab.classList.remove("busy");
        if (infos.every(i => !i || i.same)) { if (auto) lab.remove(); else lab.textContent = "уже по-русски"; infos = null; busy = false; return; }
        showing = !(auto && S.showOrig);
        blocks.forEach((b, i) => setBlock(b, infos[i], showing));
        lab.textContent = showing ? "оригинал" : "перевод"; stats.done++;
      } catch (e) {
        stats.errors++; stats.lastErr = String(e && (e.message || e.statusText || e.error) || e);
        lab.classList.remove("busy"); lab.textContent = "ошибка — ещё раз"; infos = null;
      }
      busy = false;
    };
    lab.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); run(false); }, true);
    (labelHost || el).appendChild(lab);
    if (S.autoTr) { el._rrt = () => run(true); io.observe(el); }
  }
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { io.unobserve(e.target); e.target._rrt && e.target._rrt(); }
  }), { rootMargin: "500px" });

  const stats = { hooked: 0, done: 0, errors: 0, lastErr: "", comments: 0 };
  /* ---------- обработка страницы ---------- */
  function postId(p) {
    if (OLD) return (p.getAttribute("data-fullname") || "").replace("t3_", "");
    return (p.id || p.getAttribute("id") || "").replace("t3_", "") || (p.getAttribute("permalink") || "").split("/comments/")[1]?.split("/")[0] || "";
  }
  function filterPost(p) {
    const title = (OLD ? p.querySelector("a.title")?.textContent : p.getAttribute("post-title")) || "";
    const sub = ((OLD ? p.getAttribute("data-subreddit") : p.getAttribute("subreddit-prefixed-name")) || "").replace(/^r\//i, "").toLowerCase();
    const kws = S.kw.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    const subs = S.subs.split(",").map(s => s.trim().replace(/^r\//i, "").toLowerCase()).filter(Boolean);
    const id = postId(p);
    const onPostPage = /\/comments\//.test(location.pathname);
    const read = id && readIds.has(id);
    const hide = !onPostPage && ((kws.some(k => title.toLowerCase().includes(k))) || subs.includes(sub) || (S.hideRead && read));
    const box = OLD ? p : (p.closest("article") || p);
    box.classList.toggle("rrt-hidden", hide);
    p.classList.toggle("rrt-read", !onPostPage && S.markRead && read);
  }
  function scan(root) {
    root = root || document;
    if (OLD) {
      root.querySelectorAll(".thing.link").forEach(p => {
        filterPost(p);
        const t = p.querySelector("a.title"); if (t) hook(t, null, true);
        const body = p.querySelector(".expando .usertext-body .md"); if (body) hook(body);
      });
      root.querySelectorAll(".thing.comment > .entry .usertext-body .md").forEach(md => hook(md));
    } else {
      root.querySelectorAll("shreddit-post").forEach(p => {
        filterPost(p);
        const t = p.querySelector('[slot="title"], h1[id^="post-title"], a[id^="post-title"]');
        if (t) hook(t, null, true);
        const body = p.querySelector('[slot="text-body"], [id$="-post-rtjson-content"], shreddit-post-text-body');
        if (body && body.textContent.trim()) hook(body.querySelector(".md") || body);
      });
      // тексты постов, которые Reddit рендерит вне <shreddit-post>
      root.querySelectorAll('[id$="-post-rtjson-content"]').forEach(b => { if (b.textContent.trim()) hook(b); });
      // комментарии: ищем текст несколькими способами — разметка Reddit меняется
      root.querySelectorAll('shreddit-comment, [thingid^="t1_"]').forEach(c => {
        const own = el => el && el.closest('shreddit-comment, [thingid^="t1_"]') === c;
        let body = c.querySelector(':scope > [slot="comment"]');
        if (!own(body)) body = [...c.querySelectorAll('[id$="-comment-rtjson-content"], [slot="comment"]')].find(own);
        if (!body) body = [...c.querySelectorAll(".md")].find(own);
        if (!body) { const p0 = [...c.querySelectorAll("p")].find(own); body = p0 && p0.parentElement; }
        if (!body || !body.textContent.trim()) return;
        const inner = body.querySelector(".md");
        hook(own(inner) ? inner : body);
        stats.comments++;
      });
      root.querySelectorAll('[id$="-comment-rtjson-content"]').forEach(b => { if (b.textContent.trim()) hook(b); });    }
  }
  // отмечаем прочитанное
  document.addEventListener("click", e => {
    const p = e.target.closest(OLD ? ".thing.link" : "shreddit-post");
    if (p && S.markRead && !e.target.closest(".rrt-lab")) { const id = postId(p); if (id) { readIds.add(id); saveRead(); } }
  }, true);
  function markCurrent() {
    const m = location.pathname.match(/\/comments\/([a-z0-9]+)/i);
    if (m && S.markRead && !readIds.has(m[1])) { readIds.add(m[1]); saveRead(); }
  }

  /* ---------- навигация по комментариям (как в Apollo) ---------- */
  const nav = document.createElement("div"); nav.id = "rrt-nav";
  nav.innerHTML = `<button class="sec" data-d="-1" title="Предыдущий комментарий">▲</button><button data-d="1" title="Следующий комментарий">▼</button>`;
  nav.addEventListener("click", e => { const b = e.target.closest("button"); if (b) jump(+b.dataset.d); });
  function topComments() {
    return OLD ? [...document.querySelectorAll(".commentarea > .sitetable > .thing.comment")]
      : [...document.querySelectorAll('shreddit-comment[depth="0"]')];
  }
  function jump(dir) {
    const list = topComments(); if (!list.length) return;
    const off = 70;
    let cur = list.findIndex(c => c.getBoundingClientRect().top > off + 4);
    if (cur < 0) cur = list.length;
    let t = dir > 0 ? cur : cur - 1;
    if (dir < 0 && cur > 0 && Math.abs(list[cur - 1].getBoundingClientRect().top - off) < 8) t = cur - 2;
    t = Math.max(0, Math.min(list.length - 1, t));
    const el = list[t];
    scrollTo({ top: el.getBoundingClientRect().top + scrollY - off, behavior: "smooth" });
    el.classList.add("rrt-flash"); setTimeout(() => el.classList.remove("rrt-flash"), 900);
  }
  document.addEventListener("keydown", e => {
    if (/INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable) return;
    if (!/\/comments\//.test(location.pathname)) return;
    if (e.key === "j") jump(1); if (e.key === "k") jump(-1);
  });

  /* ---------- панель настроек ---------- */
  const fab = document.createElement("button"); fab.id = "rrt-fab"; fab.textContent = "Аа"; fab.title = "Перевод и настройки";
  const panel = document.createElement("div"); panel.id = "rrt-panel";
  function renderPanel() {
    const cb = (k, l) => `<label><span>${l}</span><input type="checkbox" data-k="${k}" ${S[k] ? "checked" : ""}></label>`;
    const langs = [["ru", "Русский"], ["uk", "Українська"], ["en", "English"], ["de", "Deutsch"], ["es", "Español"], ["kk", "Қазақша"], ["be", "Беларуская"]];
    panel.innerHTML = `<b style="font-size:16px">Перевод и удобства</b>
      <h4>Перевод</h4>
      ${cb("autoTr", "Автоперевод")}
      <label><span>Язык</span><select data-k="lang">${langs.map(([k, l]) => `<option value="${k}" ${S.lang === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      ${cb("showOrig", "Сначала оригинал")}
      <h4>Удобства</h4>
      ${cb("nav", "Кнопки ▲▼ по комментариям")}
      ${cb("lines", "Цветные ветки комментариев")}
      ${cb("hideAds", "Скрывать рекламу")}
      ${cb("hideNags", "Убрать «Открыть в приложении»")}
      <h4>Лента</h4>
      ${cb("markRead", "Бледнить прочитанное")}
      ${cb("hideRead", "Скрывать прочитанное")}
      <label class="col"><span>Скрывать посты со словами (через запятую)</span><input type="text" data-k="kw" value="${S.kw.replace(/"/g, "&quot;")}"></label>
      <label class="col"><span>Скрывать сабреддиты (через запятую)</span><input type="text" data-k="subs" value="${S.subs.replace(/"/g, "&quot;")}"></label>
      <div class="row"><button class="b g" data-a="diag">Диагностика</button></div><div id="rrt-diag" style="font:11px/1.4 monospace;color:#9aa1ad;white-space:pre-wrap;word-break:break-all;margin-top:6px"></div>
      <div class="row"><button class="b g" data-a="clear">Сбросить прочитанное и кэш</button><button class="b" data-a="close">Готово</button></div>
      <div style="color:#9aa1ad;font-size:12px;margin-top:10px">Нажмите «оригинал»/«перевод» рядом с текстом, чтобы переключить. На ПК: j / k — следующий / предыдущий комментарий.</div>`;
  }
  panel.addEventListener("change", e => {
    const i = e.target.closest("[data-k]"); if (!i) return;
    S[i.dataset.k] = i.type === "checkbox" ? i.checked : i.value.trim();
    saveS(); applyCss(); updateNav();
    document.querySelectorAll(OLD ? ".thing.link" : "shreddit-post").forEach(filterPost);
    if (i.dataset.k === "lang") { cache.clear(); }
  });
  panel.addEventListener("click", e => {
    const b = e.target.closest("[data-a]"); if (!b) return;
    if (b.dataset.a === "diag") {
      const c = document.querySelector("shreddit-comment, [thingid^='t1_']");
      const kids = c ? [...c.children].slice(0, 8).map(k => k.tagName.toLowerCase() + (k.getAttribute("slot") ? "[slot=" + k.getAttribute("slot") + "]" : "") + (k.id ? "#" + k.id.slice(-24) : "") + (k.className && typeof k.className === "string" ? "." + k.className.split(" ").slice(0, 2).join(".") : "")).join(" | ") : "нет";
      const txt = `v1.4 ${location.hostname}\nпостов: ${document.querySelectorAll("shreddit-post").length}, комм-элементов: ${document.querySelectorAll("shreddit-comment").length}, rtjson: ${document.querySelectorAll('[id$="-comment-rtjson-content"]').length}\nподключено: ${stats.hooked}, переведено: ${stats.done}, ошибок: ${stats.errors} ${stats.lastErr}\nочередь: ${queue.length}, движок: ${stats0.engine||"—"}, сбоев: ${stats0.fails}, откл: ${Object.keys(eng).filter(k=>!alive(k)).join(",")||"нет"}, автоперевод: ${S.autoTr}\nкомментарий: ${kids}`;
      panel.querySelector("#rrt-diag").textContent = txt;
      navigator.clipboard && navigator.clipboard.writeText(txt).catch(() => {});
      b.textContent = "Скопировано — пришлите скриншот или вставьте в чат";
      return;
    }
    if (b.dataset.a === "close") { panel.style.display = "none"; if (panel._reload) location.reload(); }
    if (b.dataset.a === "clear") { readIds.clear(); saveRead(); cache.clear(); put("trc", {}); b.textContent = "Сброшено"; document.querySelectorAll(".rrt-read").forEach(x => x.classList.remove("rrt-read")); }
  });
  panel.addEventListener("change", e => { const k = e.target.dataset.k; if (k === "autoTr" || k === "lang" || k === "showOrig") panel._reload = true; });
  fab.addEventListener("click", () => { if (panel.style.display === "block") { panel.style.display = "none"; return; } renderPanel(); panel.style.display = "block"; });

  function updateNav() { nav.style.display = S.nav && /\/comments\//.test(location.pathname) ? "flex" : "none"; }

  /* ---------- запуск ---------- */
  function mount() {
    if (!document.body) return setTimeout(mount, 200);
    document.body.append(fab, panel, nav);
    scan(); markCurrent(); updateNav();
    let pending = false;
    new MutationObserver(() => {
      if (pending) return; pending = true;
      setTimeout(() => { pending = false; scan(); }, 300);
    }).observe(document.body, { childList: true, subtree: true });
    // Reddit меняет страницы без перезагрузки — следим за адресом
    let path = location.pathname;
    setInterval(() => { if (location.pathname !== path) { path = location.pathname; markCurrent(); updateNav(); scan(); } }, 700);
  }
  mount();
})();
