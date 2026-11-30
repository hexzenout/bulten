/* ==========================================================================
   BULTEN Global Player Props & Alternate Ladder Module (assets/js/57-nba-props.js)
   Hierarchical League -> Sub-League -> Match Grouping & Last-5/10 Form Radar
   ========================================================================== */
(function () {
  "use strict";

  const SNAPSHOT_URL = "assets/data/nba-player-props.json?v=v1324";
  const LIVE_API_URL = "/api/nba-props";

  const GROUP_TABS = [
    ["all", "🌍 Tüm Ligler"],
    ["nba", "🏀 NBA"],
    ["euroleague", "🏀 EuroLeague"],
    ["top5", "⚽ 5 Büyük Lig"],
    ["superlig", "🇹🇷 Süper Lig"],
    ["uefa", "🏆 UCL / UEL / UECL"],
    ["plus3", "⚽ +3 Lig"]
  ];

  const SUB_LEAGUES = {
    top5: ["Premier League", "La Liga", "Serie A", "Bundesliga", "Ligue 1"],
    uefa: ["UCL", "UEL", "UECL"],
    plus3: ["Championship", "Eredivisie", "Primeira Liga"]
  };

  const BASKET_MARKETS = [
    ["all", "Tümü"],
    ["points", "Sayı"],
    ["rebounds", "Ribaund"],
    ["assists", "Asist"],
    ["threes", "Üçlük (3PT)"],
    ["pra", "P+R+A"],
    ["pts_reb", "P+R"],
    ["pts_ast", "P+A"],
    ["ast_reb", "A+R"],
    ["steals", "Top Çalma"],
    ["blocks", "Blok"],
    ["stl_blk", "Ç+B"],
    ["dd", "Double-Double"]
  ];

  const FOOTBALL_MARKETS = [
    ["all", "Tümü"],
    ["anytime_goal", "⚽ Gol Atar"],
    ["shots_on_target", "🎯 İsabetli Şut"],
    ["total_shots", "👟 Toplam Şut"],
    ["assists", "🅰️ Asist"],
    ["goals_2plus", "🔥 2+ Gol"],
    ["player_card", "🟨 Kart Görür"]
  ];

  const ui = {
    group: "all",
    subLeague: "all",
    matchId: "all",
    market: "all",
    mode: "hot",       // "hot" | "all" | "boost" | "move"
    viewBy: "grouped", // "grouped" | "flat"
    search: "",
    loading: false,
    liveUpgraded: false
  };

  let propsData = null;
  let loadPromise = null;
  let activeRerender = null;

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function norm(s) {
    return String(s || "").toLowerCase()
      .replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u")
      .replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  }

  function fmtKickoff(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return "";
    return d.toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  async function fetchJsonSafe(url, timeoutMs = 8000) {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const r = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!r.ok) return null;
      return await r.json();
    } catch (_) {
      return null;
    } finally {
      if (t) clearTimeout(t);
    }
  }

  async function ensureLoaded({ forceLive = false } = {}) {
    if (!forceLive && propsData) return propsData;
    if (loadPromise && !forceLive) return loadPromise;

    ui.loading = true;
    loadPromise = (async () => {
      if (!propsData) {
        const snap = await fetchJsonSafe(SNAPSHOT_URL, 7000);
        if (snap && Array.isArray(snap.props)) propsData = snap;
      }

      const isLiveHost = location.protocol.startsWith("http") && !location.hostname.endsWith("github.io");
      if (isLiveHost && (forceLive || !ui.liveUpgraded)) {
        const p = fetchJsonSafe(LIVE_API_URL, 9500).then(live => {
          if (live && Array.isArray(live.props) && live.props.length > 0) {
            propsData = live;
            ui.liveUpgraded = true;
            if (typeof activeRerender === "function") activeRerender();
          }
        }).catch(() => {});
        if (forceLive) await p;
      }

      ui.loading = false;
      loadPromise = null;
      return propsData;
    })();

    return loadPromise;
  }

  function renderPropCard(p) {
    const isOverRec = p.recSide === "Üst";
    const isUnderRec = p.recSide === "Alt";
    const isFb = p.sport === "football";
    const moveHtml = Math.abs(Number(p.lineMove || 0)) >= 0.5
      ? `<span class="np-v1312-move ${p.lineMove > 0 ? "up" : "down"}">İlk ${p.openLine} → ${p.line}</span>`
      : "";
    const pickOver = `${p.player} · ${p.marketShort} ${p.line} Üst`;
    const pickUnder = `${p.player} · ${p.marketShort} ${p.line} Alt`;
    const stakeUrl = isFb
      ? "https://stake3117.com/tr/sports/soccer"
      : ((p.leagueGroup === "euroleague")
          ? "https://stake3117.com/tr/sports/basketball/international/euroleague"
          : "https://stake3117.com/tr/sports/basketball/usa/nba");

    return `
      <article class="np-v1312-card ${p.playerOut ? "out" : (p.recSide ? "hot" : "")}">
        <div class="np-v1312-head">
          <div>
            <div class="np-v1312-player">
              <span style="font-size:10px;padding:2px 6px;border-radius:6px;background:rgba(56,189,248,.14);color:#7dd3fc;margin-right:5px;font-weight:800;">${esc(p.leagueShort || "NBA")}</span>
              ${esc(p.player)} ${p.pos ? `<span style="font-size:11px;color:#64748b;font-weight:700;">(${esc(p.pos)})</span>` : ""}
            </div>
            <div class="np-v1312-sub">${esc(p.team || "")} · ${esc(p.match)} · ${esc(fmtKickoff(p.kickoff))}</div>
          </div>
          ${p.playerOut
            ? `<span class="np-v1312-badge out">⛔ ${esc(p.playerOut)}</span>`
            : (p.recSide
              ? `<span class="np-v1312-badge ${isOverRec ? "over" : "under"}">🔥 ${esc(p.recSide.toUpperCase())} · %${p.recPct}</span>`
              : `<span class="np-v1312-badge neutral">Son ${p.gamesCount || 10}: %${Math.max(p.pct10Over || 0, p.pct10Under || 0)}</span>`)}
        </div>

        ${p.starsOut && p.starsOut.length ? `<div class="np-v1312-boost"><i class="fa-solid fa-bolt"></i> Takımda Yıldız Eksik: ${esc(p.starsOut.join(" · "))}</div>` : ""}

        <div class="np-v1312-market-bar">
          <div class="np-v1312-line-box">
            <span>${esc(p.marketLabel)} <small style="color:#64748b;">(${esc(p.bookmaker || "DraftKings")})</small></span>
            <div><b>${p.line}</b>${moveHtml}</div>
          </div>
          <div class="np-v1312-odds-btns">
            <button type="button" class="np-v1312-odd-btn ${isOverRec ? "rec" : ""}" data-open-sport-modal="1" data-sp-engine="${isFb ? "football" : "basketball"}" data-sp-title="${esc(p.match)}" data-sp-pick="${esc(pickOver)}" data-sp-odd="${esc(String(p.overOdd))}" data-sp-stake="10">
              <span>ÜST</span><b>${Number(p.overOdd).toFixed(2)}</b>
            </button>
            ${p.underOdd ? `
              <button type="button" class="np-v1312-odd-btn ${isUnderRec ? "rec" : ""}" data-open-sport-modal="1" data-sp-engine="${isFb ? "football" : "basketball"}" data-sp-title="${esc(p.match)}" data-sp-pick="${esc(pickUnder)}" data-sp-odd="${esc(String(p.underOdd))}" data-sp-stake="10">
                <span>ALT</span><b>${Number(p.underOdd).toFixed(2)}</b>
              </button>` : ""}
          </div>
        </div>

        ${(p.last5 || []).length ? `
          <div class="np-v1312-last5-wrap">
            <div class="np-v1312-last5-boxes">
              <span class="np-v1312-l5-lbl">Son ${p.last5.length}:</span>
              ${p.last5.map(val => {
                const ok = isUnderRec ? (val < p.line) : (val > p.line);
                return `<span class="np-v1312-l5 ${ok ? "hit" : "miss"}">${val}</span>`;
              }).join("")}
            </div>
            <span class="np-v1312-avg">Ort: <b>${p.avg10 ?? "-"}</b>${p.avgMin5 ? ` · ${p.avgMin5} dk` : ""}</span>
          </div>` : ""}

        ${(p.ladder || []).length ? `
          <div class="np-v1312-ladder">
            <span class="np-v1312-ladder-title"><i class="fa-solid fa-stairs"></i> Alternatif Barem Merdiveni (Son ${p.gamesCount || 10} Maç Üst Tutma %)</span>
            <div class="np-v1312-ladder-strip">
              ${p.ladder.map(st => `
                <div class="np-v1312-step ${st.isMain ? "main" : (st.pctOver >= 80 ? "safe" : "")}">
                  <b>${st.line}+</b>
                  <span>%${st.pctOver} (${st.hitsOver}/${st.total})</span>
                  <small>~${Number(st.estOdd).toFixed(2)}</small>
                </div>`).join("")}
            </div>
          </div>` : ""}

        <div class="np-v1312-foot">
          <span>${p.recHitStr ? esc(p.recHitStr) : `Son ${p.gamesCount || 10} Üst: ${p.hit10Over}/${p.gamesCount || 10} · Alt: ${p.hit10Under}/${p.gamesCount || 10}`}</span>
          <a class="np-v1312-stake-link" href="${stakeUrl}" target="_blank" rel="noopener noreferrer">Stake'te Aç ↗</a>
        </div>
      </article>`;
  }

  function renderHtml() {
    if (!propsData) {
      return `<div class="si-empty-box"><i class="fa-solid fa-spinner fa-spin"></i> NBA, EuroLeague ve Avrupa Futbol ligleri oyuncu bahisleri yükleniyor...</div>`;
    }

    const matches = propsData.matches || [];
    const allProps = propsData.props || [];
    const q = norm(ui.search);

    const subList = SUB_LEAGUES[ui.group] || [];
    const groupMatches = matches.filter(m => {
      if (ui.group !== "all" && (m.leagueGroup || "nba") !== ui.group) return false;
      if (ui.subLeague !== "all" && (m.leagueShort || "") !== ui.subLeague) return false;
      return true;
    });

    const isFootballGroup = ["top5", "superlig", "uefa", "plus3"].includes(ui.group);
    const isBasketGroup = ["nba", "euroleague"].includes(ui.group);
    const marketTabs = isFootballGroup
      ? FOOTBALL_MARKETS
      : (isBasketGroup ? BASKET_MARKETS : [
          ["all", "Tümü"],
          ["points", "🏀 Sayı"],
          ["rebounds", "🏀 Ribaund"],
          ["assists", "🏀/⚽ Asist"],
          ["threes", "🏀 Üçlük"],
          ["pra", "🏀 P+R+A"],
          ["anytime_goal", "⚽ Gol Atar"],
          ["shots_on_target", "🎯 İsabetli Şut"],
          ["total_shots", "👟 Toplam Şut"],
          ["player_card", "🟨 Kart"]
        ]);

    const filtered = allProps.filter(p => {
      const grp = p.leagueGroup || "nba";
      if (ui.group !== "all" && grp !== ui.group) return false;
      if (ui.subLeague !== "all" && (p.leagueShort || "") !== ui.subLeague) return false;
      if (ui.matchId !== "all" && p.eventId !== ui.matchId) return false;
      if (ui.market !== "all" && p.marketKey !== ui.market) return false;
      if (ui.mode === "hot" && !p.recSide) return false;
      if (ui.mode === "boost" && !(p.starsOut && p.starsOut.length)) return false;
      if (ui.mode === "move" && Math.abs(Number(p.lineMove || 0)) < 0.5) return false;
      if (q) {
        const hay = norm(`${p.player} ${p.team} ${p.match} ${p.leagueShort || ""} ${p.marketLabel} ${p.marketShort}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Group matches by leagueShort for clean <optgroup> dropdown
    const matchesByLeague = new Map();
    groupMatches.forEach(m => {
      const lg = m.leagueShort || "Diğer";
      if (!matchesByLeague.has(lg)) matchesByLeague.set(lg, []);
      matchesByLeague.get(lg).push(m);
    });

    // Build grouped card sections by match when viewBy === "grouped"
    let contentHtml = "";
    if (!filtered.length) {
      contentHtml = `<div class="si-empty-box">Seçili filtrelere uygun oyuncu bahsi bulunamadı. Üstten "Tümü" filtresine geçerek tüm oyuncuları görebilirsin.</div>`;
    } else if (ui.viewBy === "grouped" && ui.matchId === "all") {
      const byMatch = new Map();
      filtered.slice(0, 180).forEach(p => {
        const key = p.eventId || p.match;
        if (!byMatch.has(key)) {
          byMatch.set(key, {
            eventId: key,
            leagueShort: p.leagueShort || "NBA",
            match: p.match,
            kickoff: p.kickoff,
            items: []
          });
        }
        byMatch.get(key).items.push(p);
      });

      contentHtml = Array.from(byMatch.values()).map(grp => `
        <div style="margin-top:16px;border:1px solid rgba(148,163,184,.14);border-radius:14px;padding:12px 14px;background:rgba(15,23,42,.55);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(148,163,184,.12);">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-size:11px;font-weight:800;padding:3px 8px;border-radius:7px;background:rgba(245,158,11,.16);color:#fbbf24;border:1px solid rgba(245,158,11,.35);">${esc(grp.leagueShort)}</span>
              <strong style="font-size:14px;color:#f8fafc;">${esc(grp.match)}</strong>
              <span style="font-size:12px;color:#94a3b8;">${esc(fmtKickoff(grp.kickoff))}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:12px;color:#94a3b8;">${grp.items.length} oyuncu fırsatı</span>
              <button type="button" class="np-v1312-pill" data-np-match="${esc(grp.eventId)}" style="padding:4px 10px;font-size:11px;">Sadece Bu Maç →</button>
            </div>
          </div>
          <div class="np-v1312-grid">
            ${grp.items.slice(0, 12).map(renderPropCard).join("")}
          </div>
        </div>
      `).join("");
    } else {
      contentHtml = `
        <div class="np-v1312-grid">
          ${filtered.slice(0, 120).map(renderPropCard).join("")}
        </div>`;
    }

    return `
      <section class="np-v1312-shell" data-np-hub="1" aria-label="Global Oyuncu Bahisleri ve Alternatif Barem Radarı">
        <div class="np-v1312-hero">
          <div>
            <span class="np-v1312-kicker"><i class="fa-solid fa-bullseye"></i> GLOBAL OYUNCU BAHİSLERİ & SON 5-10 MAÇ İSTATİSTİK RADARI</span>
            <h2>NBA, EuroLeague, 5 Büyük Lig, Süper Lig, +3 Lig & UCL/UEL/UECL Oyuncu Analizi</h2>
            <p>Basketbol (Sayı, Ribaund, Asist, Üçlük, PRA) ve Futbol (Gol, İsabetli Şut, Toplam Şut, Asist, Kart) oyuncu baremleri gerçek son 5-10 maç istatistikleriyle çaprazlanır.</p>
          </div>
          <button type="button" class="si-v1309-refresh-btn" data-np-refresh="1">
            <i class="fa-solid ${ui.loading ? "fa-spinner fa-spin" : "fa-rotate"}"></i> Canlı Tara
          </button>
        </div>

        <div class="np-v1312-kpis">
          <div class="np-v1312-kpi orange"><span>Toplam Oyuncu Bahsi</span><b>${propsData.totalProps || 0}</b><small>${propsData.matchesCount || 0} Maç · ${propsData.playersCount || 0} Oyuncu</small></div>
          <div class="np-v1312-kpi hot"><span>🔥 Seri Yakalayan Fırsat</span><b>${propsData.hotStreaksCount || 0}</b><small>Son 5'te %75+ & Son 10'da %65+ tutanlar</small></div>
          <div class="np-v1312-kpi gold"><span>⚡ Yıldız Eksik Boost</span><b>${propsData.starBoostCount || 0}</b><small>Takımda yıldız OUT → ekstra süre/şut</small></div>
          <div class="np-v1312-kpi"><span>📉 Barem Hareketi</span><b>${propsData.lineMovesCount || 0}</b><small>Açılış baremi değişen oyuncu hatları</small></div>
        </div>

        <div class="np-v1312-filters">
          <div class="np-v1312-row">
            ${GROUP_TABS.map(([gKey, gLbl]) => {
              const cnt = gKey === "all" ? allProps.length : allProps.filter(x => (x.leagueGroup || "nba") === gKey).length;
              return `<button type="button" class="np-v1312-pill ${ui.group === gKey ? "active" : ""}" data-np-group="${gKey}">${gLbl} (${cnt})</button>`;
            }).join("")}
          </div>

          ${subList.length ? `
            <div class="np-v1312-row">
              <button type="button" class="np-v1312-pill ${ui.subLeague === "all" ? "active" : ""}" data-np-subleague="all">Tüm Alt Ligler</button>
              ${subList.map(sl => {
                const cnt = allProps.filter(x => (x.leagueShort || "") === sl).length;
                return `<button type="button" class="np-v1312-pill ${ui.subLeague === sl ? "active" : ""}" data-np-subleague="${esc(sl)}">${esc(sl)} (${cnt})</button>`;
              }).join("")}
            </div>` : ""}

          <div class="np-v1312-row" style="align-items:center;">
            <button type="button" class="np-v1312-pill ${ui.mode === "hot" ? "active" : ""}" data-np-mode="hot">🔥 Seri Yakalayanlar (${propsData.hotStreaksCount || 0})</button>
            <button type="button" class="np-v1312-pill ${ui.mode === "all" ? "active" : ""}" data-np-mode="all">Tümü (${allProps.length})</button>
            <button type="button" class="np-v1312-pill ${ui.mode === "boost" ? "active" : ""}" data-np-mode="boost">⚡ Yıldız Eksik Boost</button>
            <button type="button" class="np-v1312-pill ${ui.mode === "move" ? "active" : ""}" data-np-mode="move">📉 Barem Hareketi</button>

            <select data-np-match-select="1" style="background:#0f172a;color:#f8fafc;border:1px solid rgba(148,163,184,.28);border-radius:10px;padding:7px 11px;font-size:12px;font-weight:700;max-width:300px;cursor:pointer;">
              <option value="all">📅 Maç Seç: Tümü (${groupMatches.length} Maç)</option>
              ${Array.from(matchesByLeague.entries()).map(([lgName, lgMatches]) => `
                <optgroup label="${esc(lgName)} (${lgMatches.length})">
                  ${lgMatches.map(m => `
                    <option value="${esc(m.eventId)}" ${ui.matchId === m.eventId ? "selected" : ""}>
                      ${esc(m.homeShort || m.home)} - ${esc(m.awayShort || m.away)} (${m.propsCount || 0})
                    </option>`).join("")}
                </optgroup>`).join("")}
            </select>

            ${ui.matchId !== "all" ? `<button type="button" class="np-v1312-pill active" data-np-match="all">✕ Seçili Maçı Kaldır</button>` : ""}

            <button type="button" class="np-v1312-pill ${ui.viewBy === "grouped" ? "active" : ""}" data-np-view="grouped" title="Kartları maç başlıkları altında grupla">🗂️ Maça Göre Grupla</button>
            <button type="button" class="np-v1312-pill ${ui.viewBy === "flat" ? "active" : ""}" data-np-view="flat" title="Tüm kartları tek listede sırala">📊 Tek Liste</button>

            <div class="si-v1309-search-wrap">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="text" class="si-v1309-search" data-np-search="1" value="${esc(ui.search)}" placeholder="Oyuncu, takım veya lig ara...">
            </div>
          </div>

          <div class="np-v1312-row">
            ${marketTabs.map(([k, lbl]) => `
              <button type="button" class="np-v1312-pill ${ui.market === k ? "active" : ""}" data-np-market="${k}">${lbl}</button>
            `).join("")}
          </div>
        </div>

        ${contentHtml}
      </section>`;
  }

  let searchTimer = null;
  function handleClick(e, rerender) {
    if (!e.target.closest("[data-np-hub]")) return false;
    activeRerender = rerender;

    const gBtn = e.target.closest("[data-np-group]");
    if (gBtn) {
      e.preventDefault();
      ui.group = gBtn.dataset.npGroup || "all";
      ui.subLeague = "all";
      ui.matchId = "all";
      ui.market = "all";
      rerender();
      return true;
    }

    const slBtn = e.target.closest("[data-np-subleague]");
    if (slBtn) {
      e.preventDefault();
      ui.subLeague = slBtn.dataset.npSubleague || "all";
      ui.matchId = "all";
      rerender();
      return true;
    }

    const vBtn = e.target.closest("[data-np-view]");
    if (vBtn) {
      e.preventDefault();
      ui.viewBy = vBtn.dataset.npView || "grouped";
      rerender();
      return true;
    }

    const mBtn = e.target.closest("[data-np-mode]");
    if (mBtn) { e.preventDefault(); ui.mode = mBtn.dataset.npMode || "hot"; rerender(); return true; }

    const fxBtn = e.target.closest("[data-np-match]");
    if (fxBtn) { e.preventDefault(); ui.matchId = fxBtn.dataset.npMatch || "all"; rerender(); return true; }

    const mkBtn = e.target.closest("[data-np-market]");
    if (mkBtn) { e.preventDefault(); ui.market = mkBtn.dataset.npMarket || "all"; rerender(); return true; }

    if (e.target.closest("[data-np-refresh]")) {
      e.preventDefault();
      ui.loading = true;
      rerender();
      ensureLoaded({ forceLive: true }).finally(() => rerender());
      return true;
    }
    return false;
  }

  function handleInput(e, rerender) {
    const sel = e.target?.closest?.("[data-np-match-select]");
    if (sel) {
      activeRerender = rerender;
      ui.matchId = sel.value || "all";
      rerender();
      return true;
    }

    const inp = e.target?.closest?.("[data-np-search]");
    if (!inp) return false;
    activeRerender = rerender;
    ui.search = inp.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      rerender();
      const again = document.querySelector("[data-np-search]");
      if (again) {
        again.focus();
        const l = again.value.length;
        try { again.setSelectionRange(l, l); } catch (_) {}
      }
    }, 180);
    return true;
  }

  document.addEventListener("change", function (e) {
    const sel = e.target?.closest?.("[data-np-match-select]");
    if (sel && typeof activeRerender === "function") {
      ui.matchId = sel.value || "all";
      activeRerender();
    }
  });

  window.omega_NbaProps = {
    ensureLoaded,
    renderHtml,
    handleClick,
    handleInput
  };
})();
