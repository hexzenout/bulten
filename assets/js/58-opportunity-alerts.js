/* ==========================================================================
   BULTEN Smart Opportunity & Odds Discrepancy Alert Center (58-opportunity-alerts.js)
   Isolated module: only active inside Oran Terminali (#odds / omega-tab-odds).
   Monitors live opportunities & multi-bookmaker player prop odds gaps and fires
   an instant chime + sleek toast card when a high-value edge appears.
   ========================================================================== */
(function () {
  "use strict";

  const STORE_KEY = "bulten_smart_opp_alerts_v1";
  const SCAN_INTERVAL_MS = 180000; // 3 minutes
  const seenIds = new Set();
  let enabled = true;
  let scanTimer = null;
  let scanning = false;
  let audioCtx = null;

  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved === "0") enabled = false;
  } catch (_) {}

  function savePref() {
    try { localStorage.setItem(STORE_KEY, enabled ? "1" : "0"); } catch (_) {}
  }

  function playAlertChime() {
    if (!enabled) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      const now = audioCtx.currentTime;
      const notes = [880, 1174.66]; // A5 -> D6 crisp dual chime
      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.13);
        gain.gain.setValueAtTime(0.001, now + idx * 0.13);
        gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.13 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.13 + 0.28);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.13);
        osc.stop(now + idx * 0.13 + 0.30);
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
        "max-width:340px"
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

    // Max 2 visible toasts at once
    while (stack.children.length >= 2) {
      stack.removeChild(stack.firstChild);
    }

    const card = document.createElement("div");
    card.style.cssText = [
      "background:linear-gradient(135deg,rgba(15,23,42,.97),rgba(17,24,39,.97))",
      "border:1px solid rgba(251,191,36,.48)",
      "border-left:4px solid #f59e0b",
      "border-radius:12px",
      "padding:10px 12px",
      "color:#f8fafc",
      "box-shadow:0 12px 30px rgba(0,0,0,.55)",
      "font-size:12px",
      "line-height:1.4"
    ].join(";");
    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
        <span style="font-size:10.5px;font-weight:900;color:#fbbf24;letter-spacing:.3px;">${esc(alert.badge)}</span>
        <button type="button" data-close-toast="1" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:13px;padding:0 2px;">✕</button>
      </div>
      <div style="font-weight:800;color:#ffffff;margin-bottom:2px;">${esc(alert.title)}</div>
      <div style="color:#cbd5e1;font-size:11.5px;">${esc(alert.detail)}</div>
    `;
    const closeBtn = card.querySelector("[data-close-toast]");
    if (closeBtn) closeBtn.addEventListener("click", () => card.remove());
    stack.appendChild(card);

    setTimeout(() => {
      if (card.parentNode) card.remove();
    }, 14000);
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

  function isIddaaBook(name) {
    const clean = String(name || "")
      .toLowerCase()
      .replace(/ı/g, "i")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    return clean.includes("iddaa") || clean.includes("nesine");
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
        if (gapPct >= minGapPct && hiOdd <= 6.5) {
          found.push({
            id: `gap-${p.id || `${p.player}-${p.marketKey}-${p.line}`}-${hi.book}`,
            score: gapPct,
            badge: `🔥 YÜKSEK ORAN FARKI (+%${gapPct}) · ${sportLabel}`,
            title: `${p.player} — ${p.marketShort || p.marketLabel} ${p.line} Üst`,
            detail: `${hi.book}: ${hiOdd.toFixed(2)} vs ${lo.book}: ${loOdd.toFixed(2)} (${p.match || ""})`
          });
        }
      }
      const nonIddaaBest = books[0] || null;
      const bestStreakOdd = Number(nonIddaaBest?.targetOdd || nonIddaaBest?.overOdd || 0);
      if (Number(p?.recPct || 0) >= 90 && p.recSide && nonIddaaBest && bestStreakOdd >= 1.55) {
        found.push({
          id: `streak-${p.id || `${p.player}-${p.marketKey}-${p.line}`}`,
          score: Number(p.recPct) - 50,
          badge: `🎯 %${p.recPct} GÜÇLÜ SERİ · ${sportLabel}`,
          title: `${p.player} — ${p.marketShort || p.marketLabel} ${p.line} ${p.recSide}`,
          detail: `${nonIddaaBest.book}: ${bestStreakOdd.toFixed(2)} (${p.match || ""})`
        });
      }
    }
    found.sort((a, b) => b.score - a.score);
    return found;
  }

  async function runScan(isManual = false) {
    if (!enabled || scanning || !isOddsActive()) return;
    if (document.visibilityState !== "visible" && !isManual) return;
    if (!location.protocol.startsWith("http") || location.hostname.endsWith("github.io")) return;

    scanning = true;
    try {
      const [liveOpp, nbaRes, fbRes] = await Promise.all([
        fetchJsonSafe("/api/live-opportunities?sport=all", 7500),
        fetchJsonSafe("/api/nba-props", 8000),
        fetchJsonSafe("/api/football-props", 8000)
      ]);

      const candidates = [];

      // 1) Live In-Play Opportunities
      for (const opp of (liveOpp?.opportunities || [])) {
        if (Number(opp?.edgePct || 0) >= 11) {
          candidates.push({
            id: `live-${opp.id || opp.match}`,
            score: Number(opp.edgePct) + 30,
            badge: `⚡ CANLI FIRSAT (+%${opp.edgePct})`,
            title: `${opp.match} (${opp.score || ""})`,
            detail: `${opp.pick || opp.badge || ""}`
          });
        }
      }

      // 2) Basketball & Football multi-bookmaker discrepancies + hot streaks
      candidates.push(...findBestDiscrepancyAlerts(nbaRes?.props, 18, "Basketbol").slice(0, 3));
      candidates.push(...findBestDiscrepancyAlerts(fbRes?.props, 22, "Futbol").slice(0, 3));

      candidates.sort((a, b) => b.score - a.score);
      const fresh = candidates.filter(c => !seenIds.has(c.id)).slice(0, 2);
      if (fresh.length) {
        fresh.forEach(a => seenIds.add(a.id));
        playAlertChime();
        fresh.forEach(showToast);
      }
    } catch (_) {
    } finally {
      scanning = false;
    }
  }

  function syncVisibility() {
    ensureShell();
  }

  function init() {
    ensureShell();
    const obs = new MutationObserver(syncVisibility);
    if (document.body) {
      obs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    }
    setTimeout(() => runScan(false), 12000);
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
