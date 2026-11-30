const _isYouthFootball = (h = '', a = '', l = '') => /\b(u23|u21|u19|u18|u17|u16|sub-?23|sub-?21|sub-?19)\b/i.test(`${h} ${a} ${l}`);
/* ==========================================================================
   BULTEN Global & Turkish Sports Intelligence Module (assets/js/56-sports-intel.js)
   Isolated module powering:
     1) Live Injury, Suspension, Lineup & Breaking News Feed (TR + Global, 4 Sports)
     2) 217+ League Country-by-Country Official & Local Reporter Directory
     3) 149+ Verified Tier-1/Tier-2 Researchers & Beat Journalists Wall
     4) Live NBA Official Injury Report Table
     5) 1-Click League & Match Intelligence Drawer from Oran Terminali match cards
   ========================================================================== */
(function () {
  "use strict";

  const DIRECTORY_URL = "assets/data/sports-intel-directory.json?v=v1310";
  const SNAPSHOT_URL = "assets/data/sports-intel-snapshot.json?v=v1310";
  const LIVE_API_URL = "/api/sports-intel";

  const SPORT_LABELS = {
    all: "Tümü",
    football: "Futbol",
    basketball: "Basketbol",
    tennis: "Tenis",
    volleyball: "Voleybol"
  };

  const SPORT_ICONS = {
    football: "fa-futbol",
    basketball: "fa-basketball",
    tennis: "fa-baseball",
    volleyball: "fa-volleyball"
  };

  const REGIONS = [
    "Tümü",
    "Türkiye",
    "Avrupa Büyük 5",
    "Batı & Kuzey Avrupa",
    "Orta & Doğu Avrupa",
    "Balkanlar & Akdeniz",
    "Amerika",
    "Asya & Orta Doğu",
    "Afrika & Okyanusya",
    "Uluslararası"
  ];

  const uiState = {
    subTab: "directory", // "directory" | "feed" | "reporters" | "nba"
    sport: "all",
    region: "Tümü",
    lang: "all",        // "all" | "tr" | "global"
    category: "all",    // "all" | "injury" | "suspension" | "lineup" | "coach" | "news"
    matchedOnly: false,
    showBenchNba: false,
    search: "",
    loading: false,
    liveUpgraded: false,
    lastUpdated: ""
  };

  let directoryData = null;
  let feedData = null;
  let loadPromise = null;
  let activeRerenderCb = null;

  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, s => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[s]));
  }

  function normText(v) {
    return String(v || "")
      .toLowerCase()
      .replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u")
      .replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normTeam(v) {
    return normText(v)
      .replace(/\b(fc|sk|fk|sc|ac|bc|cf|cd|ud|sd|rc|afc|club|spor|kulubu|belediye|as|sv|vfb|tsg|rb|jk)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function fmtTimeAgo(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return "";
    const diffMin = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
    if (diffMin < 2) return "Az önce";
    if (diffMin < 60) return `${diffMin} dk önce`;
    const hrs = Math.round(diffMin / 60);
    if (hrs < 24) return `${hrs} sa önce`;
    return d.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" });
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
    if (!forceLive && directoryData && feedData) return { directoryData, feedData };
    if (loadPromise && !forceLive) return loadPromise;

    uiState.loading = true;
    loadPromise = (async () => {
      const tasks = [];
      if (!directoryData) tasks.push(fetchJsonSafe(DIRECTORY_URL, 7000));
      else tasks.push(Promise.resolve(directoryData));

      if (!feedData) tasks.push(fetchJsonSafe(SNAPSHOT_URL, 7000));
      else tasks.push(Promise.resolve(feedData));

      const [dirRes, snapRes] = await Promise.all(tasks);
      if (dirRes && Array.isArray(dirRes.entries)) directoryData = dirRes;
      if (snapRes && Array.isArray(snapRes.items)) {
        feedData = snapRes;
        uiState.lastUpdated = snapRes.generatedAt || "";
      }

      // Live upgrade via Vercel serverless API (skips quietly on static GitHub Pages)
      const isLiveHost = location.protocol.startsWith("http") && !location.hostname.endsWith("github.io");
      if (isLiveHost && (forceLive || !uiState.liveUpgraded)) {
        const livePromise = fetchJsonSafe(LIVE_API_URL, 7500).then(live => {
          if (live && Array.isArray(live.items) && live.items.length > 0) {
            // Preserve matchedFixture tags from snapshot if live payload lacks local fixture matching
            const prevMatchMap = new Map();
            (feedData?.items || []).forEach(it => {
              if (it.matchedFixture) prevMatchMap.set(normText(it.title).slice(0, 60), it);
            });
            live.items.forEach(it => {
              const prev = prevMatchMap.get(normText(it.title).slice(0, 60));
              if (prev && !it.matchedFixture) {
                it.matchedFixture = prev.matchedFixture;
                it.matchedTeam = prev.matchedTeam;
                it.matchedLeague = prev.matchedLeague;
              }
            });
            if (feedData?.teamAlerts && live.teamAlerts) {
              live.teamAlerts = Object.assign({}, feedData.teamAlerts, live.teamAlerts);
            }
            feedData = live;
            uiState.liveUpgraded = true;
            uiState.lastUpdated = live.generatedAt || new Date().toISOString();
            if (typeof activeRerenderCb === "function") activeRerenderCb();
          }
        }).catch(() => {});
        if (forceLive) await livePromise;
      }

      uiState.loading = false;
      loadPromise = null;
      return { directoryData, feedData };
    })();

    return loadPromise;
  }

  // Match any league string from BULTEN odds-snapshot to its country/league intelligence entry
  function findLeagueEntry(sport, leagueName) {
    if (!directoryData || !Array.isArray(directoryData.entries)) return null;
    const sp = String(sport || "football").toLowerCase();
    const normLg = normText(leagueName);
    const pool = directoryData.entries.filter(e => e.sport === sp);
    if (!pool.length) return null;

    if (normLg) {
      let best = null;
      let bestScore = 0;
      for (const entry of pool) {
        let score = 0;
        for (const kw of (entry.matchKeywords || [])) {
          const nkw = normText(kw);
          if (nkw && normLg.includes(nkw)) {
            score = Math.max(score, nkw.length + 10);
          }
        }
        for (const lg of (entry.leagues || [])) {
          const nl = normText(lg);
          if (nl && (normLg.includes(nl) || nl.includes(normLg))) {
            score = Math.max(score, Math.min(nl.length, normLg.length) + 12);
          }
        }
        if (score > bestScore) {
          bestScore = score;
          best = entry;
        }
      }
      if (best) return best;
    }

    // Fallback to international/global profile for that sport
    return pool.find(e => e.region === "Uluslararası") || pool[0];
  }

  // O(1) lookup for live injury/suspension/lineup alert on a match card
  function getTeamAlert(sport, home, away) {
    const alerts = feedData?.teamAlerts;
    if (!alerts) return null;
    const sp = String(sport || "football").toLowerCase();
    for (const rawTeam of [home, away]) {
      const tn = normTeam(rawTeam).replace(/^la clippers$/, "los angeles clippers");
      if (!tn) continue;
      const direct = alerts[`${sp}:${tn}`] || alerts[`${sp}:${normTeam(rawTeam)}`];
      if (direct && direct.length) {
        return { team: rawTeam, ...direct[0] };
      }
    }
    return null;
  }

  function getTeamAlertsAll(sport, home, away) {
    const out = [];
    const alerts = feedData?.teamAlerts || {};
    const sp = String(sport || "football").toLowerCase();
    const seen = new Set();
    for (const rawTeam of [home, away]) {
      const tn = normTeam(rawTeam);
      if (!tn) continue;
      const list = alerts[`${sp}:${tn}`] || alerts[`${sp}:${tn.replace(/^la clippers$/, "los angeles clippers")}`] || [];
      for (const a of list) {
        if (seen.has(a.title)) continue;
        seen.add(a.title);
        out.push({ team: rawTeam, ...a });
      }
    }
    return out;
  }

  function countActiveMatchesByEntry(oddsMatches) {
    const counts = {};
    if (!Array.isArray(oddsMatches) || !directoryData) return counts;
    for (const m of oddsMatches) {
      const ent = findLeagueEntry(m.sport, m.league);
      if (ent) counts[ent.id] = (counts[ent.id] || 0) + 1;
    }
    return counts;
  }

  function buildAllReporters() {
    if (!directoryData) return [];
    const out = [];
    const seen = new Set();
    for (const e of (directoryData.entries || [])) {
      for (const r of (e.reporters || [])) {
        const k = `${e.sport}:${r.name.toLowerCase()}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({
          ...r,
          sport: e.sport,
          country: e.country,
          region: e.region,
          flag: e.flag
        });
      }
    }
    return out;
  }

  function renderTicker() {
    const items = feedData?.items || [];
    const alerts = items.filter(it => it.category === "injury" || it.category === "suspension" || it.matchedFixture).slice(0, 6);
    if (!alerts.length) return "";
    return `
      <div class="si-v1309-ticker">
        <div class="si-v1309-ticker-head">
          <b><i class="fa-solid fa-kit-medical"></i> CANLI SAKATLIK, EKSİK & BÜLTEN EŞLEŞME ALARMLARI</b>
          <button type="button" class="si-v1309-link-btn" data-si-subtab="feed">Tüm Canlı Akışı Gör (${items.length}) →</button>
        </div>
        <div class="si-v1309-ticker-grid">
          ${alerts.map(it => `
            <a class="si-v1309-ticker-item" href="${esc(it.url || "#")}" target="_blank" rel="noopener noreferrer">
              <div class="si-v1309-ticker-top">
                <span class="si-v1309-badge ${esc(it.category || "news")}">${esc(it.categoryLabel || "Haber")}</span>
                <span style="color:#94a3b8;">${esc(it.sourceName)} · ${esc(fmtTimeAgo(it.publishedAt))}</span>
              </div>
              <div class="si-v1309-ticker-title">${esc(it.title)}</div>
              ${it.matchedFixture ? `<div class="si-v1309-ticker-meta" style="color:#fcd34d;"><i class="fa-solid fa-bolt"></i> Bülten: ${esc(it.matchedFixture)}</div>` : ""}
            </a>
          `).join("")}
        </div>
      </div>`;
  }

  function renderGlobalToolsBar() {
    const gt = directoryData?.globalTools;
    if (!gt) return "";
    const tools = uiState.sport === "all"
      ? [...(gt.football || []).slice(0, 3), ...(gt.basketball || []).slice(0, 2), ...(gt.tennis || []).slice(0, 1), ...(gt.volleyball || []).slice(0, 1)]
      : (gt[uiState.sport] || []);
    if (!tools.length) return "";
    return `
      <div class="si-v1309-tools-bar">
        <span class="si-v1309-tools-label"><i class="fa-solid fa-toolbox"></i> Hızlı Sakatlık & İlk 11 Merkezleri:</span>
        ${tools.map(t => `<a class="si-v1309-tool-chip" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer" title="${esc(t.note)}">${esc(t.name)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9px;opacity:.75;"></i></a>`).join("")}
      </div>`;
  }

  function renderDirectoryView(activeMatchCounts) {
    const entries = directoryData?.entries || [];
    const q = normText(uiState.search);
    const filtered = entries.filter(e => {
      if (uiState.sport !== "all" && e.sport !== uiState.sport) return false;
      if (uiState.region !== "Tümü" && e.region !== uiState.region) return false;
      if (q) {
        const hay = normText([
          e.country, e.region, (e.leagues || []).join(" "),
          (e.reporters || []).map(r => `${r.name} ${r.handle} ${r.outlet} ${r.specialty}`).join(" "),
          (e.media || []).map(m => m.name).join(" "),
          (e.official || []).map(o => o.name).join(" ")
        ].join(" "));
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      return `<div class="si-empty-box">Arama veya filtrenize uygun ülke/lig kaydı bulunamadı. Filtreleri temizleyip tekrar deneyin.</div>`;
    }

    return `
      ${renderGlobalToolsBar()}
      <div class="si-v1309-dir-grid">
        ${filtered.map(e => {
          const mCnt = activeMatchCounts[e.id] || 0;
          const liveFeedsCnt = (e.liveFeedIds || []).length;
          return `
            <article class="si-v1309-dir-card">
              <div class="si-v1309-dir-head">
                <div class="si-v1309-dir-title">
                  <span class="si-v1309-flag">${esc(e.flag || "🌍")}</span>
                  <div>
                    <h3>${esc(e.country)}</h3>
                    <div class="si-v1309-dir-sub">${esc(e.region)} · ${esc(SPORT_LABELS[e.sport] || e.sport)} · ${(e.leagues || []).length} Lig</div>
                  </div>
                </div>
                <div class="si-v1309-badges">
                  ${mCnt > 0 ? `<span class="si-v1309-badge active-m">Bültende ${mCnt} Maç</span>` : ""}
                  ${liveFeedsCnt > 0 ? `<span class="si-v1309-badge live">● ${liveFeedsCnt} Canlı Akış</span>` : ""}
                </div>
              </div>

              <div class="si-v1309-league-tags">
                ${(e.leagues || []).map(lg => `<span class="si-v1309-league-tag">${esc(lg)}</span>`).join("")}
              </div>

              ${(e.official || []).length ? `
                <div class="si-v1309-section">
                  <span class="si-v1309-section-label"><i class="fa-solid fa-landmark"></i> Resmi Lig & Federasyon</span>
                  <div class="si-v1309-links-row">
                    ${e.official.map(o => `<a class="si-v1309-ext-link" href="${esc(o.url)}" target="_blank" rel="noopener noreferrer" title="${esc(o.note)}">${esc(o.name)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9px;opacity:.65;"></i></a>`).join("")}
                  </div>
                </div>` : ""}

              ${(e.injuryLineup || []).length ? `
                <div class="si-v1309-section">
                  <span class="si-v1309-section-label"><i class="fa-solid fa-kit-medical"></i> Sakatlık · Cezalı · İlk 11</span>
                  <div class="si-v1309-links-row">
                    ${e.injuryLineup.map(o => `<a class="si-v1309-ext-link injury" href="${esc(o.url)}" target="_blank" rel="noopener noreferrer" title="${esc(o.note)}">${esc(o.name)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9px;opacity:.65;"></i></a>`).join("")}
                  </div>
                </div>` : ""}

              ${(e.reporters || []).length ? `
                <div class="si-v1309-section">
                  <span class="si-v1309-section-label"><i class="fa-solid fa-user-tie"></i> Güvenilir Muhabirler & Araştırmacılar</span>
                  <div class="si-v1309-links-row">
                    ${e.reporters.map(r => `
                      <a class="si-v1309-rep-chip" href="${esc(r.url || "#")}" target="_blank" rel="noopener noreferrer" title="${esc(r.outlet + " — " + r.specialty)}">
                        <span class="tier">${esc(r.tier || "T1")}</span>
                        <span>${esc(r.name)}</span>
                        ${r.handle ? `<span class="handle">${esc(r.handle)}</span>` : ""}
                      </a>`).join("")}
                  </div>
                </div>` : ""}

              ${(e.media || []).length ? `
                <div class="si-v1309-section">
                  <span class="si-v1309-section-label"><i class="fa-solid fa-newspaper"></i> Güvenilir Yerel & Türk Sayfaları</span>
                  <div class="si-v1309-links-row">
                    ${e.media.map(m => `<a class="si-v1309-ext-link" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer" title="${esc(m.note)}">${esc(m.name)}</a>`).join("")}
                  </div>
                </div>` : ""}
            </article>`;
        }).join("")}
      </div>`;
  }

  function renderFeedView() {
    const items = feedData?.items || [];
    const q = normText(uiState.search);
    const filtered = items.filter(it => {
      if (uiState.sport !== "all" && it.sport !== uiState.sport) return false;
      if (uiState.lang !== "all" && it.lang !== uiState.lang) return false;
      if (uiState.category !== "all" && it.category !== uiState.category) return false;
      if (uiState.matchedOnly && !it.matchedFixture) return false;
      if (q) {
        const hay = normText(`${it.title} ${it.summary} ${it.sourceName} ${it.matchedFixture || ""} ${it.region || ""}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      return `<div class="si-empty-box">Seçili filtrelere uygun canlı haber/sakatlık kaydı bulunamadı. Filtreleri gevşeterek tüm akışı görebilirsiniz.</div>`;
    }

    return `
      <div class="si-v1309-feed-grid">
        ${filtered.slice(0, 120).map(it => `
          <a class="si-v1309-feed-card ${it.matchedFixture ? "matched" : ""}" href="${esc(it.url || "#")}" target="_blank" rel="noopener noreferrer">
            <div class="si-v1309-feed-head">
              <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                <span class="si-v1309-badge ${esc(it.category || "news")}">${esc(it.categoryLabel || "Haber")}</span>
                <span class="si-v1309-badge sport"><i class="fa-solid ${SPORT_ICONS[it.sport] || "fa-globe"}"></i> ${esc(SPORT_LABELS[it.sport] || it.sport)}</span>
                ${it.lang === "tr" ? `<span class="si-v1309-badge tr">🇹🇷 TR</span>` : ""}
              </div>
              <span style="font-size:11px;color:#64748b;">${esc(fmtTimeAgo(it.publishedAt))}</span>
            </div>
            <h4 class="si-v1309-feed-title">${esc(it.title)}</h4>
            ${it.summary ? `<p class="si-v1309-feed-desc">${esc(it.summary)}</p>` : ""}
            ${it.matchedFixture ? `<div class="si-v1309-feed-match"><i class="fa-solid fa-bolt"></i> Bültendeki Maç: ${esc(it.matchedFixture)}</div>` : ""}
            <div class="si-v1309-feed-foot">
              <span><b>${esc(it.sourceName)}</b> · ${esc(it.region || "")}</span>
              <span>Kaynağa Git <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9px;"></i></span>
            </div>
          </a>`).join("")}
      </div>`;
  }

  function renderReportersView() {
    const reps = buildAllReporters();
    const q = normText(uiState.search);
    const filtered = reps.filter(r => {
      if (uiState.sport !== "all" && r.sport !== uiState.sport) return false;
      if (uiState.region !== "Tümü" && r.region !== uiState.region) return false;
      if (q) {
        const hay = normText(`${r.name} ${r.handle} ${r.outlet} ${r.specialty} ${r.country} ${r.region}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      return `<div class="si-empty-box">Seçili filtrelere uygun muhabir bulunamadı.</div>`;
    }

    return `
      <div class="si-v1309-rep-grid">
        ${filtered.map(r => `
          <a class="si-v1309-rep-card" href="${esc(r.url || "#")}" target="_blank" rel="noopener noreferrer">
            <div class="si-v1309-rep-card-top">
              <div>
                <b>${esc(r.flag)} ${esc(r.name)}</b>
                ${r.handle ? `<div style="font-size:11.5px;color:#38bdf8;font-weight:700;">${esc(r.handle)}</div>` : ""}
              </div>
              <span class="si-v1309-badge active-m">${esc(r.tier || "Tier-1")}</span>
            </div>
            <div style="font-size:11px;color:#cbd5e1;font-weight:600;">${esc(r.outlet)} · ${esc(r.country)} (${esc(SPORT_LABELS[r.sport] || r.sport)})</div>
            <small>${esc(r.specialty)}</small>
          </a>`).join("")}
      </div>`;
  }

  function renderNbaInjuriesView() {
    const list = feedData?.nbaInjuries || [];
    const q = normText(uiState.search);
    const keyCount = list.filter(inj => inj.role === "star" || inj.role === "rotation").length;
    const benchCount = Math.max(0, list.length - keyCount);
    const filtered = list.filter(inj => {
      if (!uiState.showBenchNba && inj.role && inj.role !== "star" && inj.role !== "rotation") return false;
      if (!q) return true;
      return normText(`${inj.team} ${inj.player} ${inj.statusTr} ${inj.roleTr || ""} ${inj.comment}`).includes(q);
    });
    const toggleBar = `
      <div class="si-v1309-filter-row" style="margin-bottom:4px;">
        <button type="button" class="si-v1309-pill ${!uiState.showBenchNba ? "active" : ""}" data-si-nba-bench="0">⭐ Sadece İlk 5 & Ana Rotasyon (${keyCount})</button>
        <button type="button" class="si-v1309-pill ${uiState.showBenchNba ? "active" : ""}" data-si-nba-bench="1">Tüm Kadro — Yedekler Dahil (${list.length}${benchCount ? " · +" + benchCount + " yedek" : ""})</button>
      </div>`;
    if (!filtered.length) {
      return `${toggleBar}<div class="si-empty-box">Seçili filtrelere uygun önemli NBA sakatlık kaydı bulunamadı.</div>`;
    }
    return `
      ${toggleBar}
      <div class="si-v1309-nba-grid">
        ${filtered.map(inj => `
          <div class="si-v1309-nba-card ${inj.severity === "high" ? "high" : ""}">
            <div class="si-v1309-nba-row">
              <div>
                <div class="si-v1309-nba-player">${esc(inj.player)}</div>
                <div class="si-v1309-nba-team">${esc(inj.team)}${inj.statTag ? ` · <span style="color:#fcd34d;">${esc(inj.statTag)}</span>` : ""}</div>
              </div>
              <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
                <span class="si-v1309-badge ${inj.severity === "high" ? "injury" : (inj.severity === "medium" ? "suspension" : "coach")}">${esc(inj.statusTr)}</span>
                ${inj.roleTr ? `<span class="si-v1309-badge ${inj.role === "star" ? "active-m" : (inj.role === "rotation" ? "sport" : "news")}">${esc(inj.roleTr)}</span>` : ""}
              </div>
            </div>
            ${inj.comment ? `<div class="si-v1309-nba-comment">${esc(inj.comment)}</div>` : ""}
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#64748b;margin-top:auto;padding-top:4px;">
              <span>${esc(fmtTimeAgo(inj.date))}</span>
              <a href="${esc(inj.url)}" target="_blank" rel="noopener noreferrer" style="color:#7dd3fc;text-decoration:none;font-weight:700;">Oyuncu Raporu ↗</a>
            </div>
          </div>`).join("")}
      </div>`;
  }

  function renderHubHtml(oddsMatches = []) {
    if (!directoryData && !feedData) {
      return `<div class="si-empty-box"><i class="fa-solid fa-spinner fa-spin"></i> Global & Türk spor istihbarat merkezi yükleniyor...</div>`;
    }

    const dirStats = directoryData?.stats || {};
    const totalLeagues = dirStats.totalLeagues || 217;
    const totalReps = dirStats.totalReporters || 149;
    const totalItems = feedData?.totalItems || 0;
    const activeFeeds = feedData?.activeFeedsCount || 0;
    const nbaCount = (feedData?.nbaInjuries || []).filter(inj => !inj.role || inj.role === "star" || inj.role === "rotation").length;
    const injAlertsCount = (feedData?.countsByCategory?.injury || 0) + (feedData?.countsByCategory?.suspension || 0);
    const activeMatchCounts = countActiveMatchesByEntry(oddsMatches);

    let bodyHtml = "";
    if (uiState.subTab === "directory") bodyHtml = renderDirectoryView(activeMatchCounts);
    else if (uiState.subTab === "feed") bodyHtml = renderFeedView();
    else if (uiState.subTab === "reporters") bodyHtml = renderReportersView();
    else if (uiState.subTab === "nba") bodyHtml = renderNbaInjuriesView();

    return `
      <section class="si-v1309-hub" data-si-hub="1" aria-label="Global ve Türk Spor İstihbarat Merkezi">
        <div class="si-v1309-hero">
          <div class="si-v1309-hero-title">
            <span class="si-v1309-kicker"><i class="fa-solid fa-earth-europe"></i> GLOBAL & TÜRK SPOR İSTİHBARAT MERKEZİ</span>
            <h2>Tüm Ligler İçin Resmi Kaynaklar, Güvenilir Muhabirler & Canlı Sakatlık Akışı</h2>
            <p>Futbol (153 lig), Basketbol (32 lig), Tenis (10 tur) ve Voleybol (22 lig) genelinde ülke ülke taranmış resmi federasyonlar, sakatlık/ilk 11 merkezleri, yerel araştırmacılar ve canlı haber akışı tek ekranda.</p>
          </div>
          <div class="si-v1309-hero-actions">
            <span class="si-v1309-live-pill"><span class="si-v1309-live-dot"></span> ${activeFeeds} Canlı Kaynak Aktif${uiState.lastUpdated ? " · " + esc(fmtTimeAgo(uiState.lastUpdated)) : ""}</span>
            <button type="button" class="si-v1309-refresh-btn" data-si-refresh="1">
              <i class="fa-solid ${uiState.loading ? "fa-spinner fa-spin" : "fa-rotate"}"></i> Canlı Tara
            </button>
          </div>
        </div>

        <div class="si-v1309-kpis">
          <div class="si-v1309-kpi accent"><span>Kapsanan Lig & Tur</span><b>${totalLeagues}</b><small>Futbol ${dirStats.leaguesBySport?.football || 153} · Basket ${dirStats.leaguesBySport?.basketball || 32} · Tenis/Vol ${(dirStats.leaguesBySport?.tennis || 10) + (dirStats.leaguesBySport?.volleyball || 22)}</small></div>
          <div class="si-v1309-kpi gold"><span>Doğrulanmış Muhabir</span><b>${totalReps}</b><small>Ülke bazlı Tier-1 & Türk araştırmacılar</small></div>
          <div class="si-v1309-kpi warn"><span>Sakat / Cezalı Uyarısı</span><b>${injAlertsCount}</b><small>Canlı + ${nbaCount} resmi NBA sakatlık kaydı</small></div>
          <div class="si-v1309-kpi good"><span>Resmi & Analiz Kaynağı</span><b>${(dirStats.totalOfficialSources || 106) + (dirStats.totalInjuryTrackers || 99) + (dirStats.totalMediaOutlets || 146)}</b><small>Federasyon, sakatlık tablosu & medya</small></div>
        </div>

        ${uiState.subTab === "directory" ? renderTicker() : ""}

        <div class="si-v1309-subtabs" role="tablist">
          <button type="button" class="si-v1309-subtab ${uiState.subTab === "directory" ? "active" : ""}" data-si-subtab="directory">
            <i class="fa-solid fa-globe"></i> Ülke & Lig Rehberi <span class="cnt">${totalLeagues}</span>
          </button>
          <button type="button" class="si-v1309-subtab ${uiState.subTab === "feed" ? "active" : ""}" data-si-subtab="feed">
            <i class="fa-solid fa-bolt"></i> Canlı Haber & Sakatlık Akışı <span class="cnt">${totalItems}</span>
          </button>
          <button type="button" class="si-v1309-subtab ${uiState.subTab === "reporters" ? "active" : ""}" data-si-subtab="reporters">
            <i class="fa-solid fa-user-tie"></i> Güvenilir Muhabirler & X <span class="cnt">${totalReps}</span>
          </button>
          <button type="button" class="si-v1309-subtab ${uiState.subTab === "nba" ? "active" : ""}" data-si-subtab="nba">
            <i class="fa-solid fa-kit-medical"></i> Canlı NBA Sakatlık Raporu <span class="cnt">${nbaCount}</span>
          </button>
        </div>

        <div class="si-v1309-filters">
          <div class="si-v1309-filter-row">
            ${uiState.subTab !== "nba" ? ["all", "football", "basketball", "tennis", "volleyball"].map(sp => `
              <button type="button" class="si-v1309-pill ${uiState.sport === sp ? "active" : ""}" data-si-sport="${sp}">
                ${sp === "all" ? "Tümü" : `<i class="fa-solid ${SPORT_ICONS[sp]}"></i> ${SPORT_LABELS[sp]}`}
              </button>`).join("") : ""}
            <div class="si-v1309-search-wrap">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="text" class="si-v1309-search" data-si-search="1" value="${esc(uiState.search)}" placeholder="${uiState.subTab === "nba" ? "NBA takımı veya oyuncu ara..." : "Ülke, lig, takım, oyuncu veya muhabir ara..."}">
            </div>
          </div>

          ${(uiState.subTab === "directory" || uiState.subTab === "reporters") ? `
            <div class="si-v1309-filter-row">
              ${REGIONS.map(reg => `
                <button type="button" class="si-v1309-pill ${uiState.region === reg ? "active" : ""}" data-si-region="${esc(reg)}">${esc(reg)}</button>
              `).join("")}
            </div>` : ""}

          ${uiState.subTab === "feed" ? `
            <div class="si-v1309-filter-row">
              ${[["all", "Tüm Diller"], ["tr", "🇹🇷 Türkçe"], ["global", "🌍 Global"]].map(([k, lbl]) => `
                <button type="button" class="si-v1309-pill ${uiState.lang === k ? "active" : ""}" data-si-lang="${k}">${lbl}</button>
              `).join("")}
              <span style="color:#475569;">|</span>
              ${[["all", "Tüm Konular"], ["injury", "🏥 Sakat / Eksik"], ["suspension", "🟥 Cezalı"], ["lineup", "📋 İlk 11 / Kadro"], ["coach", "🔄 Hoca / Transfer"], ["news", "📰 Haber"]].map(([k, lbl]) => `
                <button type="button" class="si-v1309-pill ${uiState.category === k ? "active" : ""}" data-si-cat="${k}">${lbl}</button>
              `).join("")}
              <button type="button" class="si-v1309-pill ${uiState.matchedOnly ? "active" : ""}" data-si-matched="1">⚡ Sadece Bültendeki Maçlar</button>
            </div>` : ""}
        </div>

        ${bodyHtml}
      </section>`;
  }

  let searchTimer = null;
  function handleHubClick(e, rerenderFn) {
    const hub = e.target.closest("[data-si-hub]");
    if (!hub) return false;
    activeRerenderCb = rerenderFn;

    const sub = e.target.closest("[data-si-subtab]");
    if (sub) {
      e.preventDefault();
      uiState.subTab = sub.dataset.siSubtab || "directory";
      rerenderFn();
      return true;
    }
    const sp = e.target.closest("[data-si-sport]");
    if (sp) {
      e.preventDefault();
      uiState.sport = sp.dataset.siSport || "all";
      rerenderFn();
      return true;
    }
    const reg = e.target.closest("[data-si-region]");
    if (reg) {
      e.preventDefault();
      uiState.region = reg.dataset.siRegion || "Tümü";
      rerenderFn();
      return true;
    }
    const lg = e.target.closest("[data-si-lang]");
    if (lg) {
      e.preventDefault();
      uiState.lang = lg.dataset.siLang || "all";
      rerenderFn();
      return true;
    }
    const cat = e.target.closest("[data-si-cat]");
    if (cat) {
      e.preventDefault();
      uiState.category = cat.dataset.siCat || "all";
      rerenderFn();
      return true;
    }
    if (e.target.closest("[data-si-matched]")) {
      e.preventDefault();
      uiState.matchedOnly = !uiState.matchedOnly;
      rerenderFn();
      return true;
    }
    const nbaBench = e.target.closest("[data-si-nba-bench]");
    if (nbaBench) {
      e.preventDefault();
      uiState.showBenchNba = nbaBench.dataset.siNbaBench === "1";
      rerenderFn();
      return true;
    }
    if (e.target.closest("[data-si-refresh]")) {
      e.preventDefault();
      uiState.loading = true;
      rerenderFn();
      ensureLoaded({ forceLive: true }).finally(() => rerenderFn());
      return true;
    }
    return false;
  }

  function handleHubInput(e, rerenderFn) {
    const inp = e.target?.closest?.("[data-si-search]");
    if (!inp) return false;
    activeRerenderCb = rerenderFn;
    uiState.search = inp.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      rerenderFn();
      const again = document.querySelector("[data-si-search]");
      if (again) {
        again.focus();
        const l = again.value.length;
        try { again.setSelectionRange(l, l); } catch (_) {}
      }
    }, 180);
    return true;
  }

  function closeLeagueDrawer() {
    const el = document.getElementById("si-league-drawer-backdrop");
    if (el) el.remove();
  }

  async function openLeagueDrawer(sport, leagueName, matchTitle = "", home = "", away = "") {
    await ensureLoaded();
    closeLeagueDrawer();
    const entry = findLeagueEntry(sport, leagueName);
    const teamAlerts = getTeamAlertsAll(sport, home, away);
    const globalTools = (directoryData?.globalTools || {})[sport] || [];

    const backdrop = document.createElement("div");
    backdrop.id = "si-league-drawer-backdrop";
    backdrop.innerHTML = `
      <div class="si-drawer-box" role="dialog" aria-modal="true" aria-label="Lig ve Maç İstihbaratı">
        <div class="si-drawer-head">
          <div>
            <span class="si-v1309-kicker">${esc(entry?.flag || "🌍")} ${esc(entry?.country || leagueName || "Lig İstihbaratı")} · ${esc(SPORT_LABELS[sport] || sport)}</span>
            <h3>${esc(matchTitle || leagueName || "Lig Kaynakları & Muhabirler")}</h3>
            ${leagueName ? `<div style="font-size:12px;color:#94a3b8;margin-top:2px;">Lig: ${esc(leagueName)}</div>` : ""}
          </div>
          <button type="button" class="si-drawer-close" data-si-drawer-close="1" aria-label="Kapat"><i class="fa-solid fa-xmark"></i></button>
        </div>

        ${teamAlerts.length ? `
          <div class="si-v1309-section">
            <span class="si-v1309-section-label" style="color:#fca5a5;"><i class="fa-solid fa-triangle-exclamation"></i> Bu Maç İçin Canlı Eksik / Sakatlık Uyarıları</span>
            <div style="display:flex;flex-direction:column;gap:7px;">
              ${teamAlerts.map(a => `
                <a class="si-v1309-ticker-item" href="${esc(a.url || "#")}" target="_blank" rel="noopener noreferrer">
                  <div class="si-v1309-ticker-top">
                    <span class="si-v1309-badge ${esc(a.category || "injury")}">${esc(a.categoryLabel)}</span>
                    <span style="color:#94a3b8;">${esc(a.team)} · ${esc(a.sourceName)}</span>
                  </div>
                  <div class="si-v1309-ticker-title">${esc(a.title)}</div>
                  ${a.summary ? `<div class="si-v1309-ticker-meta">${esc(a.summary)}</div>` : ""}
                </a>`).join("")}
            </div>
          </div>` : `<div style="padding:10px 12px;border-radius:10px;background:rgba(16,185,129,.09);border:1px solid rgba(16,185,129,.25);font-size:12px;color:#a7f3d0;"><i class="fa-solid fa-circle-check"></i> Canlı akışta bu takımlar için acil sakatlık/ceza alarmı düşmedi. Maç önü teyidi için aşağıdaki resmi kaynakları ve yerel muhabirleri kontrol edebilirsiniz.</div>`}

        ${entry ? `
          <div class="si-v1309-section">
            <span class="si-v1309-section-label"><i class="fa-solid fa-landmark"></i> Resmi Lig & Federasyon</span>
            <div class="si-v1309-links-row">
              ${(entry.official || []).map(o => `<a class="si-v1309-ext-link" href="${esc(o.url)}" target="_blank" rel="noopener noreferrer" title="${esc(o.note)}">${esc(o.name)} ↗</a>`).join("")}
            </div>
          </div>
          <div class="si-v1309-section">
            <span class="si-v1309-section-label"><i class="fa-solid fa-kit-medical"></i> Sakatlık, Cezalı & Muhtemel İlk 11</span>
            <div class="si-v1309-links-row">
              ${(entry.injuryLineup || []).map(o => `<a class="si-v1309-ext-link injury" href="${esc(o.url)}" target="_blank" rel="noopener noreferrer" title="${esc(o.note)}">${esc(o.name)} ↗</a>`).join("")}
            </div>
          </div>
          <div class="si-v1309-section">
            <span class="si-v1309-section-label"><i class="fa-solid fa-user-tie"></i> Güvenilir Yerel Muhabirler & X Hesapları</span>
            <div class="si-v1309-links-row">
              ${(entry.reporters || []).map(r => `<a class="si-v1309-rep-chip" href="${esc(r.url || "#")}" target="_blank" rel="noopener noreferrer" title="${esc(r.outlet + " — " + r.specialty)}"><span class="tier">${esc(r.tier || "T1")}</span><span>${esc(r.name)}</span>${r.handle ? `<span class="handle">${esc(r.handle)}</span>` : ""}</a>`).join("")}
            </div>
          </div>
          <div class="si-v1309-section">
            <span class="si-v1309-section-label"><i class="fa-solid fa-newspaper"></i> Güvenilir Yerel & Türk Kaynakları</span>
            <div class="si-v1309-links-row">
              ${(entry.media || []).map(m => `<a class="si-v1309-ext-link" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.name)} ↗</a>`).join("")}
            </div>
          </div>` : ""}

        ${globalTools.length ? `
          <div class="si-v1309-section">
            <span class="si-v1309-section-label"><i class="fa-solid fa-toolbox"></i> Global Çapraz Kontrol</span>
            <div class="si-v1309-links-row">
              ${globalTools.slice(0, 4).map(t => `<a class="si-v1309-tool-chip" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">${esc(t.name)} ↗</a>`).join("")}
            </div>
          </div>` : ""}
      </div>`;

    backdrop.addEventListener("click", ev => {
      if (ev.target === backdrop || ev.target.closest("[data-si-drawer-close]")) {
        closeLeagueDrawer();
      }
    });
    document.body.appendChild(backdrop);
  }

  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape") closeLeagueDrawer();
  });

  // Preload silently in idle time so match cards immediately show live injury alerts
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(() => ensureLoaded().catch(() => {}), { timeout: 2500 });
  } else {
    setTimeout(() => ensureLoaded().catch(() => {}), 900);
  }

  window.omega_SportsIntel = {
    ensureLoaded,
    renderHubHtml,
    handleHubClick,
    handleHubInput,
    getTeamAlert,
    findLeagueEntry,
    openLeagueDrawer,
    closeLeagueDrawer,
    setSubTab(t) { uiState.subTab = t; }
  };
})();
