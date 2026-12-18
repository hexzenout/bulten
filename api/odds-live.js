const _isYouthFootball = (h = '', a = '', l = '') => /\b(u23|u21|u19|u18|u17|u16|sub-?23|sub-?21|sub-?19)\b/i.test(`${h} ${a} ${l}`);
// Modular Multi-Source Live Sports & Deep Sub-Market Engine API (/api/odds-live)
// Aggregates:
//   1) 1xBet V3 Live Main + Deep Sub-Markets (Corners, Cards, First 5 Mins, First 15 Mins, Halves, Quarters, Races, Fouls)
//   2) Local Turkish Bulletin (İddaa Football & Basketball)
//   3) 13+ International Sharp Reference Feeds (NBA, NCAA, Premier League, Champions League, Süper Lig, etc.)
// Maps every single odd 1-to-1 onto BULTEN's 55-odds-terminal-catalog.json deterministic market IDs.
let _warmOddsCache = { ts: 0, payload: null };
function withSourceTimeout(promise, ms) {
  return Promise.race([
    promise.catch(() => []),
    new Promise(resolve => setTimeout(() => resolve([]), ms))
  ]);
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=20, stale-while-revalidate=180");
  if (_warmOddsCache.payload && (Date.now() - _warmOddsCache.ts) < 25000 && String(req.query?.fresh || "") !== "1") {
    return res.status(200).json(_warmOddsCache.payload);
  }
  if (req.method === "OPTIONS") return res.status(200).end();

  const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

  function normName(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/ı/g, "i")
      .replace(/ğ/g, "g")
      .replace(/ü/g, "u")
      .replace(/ş/g, "s")
      .replace(/ö/g, "o")
      .replace(/ç/g, "c")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\b(fc|sk|fk|sc|ac|bc|cf|cd|ud|sd|rc|afc|club|spor|kulubu|belediye)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function americanToDecimal(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n === 0) return null;
    return n > 0 ? Number((1 + n / 100).toFixed(2)) : Number((1 + 100 / Math.abs(n)).toFixed(2));
  }

  async function fetchJsonSafe(url, timeoutMs = 7000, extraHeaders = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": UA, "Accept": "application/json, text/plain, */*", ...extraHeaders },
        signal: controller.signal
      });
      if (!r.ok) return null;
      return await r.json();
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchTextSafe(url, timeoutMs = 6500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*" },
        signal: controller.signal
      });
      if (!r.ok) return "";
      return await r.text();
    } catch (_) {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }

  function flattenEvents(eg) {
    const out = [];
    for (const col of (eg?.events || [])) {
      if (Array.isArray(col)) {
        for (const ev of col) if (ev && typeof ev === "object") out.push(ev);
      } else if (col && typeof col === "object") {
        out.push(col);
      }
    }
    return out;
  }

  function classifyStrictMarket(rawName, sport) {
    const mk = String(rawName || "").trim().toLowerCase();
    if (!mk) return null;
    if (sport === "basketball") {
      const qMatch = mk.match(/\b(1st|2nd|3rd|4th|1\.|2\.|3\.|4\.)\s*(quarter|qtr|çeyrek|ceyrek)/i);
      const hMatch = mk.match(/\b(1st|2nd|1\.|2\.|first|second|ilk|ikinci)\s*(half|yarı|yari)/i);
      const isTeam1 = /\b(home\s*team|team\s*1|ev\s*sahibi|takım\s*1)\b/i.test(mk);
      const isTeam2 = /\b(away\s*team|team\s*2|deplasman|takım\s*2)\b/i.test(mk);
      const isTotal = /total|over\s*\/\s*under|alt\s*\/\s*üst|toplam/i.test(mk);
      const isHcap = /handicap|handikap|spread/i.test(mk);
      const isWin = /winner|moneyline|1x2|result|sonuc/i.test(mk);
      if (qMatch) {
        const qKey = qMatch[1].startsWith("1") ? "ilk" : qMatch[1].startsWith("2") ? "ikinci" : qMatch[1].startsWith("3") ? "ucuncu" : "dorduncu";
        const qLbl = qKey === "ilk" ? "İlk" : qKey === "ikinci" ? "İkinci" : qKey === "ucuncu" ? "Üçüncü" : "Dördüncü";
        if (isTeam1 && isTotal) return { marketId: `basket.team_points.takim_1_${qKey}_ceyrek_sayi_alt_ust`, marketName: `Takım 1 ${qLbl} Çeyrek Sayı Alt / Üst` };
        if (isTeam2 && isTotal) return { marketId: `basket.team_points.takim_2_${qKey}_ceyrek_sayi_alt_ust`, marketName: `Takım 2 ${qLbl} Çeyrek Sayı Alt / Üst` };
        if (isHcap) return { marketId: `basket.quarters.${qKey}_ceyrek_handikap`, marketName: `${qLbl} Çeyrek Handikap` };
        if (isTotal) return { marketId: `basket.quarters.${qKey}_ceyrek_toplam_sayi`, marketName: `${qLbl} Çeyrek Toplam Sayı` };
        if (isWin) return { marketId: `basket.quarters.${qKey}_ceyrek_sonucu`, marketName: `${qLbl} Çeyrek Sonucu` };
        return null;
      }
      if (hMatch) {
        const hKey = /1|first|ilk/i.test(hMatch[1]) ? "ilk_yari" : "ikinci_yari";
        const hLbl = hKey === "ilk_yari" ? "İlk Yarı" : "İkinci Yarı";
        if (isTeam1 && isTotal) return { marketId: `basket.team_points.takim_1_${hKey}_sayi_alt_ust`, marketName: `Takım 1 ${hLbl} Sayı Alt / Üst` };
        if (isTeam2 && isTotal) return { marketId: `basket.team_points.takim_2_${hKey}_sayi_alt_ust`, marketName: `Takım 2 ${hLbl} Sayı Alt / Üst` };
        if (isHcap) return { marketId: `basket.main.${hKey}_handikap`, marketName: `${hLbl} Handikap` };
        if (isTotal) return { marketId: `basket.main.${hKey}_toplam_sayi`, marketName: `${hLbl} Toplam Sayı` };
        if (isWin) return { marketId: `basket.main.${hKey}_sonucu`, marketName: `${hLbl} Sonucu` };
        return null;
      }
      if (isTeam1 && isTotal) return { marketId: "basket.team1_points_ou", marketName: "Takım 1 Toplam Sayı Alt / Üst" };
      if (isTeam2 && isTotal) return { marketId: "basket.team2_points_ou", marketName: "Takım 2 Toplam Sayı Alt / Üst" };
    }
    // Sub-period, team-only, HT/FT, score, corner, card, odd/even markets MUST NOT fall into full-time match_winner or total!
    if (/1st\s*half|2nd\s*half|half\s*time|halftime|ht\s*\/\s*ft|quarter|1st|2nd|3rd|4th|period|team\s*\d|home\s*team|away\s*team|ev\s*sahibi|deplasman|corner|korner|card|kart|booking|foul|shot|correct\s*score|exact|margin|odd\s*\/\s*even|tek\s*\/\s*çift|first\s*to|race\s*to|set\s*\d|ilk\s*yarı|ikinci\s*yarı|çeyrek|skor|devre/i.test(mk)) {
      return null;
    }
    if (/double\s*chance|çifte\s*şans/i.test(mk)) {
      return { marketId: "double_chance", marketName: "Çifte Şans" };
    }
    if (/both\s*teams|btts|karşılıklı\s*gol/i.test(mk)) {
      return { marketId: "both_teams_to_score", marketName: "Karşılıklı Gol" };
    }
    if (/handicap|handikap|spread/i.test(mk)) {
      return {
        marketId: sport === "basketball" ? "point_handicap" : "asian_handicap",
        marketName: sport === "basketball" ? "Sayı Handikabı" : "Asya Handikabı"
      };
    }
    if (/total|over\s*\/\s*under|alt\s*\/\s*üst|toplam/i.test(mk)) {
      if (sport === "basketball") return { marketId: "total_points_over_under", marketName: "Toplam Sayı Alt / Üst" };
      if (sport === "tennis") return { marketId: "total_sets_over_under", marketName: "Toplam Set Alt / Üst" };
      return { marketId: "total_goals_over_under", marketName: "Toplam Gol Alt / Üst" };
    }
    if (/1x2|winner|moneyline|match\s*result|maç\s*sonucu|maç\s*kazananı|ganador|resultado|full\s*time|three\s*way|two\s*way/i.test(mk)) {
      return {
        marketId: "match_winner",
        marketName: sport === "football" ? "Maç Sonucu" : "Maç Kazananı"
      };
    }
    return null;
  }

  // =========================================================================
  // ADAPTER 1: 1xBet V3 Main + Deep Sub-Markets (Corners, Cards, First 5m...)
  // =========================================================================
  async function fetchXbetDeepLive() {
    const xHeaders = {
      "X-Svc-Source": "__BETTING_APP__",
      "X-app-n": "__BETTING_APP__"
    };
    const mirrors = [
      { base: "https://afropari.com", domain: "afropari.com", gr: 2470, ref: 300, fc: 190 },
      { base: "https://melbet.com", domain: "melbet.com", gr: 8, ref: 8, fc: 190 },
      { base: "https://linebet.com", domain: "linebet.com", gr: 65, ref: 65, fc: 190 },
      { base: "https://1xbet.com", domain: "1xbet.com", gr: 1, ref: 1, fc: 190 }
    ];

    const xStart = Date.now();
    const xDeadline = xStart + 10200;
    const xLeft = () => Math.max(0, xDeadline - Date.now());

    let active = mirrors[0];
    try {
      const picked = await Promise.any(
        mirrors.map(async (m) => {
          const cfg = await fetchJsonSafe(
            `${m.base}/bff-api/config/group/get?groups=b.core,d.core&lang=tr&d=${m.domain}&g=TR&p=${m.gr}&m=0`,
            1800,
            xHeaders
          );
          if (!cfg || typeof cfg !== "object") throw new Error("empty cfg");
          const flat = {};
          for (const [k, v] of Object.entries(cfg)) {
            if (v && typeof v === "object" && k !== "-1012") Object.assign(flat, v);
            else flat[k] = v;
          }
          const fcObj = flat["-1012"] || { id: m.fc };
          return {
            base: m.base,
            gr: Number(flat["-1001"] || m.gr),
            ref: Number(flat["-1000"] || m.ref),
            fc: Number(typeof fcObj === "object" ? (fcObj.id || m.fc) : fcObj)
          };
        })
      );
      if (picked && picked.base) active = picked;
    } catch (_) {}

    const nowSec = Math.floor(Date.now() / 1000);
    const updatedAt = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

    const [fbTop, bkTop, bkZip] = await Promise.all([
      fetchJsonSafe(
        `${active.base}/service-api/main-line-feed/v3/topgames1x2?cfView=3&count=30&country=${active.fc}&fcountry=${active.fc}&gr=${active.gr}&grMode=4&lng=tr&ref=${active.ref}&sportIds=1`,
        3000,
        xHeaders
      ),
      fetchJsonSafe(
        `${active.base}/service-api/main-line-feed/v3/topgames1x2?cfView=3&count=30&country=${active.fc}&fcountry=${active.fc}&gr=${active.gr}&grMode=4&lng=tr&ref=${active.ref}&sportIds=3`,
        3000,
        xHeaders
      ),
      fetchJsonSafe(
        `${active.base}/service-api/LineFeed/Get1x2_VZip?sports=3&count=50&lng=tr&mode=4&country=${active.fc}&gr=${active.gr}`,
        2800,
        xHeaders
      )
    ]);

    const BAD_MATCH_RE = /cyber|siber|esport|e-?sport|virtual|sanal|fifa|efootball|pes\b|nba\s*2k|2k\d|sim\b|simulated|short|3x3|4x4|5x5|amatör|amator|masa|rezerv|reserve|u19|u20|u21|u23|kadın|kadin|women|fem|\(w\)|\(k\)|g-?lig|g league/i;

    const games = [];
    const fbItems = Array.isArray(fbTop) ? fbTop : (fbTop?.items || fbTop?.data || []);
    for (const item of fbItems) {
      const gid = Number(item?.id || item?.I || 0);
      const startTs = Number(item?.startTs || item?.S || 0);
      if (!gid || startTs < nowSec - 7200 || startTs > nowSec + 72 * 3600) continue;
      const home = String(item?.opponent1?.fullName || item?.O1 || "").trim();
      const away = String(item?.opponent2?.fullName || item?.O2 || "").trim();
      const league = String(item?.liga?.name || item?.L || "Futbol").trim();
      if (!home || !away || BAD_MATCH_RE.test(`${league} ${home} ${away}`)) continue;
      games.push({ id: gid, sport: "football", home, away, league, startTs });
      if (games.length >= 12) break;
    }

    const bkTopItems = Array.isArray(bkTop) ? bkTop : (bkTop?.items || bkTop?.data || []);
    const bkZipItems = Array.isArray(bkZip?.Value) ? bkZip.Value : [];
    const bkItems = [...bkTopItems, ...bkZipItems];
    if (bkItems.length) {
      const seenBk = new Set();
      const sortedBk = [...bkItems].sort((a, b) => {
        const la = String(a?.liga?.name || a?.L || a?.LE || "");
        const lb = String(b?.liga?.name || b?.L || b?.LE || "");
        const pa = /\bnba\b|euroleague|eurolig/i.test(la) ? 0 : 1;
        const pb = /\bnba\b|euroleague|eurolig/i.test(lb) ? 0 : 1;
        return pa - pb;
      });
      for (const item of sortedBk) {
        if (seenBk.size >= 6) break;
        const gid = Number(item?.id || item?.I || 0);
        const startTs = Number(item?.startTs || item?.S || 0);
        if (!gid || seenBk.has(gid) || startTs < nowSec - 7200 || startTs > nowSec + 72 * 3600) continue;
        const home = String(item?.opponent1?.fullName || item?.O1 || item?.O1E || "").trim();
        const away = String(item?.opponent2?.fullName || item?.O2 || item?.O2E || "").trim();
        const league = String(item?.liga?.name || item?.L || item?.LE || "Basketbol").trim();
        if (!home || !away || BAD_MATCH_RE.test(`${league} ${home} ${away}`)) continue;
        seenBk.add(gid);
        games.push({ id: gid, sport: "basketball", league, home, away, startTs });
      }
    }

    if (!games.length) return [];

    const rows = [];
    
function emitBasketCatalogAliases(emit, base, marketId, marketLabel, line, outcome, cfVal, info = "") {
  if (!marketId || typeof marketId !== "string") return;
  if (marketId.includes("oyuncu_sayi_alt_ust")) emit(base, "basket.player_points_ou", marketLabel, line, outcome, cfVal, info);
  if (marketId.includes("oyuncu_sayi_baraji") || marketId.includes("oyuncu_alternatif_baraj")) emit(base, "basket.player_alt_lines", marketLabel, line, outcome, cfVal, info);
  if (marketId.includes("oyuncu_sayi_")) emit(base, "basket.player_points", marketLabel, line, outcome, cfVal, info);
  if (marketId.includes("ribaund_asist")) emit(base, "basket.player_reb_ast", marketLabel, line, outcome, cfVal, info);
  if (marketId.includes("faul")) emit(base, "basket.player_defense_foul", marketLabel, line, outcome, cfVal, info);
  if (marketId.startsWith("basket.team_stats.")) emit(base, "v546_basket_team_stats", marketLabel, line, outcome, cfVal, info);
  if (marketId === "basket.team1_points_ou") emit(base, "basket.team1_points_ou_2", marketLabel, line, outcome, cfVal, info);
  if (marketId === "basket.team2_points_ou") emit(base, "basket.team2_points_ou_2", marketLabel, line, outcome, cfVal, info);
  if (marketId === "basket.main.her_iki_takim_da_alt_ust_sayi_atar_uz_dahil") emit(base, "basket.both_teams_points_line_ou_ot", marketLabel, line, outcome, cfVal, info);
}

function emit(base, marketId, marketLabel, line, outcome, cfVal, info = "") {
      const odd = Number(Number(cfVal).toFixed(2));
      if (!Number.isFinite(odd) || odd < 1.02 || odd > 25) return;
      const rec = {
        ...base,
        market: marketId,
        marketId,
        matchedMarketId: marketId,
        marketLabel,
        sourceMarketName: marketLabel,
        line,
        outcome,
        selection: outcome,
        bookmaker: "1xbet",
        source: "1xbet",
        opening: odd,
        current: odd,
        odds: odd,
        dropPct: 0,
        history: [odd],
        confidence: 0.96,
        matched: true,
        matchedBy: "xbet_catalog_mapper",
        updatedAt,
        dataMode: "live"
      };
      if (info) rec.info = info;
      rows.push(rec);
      emitBasketCatalogAliases(emit, base, marketId, marketLabel, line, outcome, cfVal, info);
}

    await Promise.all(games.map(async g => {
      const [infoData, evData] = await Promise.all([
        fetchJsonSafe(`${active.base}/service-api/main-line-feed/v3/gameInfo?country=${active.fc}&fcountry=${active.fc}&gameId=${g.id}&gr=${active.gr}&lng=tr&ref=${active.ref}`, 3200, xHeaders),
        fetchJsonSafe(`${active.base}/service-api/main-line-feed/v3/gameEvents?cfView=3&countEvents=1400&country=${active.fc}&fcountry=${active.fc}&gameId=${g.id}&gr=${active.gr}&grMode=4&lng=tr&marketType=1&ref=${active.ref}`, 3500, xHeaders)
      ]);
      if (!evData) return;

      const home = String(infoData?.opponent1?.fullName || g.home).trim();
      const away = String(infoData?.opponent2?.fullName || g.away).trim();
      const league = String(infoData?.liga?.name || g.league).trim();
      const startTs = Number(infoData?.startTs || g.startTs);
      if (startTs < nowSec - 7200) return;

      const kickoff = new Date(startTs * 1000).toISOString();
      const hoursLeft = Number(((startTs - nowSec) / 3600).toFixed(1));
      const base = {
        matchId: `xbet-${g.id}`,
        fixtureNorm: `${normName(home)}|${normName(away)}`,
        sport: g.sport,
        league,
        kickoff,
        startsAt: kickoff,
        hoursLeft,
        match: `${home} - ${away}`,
        home,
        away,
        homeTeam: home,
        awayTeam: away
      };

      const sgMeta = {};
      for (const sg of (infoData?.subGamesForMainGame || [])) {
        if (sg?.id) sgMeta[sg.id] = sg;
      }

      if (g.sport === "football") {
        for (const eg of (evData.eventGroups || [])) {
          const gid = eg.groupId;
          const evs = flattenEvents(eg);
          const streakCfg = gid === 2880
            ? ["home", "Ev Sahibi", { 1125: "Evet", 1126: "Hayır" }]
            : gid === 2882
              ? ["away", "Deplasman", { 1127: "Evet", 1128: "Hayır" }]
              : gid === 3493
                ? ["any", "Herhangi Bir Takım", { 4852: "Evet", 4853: "Hayır" }]
                : null;
          if (streakCfg) {
            const [sideKey, sideTr, tMap] = streakCfg;
            for (const ev of evs) {
              let outLbl = tMap[ev.type] || null;
              if (!outLbl) {
                const txt = [ev.name, ev.outcome, ev.title, ev.desc, ev.label, ev.T, ev.C].filter(Boolean).join(" ").trim().toLowerCase();
                if (/hayır|hayir|atmaz|\bno\b|under|olmaz/.test(txt)) outLbl = "Hayır";
                else if (/evet|atar|\byes\b|over|olur/.test(txt)) outLbl = "Evet";
              }
              const rawParam = ev.parameter != null ? ev.parameter : ev.param;
              const nVal = rawParam != null ? Math.round(Number(rawParam)) : NaN;
              if (outLbl && [2, 3, 4, 5].includes(nVal) && ev.cf != null) {
                emit(base, `football.streak.${sideKey}_${nVal}plus`, `${sideTr} Art Arda ${nVal} Gol Atar / Atmaz`, String(nVal), outLbl, ev.cf);
              }
            }
          }
          if (gid === 1) {
            for (const ev of evs) {
              if (ev.type === 1) emit(base, "football.result.full_time_1x2", "Maç Sonucu", null, "1", ev.cf);
              else if (ev.type === 2) emit(base, "football.result.full_time_1x2", "Maç Sonucu", null, "X", ev.cf);
              else if (ev.type === 3) emit(base, "football.result.full_time_1x2", "Maç Sonucu", null, "2", ev.cf);
            }
          } else if (gid === 8) {
            for (const ev of evs) {
              if (ev.type === 4) emit(base, "football.result.cifte_sans", "Çifte Şans", null, "1X", ev.cf);
              else if (ev.type === 5) emit(base, "football.result.cifte_sans", "Çifte Şans", null, "12", ev.cf);
              else if (ev.type === 6) emit(base, "football.result.cifte_sans", "Çifte Şans", null, "X2", ev.cf);
            }
          } else if (gid === 19) {
            for (const ev of evs) {
              if (ev.type === 180 && ev.parameter == null) emit(base, "football.team_goals.karsilikli_gol_var", "Karşılıklı Gol Var", null, "Var", ev.cf);
              else if (ev.type === 181 && ev.parameter == null) emit(base, "football.team_goals.karsilikli_gol_yok", "Karşılıklı Gol Yok", null, "Yok", ev.cf);
              else if (ev.type === 11273 && Number(ev.parameter) === 2) emit(base, "football.team_goals.her_iki_takim_da_1_5_ust_gol_atar", "Her İki Takım da 1.5 Üst Gol Atar / Atmaz", 1.5, "Evet", ev.cf);
              else if (ev.type === 11274 && Number(ev.parameter) === 2) emit(base, "football.team_goals.her_iki_takim_da_1_5_ust_gol_atar", "Her İki Takım da 1.5 Üst Gol Atar / Atmaz", 1.5, "Hayır", ev.cf);
            }
          } else if (gid === 17) {
            for (const ev of evs) {
              if (ev.parameter == null) continue;
              const p = Number(ev.parameter);
              if ([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5.5, 6.5].includes(p)) {
                const isInt = Number.isInteger(p);
                const pSlug = isInt ? String(p) : String(p).replace(".", "_");
                const mid = isInt ? `football.goals.toplam_${pSlug}_gol_alt_ust` : `football.goals.${pSlug}_gol_alt_ust`;
                const lbl = isInt ? `Toplam ${p} Gol Alt / Üst` : `${p} Gol Alt / Üst`;
                if (ev.type === 9) emit(base, mid, lbl, p, "Üst", ev.cf);
                else if (ev.type === 10) emit(base, mid, lbl, p, "Alt", ev.cf);
              }
            }
          } else if (gid === 15 || gid === 62) {
            const isHome = gid === 15;
            const overT = isHome ? 11 : 13;
            const underT = isHome ? 12 : 14;
            const sideSlug = isHome ? "ev_sahibi" : "deplasman";
            const sideLbl = isHome ? "Ev Sahibi" : "Deplasman";
            const oppSlug = isHome ? "deplasman" : "ev_sahibi";
            const oppLbl = isHome ? "Deplasman" : "Ev Sahibi";
            for (const ev of evs) {
              if (ev.parameter == null || (ev.type !== overT && ev.type !== underT)) continue;
              const p = Number(ev.parameter);
              if (![0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5].includes(p)) continue;
              const isInt = Number.isInteger(p);
              const pSlug = isInt ? String(p) : String(p).replace(".", "_");
              const pDisp = String(p);
              const isOver = ev.type === overT;
              emit(base, `football.team_goals.${sideSlug}_${pSlug}_gol_alt_ust`, `${sideLbl} ${pDisp} Gol Alt / Üst`, p, isOver ? "Üst" : "Alt", ev.cf);
              if (p === 0.5) {
                emit(base, `football.team_goals.${sideSlug}_gol_atar`, `${sideLbl} Gol Atar / Atmaz`, 0.5, isOver ? "Atar" : "Atmaz", ev.cf);
                if (!isOver) {
                  emit(base, `football.team_goals.${oppSlug}_gol_yemez`, `${oppLbl} Gol Yemez`, 0.5, "Evet", ev.cf);
                }
              }
            }
          } else if (gid === 2) {
            for (const ev of evs) {
              const p = ev.parameter;
              const paramsList = ev?.eventParams?.params || [];
              const isZero = p === 0 || (p == null && paramsList.includes("(0)"));
              if (isZero) {
                if (ev.type === 7) emit(base, "football.result.beraberlikte_iade", "Beraberlikte İade", 0, "1", ev.cf);
                else if (ev.type === 8) emit(base, "football.result.beraberlikte_iade", "Beraberlikte İade", 0, "2", ev.cf);
              } else if (p != null && [-3.5, -3, -2.5, -2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].includes(Number(p)) && (ev.type === 7 || ev.type === 8)) {
                const np = Number(p);
                emit(base, "football.handicap.mac_handikapi", "Maç Handikapı", np, ev.type === 7 ? `1 (${np})` : `2 (${np})`, ev.cf);
              }
            }
          } else if (gid === 75) {
            for (const ev of evs) {
              if (ev.type === 651) emit(base, "football.goal_time.ilk_golu_ev_sahibi_atar", "İlk Golü Ev Sahibi Atar", null, "Ev Sahibi", ev.cf);
              else if (ev.type === 652) emit(base, "football.goal_time.ilk_golu_deplasman_atar", "İlk Golü Deplasman Atar", null, "Deplasman", ev.cf);
            }
          } else if (gid === 2663 || gid === 2665) {
            const comboMap = gid === 2663
              ? { 196: ["1", "Alt", "1"], 197: ["1", "Üst", "1"], 198: ["1_x", "Alt", "1-X"], 199: ["1_x", "Üst", "1-X"] }
              : { 191: ["2", "Alt", "2"], 192: ["2", "Üst", "2"], 193: ["x_2", "Alt", "X-2"], 194: ["x_2", "Üst", "X-2"] };
            for (const ev of evs) {
              const cfg = comboMap[ev.type];
              if (!cfg || ev.parameter == null) continue;
              const p = Number(ev.parameter);
              if (![0.5, 1.5, 2.5, 3.5, 4.5, 5.5].includes(p)) continue;
              const [sideSlug, ouLbl, sideDisp] = cfg;
              const ouSlug = ouLbl === "Üst" ? "ust" : "alt";
              const pSlug = String(p).replace(".", "_");
              emit(base, `football.result_total_combos.${sideSlug}_ve_${pSlug}_gol_${ouSlug}`, `${sideDisp} ve ${p} Gol ${ouLbl}`, p, `${sideDisp} & ${p} ${ouLbl}`, ev.cf);
            }
          } else if (gid === 11) {
            const htft = { 15: "1/1", 16: "1/X", 17: "1/2", 18: "X/1", 19: "X/X", 20: "X/2", 21: "2/1", 22: "2/X", 23: "2/2" };
            for (const ev of evs) {
              if (htft[ev.type]) emit(base, "football.result.ilk_yari_mac_sonucu", "İlk Yarı / Maç Sonucu", null, htft[ev.type], ev.cf);
            }
          } else if (gid === 14) {
            for (const ev of evs) {
              if (ev.type === 182 || ev.type === 183) emit(base, "football.goals.toplam_gol_tek_cift", "Toplam Gol Tek / Çift", null, ev.type === 182 ? "Çift" : "Tek", ev.cf);
            }
          } else if (gid === 18) {
            const hMap = { 188: "1. Yarı", 189: "Eşit", 190: "2. Yarı" };
            for (const ev of evs) {
              if (hMap[ev.type]) emit(base, "football.halves.en_cok_gol_hangi_yarida", "En Çok Gol Hangi Yarıda", null, hMap[ev.type], ev.cf);
            }
          } else if (gid === 2460) {
            const intervalMap = {
              "1-15": ["football.goal_time.ilk_gol_dakika_araligi_1_15_olur_olmaz", "İlk Gol Dakika Aralığı 1-15 Olur / Olmaz", 15],
              "16-30": ["football.goal_time.dakika_araligi_16_30_gol_olur_olmaz", "16-30 Dakika Aralığı Gol Olur / Olmaz", 30],
              "31-45": ["football.goal_time.dakika_araligi_31_45_gol_olur_olmaz", "31-45 Dakika Aralığı Gol Olur / Olmaz", 45],
              "46-60": ["football.goal_time.dakika_araligi_46_60_gol_olur_olmaz", "46-60 Dakika Aralığı Gol Olur / Olmaz", 60],
              "61-75": ["football.goal_time.dakika_araligi_61_75_gol_olur_olmaz", "61-75 Dakika Aralığı Gol Olur / Olmaz", 75],
              "76-90": ["football.goal_time.dakika_araligi_76_90_gol_olur_olmaz", "76-90 Dakika Aralığı Gol Olur / Olmaz", 90],
              "1-10": ["football.goal_time.ilk_10_dakika_gol_olur_olmaz", "İlk 10 Dakika Gol Olur / Olmaz", 10],
              "1-30": ["football.goal_time.ilk_30_dakika_gol_olur_olmaz", "İlk 30 Dakika Gol Olur / Olmaz", 30]
            };
            for (const ev of evs) {
              const ps = ev?.eventParams?.params || [];
              const key = `${ps[0]}-${ps[1]}`;
              if (intervalMap[key] && (ev.type === 2860 || ev.type === 2861)) {
                const [mid, lbl, lineM] = intervalMap[key];
                emit(base, mid, lbl, lineM, ev.type === 2860 ? "Olur" : "Olmaz", ev.cf, `1xBet derin dakika aralığı marketi (${key} dk).`);
              }
            }
          } else if (gid === 130) {
            for (const ev of evs) {
              if (ev.type === 1781 && Number(ev.parameter) === 1.015) {
                emit(base, "football.goal_time.ilk_gol_dakika_araligi_1_15_olur_olmaz", "İlk Gol Dakika Aralığı 1-15 Olur / Olmaz", 15, "Olur", ev.cf, "1xBet ilk gol 1-15 dakika aralığı.");
              }
            }
          } else if (gid === 887) {
            for (const ev of evs) {
              const ps = ev?.eventParams?.params || [];
              if (ps[0] === "1" && ps[1] === "15" && (ev.type === 2949 || ev.type === 2950)) {
                emit(base, "football.goal_time.ilk_gol_dakika_araligi_1_15_olur_olmaz", "İlk Gol Dakika Aralığı 1-15 Olur / Olmaz", 15, ev.type === 2949 ? "Olur" : "Olmaz", ev.cf);
              }
            }
          } else if (gid === 50) {
            for (const ev of evs) {
              if (ev.type === 518 || ev.type === 519) {
                emit(base, "football.penalties.penalti_olur_olmaz", "Penaltı Olur / Olmaz", null, ev.type === 518 ? "Olur" : "Olmaz", ev.cf);
              }
            }
          } else if (gid === 10103) {
            for (const ev of evs) {
              if (ev.type === 520 || ev.type === 521) {
                emit(base, "football.cards.kirmizi_kart_olur_olmaz", "Kırmızı Kart Olur / Olmaz", null, ev.type === 520 ? "Olur" : "Olmaz", ev.cf);
              }
            }
          } else if (gid === 11581) {
            for (const ev of evs) {
              if (ev.type === 16684) emit(base, "football.result.mac_sonucu_2up", "Maç Sonucu (2UP)", null, "1", ev.cf);
              else if (ev.type === 16685) emit(base, "football.result.mac_sonucu_2up", "Maç Sonucu (2UP)", null, "X", ev.cf);
              else if (ev.type === 16686) emit(base, "football.result.mac_sonucu_2up", "Maç Sonucu (2UP)", null, "2", ev.cf);
            }
          } else if (gid === 852) {
            for (const ev of evs) {
              if (ev.type === 1808 || ev.type === 1809) {
                emit(base, "football.result.takimlardan_biri_gol_yemeden_kazanir", "Takımlardan Biri Gol Yemeden Kazanır", null, ev.type === 1808 ? "Evet" : "Hayır", ev.cf);
              }
            }
          } else if (gid === 2418) {
            for (const ev of evs) {
              if (ev.type === 2803 || ev.type === 2804) {
                emit(base, "football.result.gol_yemeden_kazanacak_takim", "Gol Yemeden Kazanacak Takım", null, ev.type === 2803 ? "Ev Sahibi" : "Deplasman", ev.cf);
              }
            }
          } else if (gid === 2866) {
            for (const ev of evs) {
              if (ev.type === 200 || ev.type === 205) {
                emit(base, "football.result.ev_sahibi_gol_yemeden_kazanir", "Ev Sahibi Gol Yemeden Kazanır", null, ev.type === 200 ? "Evet" : "Hayır", ev.cf);
              }
            }
          } else if (gid === 2867) {
            for (const ev of evs) {
              if (ev.type === 195 || ev.type === 210) {
                emit(base, "football.result.deplasman_gol_yemeden_kazanir", "Deplasman Gol Yemeden Kazanır", null, ev.type === 195 ? "Evet" : "Hayır", ev.cf);
              }
            }
          } else if (gid === 2440) {
            const tgMap = { 2828: "Sadece Ev Sahibi", 2829: "Sadece Deplasman", 2830: "Her İkisi de", 2831: "Gol Yok" };
            for (const ev of evs) {
              if (tgMap[ev.type]) emit(base, "football.team_goals.hangi_takim_gol_atar", "Hangi Takım Gol Atar", null, tgMap[ev.type], ev.cf);
            }
          } else if (gid === 10060) {
            for (const ev of evs) {
              if (ev.type === 4854 || ev.type === 4855) {
                emit(base, "football.penalties.ev_sahibi_one_gecer_ve_kaybetmez", "Ev Sahibi Öne Geçer ve Kaybetmez", null, ev.type === 4854 ? "Evet" : "Hayır", ev.cf);
              }
            }
          } else if (gid === 10061) {
            for (const ev of evs) {
              if (ev.type === 4856 || ev.type === 4857) {
                emit(base, "football.penalties.deplasman_one_gecer_ve_kaybetmez", "Deplasman Öne Geçer ve Kaybetmez", null, ev.type === 4856 ? "Evet" : "Hayır", ev.cf);
              }
            }
          } else if (gid === 43) {
            for (const ev of evs) {
              if (ev.type === 504 || ev.type === 505) {
                emit(base, "football.halves.ev_sahibi_en_az_bir_yariyi_kazanir", "Ev Sahibi En Az Bir Yarıyı Kazanır", null, ev.type === 504 ? "Evet" : "Hayır", ev.cf);
              }
            }
          } else if (gid === 44) {
            for (const ev of evs) {
              if (ev.type === 506 || ev.type === 507) {
                emit(base, "football.halves.deplasman_en_az_bir_yariyi_kazanir", "Deplasman En Az Bir Yarıyı Kazanır", null, ev.type === 506 ? "Evet" : "Hayır", ev.cf);
              }
            }
          } else if (gid === 32) {
            for (const ev of evs) {
              if (ev.type === 478 || ev.type === 479) {
                emit(base, "football.halves.her_iki_yarida_da_gol_olur", "İki Yarıda da Gol Olur", null, ev.type === 478 ? "Evet" : "Hayır", ev.cf);
              }
            }
          } else if (gid === 60) {
            for (const ev of evs) {
              const n = Number(ev.parameter);
              if (![2, 3, 4].includes(n)) continue;
              if (ev.type === 578 || ev.type === 579 || ev.type === 580) {
                const out = ev.type === 578 ? "Ev Sahibi" : ev.type === 579 ? "Deplasman" : "Hiçbiri";
                emit(base, "football.penalties.x_gole_ilk_ulasacak_takim", "X Gole İlk Ulaşacak Takım", n, out, ev.cf);
              }
            }
          } else if (gid === 3011) {
            for (const ev of evs) {
              if (ev.type !== 4002 && ev.type !== 4003) continue;
              const ps = ev?.eventParams?.params || [];
              if (ps.length < 2) continue;
              emit(base, "football.halves.yarilar_toplam_gol_ust", "İY & 2Y Toplam Gol Üst", `${ps[0]}/${ps[1]}`, ev.type === 4002 ? "Evet" : "Hayır", ev.cf);
            }
          } else if (gid === 309 || gid === 9151 || gid === 9152) {
            const sc = gid === 309
              ? { slug: "macta", lbl: "Maçta", overT: 1197, underT: 1198 }
              : gid === 9151
                ? { slug: "ev_sahibi", lbl: "Ev Sahibi", overT: 9436, underT: 9437 }
                : { slug: "deplasman", lbl: "Deplasman", overT: 9438, underT: 9439 };
            for (const ev of evs) {
              if (ev.type !== sc.overT && ev.type !== sc.underT) continue;
              const ps = ev?.eventParams?.params || [];
              if (ps.length < 2) continue;
              const rawLine = Number(ps[0]);
              const rawMin = String(ps[1]).trim();
              if (!["15", "30", "45", "60", "75"].includes(rawMin)) continue;
              if (![0.5, 1, 1.5, 2, 2.5].includes(rawLine)) continue;
              const lDisp = Number.isInteger(rawLine) ? String(rawLine) : String(rawLine);
              const lSlug = lDisp.replace(".", "_");
              emit(base, `football.goal_time.${sc.slug}_${rawMin}_dakikaya_kadar_${lSlug}_gol_alt_ust`, `${sc.lbl} ${rawMin}. Dakikaya Kadar ${lDisp} Gol Alt / Üst`, rawLine, ev.type === sc.overT ? "Üst" : "Alt", ev.cf);
            }
          }
        }

        // Deep Sub-Games: Halves, Corners, Yellow Cards, Red Card, Shots, SOT, Fouls, Offsides, Throw-ins
        const STAT_TID_MAP = {
          95: { slug: "sut", lbl: "Şut" },
          12: { slug: "isabetli_sut", lbl: "İsabetli Şut" },
          14: { slug: "faul", lbl: "Faul" },
          13: { slug: "ofsayt", lbl: "Ofsayt" },
          55: { slug: "tac", lbl: "Taç" }
        };
        for (const sg of (evData.subGamesForMainGame || [])) {
          const meta = sgMeta[sg.id] || {};
          const gt = meta.gameTypeId;
          const per = meta.period;

          if ((per === 1 || per === 2) && !gt) {
            const hSlug = per === 1 ? "ilk_yari" : "ikinci_yari";
            const hLbl = per === 1 ? "İlk Yarı" : "İkinci Yarı";
            for (const eg of (sg.eventGroups || [])) {
              const evs = flattenEvents(eg);
              if (eg.groupId === 1) {
                for (const ev of evs) {
                  if (ev.type === 1 || ev.type === 2 || ev.type === 3) {
                    emit(base, `football.result.${hSlug}_sonucu`, `${hLbl} Sonucu`, null, ev.type === 1 ? "1" : ev.type === 2 ? "X" : "2", ev.cf);
                  }
                }
              } else if (eg.groupId === 2) {
                for (const ev of evs) {
                  const p = ev.parameter;
                  if ((ev.type === 7 || ev.type === 8) && [-1.5, -0.5, 0.5, 1.5].includes(p)) {
                    const out = ev.type === 7 ? `1 (${p})` : `2 (${p})`;
                    emit(base, `football.handicap.${hSlug}_handikap`, `${hLbl} Handikap`, p, out, ev.cf);
                    const absP = String(Math.abs(p)).replace(".", "_");
                    const sideSlug = ev.type === 7 ? "ev_sahibi" : "deplasman";
                    const sideLbl = ev.type === 7 ? "Ev Sahibi" : "Deplasman";
                    emit(base, `football.halves.${hSlug}_${sideSlug}_handikap_${absP}`, `${hLbl} ${sideLbl} Handikap ${Math.abs(p)}`, p, out, ev.cf);
                  }
                }
              } else if (eg.groupId === 8) {
                for (const ev of evs) {
                  if (ev.type === 4 || ev.type === 5 || ev.type === 6) {
                    emit(base, `football.halves.${hSlug}_cifte_sans`, `${hLbl} Çifte Şans`, null, ev.type === 4 ? "1X" : ev.type === 5 ? "12" : "X2", ev.cf);
                  }
                }
              } else if (eg.groupId === 17) {
                for (const ev of evs) {
                  if (ev.parameter == null || (ev.type !== 9 && ev.type !== 10)) continue;
                  const p = Number(ev.parameter);
                  if (![0.5, 1, 1.5, 2, 2.5].includes(p)) continue;
                  const pSlug = Number.isInteger(p) ? String(p) : String(p).replace(".", "_");
                  emit(base, `football.halves.${hSlug}_${pSlug}_gol_alt_ust`, `${hLbl} ${p} Gol Alt / Üst`, p, ev.type === 9 ? "Üst" : "Alt", ev.cf);
                }
              } else if (eg.groupId === 15 || eg.groupId === 62) {
                const isH = eg.groupId === 15;
                const oT = isH ? 11 : 13, uT = isH ? 12 : 14;
                const sSlug = isH ? "ev_sahibi" : "deplasman";
                const sLbl = isH ? "Ev Sahibi" : "Deplasman";
                for (const ev of evs) {
                  if (ev.parameter == null || (ev.type !== oT && ev.type !== uT)) continue;
                  const p = Number(ev.parameter);
                  if (![0.5, 1, 1.5, 2, 2.5].includes(p)) continue;
                  const pSlug = Number.isInteger(p) ? String(p) : String(p).replace(".", "_");
                  const isOver = ev.type === oT;
                  emit(base, `football.halves.${hSlug}_${sSlug}_${pSlug}_gol_alt_ust`, `${hLbl} ${sLbl} ${p} Gol Alt / Üst`, p, isOver ? "Üst" : "Alt", ev.cf);
                  if (p === 0.5) {
                    emit(base, `football.team_goals.${sSlug}_${hSlug}_gol_atar`, `${sLbl} ${hLbl} Gol Atar`, 0.5, isOver ? "Atar" : "Atmaz", ev.cf);
                  }
                }
              } else if (eg.groupId === 19) {
                for (const ev of evs) {
                  if (ev.parameter == null && ev.type === 180) emit(base, `football.halves.${hSlug}_karsilikli_gol_var`, `${hLbl} Karşılıklı Gol Var`, null, "Var", ev.cf);
                  else if (ev.parameter == null && ev.type === 181) emit(base, `football.halves.${hSlug}_karsilikli_gol_yok`, `${hLbl} Karşılıklı Gol Yok`, null, "Yok", ev.cf);
                }
              }
            }
          } else if (gt === 2 && !per) {
            // Corners + Corner Handicap + First 5 / 15 Mins Corner + Race to 5 Corners
            for (const eg of (sg.eventGroups || [])) {
              const evs = flattenEvents(eg);
              if (eg.groupId === 17) {
                for (const ev of evs) {
                  const p = ev.parameter;
                  if ([6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5].includes(p) && (ev.type === 9 || ev.type === 10)) {
                    const out = ev.type === 9 ? "Üst" : "Alt";
                    emit(base, `football.corner.total_${String(p).replace(".", "_")}_ou`, `${p} Korner Alt / Üst`, p, out, ev.cf, "1xBet Korner alt marketi.");
                    if (ev.isCenter) emit(base, "football.corners.toplam_korner_alt_ust", "Toplam Korner Alt / Üst", p, out, ev.cf);
                  }
                }
              } else if (eg.groupId === 2) {
                for (const ev of evs) {
                  const p = ev.parameter;
                  if (p != null && (ev.type === 7 || ev.type === 8) && (ev.isCenter || Math.abs(Number(p)) <= 4.5)) {
                    emit(base, "football.corners.korner_handikap", "Korner Handikap", p, ev.type === 7 ? `1 (${p})` : `2 (${p})`, ev.cf);
                  }
                }
              } else if (eg.groupId === 15 || eg.groupId === 62) {
                const isH = eg.groupId === 15;
                const oT = isH ? 11 : 13, uT = isH ? 12 : 14;
                for (const ev of evs) {
                  if (ev.isCenter && ev.parameter != null && (ev.type === oT || ev.type === uT)) {
                    emit(base, isH ? "football.corners.ev_sahibi_korner_alt_ust" : "football.corners.deplasman_korner_alt_ust", isH ? "Ev Sahibi Korner Alt / Üst" : "Deplasman Korner Alt / Üst", ev.parameter, ev.type === oT ? "Üst" : "Alt", ev.cf);
                  }
                }
              } else if (eg.groupId === 309) {
                for (const ev of evs) {
                  const ps = ev?.eventParams?.params || [];
                  if (ps[0] === "0.5" && (ps[1] === "5" || ps[1] === "10") && (ev.type === 1197 || ev.type === 1198)) {
                    const m = ps[1];
                    emit(base, `football.corners.ilk_${m}_dakika_korner_olur_olmaz`, `İlk ${m} Dakika Korner Olur / Olmaz`, 0.5, ev.type === 1197 ? "Olur" : "Olmaz", ev.cf, `1xBet İlk ${m} Dakika Korner alt marketi.`);
                  }
                }
              } else if (eg.groupId === 2460) {
                for (const ev of evs) {
                  const ps = ev?.eventParams?.params || [];
                  if (ps[0] === "1" && ps[1] === "15" && (ev.type === 2860 || ev.type === 2861)) {
                    emit(base, "football.corners.ilk_15_dakika_korner_olur_olmaz", "İlk 15 Dakika Korner Olur / Olmaz", 15, ev.type === 2860 ? "Olur" : "Olmaz", ev.cf);
                  } else if (ps[0] === "1" && ps[1] === "10" && (ev.type === 2860 || ev.type === 2861)) {
                    emit(base, "football.corners.ilk_10_dakika_korner_olur_olmaz", "İlk 10 Dakika Korner Olur / Olmaz", 10, ev.type === 2860 ? "Olur" : "Olmaz", ev.cf);
                  }
                }
              } else if (eg.groupId === 60) {
                for (const ev of evs) {
                  const n = Number(ev.parameter);
                  if ([3, 5, 7].includes(n) && (ev.type === 2172 || ev.type === 2173)) {
                    emit(base, `football.corners.ilk_${n}_kornere_ulasan_takim`, `İlk ${n} Kornere Ulaşan Takım`, n, ev.type === 2172 ? "Ev Sahibi" : "Deplasman", ev.cf);
                  }
                }
              } else if (eg.groupId === 1) {
                for (const ev of evs) {
                  if (ev.type === 1 || ev.type === 2 || ev.type === 3) {
                    emit(base, "football.corners.korner_mac_sonucu", "Korner Maç Sonucu", null, ev.type === 1 ? "1" : ev.type === 2 ? "X" : "2", ev.cf);
                  }
                }
              } else if (eg.groupId === 9399) {
                for (const ev of evs) {
                  if (ev.type !== 10175 && ev.type !== 10176) continue;
                  const ps = ev?.eventParams?.params || [];
                  if (ps.length < 2) continue;
                  emit(base, "football.corners.dakikaya_kadar_korner", "Dakikaya Kadar Korner", `${ps[0]}. Korner / ${ps[1]}. dk`, ev.type === 10175 ? "Evet" : "Hayır", ev.cf);
                }
              }
            }
          } else if (gt === 2 && (per === 1 || per === 2)) {
            const hcSlug = per === 1 ? "ilk_yari" : "ikinci_yari";
            const hcLbl = per === 1 ? "İlk Yarı" : "İkinci Yarı";
            for (const eg of (sg.eventGroups || [])) {
              const evs = flattenEvents(eg);
              if (eg.groupId === 17) {
                for (const ev of evs) {
                  const p = ev.parameter != null ? Number(ev.parameter) : null;
                  const out = ev.type === 9 ? "Üst" : ev.type === 10 ? "Alt" : "";
                  if (!out || p == null) continue;
                  if (ev.isCenter || p === 4.5) {
                    emit(base, `football.corners.${hcSlug}_korner_alt_ust`, `${hcLbl} Korner Alt / Üst`, p, out, ev.cf);
                  }
                  if ([2.5, 3.5, 4.5, 5.5].includes(p)) {
                    const pSlug = String(p).replace(".", "_");
                    emit(base, `football.corners.${hcSlug}_${pSlug}_korner_alt_ust`, `${hcLbl} ${p} Korner Alt / Üst`, p, out, ev.cf);
                  }
                }
              } else if (eg.groupId === 1) {
                for (const ev of evs) {
                  if (ev.type === 1 || ev.type === 2 || ev.type === 3) {
                    emit(base, `football.corners.${hcSlug}_en_cok_korner`, `${hcLbl} En Çok Korner`, null, ev.type === 1 ? "Ev Sahibi" : ev.type === 2 ? "Eşit" : "Deplasman", ev.cf);
                  }
                }
              } else if (eg.groupId === 15 || eg.groupId === 62) {
                const isH = eg.groupId === 15;
                const oT = isH ? 11 : 13, uT = isH ? 12 : 14;
                const sSlug = isH ? "ev_sahibi" : "deplasman";
                const sLbl = isH ? "Ev Sahibi" : "Deplasman";
                for (const ev of evs) {
                  if (ev.parameter == null || (ev.type !== oT && ev.type !== uT)) continue;
                  const p = Number(ev.parameter);
                  if (![0.5, 1, 1.5, 2, 2.5].includes(p)) continue;
                  const pDisp = Number.isInteger(p) ? String(p) : String(p);
                  const pSlug = pDisp.replace(".", "_");
                  emit(base, `football.corners.${sSlug}_${hcSlug}_korner_${pSlug}_alt_ust`, `${sLbl} ${hcLbl} Korner ${pDisp} Alt / Üst`, p, ev.type === oT ? "Üst" : "Alt", ev.cf);
                }
              }
            }
          } else if (gt === 8 && (per === 1 || per === 2)) {
            const hcSlug = per === 1 ? "ilk_yari" : "ikinci_yari";
            const hcLbl = per === 1 ? "İlk Yarı" : "İkinci Yarı";
            for (const eg of (sg.eventGroups || [])) {
              if (eg.groupId !== 17) continue;
              for (const ev of flattenEvents(eg)) {
                const p = ev.parameter != null ? Number(ev.parameter) : null;
                const out = ev.type === 9 ? "Üst" : ev.type === 10 ? "Alt" : "";
                if (!out || p == null) continue;
                if (ev.isCenter || p === 1.5 || p === 2.5) {
                  emit(base, `football.cards.${hcSlug}_kart_alt_ust`, `${hcLbl} Kart Alt / Üst`, p, out, ev.cf);
                }
                if (p === 0.5) {
                  emit(base, `football.cards.${hcSlug}_kart_olur`, `${hcLbl} Kart Olur`, 0.5, ev.type === 9 ? "Olur" : "Olmaz", ev.cf);
                }
              }
            }
          } else if (gt === 8 && !per) {
            // Yellow Cards + First 15 Mins Card
            for (const eg of (sg.eventGroups || [])) {
              const evs = flattenEvents(eg);
              if (eg.groupId === 17) {
                for (const ev of evs) {
                  const p = ev.parameter;
                  if ([2.5, 3.5, 4.5, 5.5].includes(p) && (ev.type === 9 || ev.type === 10)) {
                    const out = ev.type === 9 ? "Üst" : "Alt";
                    emit(base, `football.cards.${String(p).replace(".", "_")}_kart_alt_ust`, `${p} Kart Alt / Üst`, p, out, ev.cf, "1xBet Kart alt marketi.");
                    if (ev.isCenter) emit(base, "football.cards.toplam_kart_alt_ust", "Toplam Kart Alt / Üst", p, out, ev.cf);
                  }
                }
              } else if (eg.groupId === 2460) {
                for (const ev of evs) {
                  const ps = ev?.eventParams?.params || [];
                  if (ps[0] === "1" && ps[1] === "15" && (ev.type === 2860 || ev.type === 2861)) {
                    emit(base, "football.cards.ilk_15_dakika_kart_olur", "İlk 15 Dakika Kart Olur", 15, ev.type === 2860 ? "Olur" : "Olmaz", ev.cf);
                  }
                }
              } else if (eg.groupId === 1) {
                for (const ev of evs) {
                  if (ev.type === 1) {
                    emit(base, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", null, "Ev Sahibi", ev.cf);
                    emit(base, "football.cards.ev_sahibi_daha_fazla_kart_gorur", "Ev Sahibi Daha Fazla Kart Görür", null, "Evet", ev.cf);
                  } else if (ev.type === 2) {
                    emit(base, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", null, "Eşit", ev.cf);
                  } else if (ev.type === 3) {
                    emit(base, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", null, "Deplasman", ev.cf);
                    emit(base, "football.cards.deplasman_daha_fazla_kart_gorur", "Deplasman Daha Fazla Kart Görür", null, "Evet", ev.cf);
                  }
                }
              } else if (eg.groupId === 2) {
                for (const ev of evs) {
                  if (ev.parameter != null && (ev.type === 7 || ev.type === 8)) {
                    emit(base, "football.cards.kart_handikap", "Kart Handikap", ev.parameter, ev.type === 7 ? `1 (${ev.parameter})` : `2 (${ev.parameter})`, ev.cf);
                  }
                }
              } else if (eg.groupId === 15 || eg.groupId === 62) {
                const isH = eg.groupId === 15;
                const oT = isH ? 11 : 13, uT = isH ? 12 : 14;
                for (const ev of evs) {
                  if (ev.isCenter && (ev.type === oT || ev.type === uT)) {
                    emit(base, isH ? "football.cards.ev_sahibi_kart_alt_ust" : "football.cards.deplasman_kart_alt_ust", isH ? "Ev Sahibi Kart Alt / Üst" : "Deplasman Kart Alt / Üst", ev.parameter, ev.type === oT ? "Üst" : "Alt", ev.cf);
                  }
                }
              }
            }
          } else if (gt === 10) {
            // Red Card
            for (const eg of (sg.eventGroups || [])) {
              if (eg.groupId === 9886) {
                for (const ev of flattenEvents(eg)) {
                  if ((ev.type === 11990 || ev.type === 11991) && ev.parameter == null) {
                    emit(base, "football.cards.her_iki_takim_da_kart_gorur", "Her İki Takım da Kart Görür", null, ev.type === 11990 ? "Evet" : "Hayır", ev.cf);
                  }
                }
              } else if (eg.groupId === 1) {
                for (const ev of flattenEvents(eg)) {
                  if (ev.type === 1) {
                    emit(base, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", null, "Ev Sahibi", ev.cf);
                    emit(base, "football.cards.ev_sahibi_daha_fazla_kart_gorur", "Ev Sahibi Daha Fazla Kart Görür", null, "Evet", ev.cf);
                  } else if (ev.type === 2) {
                    emit(base, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", null, "Eşit", ev.cf);
                  } else if (ev.type === 3) {
                    emit(base, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", null, "Deplasman", ev.cf);
                    emit(base, "football.cards.deplasman_daha_fazla_kart_gorur", "Deplasman Daha Fazla Kart Görür", null, "Evet", ev.cf);
                  }
                }
              }
            }
          } else if (gt === 43 || String(meta.name || meta.gameName || "").includes("Hızlı")) {
            for (const eg of (sg.eventGroups || [])) {
              if (eg.groupId === 11527) {
                for (const ev of flattenEvents(eg)) {
                  if (ev.type === 16537 || ev.type === 16538) {
                    emit(base, "football.corners.ilk_5_dakika_korner_olur_olmaz", "İlk 5 Dakika Korner Olur / Olmaz", 5, ev.type === 16537 ? "Olur" : "Olmaz", ev.cf, "1xBet İlk 5 Dakika Hızlı Etkinlik.");
                  }
                }
              }
            }
          } else if (STAT_TID_MAP[gt] && (per == null || per === 1 || per === 2)) {
            // Live Deep Stats: Shots, Shots on Target, Fouls, Offsides, Throw-ins (Full Time + 1H + 2H)
            const st = STAT_TID_MAP[gt];
            const pPrefix = per === 1 ? "ilk_yari_" : per === 2 ? "ikinci_yari_" : "";
            const pLbl = per === 1 ? "İlk Yarı " : per === 2 ? "İkinci Yarı " : "";
            for (const eg of (sg.eventGroups || [])) {
              const gId = eg.groupId;
              if (gId !== 17 && gId !== 15 && gId !== 62) continue;
              const evs = flattenEvents(eg);
              const cfg = gId === 17
                ? { overT: 9, underT: 10, slug: "toplam", lbl: "Toplam" }
                : gId === 15
                  ? { overT: 11, underT: 12, slug: "ev_sahibi", lbl: "Ev Sahibi" }
                  : { overT: 13, underT: 14, slug: "deplasman", lbl: "Deplasman" };
              let centers = evs.filter(e => e.isCenter && e.parameter != null && (e.type === cfg.overT || e.type === cfg.underT));
              if (!centers.length) {
                const valid = evs.filter(e => e.parameter != null && (e.type === cfg.overT || e.type === cfg.underT) && Number(e.cf) >= 1.35 && Number(e.cf) <= 2.65);
                if (valid.length) {
                  let bestP = valid[0].parameter;
                  let bestDiff = Math.abs(Number(valid[0].cf) - 1.85);
                  for (const v of valid) {
                    const diff = Math.abs(Number(v.cf) - 1.85);
                    if (diff < bestDiff) { bestDiff = diff; bestP = v.parameter; }
                  }
                  centers = valid.filter(e => e.parameter === bestP);
                }
              }
              const mid = `football.stats.${pPrefix}${cfg.slug}_${st.slug}_alt_ust`;
              const lbl = `${pLbl}${cfg.lbl} ${st.lbl} Alt / Üst`;
              for (const ev of centers) {
                const out = ev.type === cfg.overT ? "Üst" : "Alt";
                emit(base, mid, lbl, ev.parameter, out, ev.cf);
                if (gt === 14 && per === 1 && gId === 15) {
                  emit(base, "football.stats.first_half_team1_fouls_ou", "İlk Yarı Ev Sahibi Faul Alt / Üst", ev.parameter, out, ev.cf);
                }
              }
            }
          }
        }
      } else {
        // Basketball Main + Handicap + OT + Race + Specials + Quarter Wins + All Quarters + Halves + Team Stats
        for (const eg of (evData.eventGroups || [])) {
          const evs = flattenEvents(eg);
          if (eg.groupId === 101) {
            for (const ev of evs) {
              if (ev.type === 401) emit(base, "basket.match_winner", "Maç Sonucu", null, "1", ev.cf);
              else if (ev.type === 402) emit(base, "basket.match_winner", "Maç Sonucu", null, "2", ev.cf);
            }
          } else if (eg.groupId === 1) {
            for (const ev of evs) {
              if (ev.type === 1) emit(base, "basket.main.normal_sure_sonucu", "Normal Süre Sonucu", null, "1", ev.cf);
              else if (ev.type === 2) emit(base, "basket.main.normal_sure_sonucu", "Normal Süre Sonucu", null, "X", ev.cf);
              else if (ev.type === 3) emit(base, "basket.main.normal_sure_sonucu", "Normal Süre Sonucu", null, "2", ev.cf);
            }
          } else if (eg.groupId === 2) {
            for (const ev of evs) {
              if ((ev.isCenter || Math.abs(Number(ev.parameter || 0)) <= 18) && (ev.type === 7 || ev.type === 8)) {
                const isHome = ev.type === 7;
                emit(base, "basket.main.mac_handikapi", "Maç Handikapı", ev.parameter, isHome ? "1" : "2", ev.cf);
                emit(base, isHome ? "basket.team_handicap.takim_1_handikap" : "basket.team_handicap.takim_2_handikap", isHome ? "Takım 1 Handikap" : "Takım 2 Handikap", ev.parameter, isHome ? "1" : "2", ev.cf);
              }
            }
          } else if (eg.groupId === 17) {
            for (const ev of evs) {
              if (ev.isCenter && (ev.type === 9 || ev.type === 10)) {
                emit(base, "basket.total_points_ou", "Toplam Sayı Alt / Üst", ev.parameter, ev.type === 9 ? "Üst" : "Alt", ev.cf);
              }
            }
          } else if (eg.groupId === 15) {
            for (const ev of evs) {
              if (ev.isCenter && (ev.type === 11 || ev.type === 12)) {
                emit(base, "basket.team1_points_ou", "Takım 1 Toplam Sayı Alt / Üst", ev.parameter, ev.type === 11 ? "Üst" : "Alt", ev.cf);
              }
            }
          } else if (eg.groupId === 62) {
            for (const ev of evs) {
              if (ev.isCenter && (ev.type === 13 || ev.type === 14)) {
                emit(base, "basket.team2_points_ou", "Takım 2 Toplam Sayı Alt / Üst", ev.parameter, ev.type === 13 ? "Üst" : "Alt", ev.cf);
              }
            }
          } else if (eg.groupId === 60) {
            const raceTargets = new Set([5, 10, 15, 20, 25, 30, 40, 50, 75, 100]);
            for (const ev of evs) {
              const p = Number(ev.parameter);
              const isHome = ev.type === 2172 || ev.type === 1868;
              const isAway = ev.type === 2173 || ev.type === 1869;
              if (raceTargets.has(p) && (isHome || isAway)) {
                const out = isHome ? "Ev Sahibi" : "Deplasman";
                emit(base, `basket.race.ilk_${p}_sayiya_ulasan_takim`, `İlk ${p} Sayıya Ulaşan Takım`, p, out, ev.cf);
                emit(base, "basket.race.ilk_x_sayiya_ulasan_takim", "İlk X Sayıya Ulaşan Takım", p, out, ev.cf);
              }
            }
          } else if (eg.groupId === 2663 || eg.groupId === 2665) {
            for (const ev of evs) {
              const isT1 = eg.groupId === 2665;
              const isOver = ev.type === 191 || ev.type === 196;
              const isUnder = ev.type === 192 || ev.type === 197;
              if (isOver || isUnder) {
                const out = `${isT1 ? "1" : "2"} & ${isOver ? "Üst" : "Alt"}`;
                emit(base, "basket.main.kazanan_ve_toplam_sayi", "Kazanan ve Toplam Sayı", ev.parameter, out, ev.cf);
                emit(base, "basket.main.mac_sonucu_ve_alt_ust", "Maç Sonucu ve ____ Alt / Üst", ev.parameter, out, ev.cf);
                emit(base, isT1 ? "basket.main.takim_1_kazanir_ve_sayi_atar" : "basket.main.takim_2_kazanir_ve_sayi_atar", isT1 ? "Takım 1 Kazanır ve ____ Sayı Atar" : "Takım 2 Kazanır ve ____ Sayı Atar", ev.parameter, isOver ? "Üst" : "Alt", ev.cf);
              }
            }
          } else if (eg.groupId === 3021 || eg.groupId === 3023) {
            for (const ev of evs) {
              const isYes = ev.type === 4019 || ev.type === 4021;
              const isNo = ev.type === 4020 || ev.type === 4022;
              if (isYes || isNo) {
                const out = isYes ? "Evet" : "Hayır";
                emit(base, "basket.team_points.her_iki_takim_da_alt_ust", "Her İki Takım da ____ Alt / Üst", ev.parameter, out, ev.cf);
                emit(base, "basket.main.her_iki_takim_da_alt_ust_sayi_atar_uz_dahil", "Her İki Takım da ____ Alt / Üst Sayı Atar (Uz. dahil)", ev.parameter, out, ev.cf);
              }
            }
          } else if (eg.groupId === 934) {
            for (const ev of evs) {
              if (ev.type === 1939) emit(base, "basket.main.en_cok_sayi_olan_yari", "En Çok Sayı Olan Yarı", null, "1. Yarı", ev.cf);
              else if (ev.type === 1940) emit(base, "basket.main.en_cok_sayi_olan_yari", "En Çok Sayı Olan Yarı", null, "Eşit", ev.cf);
              else if (ev.type === 1941) emit(base, "basket.main.en_cok_sayi_olan_yari", "En Çok Sayı Olan Yarı", null, "2. Yarı", ev.cf);
            }
          } else if (eg.groupId === 2244) {
            for (const ev of evs) {
              if (ev.type === 2454) emit(base, "basket.specials.ilk_yariyi_kazanan_maci_kazanir", "İlk Yarıyı Kazanan Maçı Kazanır", null, "1/1", ev.cf);
              else if (ev.type === 2459) emit(base, "basket.specials.ilk_yariyi_kazanan_maci_kazanir", "İlk Yarıyı Kazanan Maçı Kazanır", null, "2/2", ev.cf);
            }
          } else if (eg.groupId === 234 || eg.groupId === 236 || eg.groupId === 238) {
            const qMap = {
              234: ["takim_1_en_az_1_ceyrek_kazanir", "Takım 1 En Az 1 Çeyrek Kazanır", "takim_2_en_az_1_ceyrek_kazanir", "Takım 2 En Az 1 Çeyrek Kazanır"],
              236: ["takim_1_en_az_2_ceyrek_kazanir", "Takım 1 En Az 2 Çeyrek Kazanır", "takim_2_en_az_2_ceyrek_kazanir", "Takım 2 En Az 2 Çeyrek Kazanır"],
              238: ["takim_1_tum_ceyrekleri_kazanir", "Takım 1 Tüm Çeyrekleri Kazanır", "takim_2_tum_ceyrekleri_kazanir", "Takım 2 Tüm Çeyrekleri Kazanır"]
            }[eg.groupId];
            for (const ev of evs) {
              const t1Yes = ev.type === 1058 || ev.type === 1062 || ev.type === 1066;
              const t1No = ev.type === 1059 || ev.type === 1063 || ev.type === 1067;
              const t2Yes = ev.type === 1060 || ev.type === 1064 || ev.type === 1068;
              const t2No = ev.type === 1061 || ev.type === 1065 || ev.type === 1069;
              if (t1Yes || t1No) emit(base, `basket.quarter_wins.${qMap[0]}`, qMap[1], null, t1Yes ? "Evet" : "Hayır", ev.cf);
              else if (t2Yes || t2No) emit(base, `basket.quarter_wins.${qMap[2]}`, qMap[3], null, t2Yes ? "Evet" : "Hayır", ev.cf);
            }
          } else if (eg.groupId === 1144) {
            for (const ev of evs) {
              if (ev.type === 2314 || ev.type === 2315 || ev.type === 2316 || ev.type === 2317) {
                const isHome = ev.type === 2314 || ev.type === 2316;
                emit(base, "basket.specials.galibiyet_farki", "Galibiyet Farkı", ev.parameter, `${isHome ? "1" : "2"} (${ev.parameter})`, ev.cf);
              }
            }
          } else if (eg.groupId === 7733 || eg.groupId === 7735) {
            for (const ev of evs) {
              const isT1 = eg.groupId === 7733;
              const isOver = ev.type === 6644 || ev.type === 6646;
              const isUnder = ev.type === 6645 || ev.type === 6647;
              if (isOver || isUnder) {
                emit(base, "basket.main.handikap_ve_toplam_sayi", "Handikap ve Toplam Sayı", ev.parameter, `${isT1 ? "1" : "2"} & ${isOver ? "Üst" : "Alt"}`, ev.cf);
              }
            }
          } else if (eg.groupId === 230 || eg.groupId === 232) {
            const isHigh = eg.groupId === 232;
            const mId = isHigh ? "basket.quarters.en_cok_sayi_olan_ceyrek" : "basket.quarters.en_az_sayi_olan_ceyrek";
            const mLbl = isHigh ? "En Çok Sayı Olan Çeyrek" : "En Az Sayı Olan Çeyrek";
            for (const ev of evs) {
              emit(base, mId, mLbl, null, String(ev.type), ev.cf);
            }
          } else if (eg.groupId === 14 || eg.groupId === 90 || eg.groupId === 91 || eg.groupId === 92) {
            const oeMap = {
              14: ["basket.specials.toplam_sayi_tek_cift", "Toplam Sayı Tek / Çift", 182, 183],
              90: ["basket.specials.toplam_sayi_tek_cift_uz_dahil", "Toplam Sayı Tek / Çift (Uz. Dahil)", 759, 761],
              91: ["basket.team_points.takim_1_sayi_tek_cift", "Takım 1 Sayı Tek / Çift", 755, 757],
              92: ["basket.team_points.takim_2_sayi_tek_cift", "Takım 2 Sayı Tek / Çift", 766, 767]
            }[eg.groupId];
            for (const ev of evs) {
              if (ev.type === oeMap[2]) emit(base, oeMap[0], oeMap[1], null, "Çift", ev.cf);
              else if (ev.type === oeMap[3]) emit(base, oeMap[0], oeMap[1], null, "Tek", ev.cf);
            }
          } else if (eg.groupId === 27) {
            for (const ev of evs) {
              if (ev.parameter != null && (ev.type === 424 || ev.type === 425 || ev.type === 426)) {
                const out = ev.type === 424 ? "Ev Sahibi" : ev.type === 425 ? "Deplasman" : "Hiçbiri";
                emit(base, "basket.specials.farkla_one_gecen_takim", "Farkla Öne Geçen Takım", ev.parameter, out, ev.cf);
              }
            }
          } else if (eg.groupId === 19 || eg.groupId === 45) {
            for (const ev of evs) {
              if (ev.type === 180 || ev.type === 181 || ev.type === 478 || ev.type === 479) {
                const isYes = ev.type === 180 || ev.type === 478;
                emit(base, "basket.main.uzatma_olur_olmaz", "Uzatma Olur / Olmaz", null, isYes ? "Evet" : "Hayır", ev.cf);
                if (isYes) emit(base, "basket.main.mac_uzatmaya_gider", "Maç Uzatmaya Gider", null, "Evet", ev.cf);
                else emit(base, "basket.main.mac_uzatmaya_gitmez", "Maç Uzatmaya Gitmez", null, "Hayır", ev.cf);
              }
            }
          }
        }
        const qNames = { 1: ["ilk", "İlk"], 2: ["ikinci", "İkinci"], 3: ["ucuncu", "Üçüncü"], 4: ["dorduncu", "Dördüncü"] };
        const statSubMatchers = [
          { re: /üç\s*sayılık|uc\s*sayilik|üçlük|ucluk|3-?point/i, s1: "takim_1_ucluk_alt_ust", l1: "Takım 1 Üçlük Alt / Üst", s2: "takim_2_ucluk_alt_ust", l2: "Takım 2 Üçlük Alt / Üst", extra1: "takim_1_ucluk_isabet_alt_ust", extraL1: "Takım 1 Üçlük İsabet Alt / Üst", extra2: "takim_2_ucluk_isabet_alt_ust", extraL2: "Takım 2 Üçlük İsabet Alt / Üst" },
          { re: /serbest\s*atış|serbest\s*atis|free\s*throw/i, s1: "takim_1_serbest_atis_alt_ust", l1: "Takım 1 Serbest Atış Alt / Üst", s2: "takim_2_serbest_atis_alt_ust", l2: "Takım 2 Serbest Atış Alt / Üst" },
          { re: /iki\s*sayılık|iki\s*sayilik|2-?point/i, s1: "takim_1_iki_sayilik_alt_ust", l1: "Takım 1 İki Sayılık Alt / Üst", s2: "takim_2_iki_sayilik_alt_ust", l2: "Takım 2 İki Sayılık Alt / Üst" },
          { re: /ribaund|rebound/i, s1: "takim_1_ribaund_alt_ust", l1: "Takım 1 Ribaund Alt / Üst", s2: "takim_2_ribaund_alt_ust", l2: "Takım 2 Ribaund Alt / Üst" },
          { re: /faul|foul/i, s1: "takim_1_faul_alt_ust", l1: "Takım 1 Faul Alt / Üst", s2: "takim_2_faul_alt_ust", l2: "Takım 2 Faul Alt / Üst" },
          { re: /asist|assist/i, s1: "takim_1_asist_alt_ust", l1: "Takım 1 Asist Alt / Üst", s2: "takim_2_asist_alt_ust", l2: "Takım 2 Asist Alt / Üst" },
          { re: /top\s*kayb|turnover/i, s1: "takim_1_top_kaybi_alt_ust", l1: "Takım 1 Top Kaybı Alt / Üst", s2: "takim_2_top_kaybi_alt_ust", l2: "Takım 2 Top Kaybı Alt / Üst" },
          { re: /blok|block/i, s1: "takim_1_blok_alt_ust", l1: "Takım 1 Blok Alt / Üst", s2: "takim_2_blok_alt_ust", l2: "Takım 2 Blok Alt / Üst" },
          { re: /top\s*çalma|top\s*calma|steal/i, s1: "takim_1_top_calma_alt_ust", l1: "Takım 1 Top Çalma Alt / Üst", s2: "takim_2_top_calma_alt_ust", l2: "Takım 2 Top Çalma Alt / Üst" }
        ];
        for (const sg of (evData.subGamesForMainGame || [])) {
          const meta = sgMeta[sg.id] || {};
          const sgTitle = String(meta.name || meta.gameName || meta.typeName || meta.title || meta.periodName || "").trim();
          const statCfg = statSubMatchers.find(m => m.re.test(sgTitle));
          if (statCfg) {
            for (const eg of (sg.eventGroups || [])) {
              const evs = flattenEvents(eg);
              if (eg.groupId === 15) {
                for (const ev of evs) {
                  if ((ev.isCenter || evs.length <= 4) && (ev.type === 11 || ev.type === 12)) {
                    const out = ev.type === 11 ? "Üst" : "Alt";
                    emit(base, `basket.team_stats.${statCfg.s1}`, statCfg.l1, ev.parameter, out, ev.cf);
                    if (statCfg.extra1) emit(base, `basket.team_stats.${statCfg.extra1}`, statCfg.extraL1, ev.parameter, out, ev.cf);
                  }
                }
              } else if (eg.groupId === 62) {
                for (const ev of evs) {
                  if ((ev.isCenter || evs.length <= 4) && (ev.type === 13 || ev.type === 14)) {
                    const out = ev.type === 13 ? "Üst" : "Alt";
                    emit(base, `basket.team_stats.${statCfg.s2}`, statCfg.l2, ev.parameter, out, ev.cf);
                    if (statCfg.extra2) emit(base, `basket.team_stats.${statCfg.extra2}`, statCfg.extraL2, ev.parameter, out, ev.cf);
                  }
                }
              }
            }
            continue;
          }
          if (meta.gameTypeId) continue;
          const per = Number(meta.period || 0);
          const pName = sgTitle.toLowerCase();
          const isHalf1 = /1\.?\s*yar[ıi]|ilk\s*yar[ıi]|1st\s*half/i.test(pName) || per === 11;
          const isHalf2 = /2\.?\s*yar[ıi]|ikinci\s*yar[ıi]|2nd\s*half/i.test(pName) || per === 12;
          if (isHalf1 || isHalf2) {
            const hKey = isHalf1 ? "ilk_yari" : "ikinci_yari";
            const hLbl = isHalf1 ? "İlk Yarı" : "İkinci Yarı";
            for (const eg of (sg.eventGroups || [])) {
              const evs = flattenEvents(eg);
              if (eg.groupId === 1 || eg.groupId === 101) {
                for (const ev of evs) {
                  if (ev.type === 1 || ev.type === 401) emit(base, `basket.main.${hKey}_sonucu`, `${hLbl} Sonucu`, null, "1", ev.cf);
                  else if (ev.type === 3 || ev.type === 402) emit(base, `basket.main.${hKey}_sonucu`, `${hLbl} Sonucu`, null, "2", ev.cf);
                  else if (ev.type === 2) {
                    emit(base, `basket.main.${hKey}_sonucu`, `${hLbl} Sonucu`, null, "X", ev.cf);
                    if (isHalf1) emit(base, "basket.specials.ilk_yari_beraberlik", "İlk Yarı Beraberlik", null, "X", ev.cf);
                  }
                }
              } else if (eg.groupId === 2) {
                for (const ev of evs) {
                  if (ev.isCenter && (ev.type === 7 || ev.type === 8)) {
                    const isHome = ev.type === 7;
                    emit(base, `basket.main.${hKey}_handikap`, `${hLbl} Handikap`, ev.parameter, isHome ? "1" : "2", ev.cf);
                    emit(base, `basket.team_handicap.${hKey}_${isHome ? "takim_1" : "takim_2"}_handikap`, `${hLbl} ${isHome ? "Takım 1" : "Takım 2"} Handikap`, ev.parameter, isHome ? "1" : "2", ev.cf);
                  }
                }
              } else if (eg.groupId === 17) {
                for (const ev of evs) {
                  if (ev.isCenter && (ev.type === 9 || ev.type === 10)) {
                    emit(base, `basket.main.${hKey}_toplam_sayi`, `${hLbl} Toplam Sayı`, ev.parameter, ev.type === 9 ? "Üst" : "Alt", ev.cf);
                  }
                }
              } else if (eg.groupId === 15) {
                for (const ev of evs) {
                  if (ev.type === 11 || ev.type === 12) {
                    const out = ev.type === 11 ? "Üst" : "Alt";
                    if (ev.isCenter) emit(base, `basket.team_points.takim_1_${hKey}_sayi_alt_ust`, `Takım 1 ${hLbl} Sayı Alt / Üst`, ev.parameter, out, ev.cf);
                    if (isHalf1 && [35.5, 40.5, 45.5].includes(Number(ev.parameter))) {
                      const ps = String(ev.parameter).replace(".", "_");
                      emit(base, `basket.team_points.takim_1_ilk_yari_${ps}_alt_ust`, `Takım 1 İlk Yarı ${ev.parameter} Alt / Üst`, ev.parameter, out, ev.cf);
                    }
                  }
                }
              } else if (eg.groupId === 62) {
                for (const ev of evs) {
                  if (ev.type === 13 || ev.type === 14) {
                    const out = ev.type === 13 ? "Üst" : "Alt";
                    if (ev.isCenter) emit(base, `basket.team_points.takim_2_${hKey}_sayi_alt_ust`, `Takım 2 ${hLbl} Sayı Alt / Üst`, ev.parameter, out, ev.cf);
                    if (isHalf1 && [35.5, 40.5, 45.5].includes(Number(ev.parameter))) {
                      const ps = String(ev.parameter).replace(".", "_");
                      emit(base, `basket.team_points.takim_2_ilk_yari_${ps}_alt_ust`, `Takım 2 İlk Yarı ${ev.parameter} Alt / Üst`, ev.parameter, out, ev.cf);
                    }
                  }
                }
              }
            }
          } else if (qNames[per]) {
            const [qKey, qLbl] = qNames[per];
            for (const eg of (sg.eventGroups || [])) {
              const evs = flattenEvents(eg);
              if (eg.groupId === 1 || eg.groupId === 101) {
                for (const ev of evs) {
                  if (ev.type === 1 || ev.type === 401) emit(base, `basket.quarters.${qKey}_ceyrek_sonucu`, `${qLbl} Çeyrek Sonucu`, null, "1", ev.cf);
                  else if (ev.type === 3 || ev.type === 402) emit(base, `basket.quarters.${qKey}_ceyrek_sonucu`, `${qLbl} Çeyrek Sonucu`, null, "2", ev.cf);
                  else if (ev.type === 2) {
                    emit(base, `basket.quarters.${qKey}_ceyrek_sonucu`, `${qLbl} Çeyrek Sonucu`, null, "X", ev.cf);
                    if (per === 1) emit(base, "basket.specials.ilk_ceyrek_beraberlik", "İlk Çeyrek Beraberlik", null, "X", ev.cf);
                  }
                }
              } else if (eg.groupId === 2) {
                for (const ev of evs) {
                  if (ev.isCenter && (ev.type === 7 || ev.type === 8)) {
                    const isHome = ev.type === 7;
                    emit(base, `basket.quarters.${qKey}_ceyrek_handikap`, `${qLbl} Çeyrek Handikap`, ev.parameter, isHome ? "1" : "2", ev.cf);
                    emit(base, `basket.team_handicap.${qKey}_ceyrek_${isHome ? "takim_1" : "takim_2"}_handikap`, `${qLbl} Çeyrek ${isHome ? "Takım 1" : "Takım 2"} Handikap`, ev.parameter, isHome ? "1" : "2", ev.cf);
                  }
                }
              } else if (eg.groupId === 17) {
                for (const ev of evs) {
                  if (ev.type === 9 || ev.type === 10) {
                    const out = ev.type === 9 ? "Üst" : "Alt";
                    if (ev.isCenter) emit(base, `basket.quarters.${qKey}_ceyrek_toplam_sayi`, `${qLbl} Çeyrek Toplam Sayı`, ev.parameter, out, ev.cf);
                    if ([35.5, 40.5, 45.5].includes(Number(ev.parameter))) {
                      const ps = String(ev.parameter).replace(".", "_");
                      emit(base, `basket.quarters.${qKey}_ceyrek_toplam_${ps}_alt_ust`, `${qLbl} Çeyrek Toplam ${ev.parameter} Alt / Üst`, ev.parameter, out, ev.cf);
                    }
                  }
                }
              } else if (eg.groupId === 15) {
                for (const ev of evs) {
                  if (ev.isCenter && (ev.type === 11 || ev.type === 12)) {
                    emit(base, `basket.team_points.takim_1_${qKey}_ceyrek_sayi_alt_ust`, `Takım 1 ${qLbl} Çeyrek Sayı Alt / Üst`, ev.parameter, ev.type === 11 ? "Üst" : "Alt", ev.cf);
                  }
                }
              } else if (eg.groupId === 62) {
                for (const ev of evs) {
                  if (ev.isCenter && (ev.type === 13 || ev.type === 14)) {
                    emit(base, `basket.team_points.takim_2_${qKey}_ceyrek_sayi_alt_ust`, `Takım 2 ${qLbl} Çeyrek Sayı Alt / Üst`, ev.parameter, ev.type === 13 ? "Üst" : "Alt", ev.cf);
                  }
                }
              } else if (eg.groupId === 60) {
                for (const ev of evs) {
                  const isHome = ev.type === 2172 || ev.type === 1868;
                  const isAway = ev.type === 2173 || ev.type === 1869;
                  if (isHome || isAway) {
                    emit(base, `basket.race.${qKey}_ceyrekte_ilk_x_sayiya_ulasan_takim`, `${qLbl} Çeyrekte İlk X Sayıya Ulaşan Takım`, ev.parameter, isHome ? "Ev Sahibi" : "Deplasman", ev.cf);
                  }
                }
              }
            }
          }
        }

        // Deep Basketball Subgames (Player Props + Team Stat Subgames: Faul, Serbest Atış, 2-Sayılık, 3-Sayılık, Ribaund)
        const bkRank = games.filter(x => x.sport === "basketball").findIndex(x => x.id === g.id);
        if (bkRank >= 0 && bkRank < 2 && xLeft() > 900 && infoData && Array.isArray(infoData.subGamesForMainGame)) {
          const targetSgs = infoData.subGamesForMainGame.filter(s => {
            const nm = String(s.name || s.gameName || s.typeName || s.title || s.periodName || s.TG || s.PN || "").trim();
            return /oyuncu|player|faul|foul|serbest|free\s*throw|iki\s*say|2-?point|üç\s*say|uc\s*say|üçlük|3-?point|ribaund|rebound/i.test(nm);
          }).slice(0, 8);
          await Promise.all(targetSgs.map(async (sgInfo) => {
            const sgId = sgInfo.id || sgInfo.CI || sgInfo.I;
            if (!sgId) return;
            const sgTitle = String(sgInfo.name || sgInfo.gameName || sgInfo.typeName || sgInfo.title || sgInfo.periodName || sgInfo.TG || sgInfo.PN || "").trim();
            const zip = await fetchJsonSafe(
              `${active.base}/service-api/LineFeed/GetGameZip?id=${sgId}&lng=tr&cfview=0&isSubGames=false&GroupEvents=true&countevents=120&grMode=4`,
              Math.min(2200, Math.max(900, xLeft())),
              xHeaders
            );
            const geList = zip?.Value?.GE || [];
            if (!geList.length) return;
            const isPlayer = /oyuncu|player/i.test(sgTitle);
            if (isPlayer) {
              const isQ1 = /1\.?\s*çeyrek|1\.?\s*ceyrek|1st\s*q/i.test(sgTitle) || Number(sgInfo.period) === 1;
              const pfx = isQ1 ? "1. Çeyrek " : "";
              const pSlug = isQ1 ? "ilk_ceyrek_" : "";
              for (const eg of geList) {
                const evs = (eg.E || []).flat().filter(Boolean);
                const gId = Number(eg.G ?? eg.GroupId ?? eg.TG ?? ev?.G ?? 0);
                for (const ev of evs) {
                  const pl = String(ev?.PL?.N || ev?.N || "").trim() || `Oyuncu #${ev.T || ""}`;
                  if (ev.C == null) continue;
                  const line = ev.P != null ? Number(ev.P) : null;
                  // PLAYER_PROP_T_FALLBACK
                  const propTypeMap = {
                    5673: ["oyuncu_sayi_alt_ust", "Oyuncu Sayı Alt / Üst", "Üst"],
                    5674: ["oyuncu_sayi_alt_ust", "Oyuncu Sayı Alt / Üst", "Alt"],
                    1495: ["oyuncu_ucluk_alt_ust", "Oyuncu Üçlük Alt / Üst", "Üst"],
                    1496: ["oyuncu_ucluk_alt_ust", "Oyuncu Üçlük Alt / Üst", "Alt"],
                    5671: ["oyuncu_sayi_ribaund_alt_ust", "Oyuncu Sayı + Ribaund Alt / Üst", "Üst"],
                    5672: ["oyuncu_sayi_ribaund_alt_ust", "Oyuncu Sayı + Ribaund Alt / Üst", "Alt"],
                    7141: ["oyuncu_ribaund_asist_alt_ust", "Oyuncu Ribaund + Asist Alt / Üst", "Üst"],
                    7142: ["oyuncu_ribaund_asist_alt_ust", "Oyuncu Ribaund + Asist Alt / Üst", "Alt"]
                  };
                  if (gId === 7037) {
                    emit(base, `basket.player_props.${pSlug}oyuncu_sayi_alt_ust`, `${pfx}Oyuncu Sayı Alt / Üst`, line, `${pl} (${ev.T === 5673 ? "Üst" : "Alt"})`, ev.C);
                  } else if (gId === 3355) {
                    emit(base, `basket.player_props.${pSlug}oyuncu_sayi_baraji`, `${pfx}Oyuncu Sayı Barajı`, line, `${pl} (${line}+)`, ev.C);
                  } else if (gId === 755) {
                    emit(base, `basket.player_props.${pSlug}oyuncu_ucluk_alt_ust`, `${pfx}Oyuncu Üçlük Alt / Üst`, line, `${pl} (${ev.T === 1495 ? "Üst" : "Alt"})`, ev.C);
                  } else if (gId === 7035) {
                    emit(base, `basket.player_props.${pSlug}oyuncu_sayi_ribaund_alt_ust`, `${pfx}Oyuncu Sayı + Ribaund Alt / Üst`, line, `${pl} (${ev.T === 5671 ? "Üst" : "Alt"})`, ev.C);
                  } else if (gId === 8073) {
                    emit(base, `basket.player_props.${pSlug}oyuncu_ribaund_asist_alt_ust`, `${pfx}Oyuncu Ribaund + Asist Alt / Üst`, line, `${pl} (${ev.T === 7141 ? "Üst" : "Alt"})`, ev.C);
                  } else if (gId === 11293) {
                    emit(base, `basket.player_props.${pSlug}oyuncu_alternatif_baraj`, `${pfx}Oyuncu Alternatif Barajı`, line, `${pl} (${line}+)`, ev.C);
                  } else if (propTypeMap[Number(ev.T)]) {
                    const [slug, lbl, dir] = propTypeMap[Number(ev.T)];
                    emit(base, `basket.player_props.${pSlug}${slug}`, `${pfx}${lbl}`, line, `${pl} (${dir})`, ev.C);
                  }
                }
              }
            } else {
              const statByG = {
                883: ["basket.team_stats.fauller", "Fauller"],
                928: ["basket.team_stats.serbest_atislar", "Sayıya Çevrilen Serbest Atışlar"],
                924: ["basket.team_stats.iki_sayilik_atislar", "Sayıya Çevrilen İki Sayılık Atışlar"],
                926: ["basket.team_stats.uc_sayilik_atislar", "Sayıya Çevrilen Üç Sayılık Atışlar"],
                180: ["basket.team_stats.ribaundlar", "Ribaundlar"]
              };
              for (const eg of geList) {
                const evs = (eg.E || []).flat().filter(Boolean);
                const gId = Number(eg.G);
                const cfg = statByG[gId];
                if (cfg) {
                  evs.forEach((ev, idx) => {
                    if (ev.C != null) emit(base, cfg[0], cfg[1], ev.P != null ? Number(ev.P) : null, idx % 2 === 0 ? "1" : "2", ev.C);
                  });
                } else if (gId === 15 || gId === 62) {
                  const st = statSubMatchers.find(m => m.re.test(sgTitle));
                  if (st) {
                    for (const ev of evs) {
                      if (gId === 15 && (ev.T === 11 || ev.T === 12)) {
                        emit(base, `basket.team_stats.${st.s1}`, st.l1, ev.P != null ? Number(ev.P) : null, ev.T === 11 ? "Üst" : "Alt", ev.C);
                      } else if (gId === 62 && (ev.T === 13 || ev.T === 14)) {
                        emit(base, `basket.team_stats.${st.s2}`, st.l2, ev.P != null ? Number(ev.P) : null, ev.T === 13 ? "Üst" : "Alt", ev.C);
                      }
                    }
                  }
                }
              }
            }
          }));
        }
      }
    }));


    // Oyun Günün Özel Bahisleri (1413697 - enhanced-daily-specials)
    const specialsDiag = { mirror: active?.domain || null, games: 0, emitted: 0, error: null };
    try {
      const candidateMirrors = [active, ...(Array.isArray(mirrors) ? mirrors : [])].filter(Boolean);
      const seenBases = new Set();
      let picked = null;
      let cVal = {};
      let cGames = [];

      for (const m of candidateMirrors) {
        if (!m?.base || seenBases.has(m.base)) continue;
        seenBases.add(m.base);
        const cz = await fetchJsonSafe(
          `${m.base}/service-api/LineFeed/GetChampZip?champ=1413697&lng=tr&country=${m.fc}&gr=${m.gr}`,
          4500,
          xHeaders
        );
        const val = cz?.Value || {};
        const games = Array.isArray(val.G) ? val.G : [];
        if (games.length) {
          picked = m;
          cVal = val;
          cGames = games;
          break;
        }
      }

      specialsDiag.mirror = picked?.domain || active?.domain || null;
      specialsDiag.games = cGames.length;

      const cLeague = String(cVal.L || "Oyun Günün Özel Bahisleri").trim();
      const targetGames = cGames.slice(0, 6);
      const mUse = picked || active;
      const gameZips = await Promise.all(targetGames.map(async g => {
        const gid = Number(g?.I || 0);
        if (!gid) return null;
        const gz = await fetchJsonSafe(
          `${mUse.base}/service-api/LineFeed/GetGameZip?id=${gid}&lng=tr&country=${mUse.fc}&gr=${mUse.gr}`,
          4500,
          xHeaders
        );
        return { g, gz: gz?.Value || gz || null };
      }));

      for (const item of gameZips) {
        if (!item || !item.gz) continue;
        const { g, gz } = item;
        const gid = Number(gz?.I || g?.I || 0);
        const startTs = Number(gz?.S || g?.S || 0);
        if (startTs && startTs < nowSec - 86400) continue;
        const kickoff = startTs ? new Date(startTs * 1000).toISOString() : new Date(nowSec * 1000).toISOString();
        const hoursLeft = startTs ? Number(((startTs - nowSec) / 3600).toFixed(1)) : 0;
        const title = String(gz?.O1 || g?.O1 || cLeague).trim();
        const subType = String(gz?.TG || g?.TG || "Özel Bahis").trim();
        const evs = Array.isArray(gz?.E) ? gz.E : [];
        const baseSpec = {
          matchId: `xbet-spec-${gid}`,
          fixtureNorm: `special|${gid}`,
          sport: "football",
          league: cLeague,
          kickoff,
          startsAt: kickoff,
          hoursLeft,
          match: title,
          home: title,
          away: subType,
          homeTeam: title,
          awayTeam: subType,
          isSpecial: true,
          marketGroup: "specials"
        };
        for (const ev of evs) {
          const cfVal = Number(ev?.C ?? ev?.CV ?? 0);
          const optName = String(ev?.PL?.N || ev?.N || "").trim();
          if (!optName || !(cfVal > 1)) continue;
          emit(
            baseSpec,
            "football.specials.daily_special",
            `Özel Bahis (${subType})`,
            null,
            optName,
            cfVal,
            "1xBet Oyun Günün Özel Bahisleri"
          );
          specialsDiag.emitted += 1;
        }
      }
    } catch (err) {
      specialsDiag.error = String(err?.message || err);
    }
    globalThis.__BULTEN_SPECIALS_DIAG__ = specialsDiag;

    return rows;
  }

  // =========================================================================
  // ADAPTER 5: Gamdom Live & Upcoming (OneBitTech Sportsbook API)
  // =========================================================================
  async function fetchGamdomLive() {
    const feeds = [
      { sport: "football", did: 124, mode: "V", live: true },
      { sport: "football", did: 124, mode: "T", live: false },
      { sport: "basketball", did: 8, mode: "V", live: true },
      { sport: "basketball", did: 8, mode: "T", live: false },
      { sport: "tennis", did: 200, mode: "T", live: false }
    ];
    const gHeaders = {
      Origin: "https://sb.gamdom.onebittech.com",
      Referer: "https://sb.gamdom.onebittech.com/",
      "Accept-Language": "en"
    };
    const batches = await Promise.all(
      feeds.map(f =>
        fetchJsonSafe(
          `https://api.gamdom.onebittech.com/api/partidos?IdDeporte=${f.did}&IdProveedor=20&Modo=${f.mode}`,
          6500,
          gHeaders
        ).then(data => ({ ...f, data: Array.isArray(data) ? data : [] }))
      )
    );

    const rows = [];
    const seen = new Set();

    for (const batch of batches) {
      const sportLabel = batch.sport === "basketball" ? "Basketbol" : batch.sport === "tennis" ? "Tenis" : "Futbol";
      for (const fx of batch.data) {
        if (!fx || fx.EsOutright === "S") continue;
        const comps = fx.Competidores || [];
        let home = comps[0]?.Nombre ? String(comps[0].Nombre).trim() : "";
        let away = comps[1]?.Nombre ? String(comps[1].Nombre).trim() : "";
        if (!home || !away) {
          const parts = String(fx.Descripcion || "").split(/\s+vs\.?\s+/i);
          if (parts.length !== 2) continue;
          home = parts[0].trim();
          away = parts[1].trim();
        }
        if (!home || !away) continue;

        const match = `${home} - ${away}`;
        const fixtureNorm = `${normName(home)}|${normName(away)}`;
        const league = String(fx.InstanciaTorneo || fx.Categoria || sportLabel);
        const sb = fx.Scoreboard || {};
        const isLive = batch.live || fx.Estado === "J" || String(sb.MatchStatus || "").toLowerCase() === "live";
        const score = (isLive && sb.HomeScore != null && sb.AwayScore != null) ? `${sb.HomeScore}-${sb.AwayScore}` : "";
        const rawTime = String(fx.EventTime || "").trim();
        const minute = isLive ? (/^\d+$/.test(rawTime) ? `${rawTime}'` : (rawTime || "Canlı")) : "";
        const rawDt = String(fx.FechaPlanInicioPartido || "").trim();
        const kickoff = rawDt ? `${rawDt.slice(0, 19).replace(" ", "T")}Z` : new Date().toISOString();
        const fxId = String(fx.IdPartido || normName(match).replace(/\s+/g, "-"));
        const matchId = `gamdom-${fxId}`;

        for (const mod of (fx.Modalidades || [])) {
          const modName = String(mod.Modalidad || "").trim();
          const mk = modName.toLowerCase();
          const cls = classifyStrictMarket(modName, batch.sport);
          if (!cls) continue;
          const { marketId, marketName } = cls;

          for (const oc of (mod.Ofertas || [])) {
            if (oc.Estado && oc.Estado !== "A") continue;
            const odd = Number(oc.CotizacionTicket || oc.CotizacionWeb || 0);
            if (!Number.isFinite(odd) || odd <= 1.01 || odd > 100) continue;

            const ocName = String(oc.OfertaEvento || "").trim();
            let outcome = ocName;
            if (marketId === "match_winner") {
              if (/^draw$|^x$|beraber/i.test(ocName)) outcome = "X";
              else if (normName(ocName) === normName(home)) outcome = "1";
              else if (normName(ocName) === normName(away)) outcome = "2";
            } else if (marketId.startsWith("total_")) {
              if (/^over/i.test(ocName)) outcome = "Üst";
              else if (/^under/i.test(ocName)) outcome = "Alt";
            }

            let line = null;
            if (marketId !== "match_winner") {
              const lm = String(oc.Especificador || ocName).match(/([+-]?\d+(?:\.\d+)?)/);
              if (lm) line = Number(lm[1]);
            }

            const dedupKey = `${matchId}|${marketId}|${outcome}|${line}`;
            if (seen.has(dedupKey)) continue;
            seen.add(dedupKey);

            rows.push({
              id: `gamdom-${fxId}-${marketId}-${outcome}-${line ?? ""}`.slice(0, 72),
              matchId,
              sport: batch.sport,
              league,
              match,
              home,
              away,
              fixtureNorm,
              kickoff,
              isLive,
              minute,
              score,
              marketId,
              marketName,
              marketLabel: marketName,
              line,
              outcome,
              selection: outcome,
              bookmaker: "gamdom",
              source: "gamdom",
              opening: Number(odd.toFixed(2)),
              current: Number(odd.toFixed(2)),
              dropPct: 0,
              fairProb: null,
              referenceProb: null,
              referenceOdd: null,
              evPct: null,
              lineGap: null,
              signalType: "",
              info: "",
              matchedBy: "gamdom_onebittech_api"
            });
          }
        }
      }
    }

    return rows;
  }

  // =========================================================================
  // ADAPTER 2: İddaa Local Turkish Bulletin
  // =========================================================================
  async function fetchIddaa() {
    const [compData, fbData, bkData] = await Promise.all([
      fetchJsonSafe("https://sportsbookv2.iddaa.com/sportsbook/competitions", 6500),
      fetchJsonSafe("https://sportsbookv2.iddaa.com/sportsbook/events?st=1&type=0&version=0", 7500),
      fetchJsonSafe("https://sportsbookv2.iddaa.com/sportsbook/events?st=2&type=0&version=0", 7500)
    ]);

    const compMap = {};
    for (const c of (compData?.data || [])) {
      if (c?.i != null) compMap[c.i] = String(c.n || "");
    }

    const rows = [];
    const nowSec = Math.floor(Date.now() / 1000);
    const maxSec = nowSec + 36 * 3600;
    const updatedAt = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

    function pushOdd(base, marketId, marketLabel, line, outcome, oddVal, openVal) {
      const odd = Number(oddVal);
      if (!Number.isFinite(odd) || odd < 1.20 || odd > 6.50) return;
      const open = Number.isFinite(Number(openVal)) && Number(openVal) > 1.05 ? Number(openVal) : odd;
      const dropPct = open > odd ? Number((((open - odd) / open) * 100).toFixed(1)) : 0;
      rows.push({
        ...base,
        market: marketId,
        marketId,
        matchedMarketId: marketId,
        marketLabel,
        line,
        outcome,
        selection: outcome,
        bookmaker: "iddaa",
        source: "iddaa",
        opening: open,
        current: odd,
        odds: odd,
        dropPct,
        history: open !== odd ? [open, odd] : [odd],
        confidence: 0.94,
        matched: true,
        matchedBy: "iddaa_catalog_mapper",
        updatedAt,
        dataMode: "live"
      });
    }

    function processEvents(events, sport) {
      for (const ev of (events || [])) {
        const ts = Number(ev?.d || 0);
        if (!ts || ts < nowSec - 1800 || ts > maxSec) continue;
        const home = String(ev?.hn || "").trim();
        const away = String(ev?.an || "").trim();
        if (!home || !away) continue;
        const league = compMap[ev?.ci] || (sport === "football" ? "Futbol" : "Basketbol");
        if (/amatör|u19|u20|u21|rezerv/i.test(league)) continue;

        const match = `${home} - ${away}`;
        const kickoff = new Date(ts * 1000).toISOString();
        const base = {
          matchId: `iddaa-${ev.i || normName(match).replace(/\s+/g, "-")}`,
          fixtureNorm: `${normName(home)}|${normName(away)}`,
          sport,
          league,
          kickoff,
          startsAt: kickoff,
          hoursLeft: Number(((ts - nowSec) / 3600).toFixed(1)),
          match,
          home,
          away,
          homeTeam: home,
          awayTeam: away
        };

        for (const m of (ev?.m || [])) {
          const mt = Number(m?.t);
          const sov = m?.sov != null ? String(m.sov).trim() : "";
          const outcomes = Array.isArray(m?.o) ? m.o : [];
          if (!outcomes.length) continue;

          if (sport === "football") {
            const stCode = Number(m?.st);
            const n0 = String(outcomes[0]?.n || "").trim();
            const n1 = String(outcomes[1]?.n || "").trim();
            if (mt === 1 && !sov && outcomes.length >= 3 && n0 === "1") {
              ["1", "X", "2"].forEach((lbl, idx) => {
                const o = outcomes[idx];
                if (o) pushOdd(base, "football.result.full_time_1x2", "Maç Sonucu", null, lbl, o.odd, o.w || o.io);
              });
            } else if (mt === 2 && stCode === 101 && (sov === "1.5" || sov === "2.5" || sov === "3.5") && outcomes.length >= 2 && n0 === "Alt" && n1 === "Üst") {
              const lineNum = Number(sov);
              const mid = `football.goals.total_${sov.replace(".", "_")}_ou`;
              pushOdd(base, mid, `${sov} Gol Alt / Üst`, lineNum, "Alt", outcomes[0]?.odd, outcomes[0]?.w);
              pushOdd(base, mid, `${sov} Gol Alt / Üst`, lineNum, "Üst", outcomes[1]?.odd, outcomes[1]?.w);
            } else if (mt === 6 && !sov && outcomes.length >= 2 && (n0 === "Var" || n0 === "Evet")) {
              pushOdd(base, "football.team_goals.karsilikli_gol_var", "Karşılıklı Gol Var", null, "Var", outcomes[0]?.odd, outcomes[0]?.w);
              pushOdd(base, "football.team_goals.karsilikli_gol_yok", "Karşılıklı Gol Yok", null, "Yok", outcomes[1]?.odd, outcomes[1]?.w);
            }
          } else if (sport === "basketball") {
            const n0 = String(outcomes[0]?.n || "").trim();
            const n1 = String(outcomes[1]?.n || "").trim();
            if (mt === 1 && !sov && outcomes.length === 2 && n0 === "1" && n1 === "2") {
              pushOdd(base, "basket.match_winner", "Maç Sonucu", null, "1", outcomes[0]?.odd, outcomes[0]?.w);
              pushOdd(base, "basket.match_winner", "Maç Sonucu", null, "2", outcomes[1]?.odd, outcomes[1]?.w);
            } else if (sov && Number(sov) >= 130 && Number(sov) <= 265 && outcomes.length === 2 && n0 === "Alt" && n1 === "Üst") {
              const lineVal = Number(sov);
              pushOdd(base, "basket.total_points_ou", "Toplam Sayı Alt / Üst", lineVal, "Alt", outcomes[0]?.odd, outcomes[0]?.w);
              pushOdd(base, "basket.total_points_ou", "Toplam Sayı Alt / Üst", lineVal, "Üst", outcomes[1]?.odd, outcomes[1]?.w);
            }
          }
        }
      }
    }

    processEvents(fbData?.data?.events, "football");
    processEvents(bkData?.data?.events, "basketball");
    return rows;
  }

  // =========================================================================
  // ADAPTER 5: Gamdom Live & Upcoming (OneBitTech Sportsbook API)
  // =========================================================================
  async function fetchGamdomLive() {
    const feeds = [
      { sport: "football", did: 124, mode: "V", live: true },
      { sport: "football", did: 124, mode: "T", live: false },
      { sport: "basketball", did: 8, mode: "V", live: true },
      { sport: "basketball", did: 8, mode: "T", live: false },
      { sport: "tennis", did: 200, mode: "T", live: false }
    ];
    const gHeaders = {
      Origin: "https://sb.gamdom.onebittech.com",
      Referer: "https://sb.gamdom.onebittech.com/",
      "Accept-Language": "en"
    };
    const batches = await Promise.all(
      feeds.map(f =>
        fetchJsonSafe(
          `https://api.gamdom.onebittech.com/api/partidos?IdDeporte=${f.did}&IdProveedor=20&Modo=${f.mode}`,
          6500,
          gHeaders
        ).then(data => ({ ...f, data: Array.isArray(data) ? data : [] }))
      )
    );

    const rows = [];
    const seen = new Set();

    for (const batch of batches) {
      const sportLabel = batch.sport === "basketball" ? "Basketbol" : batch.sport === "tennis" ? "Tenis" : "Futbol";
      for (const fx of batch.data) {
        if (!fx || fx.EsOutright === "S") continue;
        const comps = fx.Competidores || [];
        let home = comps[0]?.Nombre ? String(comps[0].Nombre).trim() : "";
        let away = comps[1]?.Nombre ? String(comps[1].Nombre).trim() : "";
        if (!home || !away) {
          const parts = String(fx.Descripcion || "").split(/\s+vs\.?\s+/i);
          if (parts.length !== 2) continue;
          home = parts[0].trim();
          away = parts[1].trim();
        }
        if (!home || !away) continue;

        const match = `${home} - ${away}`;
        const fixtureNorm = `${normName(home)}|${normName(away)}`;
        const league = String(fx.InstanciaTorneo || fx.Categoria || sportLabel);
        const sb = fx.Scoreboard || {};
        const isLive = batch.live || fx.Estado === "J" || String(sb.MatchStatus || "").toLowerCase() === "live";
        const score = (isLive && sb.HomeScore != null && sb.AwayScore != null) ? `${sb.HomeScore}-${sb.AwayScore}` : "";
        const rawTime = String(fx.EventTime || "").trim();
        const minute = isLive ? (/^\d+$/.test(rawTime) ? `${rawTime}'` : (rawTime || "Canlı")) : "";
        const rawDt = String(fx.FechaPlanInicioPartido || "").trim();
        const kickoff = rawDt ? `${rawDt.slice(0, 19).replace(" ", "T")}Z` : new Date().toISOString();
        const fxId = String(fx.IdPartido || normName(match).replace(/\s+/g, "-"));
        const matchId = `gamdom-${fxId}`;

        for (const mod of (fx.Modalidades || [])) {
          const modName = String(mod.Modalidad || "").trim();
          const mk = modName.toLowerCase();
          const cls = classifyStrictMarket(modName, batch.sport);
          if (!cls) continue;
          const { marketId, marketName } = cls;

          for (const oc of (mod.Ofertas || [])) {
            if (oc.Estado && oc.Estado !== "A") continue;
            const odd = Number(oc.CotizacionTicket || oc.CotizacionWeb || 0);
            if (!Number.isFinite(odd) || odd <= 1.01 || odd > 100) continue;

            const ocName = String(oc.OfertaEvento || "").trim();
            let outcome = ocName;
            if (marketId === "match_winner") {
              if (/^draw$|^x$|beraber/i.test(ocName)) outcome = "X";
              else if (normName(ocName) === normName(home)) outcome = "1";
              else if (normName(ocName) === normName(away)) outcome = "2";
            } else if (marketId.startsWith("total_")) {
              if (/^over/i.test(ocName)) outcome = "Üst";
              else if (/^under/i.test(ocName)) outcome = "Alt";
            }

            let line = null;
            if (marketId !== "match_winner") {
              const lm = String(oc.Especificador || ocName).match(/([+-]?\d+(?:\.\d+)?)/);
              if (lm) line = Number(lm[1]);
            }

            const dedupKey = `${matchId}|${marketId}|${outcome}|${line}`;
            if (seen.has(dedupKey)) continue;
            seen.add(dedupKey);

            rows.push({
              id: `gamdom-${fxId}-${marketId}-${outcome}-${line ?? ""}`.slice(0, 72),
              matchId,
              sport: batch.sport,
              league,
              match,
              home,
              away,
              fixtureNorm,
              kickoff,
              isLive,
              minute,
              score,
              marketId,
              marketName,
              marketLabel: marketName,
              line,
              outcome,
              selection: outcome,
              bookmaker: "gamdom",
              source: "gamdom",
              opening: Number(odd.toFixed(2)),
              current: Number(odd.toFixed(2)),
              dropPct: 0,
              fairProb: null,
              referenceProb: null,
              referenceOdd: null,
              evPct: null,
              lineGap: null,
              signalType: "",
              info: "",
              matchedBy: "gamdom_onebittech_api"
            });
          }
        }
      }
    }

    return rows;
  }

  // =========================================================================
  // ADAPTER 3: Sharp Reference Feeds (13+ Global Football & NBA/NCAA Leagues)
  // =========================================================================
  async function fetchEspnReference() {
    const feeds = [
      { sport: "basketball", league: "NBA", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard" },
      { sport: "basketball", league: "NCAA Basketbol", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard" },
      { sport: "football", league: "Premier League", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard" },
      { sport: "football", league: "Championship", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.2/scoreboard" },
      { sport: "football", league: "La Liga", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard" },
      { sport: "football", league: "Serie A", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard" },
      { sport: "football", league: "Bundesliga", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard" },
      { sport: "football", league: "Ligue 1", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/fra.1/scoreboard" },
      { sport: "football", league: "Süper Lig", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/tur.1/scoreboard" },
      { sport: "football", league: "Eredivisie", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ned.1/scoreboard" },
      { sport: "football", league: "Primeira Liga", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/por.1/scoreboard" },
      { sport: "football", league: "Şampiyonlar Ligi", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard" },
      { sport: "football", league: "Avrupa Ligi", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa/scoreboard" }
    ];

    const responses = await Promise.all(feeds.map(f => fetchJsonSafe(f.url, 5500)));
    const rows = [];
    const nowMs = Date.now();
    const updatedAt = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

    responses.forEach((data, idx) => {
      const feed = feeds[idx];
      for (const ev of (data?.events || [])) {
        const comp = ev?.competitions?.[0];
        if (!comp || comp?.status?.type?.state === "post") continue;

        const cs = comp.competitors || [];
        const home = cs.find(c => c.homeAway === "home") || cs[0];
        const away = cs.find(c => c.homeAway === "away") || cs[1];
        const homeName = String(home?.team?.displayName || home?.team?.shortDisplayName || "").trim();
        const awayName = String(away?.team?.displayName || away?.team?.shortDisplayName || "").trim();
        const oddsObj = Array.isArray(comp.odds) && comp.odds[0] ? comp.odds[0] : null;
        if (!homeName || !awayName || !oddsObj) continue;

        const kickoff = ev?.date || new Date().toISOString();
        const hoursLeft = Number(((Date.parse(kickoff) - nowMs) / 36e5).toFixed(1));
        if (hoursLeft < -2 || hoursLeft > 48) continue;

        const match = `${homeName} - ${awayName}`;
        const matchId = `espn-${ev.id || normName(match).replace(/\s+/g, "-")}`;
        const fixtureNorm = `${normName(homeName)}|${normName(awayName)}`;
        const base = {
          matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, startsAt: kickoff,
          hoursLeft, match, home: homeName, away: awayName, homeTeam: homeName, awayTeam: awayName
        };

        const homeMl = americanToDecimal(oddsObj?.homeTeamOdds?.moneyLine);
        const awayMl = americanToDecimal(oddsObj?.awayTeamOdds?.moneyLine);
        const drawMl = americanToDecimal(oddsObj?.drawOdds?.moneyLine);

        if (homeMl && awayMl) {
          const pH = 1 / homeMl;
          const pA = 1 / awayMl;
          const pD = drawMl && feed.sport === "football" ? 1 / drawMl : 0;
          const sum = pH + pA + pD;
          const marketId = feed.sport === "basketball" ? "basket.match_winner" : "football.result.full_time_1x2";
          [
            ["1", homeMl, pH / sum],
            ["X", feed.sport === "football" ? drawMl : null, drawMl ? pD / sum : 0],
            ["2", awayMl, pA / sum]
          ].forEach(([outcome, oddVal, prob]) => {
            if (oddVal && oddVal >= 1.18 && oddVal <= 6.5) {
              rows.push({
                ...base,
                market: marketId, marketId, matchedMarketId: marketId, marketLabel: "Maç Sonucu",
                line: null, outcome, selection: outcome, bookmaker: "pinnacle", source: "pinnacle",
                opening: oddVal, current: oddVal, odds: oddVal, fairProb: Number(prob.toFixed(4)),
                referenceProb: Number(prob.toFixed(4)), history: [oddVal], confidence: 0.96, matched: true,
                updatedAt, dataMode: "live", info: "Keskin referans piyasa oranı."
              });
            }
          });
        }

        const overUnder = Number(oddsObj?.overUnder);
        if (Number.isFinite(overUnder) && overUnder > 0) {
          const overOdd = americanToDecimal(oddsObj?.overOdds) || 1.91;
          const underOdd = americanToDecimal(oddsObj?.underOdds) || 1.91;
          const pO = 1 / overOdd;
          const pU = 1 / underOdd;
          const sumOU = pO + pU;
          const marketId = feed.sport === "basketball"
            ? "basket.total_points_ou"
            : `football.goals.total_${String(overUnder).replace(".", "_")}_ou`;
          const marketLabel = feed.sport === "basketball" ? "Toplam Sayı Alt / Üst" : `${overUnder} Gol Alt / Üst`;
          [["Üst", overOdd, pO / sumOU], ["Alt", underOdd, pU / sumOU]].forEach(([outcome, oddVal, prob]) => {
            rows.push({
              ...base,
              market: marketId, marketId, matchedMarketId: marketId, marketLabel,
              line: overUnder, outcome, selection: outcome, bookmaker: "pinnacle", source: "pinnacle",
              opening: oddVal, current: oddVal, odds: oddVal, fairProb: Number(prob.toFixed(4)),
              referenceProb: Number(prob.toFixed(4)), history: [oddVal], confidence: 0.95, matched: true,
              updatedAt, dataMode: "live", info: `Keskin referans baremi: ${overUnder}`
            });
          });
        }
      }
    });

    return rows;
  }

  // =========================================================================
  // ADAPTER 5: Gamdom Live & Upcoming (OneBitTech Sportsbook API)
  // =========================================================================
  async function fetchGamdomLive() {
    const feeds = [
      { sport: "football", did: 124, mode: "V", live: true },
      { sport: "football", did: 124, mode: "T", live: false },
      { sport: "basketball", did: 8, mode: "V", live: true },
      { sport: "basketball", did: 8, mode: "T", live: false },
      { sport: "tennis", did: 200, mode: "T", live: false }
    ];
    const gHeaders = {
      Origin: "https://sb.gamdom.onebittech.com",
      Referer: "https://sb.gamdom.onebittech.com/",
      "Accept-Language": "en"
    };
    const batches = await Promise.all(
      feeds.map(f =>
        fetchJsonSafe(
          `https://api.gamdom.onebittech.com/api/partidos?IdDeporte=${f.did}&IdProveedor=20&Modo=${f.mode}`,
          6500,
          gHeaders
        ).then(data => ({ ...f, data: Array.isArray(data) ? data : [] }))
      )
    );

    const rows = [];
    const seen = new Set();

    for (const batch of batches) {
      const sportLabel = batch.sport === "basketball" ? "Basketbol" : batch.sport === "tennis" ? "Tenis" : "Futbol";
      for (const fx of batch.data) {
        if (!fx || fx.EsOutright === "S") continue;
        const comps = fx.Competidores || [];
        let home = comps[0]?.Nombre ? String(comps[0].Nombre).trim() : "";
        let away = comps[1]?.Nombre ? String(comps[1].Nombre).trim() : "";
        if (!home || !away) {
          const parts = String(fx.Descripcion || "").split(/\s+vs\.?\s+/i);
          if (parts.length !== 2) continue;
          home = parts[0].trim();
          away = parts[1].trim();
        }
        if (!home || !away) continue;

        const match = `${home} - ${away}`;
        const fixtureNorm = `${normName(home)}|${normName(away)}`;
        const league = String(fx.InstanciaTorneo || fx.Categoria || sportLabel);
        const sb = fx.Scoreboard || {};
        const isLive = batch.live || fx.Estado === "J" || String(sb.MatchStatus || "").toLowerCase() === "live";
        const score = (isLive && sb.HomeScore != null && sb.AwayScore != null) ? `${sb.HomeScore}-${sb.AwayScore}` : "";
        const rawTime = String(fx.EventTime || "").trim();
        const minute = isLive ? (/^\d+$/.test(rawTime) ? `${rawTime}'` : (rawTime || "Canlı")) : "";
        const rawDt = String(fx.FechaPlanInicioPartido || "").trim();
        const kickoff = rawDt ? `${rawDt.slice(0, 19).replace(" ", "T")}Z` : new Date().toISOString();
        const fxId = String(fx.IdPartido || normName(match).replace(/\s+/g, "-"));
        const matchId = `gamdom-${fxId}`;

        for (const mod of (fx.Modalidades || [])) {
          const modName = String(mod.Modalidad || "").trim();
          const mk = modName.toLowerCase();
          const cls = classifyStrictMarket(modName, batch.sport);
          if (!cls) continue;
          const { marketId, marketName } = cls;

          for (const oc of (mod.Ofertas || [])) {
            if (oc.Estado && oc.Estado !== "A") continue;
            const odd = Number(oc.CotizacionTicket || oc.CotizacionWeb || 0);
            if (!Number.isFinite(odd) || odd <= 1.01 || odd > 100) continue;

            const ocName = String(oc.OfertaEvento || "").trim();
            let outcome = ocName;
            if (marketId === "match_winner") {
              if (/^draw$|^x$|beraber/i.test(ocName)) outcome = "X";
              else if (normName(ocName) === normName(home)) outcome = "1";
              else if (normName(ocName) === normName(away)) outcome = "2";
            } else if (marketId.startsWith("total_")) {
              if (/^over/i.test(ocName)) outcome = "Üst";
              else if (/^under/i.test(ocName)) outcome = "Alt";
            }

            let line = null;
            if (marketId !== "match_winner") {
              const lm = String(oc.Especificador || ocName).match(/([+-]?\d+(?:\.\d+)?)/);
              if (lm) line = Number(lm[1]);
            }

            const dedupKey = `${matchId}|${marketId}|${outcome}|${line}`;
            if (seen.has(dedupKey)) continue;
            seen.add(dedupKey);

            rows.push({
              id: `gamdom-${fxId}-${marketId}-${outcome}-${line ?? ""}`.slice(0, 72),
              matchId,
              sport: batch.sport,
              league,
              match,
              home,
              away,
              fixtureNorm,
              kickoff,
              isLive,
              minute,
              score,
              marketId,
              marketName,
              marketLabel: marketName,
              line,
              outcome,
              selection: outcome,
              bookmaker: "gamdom",
              source: "gamdom",
              opening: Number(odd.toFixed(2)),
              current: Number(odd.toFixed(2)),
              dropPct: 0,
              fairProb: null,
              referenceProb: null,
              referenceOdd: null,
              evPct: null,
              lineGap: null,
              signalType: "",
              info: "",
              matchedBy: "gamdom_onebittech_api"
            });
          }
        }
      }
    }

    return rows;
  }

  // =========================================================================
  // ADAPTER 4: Stake Live & Upcoming (SSR Hydration Feed via stake3117.com)
  // =========================================================================
  async function fetchStakeLive() {
    const pages = [
      { sport: "football", isLive: true, url: "https://stake3117.com/tr/sports/live/soccer" },
      { sport: "football", isLive: false, url: "https://stake3117.com/tr/sports/soccer" },
      { sport: "basketball", isLive: true, url: "https://stake3117.com/tr/sports/live/basketball" },
      { sport: "basketball", isLive: false, url: "https://stake3117.com/tr/sports/basketball" }
    ];

    function findFixtureLists(node, out = []) {
      if (!node || typeof node !== "object") return out;
      if (Array.isArray(node)) {
        for (const item of node) findFixtureLists(item, out);
        return out;
      }
      if (Array.isArray(node.fixtureList)) out.push(...node.fixtureList);
      for (const val of Object.values(node)) {
        if (val && typeof val === "object") findFixtureLists(val, out);
      }
      return out;
    }

    const htmls = await Promise.all(pages.map(p => fetchTextSafe(p.url, 6500)));
    const rows = [];
    const seenKeys = new Set();

    pages.forEach((pg, idx) => {
      const html = htmls[idx];
      if (!html) return;
      const re = /<script type="application\/json" data-sveltekit-fetched[^>]*>([\s\S]*?)<\/script>/g;
      let m;
      const fixtures = [];
      while ((m = re.exec(html)) !== null) {
        try {
          const outer = JSON.parse(m[1]);
          if (typeof outer?.body !== "string") continue;
          const body = JSON.parse(outer.body);
          if (body?.data) findFixtureLists(body.data, fixtures);
        } catch (_) {}
      }

      for (const fx of fixtures) {
        const comps = fx?.data?.competitors || fx?.data?.teams || [];
        const home = String(comps[0]?.name || "").trim();
        const away = String(comps[1]?.name || "").trim();
        if (!home || !away) continue;
        const match = `${home} - ${away}`;
        const fixtureNorm = `${normName(home)}|${normName(away)}`;
        const league = String(fx?.tournament?.name || (pg.sport === "basketball" ? "Basketbol" : "Futbol"));
        const kickoff = fx?.data?.startTime ? new Date(fx.data.startTime).toISOString() : new Date().toISOString();
        const isLive = pg.isLive || fx?.status === "live";
        const matchId = `stake-${fx.id || normName(match).replace(/\s+/g, "-")}`;

        for (const g of (fx.groups || [])) {
          for (const t of (g.templates || [])) {
            for (const mk of (t.markets || [])) {
              const mkName = String(mk.name || t.name || "").toLowerCase();
              const cls = classifyStrictMarket(mkName, pg.sport);
              if (!cls) continue;
              const { marketId, marketName } = cls;
              let line = null;

              for (const oc of (mk.outcomes || [])) {
                const odd = Number(oc.odds);
                if (!Number.isFinite(odd) || odd <= 1.01 || odd > 100) continue;
                const ocName = String(oc.name || "").trim();
                let outcome = ocName;
                if (marketId === "match_winner") {
                  if (/beraber|draw|^x$/i.test(ocName)) outcome = "X";
                  else if (normName(ocName) === normName(home) || ocName === "1") outcome = "1";
                  else if (normName(ocName) === normName(away) || ocName === "2") outcome = "2";
                }
                const lineMatch = ocName.match(/([+-]?\d+(?:\.\d+)?)/);
                if (lineMatch && marketId !== "match_winner") line = Number(lineMatch[1]);

                const dedupKey = `${matchId}|${marketId}|${outcome}|${line ?? ""}`;
                if (seenKeys.has(dedupKey)) continue;
                seenKeys.add(dedupKey);

                rows.push({
                  id: `stake-${fx.id || "m"}-${marketId}-${outcome}`.slice(0, 72),
                  matchId,
                  sport: pg.sport,
                  league,
                  match,
                  home,
                  away,
                  fixtureNorm,
                  kickoff,
                  isLive,
                  minute: isLive ? "Canlı" : "",
                  score: "",
                  marketId,
                  marketName,
                  marketLabel: marketName,
                  line,
                  outcome,
                  selection: outcome,
                  bookmaker: "stake",
                  source: "stake",
                  opening: odd,
                  current: odd,
                  dropPct: 0,
                  fairProb: null,
                  referenceProb: null,
                  referenceOdd: null,
                  evPct: null,
                  lineGap: null,
                  signalType: "",
                  info: "",
                  matchedBy: "stake_ssr_feed"
                });
              }
            }
          }
        }
      }
    });

    return rows;
  }

  // =========================================================================
  // ADAPTER 5: Gamdom Live & Upcoming (OneBitTech Sportsbook API)
  // =========================================================================
  async function fetchGamdomLive() {
    const feeds = [
      { sport: "football", did: 124, mode: "V", live: true },
      { sport: "football", did: 124, mode: "T", live: false },
      { sport: "basketball", did: 8, mode: "V", live: true },
      { sport: "basketball", did: 8, mode: "T", live: false },
      { sport: "tennis", did: 200, mode: "T", live: false }
    ];
    const gHeaders = {
      Origin: "https://sb.gamdom.onebittech.com",
      Referer: "https://sb.gamdom.onebittech.com/",
      "Accept-Language": "en"
    };
    const batches = await Promise.all(
      feeds.map(f =>
        fetchJsonSafe(
          `https://api.gamdom.onebittech.com/api/partidos?IdDeporte=${f.did}&IdProveedor=20&Modo=${f.mode}`,
          6500,
          gHeaders
        ).then(data => ({ ...f, data: Array.isArray(data) ? data : [] }))
      )
    );

    const rows = [];
    const seen = new Set();

    for (const batch of batches) {
      const sportLabel = batch.sport === "basketball" ? "Basketbol" : batch.sport === "tennis" ? "Tenis" : "Futbol";
      for (const fx of batch.data) {
        if (!fx || fx.EsOutright === "S") continue;
        const comps = fx.Competidores || [];
        let home = comps[0]?.Nombre ? String(comps[0].Nombre).trim() : "";
        let away = comps[1]?.Nombre ? String(comps[1].Nombre).trim() : "";
        if (!home || !away) {
          const parts = String(fx.Descripcion || "").split(/\s+vs\.?\s+/i);
          if (parts.length !== 2) continue;
          home = parts[0].trim();
          away = parts[1].trim();
        }
        if (!home || !away) continue;

        const match = `${home} - ${away}`;
        const fixtureNorm = `${normName(home)}|${normName(away)}`;
        const league = String(fx.InstanciaTorneo || fx.Categoria || sportLabel);
        const sb = fx.Scoreboard || {};
        const isLive = batch.live || fx.Estado === "J" || String(sb.MatchStatus || "").toLowerCase() === "live";
        const score = (isLive && sb.HomeScore != null && sb.AwayScore != null) ? `${sb.HomeScore}-${sb.AwayScore}` : "";
        const rawTime = String(fx.EventTime || "").trim();
        const minute = isLive ? (/^\d+$/.test(rawTime) ? `${rawTime}'` : (rawTime || "Canlı")) : "";
        const rawDt = String(fx.FechaPlanInicioPartido || "").trim();
        const kickoff = rawDt ? `${rawDt.slice(0, 19).replace(" ", "T")}Z` : new Date().toISOString();
        const fxId = String(fx.IdPartido || normName(match).replace(/\s+/g, "-"));
        const matchId = `gamdom-${fxId}`;

        for (const mod of (fx.Modalidades || [])) {
          const modName = String(mod.Modalidad || "").trim();
          const mk = modName.toLowerCase();
          const cls = classifyStrictMarket(modName, batch.sport);
          if (!cls) continue;
          const { marketId, marketName } = cls;

          for (const oc of (mod.Ofertas || [])) {
            if (oc.Estado && oc.Estado !== "A") continue;
            const odd = Number(oc.CotizacionTicket || oc.CotizacionWeb || 0);
            if (!Number.isFinite(odd) || odd <= 1.01 || odd > 100) continue;

            const ocName = String(oc.OfertaEvento || "").trim();
            let outcome = ocName;
            if (marketId === "match_winner") {
              if (/^draw$|^x$|beraber/i.test(ocName)) outcome = "X";
              else if (normName(ocName) === normName(home)) outcome = "1";
              else if (normName(ocName) === normName(away)) outcome = "2";
            } else if (marketId.startsWith("total_")) {
              if (/^over/i.test(ocName)) outcome = "Üst";
              else if (/^under/i.test(ocName)) outcome = "Alt";
            }

            let line = null;
            if (marketId !== "match_winner") {
              const lm = String(oc.Especificador || ocName).match(/([+-]?\d+(?:\.\d+)?)/);
              if (lm) line = Number(lm[1]);
            }

            const dedupKey = `${matchId}|${marketId}|${outcome}|${line}`;
            if (seen.has(dedupKey)) continue;
            seen.add(dedupKey);

            rows.push({
              id: `gamdom-${fxId}-${marketId}-${outcome}-${line ?? ""}`.slice(0, 72),
              matchId,
              sport: batch.sport,
              league,
              match,
              home,
              away,
              fixtureNorm,
              kickoff,
              isLive,
              minute,
              score,
              marketId,
              marketName,
              marketLabel: marketName,
              line,
              outcome,
              selection: outcome,
              bookmaker: "gamdom",
              source: "gamdom",
              opening: Number(odd.toFixed(2)),
              current: Number(odd.toFixed(2)),
              dropPct: 0,
              fairProb: null,
              referenceProb: null,
              referenceOdd: null,
              evPct: null,
              lineGap: null,
              signalType: "",
              info: "",
              matchedBy: "gamdom_onebittech_api"
            });
          }
        }
      }
    }

    return rows;
  }

  function fixturesMatch(a, b) {
    if (a.sport !== b.sport) return false;
    if (a.fixtureNorm && a.fixtureNorm === b.fixtureNorm) return true;
    const ha = normName(a.home).split(" ").filter(w => w.length >= 3);
    const aa = normName(a.away).split(" ").filter(w => w.length >= 3);
    const hb = normName(b.home);
    const ab = normName(b.away);
    if (!ha.length || !aa.length) return false;
    return ha.some(t => hb.includes(t)) && aa.some(t => ab.includes(t));
  }


  // ADAPTER 6: MetaWin Live & Upcoming (OneBitTech Sportsbook API)
  async function fetchMetaWinLive() {
    const feeds = [
      { sport: "football", did: 124, mode: "V", live: true },
      { sport: "football", did: 124, mode: "T", live: false },
      { sport: "basketball", did: 8, mode: "V", live: true },
      { sport: "basketball", did: 8, mode: "T", live: false },
      { sport: "tennis", did: 200, mode: "T", live: false }
    ];
    const gHeaders = {
      Origin: "https://sb.metawin.onebittech.com",
      Referer: "https://sb.metawin.onebittech.com/",
      "Accept-Language": "en"
    };
    const batches = await Promise.all(
      feeds.map(f =>
        fetchJsonSafe(
          `https://api.metawin.onebittech.com/api/partidos?IdDeporte=${f.did}&IdProveedor=20&Modo=${f.mode}`,
          6500,
          gHeaders
        ).then(data => ({ ...f, data: Array.isArray(data) ? data : [] }))
      )
    );

    const rows = [];
    const seen = new Set();

    for (const batch of batches) {
      const sportLabel = batch.sport === "basketball" ? "Basketbol" : batch.sport === "tennis" ? "Tenis" : "Futbol";
      for (const fx of batch.data) {
        if (!fx || fx.EsOutright === "S") continue;
        const comps = fx.Competidores || [];
        let home = comps[0]?.Nombre ? String(comps[0].Nombre).trim() : "";
        let away = comps[1]?.Nombre ? String(comps[1].Nombre).trim() : "";
        if (!home || !away) {
          const parts = String(fx.Descripcion || "").split(/\s+vs\.?\s+/i);
          if (parts.length !== 2) continue;
          home = parts[0].trim();
          away = parts[1].trim();
        }
        if (!home || !away) continue;

        const match = `${home} - ${away}`;
        const fixtureNorm = `${normName(home)}|${normName(away)}`;
        const league = String(fx.InstanciaTorneo || fx.Categoria || sportLabel);
        const sb = fx.Scoreboard || {};
        const isLive = batch.live || fx.Estado === "J" || String(sb.MatchStatus || "").toLowerCase() === "live";
        const score = (isLive && sb.HomeScore != null && sb.AwayScore != null) ? `${sb.HomeScore}-${sb.AwayScore}` : "";
        const rawTime = String(fx.EventTime || "").trim();
        const minute = isLive ? (/^\d+$/.test(rawTime) ? `${rawTime}'` : (rawTime || "Canlı")) : "";
        const rawDt = String(fx.FechaPlanInicioPartido || "").trim();
        const kickoff = rawDt ? `${rawDt.slice(0, 19).replace(" ", "T")}Z` : new Date().toISOString();
        const fxId = String(fx.IdPartido || normName(match).replace(/\s+/g, "-"));
        const matchId = `metawin-${fxId}`;

        for (const mod of (fx.Modalidades || [])) {
          const modName = String(mod.Modalidad || "").trim();
          const mk = modName.toLowerCase();
          const cls = classifyStrictMarket(modName, batch.sport);
          if (!cls) continue;
          const { marketId, marketName } = cls;

          for (const oc of (mod.Ofertas || [])) {
            if (oc.Estado && oc.Estado !== "A") continue;
            const odd = Number(oc.CotizacionTicket || oc.CotizacionWeb || 0);
            if (!Number.isFinite(odd) || odd <= 1.01 || odd > 100) continue;

            const ocName = String(oc.OfertaEvento || "").trim();
            let outcome = ocName;
            if (marketId === "match_winner") {
              if (/^draw$|^x$|beraber/i.test(ocName)) outcome = "X";
              else if (normName(ocName) === normName(home)) outcome = "1";
              else if (normName(ocName) === normName(away)) outcome = "2";
            } else if (marketId.startsWith("total_")) {
              if (/^over/i.test(ocName)) outcome = "Üst";
              else if (/^under/i.test(ocName)) outcome = "Alt";
            }

            let line = null;
            if (marketId !== "match_winner") {
              const lm = String(oc.Especificador || ocName).match(/([+-]?\d+(?:\.\d+)?)/);
              if (lm) line = Number(lm[1]);
            }

            const dedupKey = `${matchId}|${marketId}|${outcome}|${line}`;
            if (seen.has(dedupKey)) continue;
            seen.add(dedupKey);

            rows.push({
              id: `metawin-${fxId}-${marketId}-${outcome}-${line ?? ""}`.slice(0, 72),
              matchId,
              sport: batch.sport,
              league,
              match,
              home,
              away,
              fixtureNorm,
              kickoff,
              isLive,
              minute,
              score,
              marketId,
              marketName,
              marketLabel: marketName,
              line,
              outcome,
              selection: outcome,
              bookmaker: "metawin",
              source: "metawin",
              opening: Number(odd.toFixed(2)),
              current: Number(odd.toFixed(2)),
              dropPct: 0,
              fairProb: null,
              referenceProb: null,
              referenceOdd: null,
              evPct: null,
              lineGap: null,
              signalType: "",
              info: "",
              matchedBy: "metawin_onebittech_api"
            });
          }
        }
      }
    }

    return rows;
  }

  function fixturesMatch(a, b) {
    if (a.sport !== b.sport) return false;
    if (a.fixtureNorm && a.fixtureNorm === b.fixtureNorm) return true;
    const ha = normName(a.home).split(" ").filter(w => w.length >= 3);
    const aa = normName(a.away).split(" ").filter(w => w.length >= 3);
    const hb = normName(b.home);
    const ab = normName(b.away);
    if (!ha.length || !aa.length) return false;
    return ha.some(t => hb.includes(t)) && aa.some(t => ab.includes(t));
  }

  try {
    const [xbetRows, iddaaRows, espnRows, stakeRows, gamdomRows, metawinRows] = await Promise.all([
      withSourceTimeout(fetchXbetDeepLive(), 11000),
      withSourceTimeout(fetchIddaa(), 5500),
      withSourceTimeout(fetchEspnReference(), 5500),
      withSourceTimeout(fetchStakeLive(), 4000),
      withSourceTimeout(fetchGamdomLive(), 4000),
      withSourceTimeout(fetchMetaWinLive(), 11000)
    ]);

    // Align canonical matchId across 1xBet, Pinnacle, İddaa, Stake & Gamdom
    const canonical = [];
    for (const r of [...xbetRows, ...espnRows, ...iddaaRows, ...stakeRows, ...gamdomRows, ...metawinRows]) {
      const hit = canonical.find(c => fixturesMatch(r, c));
      if (hit) r.matchId = hit.matchId;
      else canonical.push({ sport: r.sport, fixtureNorm: r.fixtureNorm, home: r.home, away: r.away, matchId: r.matchId });
    }

    const sharpMap = new Map();
    const sharpLineMap = new Map();
    for (const er of espnRows) {
      if (er.fairProb) sharpMap.set(`${er.matchId}|${er.marketId}|${er.outcome}`, er);
      if (er.line != null) sharpLineMap.set(`${er.matchId}|${er.marketId}`, er);
    }

    const enrichBookRow = r => {
      const ref = sharpMap.get(`${r.matchId}|${r.marketId}|${r.outcome}`);
      const lineRef = sharpLineMap.get(`${r.matchId}|${r.marketId}`);
      if (ref || lineRef) {
        const fairProb = ref?.fairProb || 0;
        const evPct = fairProb ? (fairProb * Number(r.current) - 1) * 100 : 0;
        const lineGap = (r.line != null && lineRef?.line != null) ? Math.abs(Number(r.line) - Number(lineRef.line)) : 0;
        let signalType = r.signalType || "";
        let info = r.info || "";
        if (lineGap >= 1.5) {
          signalType = "Barem Farkı";
          info = `Barem kayması: ${r.bookmaker.toUpperCase()} ${r.line} vs Keskin Referans ${lineRef.line} (${lineGap.toFixed(1)} fark!).`;
        } else if (evPct >= 2.5 && ref) {
          signalType = "Geç Kalan Yüksek Oran";
          info = `Keskin referans ${ref.current.toFixed(2)} iken ${r.bookmaker.toUpperCase()} tarafında ${r.current.toFixed(2)} kalmış (+%${evPct.toFixed(1)} avantaj).`;
        }
        return {
          ...r,
          ...(fairProb ? { referenceProb: Number(fairProb.toFixed(4)), referenceOdd: Number(ref.current), evPct: Number(evPct.toFixed(1)) } : {}),
          ...(lineGap ? { lineGap: Number(lineGap.toFixed(1)) } : {}),
          signalType,
          info
        };
      }
      if (Number(r.dropPct || 0) >= 6) {
        return {
          ...r,
          signalType: "Sert Oran Düşüşü",
          evPct: Number((r.dropPct * 0.6).toFixed(1)),
          info: `Açılış oranı ${r.opening.toFixed(2)} → ${r.current.toFixed(2)} (%${r.dropPct} sert düşüş).`
        };
      }
      return r;
    };

    const enrichedXbet = xbetRows.map(enrichBookRow);
    const enrichedIddaa = iddaaRows.map(enrichBookRow);
    const enrichedStake = stakeRows.map(enrichBookRow);
    const enrichedGamdom = gamdomRows.map(enrichBookRow);
    const enrichedMetaWin = metawinRows.map(enrichBookRow);

    // Keep ALL 1xBet main + deep sub-markets, ALL Stake & Gamdom rows, ALL sharp reference rows, and top 350 İddaa rows
    const sortedIddaa = enrichedIddaa.sort((a, b) => ((b.evPct || 0) + (b.lineGap || 0) * 3) - ((a.evPct || 0) + (a.lineGap || 0) * 3)).slice(0, 350);
    const combined = [...enrichedXbet, ...enrichedStake, ...enrichedGamdom, ...enrichedMetaWin, ...sortedIddaa, ...espnRows];

    const opportunities = combined.filter(r => Number(r.evPct || 0) >= 2.5 || Number(r.lineGap || 0) >= 1.5 || Number(r.dropPct || 0) >= 6);
    const uniqueMatches = new Set(combined.map(r => r.matchId)).size;

    const payload = {
      ok: true,
      ts: Date.now(),
      source: "multi_source_engine_v3",
      count: combined.length,
      xbetCount: enrichedXbet.length,
      stakeCount: enrichedStake.length,
      gamdomCount: enrichedGamdom.length,
      metawinCount: enrichedMetaWin.length,
      opportunitiesCount: opportunities.length,
      matchesCount: uniqueMatches,
      sourcesActive: [
        enrichedXbet.length ? "1xBet Canlı (Ana + Derin Alt Marketler)" : null,
        enrichedStake.length ? "Stake Canlı (SSR)" : null,
        enrichedGamdom.length ? "Gamdom Canlı (Futbol/Basket/Tenis)" : null,
        enrichedMetaWin.length ? "MetaWin Canlı (Futbol/Basket/Tenis)" : null,
        espnRows.length ? "Keskin Referans (13+ Lig)" : null,
        sortedIddaa.length ? "Yerel Bülten (İddaa)" : null
      ].filter(Boolean),
      records: combined
    };
    if (combined.length > 0) {
      _warmOddsCache = { ts: Date.now(), payload };
    }
    return res.status(200).json(payload);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      ts: Date.now(),
      source: "multi_source_engine_v3",
      error: String(err?.message || err),
      count: 0,
      opportunitiesCount: 0,
      matchesCount: 0,
      records: []
    });
  }
}
