/* ==========================================================================
   BULTEN NBA Player Props & Alternate Ladder Module (assets/js/57-nba-props.js)
   Isolated module rendered inside Oran Terminali ("🏀 NBA Oyuncu" tab).
   ========================================================================== */
(function () {
  "use strict";

  const SNAPSHOT_URL = "assets/data/nba-player-props.json?v=v1312";
  const LIVE_API_URL = "/api/nba-props";

  const MARKET_TABS = [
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

  const ui = {
    matchId: "all",
    market: "all",
    mode: "hot",     // "hot" | "all" | "boost" | "move"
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

  function renderHtml() {
    if (!propsData) {
      return `<div class="si-empty-box"><i class="fa-solid fa-spinner fa-spin"></i> NBA oyuncu bahisleri, son 5-10 maç serileri ve alternatif baremler yükleniyor...</div>`;
    }

    const matches = propsData.matches || [];
    const allProps = propsData.props || [];
    const q = norm(ui.search);

    const filtered = allProps.filter(p => {
      if (ui.matchId !== "all" && p.eventId !== ui.matchId) return false;
      if (ui.market !== "all" && p.marketKey !== ui.market) return false;
      if (ui.mode === "hot" && !p.recSide) return false;
      if (ui.mode === "boost" && !(p.starsOut && p.starsOut.length)) return false;
      if (ui.mode === "move" && Math.abs(Number(p.lineMove || 0)) < 0.5) return false;
      if (q) {
        const hay = norm(`${p.player} ${p.team} ${p.match} ${p.marketLabel} ${p.marketShort}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return `
      <section class="np-v1312-shell" data-np-hub="1" aria-label="NBA Oyuncu Bahisleri ve Alternatif Barem Radarı">
        <div class="np-v1312-hero">
          <div>
            <span class="np-v1312-kicker"><i class="fa-solid fa-basketball"></i> NBA OYUNCU BAHİSLERİ & ALTERNATİF BAREM MERDİVENİ</span>
            <h2>Son 5-10 Maç Seri Yakalayan Oyuncular, Yıldız Eksik Etkisi & Her Baremden Oran Analizi</h2>
            <p>Bugünkü NBA maçlarındaki tüm oyuncu bahisleri (Sayı, Ribaund, Asist, Üçlük, Kombine, Blok, Top Çalma) oyuncunun gerçek son 5-10 maç istatistiği ve takımındaki yıldız sakatlıklarıyla çaprazlanır.</p>
          </div>
          <button type="button" class="si-v1309-refresh-btn" data-np-refresh="1">
            <i class="fa-solid ${ui.loading ? "fa-spinner fa-spin" : "fa-rotate"}"></i> Canlı Tara
          </button>
        </div>

        <div class="np-v1312-kpis">
          <div class="np-v1312-kpi orange"><span>Toplam Oyuncu Bahsi</span><b>${propsData.totalProps || 0}</b><small>${propsData.matchesCount || 0} NBA Maçı · ${propsData.playersCount || 0} Oyuncu</small></div>
          <div class="np-v1312-kpi hot"><span>🔥 Seri Yakalayan Fırsat</span><b>${propsData.hotStreaksCount || 0}</b><small>Son 5'te %80+ & Son 10'da %70+ tutanlar</small></div>
          <div class="np-v1312-kpi gold"><span>⚡ Yıldız Eksik Boost</span><b>${propsData.starBoostCount || 0}</b><small>Takımda yıldız OUT → ekstra süre/şut</small></div>
          <div class="np-v1312-kpi"><span>📉 Barem Hareketi</span><b>${propsData.lineMovesCount || 0}</b><small>Açılış baremi değişen oyuncu hatları</small></div>
        </div>

        <div class="np-v1312-filters">
          <div class="np-v1312-row">
            <button type="button" class="np-v1312-pill ${ui.mode === "hot" ? "active" : ""}" data-np-mode="hot">🔥 Seri Yakalayanlar (${propsData.hotStreaksCount || 0})</button>
            <button type="button" class="np-v1312-pill ${ui.mode === "all" ? "active" : ""}" data-np-mode="all">Tümü (${allProps.length})</button>
            <button type="button" class="np-v1312-pill ${ui.mode === "boost" ? "active" : ""}" data-np-mode="boost">⚡ Yıldız Eksik Boost</button>
            <button type="button" class="np-v1312-pill ${ui.mode === "move" ? "active" : ""}" data-np-mode="move">📉 Barem Hareketi</button>
            <div class="si-v1309-search-wrap">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="text" class="si-v1309-search" data-np-search="1" value="${esc(ui.search)}" placeholder="Oyuncu veya takım ara (örn: Curry, Gobert, Warriors)...">
            </div>
          </div>

          <div class="np-v1312-row">
            <button type="button" class="np-v1312-pill ${ui.matchId === "all" ? "active" : ""}" data-np-match="all">Tüm NBA Maçları (${matches.length})</button>
            ${matches.map(m => `
              <button type="button" class="np-v1312-pill ${ui.matchId === m.eventId ? "active" : ""}" data-np-match="${esc(m.eventId)}">
                ${esc(m.homeShort || m.home)} - ${esc(m.awayShort || m.away)} (${m.propsCount})
              </button>`).join("")}
          </div>

          <div class="np-v1312-row">
            ${MARKET_TABS.map(([k, lbl]) => `
              <button type="button" class="np-v1312-pill ${ui.market === k ? "active" : ""}" data-np-market="${k}">${lbl}</button>
            `).join("")}
          </div>
        </div>

        ${filtered.length ? `
          <div class="np-v1312-grid">
            ${filtered.slice(0, 90).map(p => {
              const isOverRec = p.recSide === "Üst";
              const isUnderRec = p.recSide === "Alt";
              const moveHtml = Math.abs(Number(p.lineMove || 0)) >= 0.5
                ? `<span class="np-v1312-move ${p.lineMove > 0 ? "up" : "down"}">İlk ${p.openLine} → ${p.line}</span>`
                : "";
              const pickOver = `${p.player} · ${p.marketShort} ${p.line} Üst`;
              const pickUnder = `${p.player} · ${p.marketShort} ${p.line} Alt`;
              return `
                <article class="np-v1312-card ${p.playerOut ? "out" : (p.recSide ? "hot" : "")}">
                  <div class="np-v1312-head">
                    <div>
                      <div class="np-v1312-player">${esc(p.player)} ${p.pos ? `<span style="font-size:11px;color:#64748b;font-weight:700;">(${esc(p.pos)})</span>` : ""}</div>
                      <div class="np-v1312-sub">${esc(p.team || "")} · ${esc(p.match)} · ${esc(fmtKickoff(p.kickoff))}</div>
                    </div>
                    ${p.playerOut
                      ? `<span class="np-v1312-badge out">⛔ ${esc(p.playerOut)}</span>`
                      : (p.recSide
                        ? `<span class="np-v1312-badge ${isOverRec ? "over" : "under"}">🔥 ${esc(p.recSide.toUpperCase())} · %${p.recPct}</span>`
                        : `<span class="np-v1312-badge neutral">Son 10: %${Math.max(p.pct10Over || 0, p.pct10Under || 0)}</span>`)}
                  </div>

                  ${p.starsOut && p.starsOut.length ? `<div class="np-v1312-boost"><i class="fa-solid fa-bolt"></i> Takımda Yıldız Eksik: ${esc(p.starsOut.join(" · "))}</div>` : ""}

                  <div class="np-v1312-market-bar">
                    <div class="np-v1312-line-box">
                      <span>${esc(p.marketLabel)}</span>
                      <div><b>${p.line}</b>${moveHtml}</div>
                    </div>
                    <div class="np-v1312-odds-btns">
                      <button type="button" class="np-v1312-odd-btn ${isOverRec ? "rec" : ""}" data-open-sport-modal="1" data-sp-engine="basketball" data-sp-title="${esc(p.match)}" data-sp-pick="${esc(pickOver)}" data-sp-odd="${esc(String(p.overOdd))}" data-sp-stake="10">
                        <span>ÜST</span><b>${Number(p.overOdd).toFixed(2)}</b>
                      </button>
                      ${p.underOdd ? `
                        <button type="button" class="np-v1312-odd-btn ${isUnderRec ? "rec" : ""}" data-open-sport-modal="1" data-sp-engine="basketball" data-sp-title="${esc(p.match)}" data-sp-pick="${esc(pickUnder)}" data-sp-odd="${esc(String(p.underOdd))}" data-sp-stake="10">
                          <span>ALT</span><b>${Number(p.underOdd).toFixed(2)}</b>
                        </button>` : ""}
                    </div>
                  </div>

                  ${(p.last5 || []).length ? `
                    <div class="np-v1312-last5-wrap">
                      <div class="np-v1312-last5-boxes">
                        <span class="np-v1312-l5-lbl">Son 5:</span>
                        ${p.last5.map(val => {
                          const ok = isUnderRec ? (val < p.line) : (val > p.line);
                          return `<span class="np-v1312-l5 ${ok ? "hit" : "miss"}">${val}</span>`;
                        }).join("")}
                      </div>
                      <span class="np-v1312-avg">Ort: <b>${p.avg10 ?? "-"}</b>${p.avgMin5 ? ` · ${p.avgMin5} dk` : ""}</span>
                    </div>` : ""}

                  ${(p.ladder || []).length ? `
                    <div class="np-v1312-ladder">
                      <span class="np-v1312-ladder-title"><i class="fa-solid fa-stairs"></i> Alternatif Barem Merdiveni (Son ${p.gamesCount} Maç Üst Tutma %)</span>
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
                    <span>${p.recHitStr ? esc(p.recHitStr) : `Son 10 Üst: ${p.hit10Over}/${p.gamesCount} · Alt: ${p.hit10Under}/${p.gamesCount}`}</span>
                    <a class="np-v1312-stake-link" href="https://stake3117.com/tr/sports/basketball/usa/nba" target="_blank" rel="noopener noreferrer">Stake'te Aç ↗</a>
                  </div>
                </article>`;
            }).join("")}
          </div>` : `<div class="si-empty-box">Seçili filtrelere uygun NBA oyuncu bahsi bulunamadı. "Tümü" filtresine geçip tüm oyuncuları görebilirsin.</div>`}
      </section>`;
  }

  let searchTimer = null;
  function handleClick(e, rerender) {
    if (!e.target.closest("[data-np-hub]")) return false;
    activeRerender = rerender;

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

  window.omega_NbaProps = {
    ensureLoaded,
    renderHtml,
    handleClick,
    handleInput
  };
})();
