/* ==========================================================================
   BULTEN Global Player Props & Multi-Bookmaker Opportunity Radar (assets/js/57-nba-props.js)
   Covers NBA, EuroLeague, Süper Lig, Top 5, UCL/UEL/UECL, Eredivisie, Liga Portugal, Championship
   ========================================================================== */
(function () {
  "use strict";

  const SNAPSHOT_URL = "assets/data/nba-player-props.json?v=v1381";
  const LIVE_API_URL = "/api/nba-props";
  const LIVE_FB_API_URL = "/api/football-props";
  const LIVE_CACHE_KEY = "bulten_props_live_cache_v2";
  const LIVE_CACHE_TTL_MS = 15 * 60 * 1000;

  const BOOK_TABS = [
    ["all", "🏢 Tüm Bürolar"],
    ["İddaa", "🇹🇷 İddaa"],
    ["1xBet / Betandyou", "1xBet / Betandyou"],
    ["Stake", "Stake"],
    ["Gamdom", "Gamdom"],
    ["MetaWin / Rainbet", "MetaWin / Rainbet"],
    ["Holigan / Betsmove", "Holigan / Betsmove"],
    ["Turkbet / Betsat", "Turkbet / Betsat"],
    ["Tempobet", "Tempobet"]
  ];

  const UEFA_LOGO_HTML = (id, alt, bg, border) =>
    `<img src="https://a.espncdn.com/i/leaguelogos/soccer/500-dark/${id}.png" alt="${alt}" style="width:18px;height:18px;object-fit:contain;vertical-align:middle;margin-right:5px;border-radius:50%;background:${bg};border:1px solid ${border};padding:2px;" onerror="this.style.display='none'">`;

  // Her lig ayrı sekme olarak listelenir
  const LEAGUE_TABS = [
    ["all", "🌍 Tüm Ligler"],
    ["NBA", "🏀 NBA"],
    ["EuroLeague", "🏀 EuroLeague"],
    ["Süper Lig", "🇹🇷 Süper Lig"],
    ["Premier League", "🏴󠁧󠁢󠁥󠁮󠁧󠁿 Premier Lig"],
    ["La Liga", "🇪🇸 La Liga"],
    ["Serie A", "🇮🇹 Serie A"],
    ["Bundesliga", "🇩🇪 Bundesliga"],
    ["Ligue 1", "🇫🇷 Ligue 1"],
    ["UCL", `${UEFA_LOGO_HTML(2, "UCL", "linear-gradient(135deg,#070d2b,#17327a)", "rgba(96,165,250,.55)")}UCL`],
    ["UEL", `${UEFA_LOGO_HTML(2310, "UEL", "linear-gradient(135deg,#1c1917,#7c2d12)", "rgba(255,105,0,.65)")}UEL`],
    ["UECL", `${UEFA_LOGO_HTML(20296, "UECL", "linear-gradient(135deg,#052e16,#14532d)", "rgba(0,190,20,.65)")}UECL`],
    ["Eredivisie", "🇳🇱 Eredivisie"],
    ["Primeira Liga", "🇵🇹 Liga Portugal"],
    ["Championship", "🏴󠁧󠁢󠁥󠁮󠁧󠁿 Championship"]
  ];

  const BASKET_LEAGUES = new Set(["NBA", "EuroLeague"]);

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
    book: "all",
    league: "all",
    matchId: "all",
    market: "all",
    mode: "hot",       // "hot" | "all" | "move"
    viewBy: "grouped", // "grouped" | "flat"
    formWindow: 5,     // 5 | 10
    search: "",
    bookMenuOpen: "",
    matchMenuOpen: false,
    loading: false,
    livePending: false,
    liveUpgraded: false
  };

  let snapshotBase = null;
  let propsData = null;
  let loadPromise = null;
  let activeRerender = null;

  // Hydrate immediately from fresh session cache so page refreshes never flash (0)
  try {
    if (typeof sessionStorage !== "undefined") {
      const rawCache = sessionStorage.getItem(LIVE_CACHE_KEY);
      if (rawCache) {
        const parsed = JSON.parse(rawCache);
        if (parsed && parsed.data && Array.isArray(parsed.data.props) && (Date.now() - Number(parsed.savedAt || 0)) < LIVE_CACHE_TTL_MS) {
          propsData = parsed.data;
        }
      }
    }
  } catch (_) {}

  function saveLiveCache(data) {
    try {
      if (typeof sessionStorage !== "undefined" && data && Array.isArray(data.props) && data.props.length) {
        sessionStorage.setItem(LIVE_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), data }));
      }
    } catch (_) {}
  }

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

  function canonicalLeagueKey(item) {
    const raw = String(item?.leagueShort || item?.league || "").trim();
    const low = raw.toLowerCase();
    if (!raw || low === "nba" || item?.leagueGroup === "nba") return "NBA";
    if (low.includes("euroleague") || item?.leagueGroup === "euroleague") return "EuroLeague";
    if (low.includes("süper lig") || low.includes("super lig") || item?.leagueGroup === "superlig") return "Süper Lig";
    if (low.includes("premier")) return "Premier League";
    if (low.includes("la liga")) return "La Liga";
    if (low.includes("serie a")) return "Serie A";
    if (low.includes("bundesliga")) return "Bundesliga";
    if (low.includes("ligue 1")) return "Ligue 1";
    if (low === "ucl" || low.includes("şampiyonlar") || low.includes("champions league") || low.includes("uefa champions")) return "UCL";
    if (low === "uel" || low.includes("avrupa ligi") || low.includes("europa league")) return "UEL";
    if (low === "uecl" || low.includes("konferans") || low.includes("conference")) return "UECL";
    if (low.includes("eredivisie")) return "Eredivisie";
    if (low.includes("primeira") || low.includes("portugal") || low.includes("portekiz")) return "Primeira Liga";
    if (low.includes("championship")) return "Championship";
    return raw;
  }

  function leagueDisplayLabel(key) {
    if (key === "Premier League") return "Premier Lig";
    if (key === "Primeira Liga") return "Liga Portugal";
    return key;
  }

  function cleanBookLabel(name) {
    const raw = String(name || "").trim();
    if (!raw) return "";
    if (/draftkings|fanduel|betmgm|modeli|model\s*\//i.test(raw)) return "";
    return raw;
  }

  const PAIRED_BOOKS = {
    "1xBet / Betandyou": [
      { label: "1xBet", slug: "1xbet" },
      { label: "Betandyou", slug: "betandyou" }
    ],
    "MetaWin / Rainbet": [
      { label: "MetaWin", slug: "metawin" },
      { label: "Rainbet", slug: "rainbet" }
    ],
    "Holigan / Betsmove": [
      { label: "Holiganbet", slug: "holigan" },
      { label: "Betsmove", slug: "betsmove" }
    ],
    "Turkbet / Betsat": [
      { label: "Türkbet", slug: "turkbet" },
      { label: "Betsat", slug: "betsat" }
    ]
  };

  function renderBookActionPill(bookName, oddTxt, isBest, isLiveProp, fallbackUrl = "") {
    const pair = PAIRED_BOOKS[bookName];
    const bg = isLiveProp ? (isBest ? "rgba(16,185,129,.22)" : "rgba(16,185,129,.12)") : "rgba(56,189,248,.10)";
    const brd = isLiveProp ? (isBest ? "rgba(16,185,129,.55)" : "rgba(16,185,129,.32)") : "rgba(56,189,248,.28)";
    const clr = isLiveProp ? "#6ee7b7" : "#7dd3fc";

    if (pair) {
      return `<details style="display:inline-block;position:relative;">
        <summary style="list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:800;padding:3px 8px;border-radius:6px;background:${bg};border:1px solid ${brd};color:${clr};white-space:nowrap;user-select:none;">
          ${esc(bookName)}${oddTxt}${isBest ? " ⭐" : ""} <i class="fa-solid fa-chevron-down" style="font-size:8.5px;opacity:.85;"></i>
        </summary>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px;padding:5px 7px;border-radius:7px;background:rgba(15,23,42,.98);border:1px solid rgba(56,189,248,.38);">
          ${pair.map(ch => `<a href="${esc(liveBookUrl(ch.slug))}" target="_blank" rel="noopener noreferrer" style="font-size:11px;font-weight:800;padding:3px 8px;border-radius:5px;background:rgba(16,185,129,.16);border:1px solid rgba(16,185,129,.42);color:#6ee7b7;text-decoration:none;white-space:nowrap;">${esc(ch.label)} ↗</a>`).join("")}
        </div>
      </details>`;
    }

    const href = liveBookUrl(bookName, fallbackUrl);
    return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer"
      style="font-size:11px;font-weight:800;padding:3px 8px;border-radius:6px;background:${bg};border:1px solid ${brd};color:${clr};text-decoration:none;white-space:nowrap;">
      ${esc(bookName)}${oddTxt}${isBest ? " ⭐" : ""} ↗
    </a>`;
  }

  function expandBookLinks(booksList, fallbackBook, fallbackUrl) {
    const out = [];
    const seen = new Set();
    const list = (Array.isArray(booksList) && booksList.length)
      ? booksList
      : [{ book: fallbackBook || "Stake", url: fallbackUrl || "", odd: null }];
    for (let i = 0; i < list.length; i += 1) {
      const b = list[i];
      const bName = cleanBookLabel(b?.book);
      if (!bName) continue;
      const key = norm(bName);
      if (seen.has(key)) continue;
      seen.add(key);
      const oddNum = Number(b?.targetOdd || b?.overOdd || 0);
      const oddTxt = Number.isFinite(oddNum) && oddNum > 1 ? oddNum.toFixed(2) : "";
      const pair = PAIRED_BOOKS[bName] || null;
      out.push({
        label: bName,
        pair,
        href: liveBookUrl(bName, b?.url || ""),
        oddTxt
      });
    }
    return out;
  }

  function renderSingleFooterBook(ch, showOdd = false) {
    const oddBadge = showOdd && ch.oddTxt ? ` <small style="color:#fbbf24;">${ch.oddTxt}</small>` : "";
    if (ch.pair) {
      return `
        <details data-np-extra-books="1" style="display:inline-block;position:relative;">
          <summary class="np-v1312-foot-btn" style="list-style:none;cursor:pointer;user-select:none;">
            ${esc(ch.label)}${oddBadge} <i class="fa-solid fa-chevron-down" style="font-size:8.5px;color:#34d399;"></i>
          </summary>
          <div data-np-extra-popover="1" style="position:absolute;right:0;bottom:calc(100% + 6px);z-index:85;min-width:155px;padding:6px;border-radius:10px;background:#0b1220;border:1px solid rgba(251,191,36,.42);box-shadow:0 12px 28px rgba(0,0,0,.7);display:flex;flex-direction:column;gap:4px;">
            ${ch.pair.map(p => `
              <a href="${esc(liveBookUrl(p.slug))}" target="_blank" rel="noopener noreferrer" class="np-v1312-pop-link">
                <span>${esc(p.label)}</span>
                <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9.5px;color:#34d399;"></i>
              </a>
            `).join("")}
          </div>
        </details>`;
    }
    return `<a href="${esc(ch.href)}" target="_blank" rel="noopener noreferrer" class="np-v1312-foot-btn">${esc(ch.label)}${oddBadge} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9.5px;color:#34d399;"></i></a>`;
  }

  function renderFooterGoLink(bookName, fallbackUrl = "", compact = false, allVerifiedBooks = null) {
    const links = expandBookLinks(allVerifiedBooks, bookName, fallbackUrl);
    if (!links.length) return "";
    const primary = links.slice(0, 2);
    const extra = links.slice(2);
    const showOdd = links.length > 1;
    const primaryHtml = primary.map(ch => renderSingleFooterBook(ch, showOdd)).join("");
    if (!extra.length) {
      return `<span class="np-v1312-foot-links">${primaryHtml}</span>`;
    }
    const extraHtml = `
      <details data-np-extra-books="1" style="display:inline-block;position:relative;">
        <summary class="np-v1312-foot-btn" style="list-style:none;cursor:pointer;user-select:none;color:#fbbf24;border-color:rgba(251,191,36,.42);">
          +${extra.length} Büro <i class="fa-solid fa-chevron-down" style="font-size:8.5px;"></i>
        </summary>
        <div data-np-extra-popover="1" style="position:absolute;right:0;bottom:calc(100% + 6px);z-index:85;min-width:175px;max-height:220px;overflow-y:auto;overscroll-behavior:contain;padding:6px;border-radius:10px;background:#0b1220;border:1px solid rgba(251,191,36,.42);box-shadow:0 12px 28px rgba(0,0,0,.7);display:flex;flex-direction:column;gap:4px;">
          ${extra.map(ch => ch.pair
            ? ch.pair.map(p => `
                <a href="${esc(liveBookUrl(p.slug))}" target="_blank" rel="noopener noreferrer" class="np-v1312-pop-link">
                  <span>${esc(p.label)}</span>
                  <span style="display:inline-flex;align-items:center;gap:5px;">
                    ${ch.oddTxt ? `<b style="color:#fbbf24;font-size:11px;">${ch.oddTxt}</b>` : ""}
                    <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9.5px;color:#34d399;"></i>
                  </span>
                </a>`).join("")
            : `
              <a href="${esc(ch.href)}" target="_blank" rel="noopener noreferrer" class="np-v1312-pop-link">
                <span>${esc(ch.label)}</span>
                <span style="display:inline-flex;align-items:center;gap:5px;">
                  ${ch.oddTxt ? `<b style="color:#fbbf24;font-size:11px;">${ch.oddTxt}</b>` : ""}
                  <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9.5px;color:#34d399;"></i>
                </span>
              </a>`).join("")}
        </div>
      </details>`;
    return `<span class="np-v1312-foot-links">${primaryHtml}${extraHtml}</span>`;
  }

  function liveBookUrl(bookName, fallbackUrl = "") {
    const low = String(bookName || "")
      .toLowerCase()
      .replace(/ı/g, "i")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    let slug = "";
    if (low.includes("gamdom")) slug = "gamdom";
    else if (low.includes("holigan")) slug = "holigan";
    else if (low.includes("betsmove")) slug = "betsmove";
    else if (low.includes("betandyou") || low.includes("1xbet") || low.includes("melbet")) slug = "betandyou";
    else if (low.includes("turkbet")) slug = "turkbet";
    else if (low.includes("betsat")) slug = "betsat";
    else if (low.includes("tempobet")) slug = "tempobet";
    else if (low.includes("stake")) slug = "stake";
    else if (low.includes("iddaa") || low.includes("nesine")) slug = "iddaa";
    else if (low.includes("metawin")) slug = "metawin";
    else if (low.includes("rainbet")) slug = "rainbet";
    else if (low.includes("shuffle")) slug = "shuffle";
    const isLiveHost = typeof location === "object" && location.protocol?.startsWith("http") && !location.hostname?.endsWith("github.io");
    if (slug && isLiveHost) return `/api/book-redirect?book=${slug}`;
    const fallbacks = {
      gamdom: "http://shrtio.com/GamdomTR",
      holigan: "http://dub.run/holiguncel",
      betsmove: "https://dub.is/betsmovetelegram",
      betandyou: "https://refpa05287.com/L?tag=d_1320643m_15789c_&site=1320643&ad=15789&r=tr/",
      turkbet: "https://bit.ly/TB-Telegram2026",
      betsat: "https://bit.ly/BS-Telegram2026",
      tempobet: "https://www.3019tempobet.com",
      stake: "https://stake3117.com/tr/",
      iddaa: "https://www.iddaa.com",
      metawin: "https://metawin.com/sports/",
      rainbet: "https://rainbet.com/sports",
      shuffle: "https://shuffle.com/sports"
    };
    return (slug && fallbacks[slug]) || fallbackUrl || "https://stake3117.com/tr/";
  }

  function normalizePropItem(p) {
    const leagueKey = canonicalLeagueKey(p);
    const sport = p.sport || (BASKET_LEAGUES.has(leagueKey) ? "basketball" : "football");
    return {
      ...p,
      sport,
      leagueShort: leagueKey
    };
  }

  function normalizeMatchItem(m) {
    const leagueKey = canonicalLeagueKey(m);
    const sport = m.sport || (BASKET_LEAGUES.has(leagueKey) ? "basketball" : "football");
    return {
      ...m,
      sport,
      leagueShort: leagueKey
    };
  }

  function verifiedLiveBooks(item) {
    return (Array.isArray(item?.books) ? item.books : []).filter(
      b => b && b.status === "live_prop" && cleanBookLabel(b.book) && Number(b.targetOdd || b.overOdd || 0) > 1
    );
  }

  function verifiedBookNames(item) {
    return verifiedLiveBooks(item).map(b => b.book);
  }

  function mergePropsData(baseSnap, liveNba, liveFb = null) {
    const nowMs = Date.now();
    const isFreshMatch = (item) => {
      if (!item?.kickoff) return true;
      const t = new Date(item.kickoff).getTime();
      if (!Number.isFinite(t)) return true;
      return t >= (nowMs - 4 * 3600 * 1000);
    };
    const baseProps = Array.isArray(baseSnap?.props) ? baseSnap.props.map(normalizePropItem).filter(isFreshMatch) : [];
    const baseMatches = Array.isArray(baseSnap?.matches) ? baseSnap.matches.map(normalizeMatchItem).filter(isFreshMatch) : [];
    const baseAlerts = Array.isArray(baseSnap?.alerts) ? baseSnap.alerts : [];

    const liveProps = Array.isArray(liveNba?.props)
      ? liveNba.props.map(p => normalizePropItem({ ...p, sport: "basketball", leagueShort: p.leagueShort || "NBA", leagueGroup: p.leagueGroup || "nba" }))
      : [];
    const liveMatches = Array.isArray(liveNba?.matches) ? liveNba.matches.map(m => normalizeMatchItem({ ...m, sport: "basketball", leagueShort: m.leagueShort || "NBA", leagueGroup: m.leagueGroup || "nba" })) : [];

    // Canlı NBA verisi geldiyse snapshot'taki doğrulanmış büroları (Stake derin linkleri, 1xBet/Betandyou vb.) birebir aynı baremde koruyarak birleştir
    const baseNbaExactMap = new Map();
    for (let i = 0; i < baseProps.length; i += 1) {
      const bp = baseProps[i];
      if (bp.leagueShort === "NBA") {
        const ek = `${norm(bp.player)}|${bp.marketKey}|${Number(bp.line || 0).toFixed(1)}`;
        baseNbaExactMap.set(ek, bp);
      }
    }

    const enrichedLiveProps = liveProps.map(lp => {
      const ek = `${norm(lp.player)}|${lp.marketKey}|${Number(lp.line || 0).toFixed(1)}`;
      const bp = baseNbaExactMap.get(ek);
      if (!bp) return lp;
      const mergedBookMap = new Map();
      for (const b of (Array.isArray(bp.books) ? bp.books : [])) {
        if (b && b.book) mergedBookMap.set(b.book, { ...b });
      }
      for (const b of (Array.isArray(lp.books) ? lp.books : [])) {
        if (!b || !b.book) continue;
        const prev = mergedBookMap.get(b.book);
        if (prev && prev.url && (!b.url || b.url.endsWith("/usa/nba") || b.url.endsWith("/basketbol"))) {
          mergedBookMap.set(b.book, { ...b, url: prev.url });
        } else {
          mergedBookMap.set(b.book, { ...b });
        }
      }
      const booksArr = Array.from(mergedBookMap.values());
      booksArr.sort((a, b) => (Number(b.status === "live_prop") - Number(a.status === "live_prop")) || (Number(b.targetOdd || 0) - Number(a.targetOdd || 0)));
      const topLive = booksArr.find(b => b.status === "live_prop" && Number(b.overOdd || 0) > 1) || null;
      return {
        ...lp,
        books: booksArr,
        openBookNames: booksArr.map(b => b.book),
        bestBook: topLive ? topLive.book : lp.bestBook,
        bestBookOdd: topLive ? (topLive.targetOdd || topLive.overOdd) : lp.bestBookOdd,
        bestBookUrl: topLive ? (topLive.url || lp.bestBookUrl) : lp.bestBookUrl,
        overOdd: topLive ? topLive.overOdd : lp.overOdd,
        underOdd: topLive ? (topLive.underOdd ?? null) : lp.underOdd
      };
    });

    let mergedProps = enrichedLiveProps.length
      ? [...baseProps.filter(p => p.leagueShort !== "NBA"), ...enrichedLiveProps]
      : [...baseProps];

    let mergedMatches = liveMatches.length
      ? [...baseMatches.filter(m => m.leagueShort !== "NBA"), ...liveMatches]
      : [...baseMatches];

    // Canlı Futbol oyuncu bahislerini (İddaa + 1xBet/Betandyou canlı tarama) mevcut kartlarla birebir baremde birleştir, yeni günün maçlarını otomatik ekle
    const liveFbProps = Array.isArray(liveFb?.props) ? liveFb.props.map(normalizePropItem) : [];
    const liveFbMatches = Array.isArray(liveFb?.matches) ? liveFb.matches.map(normalizeMatchItem) : [];
    if (liveFbProps.length) {
      const fbExactMap = new Map();
      for (let i = 0; i < mergedProps.length; i += 1) {
        const mp = mergedProps[i];
        if (mp.sport === "football") {
          fbExactMap.set(`${norm(mp.player)}|${mp.marketKey}|${Number(mp.line || 0).toFixed(1)}`, mp);
        }
      }
      const teamToks = (s) => norm(s).split(" ").filter(w => w.length >= 3 && !["fc", "sc", "sk", "fk", "cf", "ac", "as", "cd", "ud", "rc", "real", "club", "sport", "spor", "united", "city", "hotspur", "athletic", "atletico", "deportivo"].includes(w));
      const sameMatchByTeams = (m1, m2) => {
        if ((m1.sport || "") !== (m2.sport || "")) return false;
        const h1 = teamToks(m1.home), a1 = teamToks(m1.away);
        const h2 = teamToks(m2.home), a2 = teamToks(m2.away);
        if (!h1.length || !a1.length || !h2.length || !a2.length) return false;
        return (h1.some(t => h2.includes(t)) && a1.some(t => a2.includes(t)))
          || (h1.some(t => a2.includes(t)) && a1.some(t => h2.includes(t)));
      };
      const remappedEventIds = new Map();
      for (let i = 0; i < liveFbMatches.length; i += 1) {
        const lm = liveFbMatches[i];
        const dup = mergedMatches.find(m => `${norm(m.home)}|${norm(m.away)}` === `${norm(lm.home)}|${norm(lm.away)}` || sameMatchByTeams(m, lm));
        if (dup) {
          if (lm.eventId && dup.eventId && lm.eventId !== dup.eventId) {
            remappedEventIds.set(lm.eventId, dup);
          }
        } else {
          mergedMatches.push(lm);
        }
      }
      for (let i = 0; i < liveFbProps.length; i += 1) {
        const fp = liveFbProps[i];
        const targetMatch = remappedEventIds.get(fp.eventId);
        if (targetMatch) {
          fp.eventId = targetMatch.eventId;
          fp.match = targetMatch.match;
          fp.home = targetMatch.home;
          fp.away = targetMatch.away;
        }
        const fk = `${norm(fp.player)}|${fp.marketKey}|${Number(fp.line || 0).toFixed(1)}`;
        const existing = fbExactMap.get(fk);
        if (existing) {
          const freshLiveBooks = (fp.books || []).filter(b => b && b.status === "live_prop" && b.book);
          if (freshLiveBooks.length) {
            const freshNames = new Set(freshLiveBooks.map(b => b.book));
            const others = (existing.books || []).filter(b => !freshNames.has(b.book));
            const nextBooks = [...others, ...freshLiveBooks].sort((a, b) => (Number(b.status === "live_prop") - Number(a.status === "live_prop")) || (Number(b.targetOdd || b.overOdd || 0) - Number(a.targetOdd || a.overOdd || 0)));
            existing.books = nextBooks;
            existing.openBookNames = nextBooks.map(b => b.book);
            const topL = nextBooks.find(b => b.status === "live_prop" && Number(b.overOdd || 0) > 1);
            if (topL) {
              existing.bestBook = topL.book;
              existing.bestBookOdd = topL.targetOdd || topL.overOdd;
              existing.bestBookUrl = topL.url || existing.bestBookUrl;
              existing.overOdd = topL.overOdd;
              existing.underOdd = topL.underOdd ?? existing.underOdd ?? null;
            }
          }
        } else {
          fbExactMap.set(fk, fp);
          mergedProps.push(fp);
        }
      }
    }

    mergedProps.sort((a, b) => (Number(Boolean(b.recSide)) - Number(Boolean(a.recSide))) || (Number(b.recPct || 0) - Number(a.recPct || 0)) || (Number(b.edgeScore || 0) - Number(a.edgeScore || 0)));

    // Alert kayıtlarına takım, bürolar ve son 5/10 verilerini eşleştir
    const propById = new Map();
    const teamByPlayer = new Map();
    for (let i = 0; i < mergedProps.length; i += 1) {
      const p = mergedProps[i];
      if (p.id) propById.set(p.id, p);
      if (p.player && p.team && !teamByPlayer.has(p.player)) teamByPlayer.set(p.player, p.team);
    }

    const mergedAlerts = baseAlerts.map(a => {
      const mp = propById.get(a.id) || null;
      return {
        ...a,
        leagueShort: canonicalLeagueKey(a),
        team: a.team || mp?.team || teamByPlayer.get(a.player) || "",
        books: Array.isArray(a.books) && a.books.length ? a.books : (mp?.books || []),
        last5: Array.isArray(a.last5) && a.last5.length ? a.last5 : (mp?.last5 || []),
        last10: Array.isArray(a.last10) && a.last10.length ? a.last10 : (mp?.last10 || []),
        avg5: a.avg5 ?? mp?.avg5 ?? null,
        avg10: a.avg10 ?? mp?.avg10 ?? null,
        hit5Over: a.hit5Over ?? mp?.hit5Over ?? 0,
        hit5Under: a.hit5Under ?? mp?.hit5Under ?? 0,
        pct5Over: a.pct5Over ?? mp?.pct5Over ?? 0,
        pct5Under: a.pct5Under ?? mp?.pct5Under ?? 0,
        hit10Over: a.hit10Over ?? mp?.hit10Over ?? 0,
        hit10Under: a.hit10Under ?? mp?.hit10Under ?? 0,
        pct10Over: a.pct10Over ?? mp?.pct10Over ?? 0,
        pct10Under: a.pct10Under ?? mp?.pct10Under ?? 0,
        gamesCount: a.gamesCount ?? mp?.gamesCount ?? 0
      };
    });

    const playersSet = new Set();
    let hotStreaksCount = 0;
    let lineMovesCount = 0;
    for (let i = 0; i < mergedProps.length; i += 1) {
      const p = mergedProps[i];
      if (p.athleteId || p.player) playersSet.add(p.athleteId || p.player);
      if (p.recSide) hotStreaksCount += 1;
      if (Math.abs(Number(p.lineMove || 0)) >= 0.5) lineMovesCount += 1;
    }

    return {
      version: liveNba?.version || baseSnap?.version || "v1334-global-player-props",
      generatedAt: liveNba?.generatedAt || baseSnap?.generatedAt || new Date().toISOString(),
      matchesCount: mergedMatches.length,
      playersCount: playersSet.size,
      totalProps: mergedProps.length,
      hotStreaksCount,
      lineMovesCount,
      alerts: mergedAlerts,
      matches: mergedMatches,
      props: mergedProps
    };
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

  function safeRerenderWhenSelectIdle() {
    if (typeof activeRerender !== "function") return;
    const ae = typeof document !== "undefined" ? document.activeElement : null;
    if (ae && ae.tagName === "SELECT" && ae.matches?.("[data-np-match-select]")) {
      ae.addEventListener("blur", () => {
        if (typeof activeRerender === "function") activeRerender();
      }, { once: true });
      return;
    }
    activeRerender();
  }

  async function ensureLoaded({ forceLive = false } = {}) {
    if (!forceLive && propsData && ui.liveUpgraded) return propsData;
    if (loadPromise && !forceLive) return loadPromise;

    ui.loading = true;
    loadPromise = (async () => {
      if (!snapshotBase) {
        const snap = await fetchJsonSafe(SNAPSHOT_URL, 7000);
        if (snap && Array.isArray(snap.props)) {
          snapshotBase = snap;
          if (!propsData) {
            propsData = mergePropsData(snapshotBase, null);
          }
        }
      }

      const isLiveHost = location.protocol.startsWith("http") && !location.hostname.endsWith("github.io");
      if (isLiveHost && (forceLive || !ui.liveUpgraded)) {
        ui.livePending = true;
        const snapBucket = Math.floor(Date.now() / 300000);
        const p = Promise.all([
          fetchJsonSafe(LIVE_API_URL, 9500),
          fetchJsonSafe(LIVE_FB_API_URL, 9500),
          fetchJsonSafe(`assets/data/odds-snapshot.json?t=${snapBucket}`, 7500)
        ]).then(([liveNba, liveFb, oddsSnap]) => {
          ui.livePending = false;
          const stakePack = oddsSnap && oddsSnap.stakeProps && Array.isArray(oddsSnap.stakeProps.props) && oddsSnap.stakeProps.props.length > 0
            ? oddsSnap.stakeProps
            : null;
          let combinedFb = (liveFb && Array.isArray(liveFb.props) && liveFb.props.length > 0) ? liveFb : null;
          if (stakePack) {
            const stakeFbProps = stakePack.props.filter(x => x && x.sport !== "basketball");
            const stakeFbMatches = (stakePack.matches || []).filter(m => m && m.sport !== "basketball");
            if (stakeFbProps.length) {
              combinedFb = combinedFb
                ? {
                    ...combinedFb,
                    matches: [...(combinedFb.matches || []), ...stakeFbMatches],
                    props: [...(combinedFb.props || []), ...stakeFbProps]
                  }
                : { generatedAt: stakePack.generatedAt, matches: stakeFbMatches, props: stakeFbProps };
            }
          }
          const hasNba = Boolean(liveNba && Array.isArray(liveNba.props) && liveNba.props.length > 0);
          const hasFb = Boolean(combinedFb && Array.isArray(combinedFb.props) && combinedFb.props.length > 0);
          if (hasNba || hasFb) {
            propsData = mergePropsData(snapshotBase, hasNba ? liveNba : null, hasFb ? combinedFb : null);
            ui.liveUpgraded = true;
            saveLiveCache(propsData);
            safeRerenderWhenSelectIdle();
          } else {
            safeRerenderWhenSelectIdle();
          }
        }).catch(() => {
          ui.livePending = false;
        });
        if (forceLive) await p;
      }

      ui.loading = false;
      loadPromise = null;
      return propsData;
    })();

    return loadPromise;
  }

  function hasRealBookOdd(item) {
    const books = Array.isArray(item?.books) ? item.books : [];
    if (books.some(b => b.status === "live_prop" && Number(b.targetOdd || b.overOdd || 0) > 1)) return true;
    const id = String(item?.id || "");
    if (id.startsWith("fb-mod-")) return false;
    const bm = String(item?.bookmaker || "").toLowerCase();
    if (bm.includes("model")) return false;
    return Number(item?.overOdd || item?.bestBookOdd || 0) > 1;
  }

  function renderFormLast5AndCollapsible10(item, isUnder, compact = false) {
    const s10 = Array.isArray(item.last10) && item.last10.length ? item.last10 : (Array.isArray(item.last5) ? item.last5 : []);
    const s5 = Array.isArray(item.last5) && item.last5.length ? item.last5 : s10.slice(0, 5);
    if (!s5.length) return "";
    const h5 = isUnder ? (item.hit5Under ?? 0) : (item.hit5Over ?? 0);
    const p5 = isUnder ? (item.pct5Under ?? 0) : (item.pct5Over ?? 0);
    const h10 = isUnder ? (item.hit10Under ?? 0) : (item.hit10Over ?? 0);
    const p10 = isUnder ? (item.pct10Under ?? 0) : (item.pct10Over ?? 0);
    const n5 = s5.length;
    const n10 = s10.length || item.gamesCount || n5;
    const boxStyle = compact ? "min-width:22px;height:20px;font-size:10.5px;" : "";
    const boxes5 = s5.map(val => {
      const ok = isUnder ? (val < item.line) : (val > item.line);
      return `<span class="np-v1312-l5 ${ok ? "hit" : "miss"}"${boxStyle ? ` style="${boxStyle}"` : ""}>${val}</span>`;
    }).join("");
    const boxes10 = s10.map(val => {
      const ok = isUnder ? (val < item.line) : (val > item.line);
      return `<span class="np-v1312-l5 ${ok ? "hit" : "miss"}" style="min-width:21px;height:19px;font-size:10px;">${val}</span>`;
    }).join("");

    return `
      <div class="np-v1312-last5-wrap" style="flex-direction:column;align-items:stretch;gap:5px;${compact ? "padding:5px 7px;border-radius:7px;background:rgba(15,23,42,.65);border:1px solid rgba(148,163,184,.14);" : ""}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
          <div class="np-v1312-last5-boxes" style="gap:4px;">
            <span class="np-v1312-l5-lbl" style="font-size:10.5px;">Son ${n5}:</span>
            ${boxes5}
          </div>
          <span style="font-size:10.5px;color:#94a3b8;font-weight:700;">${h5}/${n5} (%${p5})${item.avg5 != null ? ` · Ort ${item.avg5}` : ""}${!compact && item.avgMin5 ? ` · ${item.avgMin5} dk` : ""}</span>
        </div>
        ${s10.length > n5 ? `
          <details style="margin-top:1px;">
            <summary style="list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:5px;padding:2px 7px;border-radius:5px;font-size:10.5px;font-weight:700;background:rgba(56,189,248,.10);border:1px solid rgba(56,189,248,.28);color:#7dd3fc;user-select:none;">
              Son ${n10} Maç (${h10}/${n10} · %${p10}) <i class="fa-solid fa-chevron-down" style="font-size:8.5px;"></i>
            </summary>
            <div style="margin-top:5px;padding-top:5px;border-top:1px solid rgba(148,163,184,.12);display:flex;flex-direction:column;gap:4px;">
              <div class="np-v1312-last5-boxes" style="gap:3px;flex-wrap:wrap;">${boxes10}</div>
              <span style="font-size:10.5px;color:#94a3b8;">Son ${n10} Maç: <b>${h10}/${n10} (%${p10})</b>${item.avg10 != null ? ` · Ort <b>${item.avg10}</b>` : ""}</span>
            </div>
          </details>` : ""}
      </div>`;
  }

  function renderBookBadges(p) {
    const books = verifiedLiveBooks(p);
    if (!books.length) return "";
    const summaryLabel = books.length === 1
      ? `Doğrulanan Büro: ${esc(books[0].book)}`
      : `Doğrulanan Bürolar (${books.length})`;
    return `
      <details style="margin:6px 0 8px;width:100%;">
        <summary style="list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:7px;font-size:11px;font-weight:700;background:rgba(16,185,129,.12);border:1px solid rgba(16,185,129,.35);color:#6ee7b7;user-select:none;">
          <i class="fa-solid fa-circle-check" style="font-size:10px;"></i> ${summaryLabel} <i class="fa-solid fa-chevron-down" style="font-size:9px;opacity:.8;"></i>
        </summary>
        <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:6px;padding:7px 9px;border-radius:8px;background:rgba(12,18,28,.94);border:1px solid rgba(255,255,255,.12);">
          ${books.map((b, idx) => {
            const isBest = idx === 0;
            const oddNum = Number(b.targetOdd || b.overOdd || 0);
            const oddTxt = Number.isFinite(oddNum) && oddNum > 1 ? ` · ${oddNum.toFixed(2)}` : "";
            return renderBookActionPill(b.book, oddTxt, isBest, true, b.url);
          }).join("")}
        </div>
      </details>`;
  }

  function resolveActiveBookEntry(item) {
    const vbooks = verifiedLiveBooks(item);
    if (ui.book !== "all") {
      const exact = vbooks.find(b => b.book === ui.book);
      if (exact) return exact;
    }
    return vbooks[0] || null;
  }

  function renderPropCard(p) {
    const isOverRec = p.recSide === "Üst";
    const isUnderRec = p.recSide === "Alt";
    const isFb = p.sport === "football";
    const moveHtml = Math.abs(Number(p.lineMove || 0)) >= 0.5
      ? `<span class="np-v1312-move ${p.lineMove > 0 ? "up" : "down"}">İlk ${p.openLine} → ${p.line}</span>`
      : "";
    const pickOver = `${p.player}${p.team ? ` (${p.team})` : ""} · ${p.marketShort} ${p.line} Üst`;
    const pickUnder = `${p.player}${p.team ? ` (${p.team})` : ""} · ${p.marketShort} ${p.line} Alt`;
    const activeBookObj = resolveActiveBookEntry(p);
    const displayBook = cleanBookLabel(activeBookObj ? activeBookObj.book : p.bestBook);
    const activeUrl = activeBookObj ? (activeBookObj.url || p.bestBookUrl) : p.bestBookUrl;
    const primaryUrl = liveBookUrl(displayBook || "stake", activeUrl);
    const isRealOdd = Boolean(activeBookObj) || hasRealBookOdd(p);
    const cardOverOdd = activeBookObj ? activeBookObj.overOdd : p.overOdd;
    const cardUnderOdd = activeBookObj ? (activeBookObj.underOdd ?? null) : (String(p.id || "").startsWith("fb-mod-") ? null : p.underOdd);

    return `
      <article class="np-v1312-card ${p.playerOut ? "out" : (p.recSide ? "hot" : "")}">
        <div class="np-v1312-head">
          <div>
            <div class="np-v1312-player" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span style="font-size:10px;padding:2px 6px;border-radius:6px;background:rgba(56,189,248,.14);color:#7dd3fc;font-weight:800;">${esc(leagueDisplayLabel(p.leagueShort || "NBA"))}</span>
              <span>${esc(p.player)}</span>
              ${p.team ? `<span style="font-size:11px;padding:1px 7px;border-radius:6px;background:rgba(251,191,36,.14);border:1px solid rgba(251,191,36,.32);color:#fde68a;font-weight:700;">${esc(p.team)}</span>` : ""}
              ${p.pos ? `<span style="font-size:11px;color:#64748b;font-weight:700;">(${esc(p.pos)})</span>` : ""}
            </div>
            <div class="np-v1312-sub">${esc(p.match)}${p.kickoff ? ` · ${esc(fmtKickoff(p.kickoff))}` : ""}</div>
          </div>
          ${p.playerOut
            ? `<span class="np-v1312-badge out">⛔ ${esc(p.playerOut)}</span>`
            : (p.recSide
              ? `<span class="np-v1312-badge ${isOverRec ? "over" : "under"}">🔥 ${esc(p.recSide.toUpperCase())} · %${p.recPct}</span>`
              : (Number(p.gamesCount || 0) > 0
                ? `<span class="np-v1312-badge neutral">Son ${p.gamesCount}: %${Math.max(p.pct10Over || 0, p.pct10Under || 0)}</span>`
                : `<span class="np-v1312-badge neutral">Canlı Oran</span>`))}
        </div>

        <div class="np-v1312-market-bar">
          <div class="np-v1312-line-box">
            <span>${esc(p.marketLabel)}${isRealOdd && displayBook ? ` <small style="color:#64748b;">(${esc(displayBook)})</small>` : ""}</span>
            <div><b>${p.line}</b>${moveHtml}</div>
          </div>
          <div class="np-v1312-odds-btns">
            ${isRealOdd && Number(cardOverOdd) > 1 ? `
              <button type="button" class="np-v1312-odd-btn ${isOverRec ? "rec" : ""}" data-open-sport-modal="1" data-sp-engine="${isFb ? "football" : "basketball"}" data-sp-title="${esc(p.match)}" data-sp-pick="${esc(pickOver)}" data-sp-odd="${esc(String(cardOverOdd))}" data-sp-stake="10">
                <span>ÜST</span><b>${Number(cardOverOdd).toFixed(2)}</b>
              </button>
              ${Number(cardUnderOdd) > 1 ? `
                <button type="button" class="np-v1312-odd-btn ${isUnderRec ? "rec" : ""}" data-open-sport-modal="1" data-sp-engine="${isFb ? "football" : "basketball"}" data-sp-title="${esc(p.match)}" data-sp-pick="${esc(pickUnder)}" data-sp-odd="${esc(String(cardUnderOdd))}" data-sp-stake="10">
                  <span>ALT</span><b>${Number(cardUnderOdd).toFixed(2)}</b>
                </button>` : ""}
            ` : `
              <a class="np-v1312-odd-btn ${isOverRec ? "rec" : ""}" href="${esc(primaryUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">
                <span>ÜST %${p.pct5Over ?? p.pct10Over ?? 0}</span><b>Oran Gör ↗</b>
              </a>
            `}
          </div>
        </div>

        ${renderFormLast5AndCollapsible10(p, isUnderRec, false)}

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

        <div class="np-v1312-foot" style="align-items:center;gap:8px;flex-wrap:wrap;">
          <span>${p.recHitStr
            ? esc(p.recHitStr)
            : (Number(p.gamesCount || 0) > 0 && p.hit10Over != null
              ? `Son ${p.gamesCount} Üst: ${p.hit10Over}/${p.gamesCount} · Alt: ${p.hit10Under}/${p.gamesCount}`
              : (verifiedLiveBooks(p).length > 1
                ? `${verifiedLiveBooks(p).length} büroda canlı açık`
                : `Canlı oran`))}</span>
          ${renderFooterGoLink(displayBook || "Stake", activeUrl, false, verifiedLiveBooks(p))}
        </div>
      </article>`;
  }

  function renderBookPillPopover(bKey) {
    if (!bKey || bKey === "all" || ui.bookMenuOpen !== bKey) return "";
    const pair = PAIRED_BOOKS[bKey];
    const items = pair
      ? pair.map(p => ({ label: p.label, href: liveBookUrl(p.label, "") }))
      : [{ label: bKey, href: liveBookUrl(bKey, "") }];
    return `
      <div data-np-book-popover="1" style="position:absolute;top:calc(100% + 6px);left:0;z-index:90;min-width:168px;padding:6px;border-radius:10px;background:#0f172a;border:1px solid rgba(251,191,36,.42);box-shadow:0 12px 28px rgba(0,0,0,.62);display:flex;flex-direction:column;gap:4px;">
        ${items.map(it => `
          <a href="${esc(it.href)}" target="_blank" rel="noopener noreferrer" class="np-v1312-pop-link">
            <span>${esc(it.label)}</span>
            <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:10px;color:#34d399;"></i>
          </a>
        `).join("")}
      </div>`;
  }

  function renderHtml(activeSport = "all") {
    if (!propsData) {
      return `<div class="si-empty-box"><i class="fa-solid fa-spinner fa-spin"></i> Tüm ligler ve bürolardaki oyuncu bahisleri yükleniyor...</div>`;
    }

    const sportScope = (activeSport === "football" || activeSport === "basketball") ? activeSport : "all";
    const allowedLeagueTabs = sportScope === "football"
      ? LEAGUE_TABS.filter(([k]) => k === "all" || !BASKET_LEAGUES.has(k))
      : (sportScope === "basketball"
        ? LEAGUE_TABS.filter(([k]) => k === "all" || BASKET_LEAGUES.has(k))
        : LEAGUE_TABS);

    if (ui.league !== "all" && !allowedLeagueTabs.some(([k]) => k === ui.league)) {
      ui.league = "all";
      ui.matchId = "all";
      ui.market = "all";
    }

    const matches = (propsData.matches || []).filter(m => sportScope === "all" || (m.sport || (BASKET_LEAGUES.has(m.leagueShort) ? "basketball" : "football")) === sportScope);
    const allProps = (propsData.props || []).filter(p => sportScope === "all" || (p.sport || (BASKET_LEAGUES.has(p.leagueShort) ? "basketball" : "football")) === sportScope);
    const alerts = (propsData.alerts || []).filter(a => sportScope === "all" || (a.sport || (BASKET_LEAGUES.has(a.leagueShort) ? "basketball" : "football")) === sportScope);
    const q = norm(ui.search);

    const scopePlayersCount = new Set(allProps.map(p => p.athleteId || p.player).filter(Boolean)).size;
    const scopeHotCount = allProps.filter(p => p.recSide).length;

    // Tek geçişte büro (yalnızca o bahis türü gerçekten doğrulanmış olanlar!) ve lig sayımları
    const bookCounts = new Map();
    const leagueCounts = new Map();
    for (let i = 0; i < allProps.length; i += 1) {
      const p = allProps[i];
      const lg = p.leagueShort || "NBA";
      leagueCounts.set(lg, (leagueCounts.get(lg) || 0) + 1);
      const vbs = verifiedBookNames(p);
      for (let j = 0; j < vbs.length; j += 1) {
        bookCounts.set(vbs[j], (bookCounts.get(vbs[j]) || 0) + 1);
      }
    }

    const leagueMatches = matches.filter(m => ui.league === "all" || (m.leagueShort || "NBA") === ui.league);

    const isBasketLeague = sportScope === "basketball" || BASKET_LEAGUES.has(ui.league);
    const isFootballLeague = sportScope === "football" || (ui.league !== "all" && !isBasketLeague);
    const marketTabs = isFootballLeague
      ? FOOTBALL_MARKETS
      : (isBasketLeague ? BASKET_MARKETS : [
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

    const baseFiltered = allProps.filter(p => {
      if (ui.book !== "all" && !verifiedBookNames(p).includes(ui.book)) return false;
      if (ui.league !== "all" && (p.leagueShort || "NBA") !== ui.league) return false;
      if (ui.matchId !== "all" && p.eventId !== ui.matchId) return false;
      if (ui.market !== "all" && p.marketKey !== ui.market) return false;
      if (q) {
        const hay = norm(`${p.player} ${p.team} ${p.match} ${p.leagueShort || ""} ${verifiedBookNames(p).join(" ")} ${p.marketLabel} ${p.marketShort}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    let filtered = ui.mode === "hot" ? baseFiltered.filter(p => p.recSide) : baseFiltered;
    if (ui.mode === "hot" && filtered.length === 0 && baseFiltered.length > 0) {
      ui.mode = "all";
      filtered = baseFiltered;
    }

    const matchesByLeague = new Map();
    leagueMatches.forEach(m => {
      const lg = leagueDisplayLabel(m.leagueShort || "Diğer");
      if (!matchesByLeague.has(lg)) matchesByLeague.set(lg, []);
      matchesByLeague.get(lg).push(m);
    });

    let contentHtml = "";
    if (!filtered.length) {
      contentHtml = ui.book !== "all"
        ? `<div class="si-empty-box"><b>${esc(ui.book)}</b> üzerinde bu bahis türü için doğrulanmış açık oyuncu oranı şu an yok. Üstten "Tüm Bürolar" veya canlı oran çekilen bürolara geçebilirsin.</div>`
        : `<div class="si-empty-box">Seçili filtrelere uygun oyuncu bahsi bulunamadı. Üstten "Tümü" filtresine geçerek tüm oyuncuları görebilirsin.</div>`;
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
            openBooks: new Set(),
            items: []
          });
        }
        const g = byMatch.get(key);
        verifiedBookNames(p).forEach(bn => g.openBooks.add(bn));
        g.items.push(p);
      });

      contentHtml = Array.from(byMatch.values()).map(grp => {
        const openArr = Array.from(grp.openBooks);
        return `
        <div style="margin-top:16px;border:1px solid rgba(148,163,184,.14);border-radius:14px;padding:12px 14px;background:rgba(15,23,42,.55);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(148,163,184,.12);">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-size:11px;font-weight:800;padding:3px 8px;border-radius:7px;background:rgba(245,158,11,.16);color:#fbbf24;border:1px solid rgba(245,158,11,.35);">${esc(leagueDisplayLabel(grp.leagueShort))}</span>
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
      `; }).join("");
    } else {
      contentHtml = `
        <div class="np-v1312-grid">
          ${filtered.slice(0, 120).map(renderPropCard).join("")}
        </div>`;
    }

    const visibleAlerts = alerts.filter(a => {
      if (ui.book !== "all" && !verifiedBookNames(a).includes(ui.book)) return false;
      if (ui.league !== "all" && (a.leagueShort || "NBA") !== ui.league) return false;
      return true;
    }).slice(0, 6);

    return `
      <section class="np-v1312-shell" data-np-hub="1" style="min-height:72vh;" aria-label="Global Oyuncu Bahisleri ve Fırsat Radarı">
        <div class="np-v1312-filters">
          <div class="np-v1312-row" style="overflow:visible;align-items:center;">
            ${BOOK_TABS.map(([bKey, bLbl]) => {
              const cnt = bKey === "all" ? allProps.length : (bookCounts.get(bKey) || 0);
              const isLiveBook = bKey === "İddaa" || bKey === "1xBet / Betandyou" || bKey === "Stake";
              const cntTxt = (cnt === 0 && ui.livePending && isLiveBook) ? "…" : String(cnt);
              if (bKey === "all") {
                return `<button type="button" class="np-v1312-pill ${ui.book === bKey ? "active" : ""}" data-np-book="${esc(bKey)}">${bLbl} (${cntTxt})</button>`;
              }
              return `
                <span style="position:relative;display:inline-flex;">
                  <button type="button" class="np-v1312-pill ${ui.book === bKey ? "active" : ""}" data-np-book="${esc(bKey)}">${bLbl} (${cntTxt})</button>
                  ${renderBookPillPopover(bKey)}
                </span>`;
            }).join("")}
            <button type="button" class="si-v1309-refresh-btn" data-np-refresh="1" style="margin-left:auto;padding:6px 12px;font-size:11.5px;">
              <i class="fa-solid ${ui.loading ? "fa-spinner fa-spin" : "fa-rotate"}"></i> Canlı Tara
            </button>
          </div>

          <div class="np-v1312-row">
            ${allowedLeagueTabs.map(([lKey, lLbl]) => {
              const cnt = lKey === "all" ? allProps.length : (leagueCounts.get(lKey) || 0);
              return `<button type="button" class="np-v1312-pill ${ui.league === lKey ? "active" : ""}" data-np-league="${esc(lKey)}">${lLbl} (${cnt})</button>`;
            }).join("")}
          </div>

          <div class="np-v1312-row" style="align-items:center;overflow:visible;">
            <button type="button" class="np-v1312-pill ${ui.mode === "hot" ? "active" : ""}" data-np-mode="hot">🔥 Seri Yakalayanlar (${scopeHotCount})</button>
            <button type="button" class="np-v1312-pill ${ui.mode === "all" ? "active" : ""}" data-np-mode="all">Tümü (${allProps.length})</button>

            ${(() => {
              const selMatch = ui.matchId !== "all" ? leagueMatches.find(m => m.eventId === ui.matchId) : null;
              const btnLabel = selMatch
                ? `📅 ${selMatch.homeShort || selMatch.home} - ${selMatch.awayShort || selMatch.away}`
                : `📅 Maç Seç: Tümü (${leagueMatches.length} Maç)`;
              return `
                <span class="np-v1312-match-wrap">
                  <button type="button" class="np-v1312-match-btn ${ui.matchMenuOpen ? "open" : ""}" data-np-match-toggle="1">
                    <span class="np-v1312-match-btn-lbl">${esc(btnLabel)}</span>
                    <i class="fa-solid fa-chevron-${ui.matchMenuOpen ? "up" : "down"}" style="font-size:10px;color:#fbbf24;flex-shrink:0;"></i>
                  </button>
                  ${ui.matchMenuOpen ? `
                    <div class="np-v1312-match-menu" data-np-match-popover="1">
                      <button type="button" class="np-v1312-match-opt ${ui.matchId === "all" ? "active" : ""}" data-np-match="all">
                        <span>🌍 Tüm Maçlar</span>
                        <span class="np-v1312-match-cnt">${leagueMatches.length} Maç</span>
                      </button>
                      ${Array.from(matchesByLeague.entries()).map(([lgName, lgMatches]) => `
                        <div class="np-v1312-match-grp">${esc(lgName)} (${lgMatches.length})</div>
                        ${lgMatches.map(m => `
                          <button type="button" class="np-v1312-match-opt ${ui.matchId === m.eventId ? "active" : ""}" data-np-match="${esc(m.eventId)}">
                            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(m.homeShort || m.home)} - ${esc(m.awayShort || m.away)}</span>
                            <span class="np-v1312-match-cnt">${m.propsCount || 0}</span>
                          </button>
                        `).join("")}
                      `).join("")}
                    </div>
                  ` : ""}
                </span>`;
            })()}

            ${ui.matchId !== "all" ? `<button type="button" class="np-v1312-pill active" data-np-match="all">✕ Seçili Maçı Kaldır</button>` : ""}

            <div class="si-v1309-search-wrap">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="text" class="si-v1309-search" data-np-search="1" value="${esc(ui.search)}" placeholder="Oyuncu, takım, lig veya büro ara...">
            </div>
          </div>

          <div class="np-v1312-row">
            ${marketTabs.map(([k, lbl]) => `
              <button type="button" class="np-v1312-pill ${ui.market === k ? "active" : ""}" data-np-market="${k}">${lbl}</button>
            `).join("")}
          </div>
        </div>

        ${visibleAlerts.length ? `
          <div style="margin:14px 0;padding:12px 14px;border-radius:14px;background:linear-gradient(135deg,rgba(239,68,68,.13),rgba(245,158,11,.10));border:1px solid rgba(248,113,113,.38);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
              <span style="font-size:12px;font-weight:900;letter-spacing:.4px;color:#fca5a5;">
                🚨 ÖNE ÇIKAN OYUNCU FIRSATLARI
              </span>
              <span style="font-size:11px;color:#fcd34d;font-weight:700;">Son 5 sabit · Son 10 kart içinden açılır</span>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:10px;">
              ${visibleAlerts.map(a => {
                const pickTxt = `${a.player}${a.team ? ` (${a.team})` : ""} · ${a.marketShort} ${a.line} ${a.recSide}`;
                const alertActive = resolveActiveBookEntry(a);
                const alertBook = cleanBookLabel(alertActive ? alertActive.book : a.bestBook) || "Büro";
                const alertOdd = alertActive ? (alertActive.targetOdd || alertActive.overOdd) : a.bestBookOdd;
                const alertUrl = alertActive ? (alertActive.url || a.bestBookUrl) : a.bestBookUrl;
                const isUnder = a.recSide === "Alt";
                const isRealOdd = Boolean(alertActive) || hasRealBookOdd(a);
                return `
                  <div style="background:rgba(15,23,42,.82);border:1px solid rgba(251,191,36,.32);border-radius:11px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                      <span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:5px;background:rgba(239,68,68,.2);color:#fca5a5;">🚨 FIRSAT · ${esc(leagueDisplayLabel(a.leagueShort))}</span>
                      <span style="font-size:11px;font-weight:800;color:#4ade80;">%${a.recPct} Seri</span>
                    </div>
                    <div style="font-size:13px;font-weight:800;color:#f8fafc;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span>${esc(a.player)}</span>
                      ${a.team ? `<span style="font-size:11px;padding:1px 6px;border-radius:5px;background:rgba(251,191,36,.15);border:1px solid rgba(251,191,36,.32);color:#fde68a;font-weight:700;">${esc(a.team)}</span>` : ""}
                      <span style="color:#fbbf24;">— ${esc(a.marketShort)} ${a.line} ${esc(a.recSide)}</span>
                    </div>
                    <div style="font-size:11px;color:#94a3b8;">${esc(a.match)}</div>
                    ${renderFormLast5AndCollapsible10(a, isUnder, true)}
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:2px;">
                      ${isRealOdd && Number(alertOdd) > 1 ? `
                        <button type="button" class="np-v1312-odd-btn rec" style="padding:4px 10px;font-size:11px;"
                          data-open-sport-modal="1" data-sp-engine="${a.sport === "football" ? "football" : "basketball"}"
                          data-sp-title="${esc(a.match)}" data-sp-pick="${esc(pickTxt)}"
                          data-sp-odd="${esc(String(alertOdd))}" data-sp-stake="10">
                          <span>${esc(alertBook)}</span><b>${Number(alertOdd).toFixed(2)}</b>
                        </button>
                      ` : `<span style="font-size:11px;color:#94a3b8;">Canlı oran için siteye geç</span>`}
                      ${alertUrl || alertBook ? renderFooterGoLink(alertBook, alertUrl, true) : ""}
                    </div>
                  </div>`;
              }).join("")}
            </div>
          </div>` : ""}

        ${contentHtml}
      </section>`;
  }

  let searchTimer = null;
  function handleClick(e, rerender) {
    if (!e.target.closest("[data-np-hub]")) return false;
    activeRerender = rerender;
    if (e.target.closest("[data-np-match-select]")) {
      if (ui.bookMenuOpen) closeBookPopover();
      return false;
    }

    if (e.target.closest("[data-np-book-popover]")) {
      setTimeout(closeBookPopover, 50);
      return false;
    }

    const bBtn = e.target.closest("[data-np-book]");
    if (bBtn) {
      e.preventDefault();
      const nextBook = bBtn.dataset.npBook || "all";
      if (nextBook === "all") {
        ui.book = "all";
        ui.bookMenuOpen = "";
      } else if (ui.book === nextBook) {
        ui.bookMenuOpen = (ui.bookMenuOpen === nextBook) ? "" : nextBook;
      } else {
        ui.book = nextBook;
        ui.bookMenuOpen = "";
      }
      if (ui.book !== "all" && ui.mode === "hot" && propsData?.props) {
        const hasHotForBook = propsData.props.some(p =>
          verifiedBookNames(p).includes(ui.book) &&
          (ui.league === "all" || (p.leagueShort || "NBA") === ui.league) &&
          p.recSide
        );
        if (!hasHotForBook) ui.mode = "all";
      }
      rerender();
      return true;
    }

    closeBookPopover();

    const lBtn = e.target.closest("[data-np-league]");
    if (lBtn) {
      e.preventDefault();
      ui.league = lBtn.dataset.npLeague || "all";
      ui.matchId = "all";
      ui.market = "all";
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

    const fwBtn = e.target.closest("[data-np-formwin]");
    if (fwBtn) {
      e.preventDefault();
      ui.formWindow = Number(fwBtn.dataset.npFormwin) === 10 ? 10 : 5;
      rerender();
      return true;
    }

    const mBtn = e.target.closest("[data-np-mode]");
    if (mBtn) { e.preventDefault(); ui.mode = mBtn.dataset.npMode || "hot"; rerender(); return true; }

    const mtBtn = e.target.closest("[data-np-match-toggle]");
    if (mtBtn) {
      e.preventDefault();
      ui.bookMenuOpen = "";
      ui.matchMenuOpen = !ui.matchMenuOpen;
      rerender();
      return true;
    }

    const fxBtn = e.target.closest("[data-np-match]");
    if (fxBtn) {
      e.preventDefault();
      ui.matchId = fxBtn.dataset.npMatch || "all";
      ui.matchMenuOpen = false;
      if (ui.matchId !== "all") ui.mode = "all";
      rerender();
      return true;
    }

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
      const nextVal = sel.value || "all";
      if (ui.matchId === nextVal) return true;
      ui.matchId = nextVal;
      if (ui.matchId !== "all") ui.mode = "all";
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

  function closeBookPopover() {
    ui.bookMenuOpen = "";
    const pops = document.querySelectorAll ? document.querySelectorAll("[data-np-book-popover]") : [];
    for (let i = 0; i < pops.length; i += 1) {
      if (pops[i]?.parentNode) pops[i].parentNode.removeChild(pops[i]);
    }
  }
  function closeMatchPopover() {
    ui.matchMenuOpen = false;
    const pops = document.querySelectorAll ? document.querySelectorAll("[data-np-match-popover]") : [];
    for (let i = 0; i < pops.length; i += 1) {
      if (pops[i]?.parentNode) pops[i].parentNode.removeChild(pops[i]);
    }
  }
  function closeExtraBookMenus(exceptEl = null) {
    const openDetails = document.querySelectorAll ? document.querySelectorAll("details[data-np-extra-books][open]") : [];
    for (let i = 0; i < openDetails.length; i += 1) {
      if (exceptEl && openDetails[i] === exceptEl) continue;
      openDetails[i].removeAttribute("open");
    }
  }
  function handleOuterScroll(e) {
    closeBookPopover();
    const hoveredExtra = document.querySelector && document.querySelector("details[data-np-extra-books][open]:hover");
    if (!hoveredExtra && !e?.target?.closest?.("[data-np-extra-popover]")) {
      closeExtraBookMenus();
    }
    if (!ui.matchMenuOpen) return;
    const hoveredMenu = document.querySelector && document.querySelector("[data-np-match-popover]:hover, [data-np-match-toggle]:hover");
    if (hoveredMenu || e?.target?.closest?.("[data-np-match-popover]")) return;
    closeMatchPopover();
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("scroll", handleOuterScroll, { passive: true, capture: true });
    window.addEventListener("wheel", handleOuterScroll, { passive: true, capture: true });
    window.addEventListener("touchmove", handleOuterScroll, { passive: true, capture: true });
  }
  document.addEventListener("scroll", handleOuterScroll, { passive: true, capture: true });
  document.addEventListener("pointerdown", function (e) {
    if (ui.bookMenuOpen && !e.target?.closest?.("[data-np-book]") && !e.target?.closest?.("[data-np-book-popover]")) {
      closeBookPopover();
    }
    if (ui.matchMenuOpen && !e.target?.closest?.("[data-np-match-toggle]") && !e.target?.closest?.("[data-np-match-popover]")) {
      closeMatchPopover();
    }
    const insideExtra = e.target?.closest?.("details[data-np-extra-books]");
    closeExtraBookMenus(insideExtra || null);
  }, true);

  document.addEventListener("change", function (e) {
    const sel = e.target?.closest?.("[data-np-match-select]");
    if (sel && typeof activeRerender === "function") {
      const nextVal = sel.value || "all";
      if (ui.matchId === nextVal) return;
      ui.matchId = nextVal;
      if (ui.matchId !== "all") ui.mode = "all";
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
