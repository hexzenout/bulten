/* ==========================================================================
   BULTEN Smart Opportunity & Odds Discrepancy Alert Center (58-opportunity-alerts.js)
   Isolated module: only active inside Oran Terminali (#odds / omega-tab-odds).
   - Strictly excludes İddaa from discrepancy & streak alerts
   - Persists seen alert IDs in sessionStorage + 10-min cooldown (zero spam!)
   - Every alert card has direct "Siteye Git" & "Maça Git" action buttons
   ========================================================================== */
(function () {
  "use strict";

  const STORE_KEY = "bulten_smart_opp_alerts_v1";
  const SEEN_KEY = "bulten_smart_opp_seen_v2";
  const LAST_FIRE_KEY = "bulten_smart_opp_last_fire_v2";
  const SCAN_INTERVAL_MS = 300000; // Check every 5 minutes
  const MIN_COOLDOWN_MS = 600000;  // At most 1 notification per 10 minutes
  let enabled = false;             // Off by default until user activates, or saved pref
  let scanTimer = null;
  let scanning = false;
  let audioCtx = null;

  const seenIds = new Set();
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved === "1") enabled = true;
    const rawSeen = sessionStorage.getItem(SEEN_KEY);
    if (rawSeen) {
      JSON.parse(rawSeen).forEach(id => seenIds.add(id));
    }
  } catch (_) {}

  function savePref() {
    try { localStorage.setItem(STORE_KEY, enabled ? "1" : "0"); } catch (_) {}
  }

  function saveSeen() {
    try {
      sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seenIds].slice(-120)));
    } catch (_) {}
  }

  function getLastFireMs() {
    try { return Number(sessionStorage.getItem(LAST_FIRE_KEY) || 0); } catch (_) { return 0; }
  }

  function setLastFireMs(ms) {
    try { sessionStorage.setItem(LAST_FIRE_KEY, String(ms)); } catch (_) {}
  }

  function normBook(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/ı/g, "i")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  function isIddaaBook(name) {
    const c = normBook(name);
    return c.includes("iddaa") || c.includes("nesine");
  }

  function resolveBookUrl(bookName, fallbackUrl = "") {
    const c = normBook(bookName);
    let slug = "";
    if (c.includes("1xbet") || c.includes("betandyou") || c.includes("melbet")) slug = "1xbet";
    else if (c.includes("stake")) slug = "stake";
    else if (c.includes("gamdom")) slug = "gamdom";
    else if (c.includes("metawin")) slug = "metawin";
    else if (c.includes("rainbet")) slug = "rainbet";
    else if (c.includes("holigan")) slug = "holigan";
    else if (c.includes("betsmove")) slug = "betsmove";
    else if (c.includes("turkbet")) slug = "turkbet";
    else if (c.includes("betsat")) slug = "betsat";
    else if (c.includes("tempobet")) slug = "tempobet";
    if (slug) return `/api/book-redirect?book=${slug}`;
    return fallbackUrl || "/api/book-redirect?book=stake";
  }

  function playAlertChime() {
    if (!enabled) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      const now = audioCtx.currentTime;
      [880, 1174.66].forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.13);
        gain.gain.setValueAtTime(0.001, now + idx * 0.13);
        gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.13 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.13 + 0.26);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.13);
        osc.stop(now + idx * 0.13 + 0.28);
      });
    } catch (_) {}
  }

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isOddsActive() {
    return document.body && document.body.classList.contains("omega-tab-odds");
  }

  function jumpToSearch(queryText) {
    const searchInput = document.querySelector("[data-np-search]") || document.querySelector("#omega-odds-render input[type='search'], #omega-odds-render input[type='text']");
    if (searchInput && queryText) {
      searchInput.value = queryText;
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      searchInput.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function ensureShell() {
    let shell = document.getElementById("bulten-smart-alert-shell");
    if (!shell) {
      shell = document.createElement("div");
      shell.id = "bulten-smart-alert-shell";
      shell.style.cssText = [
        "position:fixed",
        "right:16px",
        "bottom:16px",
        "z-index:9990",
        "display:flex",
        "flex-direction:column",
        "align-items:flex-end",
        "gap:8px",
        "pointer-events:none",
        "max-width:360px"
      ].join(";");

      const stack = document.createElement("div");
      stack.id = "bulten-smart-alert-stack";
      stack.style.cssText = "display:flex;flex-direction:column;gap:8px;width:100%;pointer-events:auto;";

      const pill = document.createElement("button");
      pill.id = "bulten-smart-alert-toggle";
      pill.type = "button";
      pill.style.cssText = [
        "pointer-events:auto",
        "display:inline-flex",
        "align-items:center",
        "gap:7px",
        "padding:8px 13px",
        "border-radius:999px",
        "font-size:12px",
        "font-weight:800",
        "cursor:pointer",
        "box-shadow:0 8px 24px rgba(0,0,0,.45)",
        "transition:all .18s ease"
      ].join(";");
      pill.addEventListener("click", () => {
        enabled = !enabled;
        savePref();
        updatePillStyle();
        if (enabled) {
          playAlertChime();
          runScan(true);
        } else {
          const st = document.getElementById("bulten-smart-alert-stack");
          if (st) st.innerHTML = "";
        }
      });

      shell.appendChild(stack);
      shell.appendChild(pill);
      document.body.appendChild(shell);
    }
    shell.style.display = isOddsActive() ? "flex" : "none";
    updatePillStyle();
    return shell;
  }

  function updatePillStyle() {
    const pill = document.getElementById("bulten-smart-alert-toggle");
    if (!pill) return;
    if (enabled) {
      pill.style.background = "linear-gradient(135deg,#064e3b,#065f46)";
      pill.style.border = "1px solid rgba(52,211,153,.55)";
      pill.style.color = "#ecfdf5";
      pill.innerHTML = `<i class="fa-solid fa-bell" style="color:#34d399;"></i> Fırsat Alarmı: Açık`;
    } else {
      pill.style.background = "rgba(15,23,42,.92)";
      pill.style.border = "1px solid rgba(148,163,184,.32)";
      pill.style.color = "#94a3b8";
      pill.innerHTML = `<i class="fa-solid fa-bell-slash"></i> Fırsat Alarmı: Kapalı`;
    }
  }

  function showToast(alert) {
    if (!isOddsActive()) return;
    ensureShell();
    const stack = document.getElementById("bulten-smart-alert-stack");
    if (!stack) return;
    stack.innerHTML = "";

    const card = document.createElement("div");
    card.style.cssText = [
      "background:linear-gradient(135deg,rgba(15,23,42,.98),rgba(17,24,39,.98))",
      "border:1px solid rgba(251,191,36,.52)",
      "border-left:4px solid #f59e0b",
      "border-radius:12px",
      "padding:11px 13px",
      "color:#f8fafc",
      "box-shadow:0 12px 30px rgba(0,0,0,.55)",
      "font-size:12px",
      "line-height:1.4"
    ].join(";");
    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
        <span style="font-size:10.5px;font-weight:900;color:#fbbf24;letter-spacing:.3px;">${esc(alert.badge)}</span>
        <button type="button" data-close-toast="1" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:14px;padding:0 2px;">✕</button>
      </div>
      <div style="font-weight:800;color:#ffffff;margin-bottom:3px;">${esc(alert.title)}</div>
      <div style="color:#cbd5e1;font-size:11.5px;margin-bottom:8px;">${esc(alert.detail)}</div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        ${alert.bookUrl ? `
          <a href="${esc(alert.bookUrl)}" target="_blank" rel="noopener noreferrer"
            style="display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:7px;font-size:11px;font-weight:800;text-decoration:none;background:linear-gradient(135deg,#059669,#047857);color:#ffffff;">
            ${esc(alert.bookLabel || "Siteye Git")} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9.5px;"></i>
          </a>` : ""}
        ${alert.searchTerm ? `
          <button type="button" data-jump-match="1"
            style="display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:7px;font-size:11px;font-weight:800;cursor:pointer;background:rgba(56,189,248,.16);border:1px solid rgba(56,189,248,.42);color:#7dd3fc;">
            Maçı Göster →
          </button>` : ""}
      </div>
    `;
    const closeBtn = card.querySelector("[data-close-toast]");
    if (closeBtn) closeBtn.addEventListener("click", () => card.remove());
    const jumpBtn = card.querySelector("[data-jump-match]");
    if (jumpBtn) jumpBtn.addEventListener("click", () => {
      jumpToSearch(alert.searchTerm);
      card.remove();
    });
    stack.appendChild(card);

    setTimeout(() => {
      if (card.parentNode) card.remove();
    }, 15000);
  }

  async function fetchJsonSafe(url, timeoutMs = 8000) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const r = await fetch(url, { ...(ctrl ? { signal: ctrl.signal } : {}) });
      if (!r.ok) return null;
      return await r.json();
    } catch (_) {
      return null;
    } finally {
      if (t) clearTimeout(t);
    }
  }

  function findBestDiscrepancyAlerts(propsList, minGapPct, sportLabel) {
    const found = [];
    for (const p of (propsList || [])) {
      const books = (Array.isArray(p?.books) ? p.books : [])
        .filter(b => b && b.status === "live_prop" && !isIddaaBook(b.book) && Number(b.targetOdd || b.overOdd || 0) > 1.05);
      if (books.length >= 2) {
        const sorted = [...books].sort((a, b) => Number(b.targetOdd || b.overOdd) - Number(a.targetOdd || a.overOdd));
        const hi = sorted[0];
        const lo = sorted[sorted.length - 1];
        const hiOdd = Number(hi.targetOdd || hi.overOdd);
        const loOdd = Number(lo.targetOdd || lo.overOdd);
        const gapPct = Math.round(((hiOdd - loOdd) / loOdd) * 100);
        if (gapPct >= minGapPct && hiOdd <= 5.5) {
          found.push({
            id: `gap-${p.id || `${p.player}-${p.marketKey}-${p.line}`}-${hi.book}`,
            score: gapPct,
            badge: `🔥 YÜKSEK ORAN FARKI (+%${gapPct}) · ${sportLabel}`,
            title: `${p.player} — ${p.marketShort || p.marketLabel} ${p.line} Üst`,
            detail: `${hi.book}: ${hiOdd.toFixed(2)} vs ${lo.book}: ${loOdd.toFixed(2)} (${p.match || ""})`,
            bookLabel: `${hi.book} Sitesine Git`,
            bookUrl: resolveBookUrl(hi.book, hi.url),
            searchTerm: p.player || p.match || ""
          });
        }
      }
    }
    found.sort((a, b) => b.score - a.score);
    return found;
  }

  async function runScan(isManual = false) {
    if (!enabled || scanning || !isOddsActive()) return;
    if (document.visibilityState !== "visible" && !isManual) return;
    if (!location.protocol.startsWith("http") || location.hostname.endsWith("github.io")) return;
    if (!isManual && (Date.now() - getLastFireMs() < MIN_COOLDOWN_MS)) return;

    scanning = true;
    try {
      const [liveOpp, nbaRes, fbRes] = await Promise.all([
        fetchJsonSafe("/api/live-opportunities?sport=all", 7500),
        fetchJsonSafe("/api/nba-props", 8000),
        fetchJsonSafe("/api/football-props", 8000)
      ]);

      const candidates = [];

      // 1) Elite Live In-Play Opportunities only (edgePct >= 14)
      for (const opp of (liveOpp?.opportunities || [])) {
        if (Number(opp?.edgePct || 0) >= 14) {
          candidates.push({
            id: `live-${opp.id || opp.match}`,
            score: Number(opp.edgePct) + 30,
            badge: `⚡ CANLI FIRSAT (+%${opp.edgePct})`,
            title: `${opp.match} (${opp.score || ""})`,
            detail: `${opp.pick || opp.badge || ""}`,
            bookLabel: "1xBet'e Git",
            bookUrl: "/api/book-redirect?book=1xbet",
            searchTerm: opp.home || opp.match || ""
          });
        }
      }

      // 2) Foreign-vs-Foreign multi-bookmaker discrepancies only (İddaa completely excluded!)
      candidates.push(...findBestDiscrepancyAlerts(nbaRes?.props, 22, "Basketbol").slice(0, 2));
      candidates.push(...findBestDiscrepancyAlerts(fbRes?.props, 25, "Futbol").slice(0, 2));

      candidates.sort((a, b) => b.score - a.score);
      const top = candidates.find(c => !seenIds.has(c.id));
      if (top) {
        seenIds.add(top.id);
        saveSeen();
        setLastFireMs(Date.now());
        playAlertChime();
        showToast(top);
      }
    } catch (_) {
    } finally {
      scanning = false;
    }
  }

  function init() {
    ensureShell();
    const obs = new MutationObserver(() => ensureShell());
    if (document.body) {
      obs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    }
    if (!scanTimer) {
      scanTimer = setInterval(() => runScan(false), SCAN_INTERVAL_MS);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
