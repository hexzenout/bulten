// Live Football Player Props API (/api/football-props)
// Automatically pulls today's & upcoming live Football player props from FOUR live sources:
//   1) İddaa (Goals, Shots 1+/2+/3+, SOT 1+/2+, Assists, Cards)
//   2) 1xBet / Betandyou (BetB2B V3 gameTypeId=52: Goals, 2+ Goals, Shots, SOT, Assists, Cards)
//   3) Unibet (Kambi public offering API: Goals, 2+ Goals, Shots, SOT, Assists, Cards)
//   4) Stake (SvelteKit SSR Sportradar players/goalscorers: Goals, 2+ Goals, Shots, SOT, Assists, Cards)
// Merges exact player + market + line for live multi-bookmaker odds comparison.
// Cached 5 min at Vercel edge so Football Player Props stay fresh every day with zero manual runs.

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  if (req.method === "OPTIONS") return res.status(200).end();

  const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
  const XBET_HEADERS = {
    "User-Agent": UA,
    "X-Svc-Source": "__BETTING_APP__",
    "X-app-n": "__BETTING_APP__",
    "Accept": "application/json, text/plain, */*"
  };
  const XBET_MIRRORS = [
    { base: "https://afropari.com", domain: "afropari.com", gr: 2470, ref: 300, fc: 190 },
    { base: "https://melbet.com", domain: "melbet.com", gr: 8, ref: 8, fc: 190 },
    { base: "https://linebet.com", domain: "linebet.com", gr: 65, ref: 65, fc: 190 }
  ];

  async function fetchJson(url, timeoutMs = 4200, extraHeaders = null) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers = extraHeaders || { "User-Agent": UA, "Accept": "application/json" };
      const r = await fetch(url, { headers, signal: ctrl.signal });
      if (!r.ok) return null;
      return await r.json();
    } catch (_) {
      return null;
    } finally {
      clearTimeout(t);
    }
  }

  function norm(s) {
    return String(s || "").toLowerCase()
      .replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u")
      .replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  }

  function cleanPlayerName(raw) {
    let s = String(raw || "").replace(/\(.*?\)/g, "").trim();
    if (s.includes(",")) {
      const parts = s.split(",").map(x => x.trim()).filter(Boolean);
      if (parts.length === 2) s = `${parts[1]} ${parts[0]}`;
    }
    return s.replace(/\s+/g, " ").trim();
  }

  function playerNameKeys(raw) {
    const pnorm = norm(cleanPlayerName(raw));
    if (pnorm.length < 4) return [];
    const keys = [pnorm];
    const toks = pnorm.split(" ").filter(Boolean);
    if (toks.length >= 3) {
      for (const cand of [
        `${toks[0]} ${toks[toks.length - 1]}`,
        `${toks[toks.length - 2]} ${toks[toks.length - 1]}`,
        `${toks[0]} ${toks[1]}`,
        `${toks[toks.length - 1]} ${toks[toks.length - 2]}`
      ]) {
        if (cand.length >= 5 && !keys.includes(cand)) keys.push(cand);
      }
    }
    return keys;
  }

  function mapLeague(cname) {
    const low = String(cname || "").toLowerCase();
    if (/u19|u20|u21|u23|amatör|amator|rezerv|reserve|cyber|esports|kadın|kadin|women|fem/i.test(low)) return null;
    if ((low.includes("süper lig") || low.includes("super lig") || low.includes("superlig")) && (low.includes("türk") || low.includes("turk") || !/yunan|hindistan|çin|cin|isviçre|isvicre|danimarka|sırb|sirb|malezya|ozbek|özbek|kazak/i.test(low))) return { short: "Süper Lig", group: "superlig" };
    if (low.includes("portekiz") && (low.includes("premier") || low.includes("primeira") || low.includes("1. lig"))) return { short: "Primeira Liga", group: "extra3" };
    if (low.includes("primeira") || low.includes("liga portugal")) return { short: "Primeira Liga", group: "extra3" };
    if (low.includes("premier") && (low.includes("ingilt") || low.includes("england") || !/iskoc|iskoç|ukrayna|rusya|galler|irlanda|misir|mısır|kuveyt|azerbaycan|uganda|etiyopya|kenya|gana|nijerya|kanada|singapur|hong|israil|kazak|ermeni|beyaz|belarus|portekiz|bosna|irak|bahreyn|umman|ürdün|urdun|kamboçya|malta|faroe|izlanda/i.test(low))) return { short: "Premier League", group: "top5" };
    if ((low.includes("laliga") || low.includes("la liga") || (low.includes("ispanya") && low.includes("primera"))) && !/la liga 2|laliga 2|segunda/i.test(low)) return { short: "La Liga", group: "top5" };
    if (low.includes("serie a") && !/brezil|ekvador|serie b|serie c/i.test(low)) return { short: "Serie A", group: "top5" };
    if (low.includes("bundesliga") && !/avusturya|2\.|3\.|bölgesel|bolgesel/i.test(low)) return { short: "Bundesliga", group: "top5" };
    if ((low.includes("ligue 1") || low.includes("fransa lig 1")) && !/cezayir|tunus|fildişi|fildisi|senegal/i.test(low)) return { short: "Ligue 1", group: "top5" };
    if ((low.includes("şampiyonlar") || low.includes("sampiyonlar") || low.includes("champions league")) && !/asya|afrika|amerika|concacaf|ofc/i.test(low)) return { short: "UCL", group: "uefa" };
    if (low.includes("avrupa ligi") || low.includes("europa league")) return { short: "UEL", group: "uefa" };
    if (low.includes("konferans") || low.includes("conference league")) return { short: "UECL", group: "uefa" };
    if (low.includes("championship") && !/iskoc|iskoç|irlanda|galler/i.test(low)) return { short: "Championship", group: "extra3" };
    if (low.includes("eredivisie")) return { short: "Eredivisie", group: "extra3" };
    return null;
  }

  function teamTokens(s) {
    return norm(s).split(" ").filter(w => w.length >= 3 && !["fc", "sc", "sk", "fk", "cf", "ac", "as", "cd", "ud", "rc", "real", "club", "sport", "spor", "united", "city", "athletic", "atletico", "deportivo"].includes(w));
  }

  function findMatchingIddaaMatch(home, away, startTs, iddaaMatches) {
    const th = teamTokens(home), ta = teamTokens(away);
    if (!th.length || !ta.length) return null;
    for (const m of (iddaaMatches || [])) {
      const mTs = m.kickoff ? Math.floor(new Date(m.kickoff).getTime() / 1000) : 0;
      if (startTs && mTs && Math.abs(startTs - mTs) > 4 * 3600) continue;
      const mh = teamTokens(m.home), ma = teamTokens(m.away);
      const direct = th.some(t => mh.includes(t)) && ta.some(t => ma.includes(t));
      const swapped = th.some(t => ma.includes(t)) && ta.some(t => mh.includes(t));
      if (direct || swapped) return m;
    }
    return null;
  }

  function flattenGroupEvents(eg) {
    const cols = eg?.events || [];
    const flat = [];
    for (const col of cols) {
      if (Array.isArray(col)) {
        for (const ev of col) {
          if (ev && typeof ev === "object") flat.push(ev);
        }
      } else if (col && typeof col === "object") {
        flat.push(col);
      }
    }
    return flat;
  }

  const MARKET_META = {
    anytime_goal: { label: "Gol Atar (0.5 Üst)", short: "Gol" },
    goals_2plus: { label: "2+ Gol Atar (1.5 Üst)", short: "2+ Gol" },
    assists: { label: "Asist Yapar (0.5 Üst / 1+)", short: "Asist" },
    total_shots: { label: "Toplam Şut", short: "Şut" },
    shots_on_target: { label: "İsabetli Şut", short: "İsabetli Şut" },
    player_card: { label: "Kart Görür (0.5 Üst)", short: "Kart" }
  };

  const IDDAA_ST_MAP = {
    12: "anytime_goal",
    797: "assists",
    852: "total_shots",
    799: "shots_on_target",
    794: "player_card"
  };

  const XBET_FB_GT52 = {
    119: { key: "anytime_goal", lineMode: 0.5, overT: 5869, underT: 5870 },
    737: { key: "goals_2plus", lineMode: 1.5, overT: 1444, underT: 1445 },
    2732: { key: "assists", lineMode: 0.5, overT: 3545, underT: 3546 },
    3201: { key: "player_card", lineMode: 0.5, overT: 4365, underT: 4366 },
    3217: { key: "shots_on_target", lineMode: "param", overT: 4416, underT: 4417 },
    3357: { key: "total_shots", lineMode: "param", overT: 4650, underT: 4651 }
  };

  function formatMarketLabel(mkey, line) {
    const meta = MARKET_META[mkey] || { label: mkey, short: mkey };
    if (mkey === "total_shots" || mkey === "shots_on_target") {
      const cnt = Math.round(Number(line) + 0.5);
      return `${meta.label} (${Number(line).toFixed(1)} Üst / ${cnt}+)`;
    }
    return meta.label;
  }

  async function scanIddaaFootball() {
    const nowSec = Math.floor(Date.now() / 1000);
    const maxSec = nowSec + 72 * 3600;
    const [compData, evData] = await Promise.all([
      fetchJson("https://sportsbookv2.iddaa.com/sportsbook/competitions", 4000),
      fetchJson("https://sportsbookv2.iddaa.com/sportsbook/events?st=1&type=0&version=0", 4500)
    ]);

    const compMap = new Map();
    for (const c of (compData?.data || [])) {
      if (c && c.i != null) compMap.set(String(c.i), String(c.n || ""));
    }

    const rawEvents = (evData?.data?.events || []).filter(e => {
      if (!e || !e.i || !e.hn || !e.an) return false;
      const ts = Number(e.d || 0);
      if (ts && (ts < nowSec - 3600 || ts > maxSec)) return false;
      const cname = compMap.get(String(e.ci || "")) || "";
      return Boolean(mapLeague(cname));
    });

    rawEvents.sort((a, b) => Number(b.mc || b.mbc || (b.m?.length || 0)) - Number(a.mc || a.mbc || (a.m?.length || 0)));
    const targetEvents = rawEvents.slice(0, 26);

    const dets = await Promise.all(targetEvents.map(async ev => {
      const det = await fetchJson(`https://sportsbookv2.iddaa.com/sportsbook/event/${ev.i}`, 3500);
      return { ev, det };
    }));

    const outMatches = [];
    const outProps = [];
    const seenIds = new Set();

    for (const { ev, det } of dets) {
      const mkts = det?.data?.m || [];
      const cname = compMap.get(String(ev.ci || "")) || "Futbol";
      const lg = mapLeague(cname);
      if (!lg) continue;
      const home = String(ev.hn || "").trim();
      const away = String(ev.an || "").trim();
      const matchName = `${home} - ${away}`;
      const kickoff = ev.d ? new Date(Number(ev.d) * 1000).toISOString() : "";
      const eventId = `fb-live-iddaa-${ev.i}`;
      let matchPropsCount = 0;

      for (const m of mkts) {
        const mkey = IDDAA_ST_MAP[m?.st];
        if (!mkey) continue;
        const meta = MARKET_META[mkey];
        for (const o of (m.o || [])) {
          const rawName = String(o?.n || "").trim();
          const oddVal = Number(o?.odd);
          if (!rawName || !Number.isFinite(oddVal) || oddVal < 1.04 || oddVal > 28) continue;
          const pm = rawName.match(/^(.+?)\s+(\d+)\+\s*$/);
          const cnt = pm ? Number(pm[2]) : null;
          const cleanPlayer = cleanPlayerName(pm ? pm[1] : rawName);
          if (cleanPlayer.length < 4) continue;
          const line = cnt ? Number((cnt - 0.5).toFixed(1)) : 0.5;
          const pid = `fb-live-${ev.i}-${norm(cleanPlayer).replace(/\s+/g, "_")}-${mkey}-${String(line).replace(".", "_")}`;
          if (seenIds.has(pid)) continue;
          seenIds.add(pid);
          matchPropsCount += 1;

          const oddFixed = Number(oddVal.toFixed(2));
          outProps.push({
            id: pid,
            sport: "football",
            league: cname,
            leagueShort: lg.short,
            leagueGroup: lg.group,
            eventId,
            match: matchName,
            home,
            away,
            kickoff,
            isLive: false,
            athleteId: norm(cleanPlayer),
            player: cleanPlayer,
            team: "",
            pos: "",
            playerOut: "",
            marketKey: mkey,
            marketLabel: formatMarketLabel(mkey, line),
            marketShort: meta.short,
            line,
            openLine: line,
            lineMove: 0,
            overOdd: oddFixed,
            underOdd: null,
            bookmaker: "İddaa",
            books: [{
              book: "İddaa",
              status: "live_prop",
              overOdd: oddFixed,
              underOdd: null,
              targetOdd: oddFixed,
              url: "https://www.iddaa.com/program/futbol"
            }],
            openBookNames: ["İddaa"],
            bestBook: "İddaa",
            bestBookOdd: oddFixed,
            bestBookUrl: "https://www.iddaa.com/program/futbol",
            last5: [],
            last10: [],
            gamesCount: 0,
            recSide: "",
            recPct: 0,
            recHitStr: "",
            ladder: []
          });
        }
      }

      if (matchPropsCount > 0) {
        outMatches.push({
          eventId,
          sport: "football",
          league: cname,
          leagueShort: lg.short,
          leagueGroup: lg.group,
          match: matchName,
          home,
          away,
          kickoff,
          isLive: false,
          propsCount: matchPropsCount
        });
      }
    }

    return { matches: outMatches, props: outProps };
  }

  async function scanXbetFootball(iddaaMatchesRef = []) {
    const nowSec = Math.floor(Date.now() / 1000);
    const maxSec = nowSec + 72 * 3600;
    let activeMirror = null;
    let rawGames = [];

    for (const mir of XBET_MIRRORS) {
      const topUrl = `${mir.base}/service-api/main-line-feed/v3/topgames1x2?cfView=3&count=50&country=${mir.fc}&fcountry=${mir.fc}&gr=${mir.gr}&grMode=4&lng=tr&ref=${mir.ref}&sportIds=1`;
      const data = await fetchJson(topUrl, 3800, XBET_HEADERS);
      const items = Array.isArray(data) ? data : (data?.items || data?.data || []);
      if (Array.isArray(items) && items.length > 0) {
        activeMirror = mir;
        rawGames = items;
        break;
      }
    }

    if (!activeMirror || !rawGames.length) return { mirror: null, rows: [] };

    const targetGames = [];
    const seenGids = new Set();
    for (const item of rawGames) {
      const gid = item?.id || item?.I;
      if (!gid || seenGids.has(gid)) continue;
      const startTs = Number(item?.startTs || item?.S || 0);
      if (startTs && (startTs < nowSec - 3600 || startTs > maxSec)) continue;
      const league = String(item?.liga?.name || item?.L || "").trim();
      const home = String(item?.opponent1?.fullName || item?.O1 || "").trim();
      const away = String(item?.opponent2?.fullName || item?.O2 || "").trim();
      if (!home || !away) continue;
      if (/cyber|siber|esport|e-?sport|virtual|sanal|fifa|efootball|pes\b|2k\b|sim\b|simulated|short|3x3|4x4|5x5|u19|u20|u21|u23|amatör|amator|rezerv|reserve|kadın|kadin|women|fem|\(w\)|\(k\)/i.test(`${league} ${home} ${away}`)) continue;
      const matchedIddaa = findMatchingIddaaMatch(home, away, startTs, iddaaMatchesRef);
      const lg = mapLeague(league) || (matchedIddaa ? { short: matchedIddaa.leagueShort, group: matchedIddaa.leagueGroup } : null);
      if (!lg) continue;
      seenGids.add(gid);
      targetGames.push({ gid, league: matchedIddaa?.league || league, lg, home, away, startTs, priority: matchedIddaa ? 0 : 1 });
    }
    targetGames.sort((a, b) => a.priority - b.priority);

    const inspectGames = targetGames.slice(0, 18);
    const results = await Promise.all(inspectGames.map(async g => {
      const { base, gr, ref, fc } = activeMirror;
      const infoUrl = `${base}/service-api/main-line-feed/v3/gameInfo?country=${fc}&fcountry=${fc}&gameId=${g.gid}&gr=${gr}&lng=tr&ref=${ref}`;
      const evUrl = `${base}/service-api/main-line-feed/v3/gameEvents?cfView=3&countEvents=1200&country=${fc}&fcountry=${fc}&gameId=${g.gid}&gr=${gr}&grMode=4&lng=tr&marketType=1&ref=${ref}`;
      const [infoData, evData] = await Promise.all([
        fetchJson(infoUrl, 3200, XBET_HEADERS),
        fetchJson(evUrl, 3400, XBET_HEADERS)
      ]);
      if (!infoData || !evData) return [];

      const sgMeta = new Map();
      for (const sg of (infoData.subGamesForMainGame || [])) {
        if (sg && sg.id) sgMeta.set(Number(sg.id), sg);
      }

      const pairMap = new Map();
      for (const sg of (evData.subGamesForMainGame || [])) {
        const meta = sgMeta.get(Number(sg?.id || 0));
        if (!meta || meta.gameTypeId !== 52 || meta.period) continue;
        for (const eg of (sg.eventGroups || [])) {
          const spec = XBET_FB_GT52[eg?.groupId];
          if (!spec) continue;
          for (const ev of flattenGroupEvents(eg)) {
            const evT = ev?.type;
            if (evT !== spec.overT && evT !== spec.underT) continue;
            const rawPlayer = String(ev?.playerName || ev?.player?.name || "").trim();
            if (!rawPlayer || rawPlayer.includes("/")) continue;
            const cf = Number(ev?.cf);
            if (!Number.isFinite(cf) || cf < 1.03 || cf > 28) continue;
            let lval;
            if (typeof spec.lineMode === "number") {
              lval = Number(spec.lineMode.toFixed(1));
            } else {
              const rawP = Number(ev?.parameter);
              if (!Number.isFinite(rawP)) continue;
              lval = Number(rawP.toFixed(1));
            }
            const cleanP = cleanPlayerName(rawPlayer);
            if (cleanP.length < 4) continue;
            const pk = `${cleanP}|${spec.key}|${lval.toFixed(1)}`;
            const slot = pairMap.get(pk) || { player: cleanP, mkey: spec.key, line: lval, overOdd: null, underOdd: null };
            const fv = Number(cf.toFixed(2));
            if (evT === spec.overT) slot.overOdd = fv;
            else if (evT === spec.underT) slot.underOdd = fv;
            pairMap.set(pk, slot);
          }
        }
      }

      return [...pairMap.values()]
        .filter(s => s.overOdd != null)
        .map(s => ({ ...s, game: g }));
    }));

    return { mirror: activeMirror.domain, rows: results.flat() };
  }

  async function fetchText(url, timeoutMs = 3800) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*" },
        signal: ctrl.signal
      });
      if (!r.ok) return "";
      return await r.text();
    } catch (_) {
      return "";
    } finally {
      clearTimeout(t);
    }
  }

  async function scanUnibetFootball(iddaaMatchesRef = []) {
    const nowSec = Math.floor(Date.now() / 1000);
    const maxSec = nowSec + 72 * 3600;
    const KAMBI_LEAGUES = [
      { path: "football/turkey/super_lig/all", short: "Süper Lig", group: "superlig", label: "Süper Lig" },
      { path: "football/england/premier_league/all", short: "Premier League", group: "top5", label: "Premier League" },
      { path: "football/spain/la_liga/all", short: "La Liga", group: "top5", label: "La Liga" },
      { path: "football/italy/serie_a/all", short: "Serie A", group: "top5", label: "Serie A" },
      { path: "football/germany/bundesliga/all", short: "Bundesliga", group: "top5", label: "Bundesliga" },
      { path: "football/france/ligue_1/all", short: "Ligue 1", group: "top5", label: "Ligue 1" },
      { path: "football/champions_league/all/all", short: "UCL", group: "uefa", label: "UEFA Champions League" },
      { path: "football/europa_league/all/all", short: "UEL", group: "uefa", label: "UEFA Europa League" },
      { path: "football/europa_conference_league/all/all", short: "UECL", group: "uefa", label: "UEFA Conference League" },
      { path: "football/england/the_championship/all", short: "Championship", group: "extra3", label: "Championship" },
      { path: "football/netherlands/eredivisie/all", short: "Eredivisie", group: "extra3", label: "Eredivisie" },
      { path: "football/portugal/primeira_liga/all", short: "Primeira Liga", group: "extra3", label: "Primeira Liga" }
    ];

    const listBatches = await Promise.all(KAMBI_LEAGUES.map(async lg => {
      const d = await fetchJson(`https://eu-offering-api.kambicdn.com/offering/v2018/ub/listView/${lg.path}/matches.json?lang=en_GB&market=ZZ`, 3200);
      return { lg, events: d?.events || [] };
    }));

    const targetGames = [];
    const seenIds = new Set();
    for (const { lg, events } of listBatches) {
      for (const item of events) {
        const ev = item?.event;
        if (!ev || !ev.id || seenIds.has(ev.id)) continue;
        const startTs = ev.start ? Math.floor(new Date(ev.start).getTime() / 1000) : 0;
        if (startTs && (startTs < nowSec - 3600 || startTs > maxSec)) continue;
        const home = String(ev.homeName || "").trim();
        const away = String(ev.awayName || "").trim();
        if (!home || !away) continue;
        if (/u19|u20|u21|u23|women|reserves|cyber|esports/i.test(`${home} ${away}`)) continue;
        seenIds.add(ev.id);
        const matchedIddaa = findMatchingIddaaMatch(home, away, startTs, iddaaMatchesRef);
        targetGames.push({
          gid: ev.id,
          league: matchedIddaa?.league || lg.label,
          lg: { short: matchedIddaa?.leagueShort || lg.short, group: matchedIddaa?.leagueGroup || lg.group },
          home,
          away,
          startTs,
          priority: matchedIddaa ? 0 : 1
        });
      }
    }
    targetGames.sort((a, b) => (a.priority - b.priority) || (a.startTs - b.startTs));

    const inspectGames = targetGames.slice(0, 18);
    const results = await Promise.all(inspectGames.map(async g => {
      const det = await fetchJson(`https://eu-offering-api.kambicdn.com/offering/v2018/ub/betoffer/event/${g.gid}.json?lang=en_GB&market=ZZ&includeParticipants=true`, 3200);
      const bos = det?.betOffers || [];
      if (!bos.length) return [];

      const pairMap = new Map();
      for (const bo of bos) {
        if (bo?.betOfferType?.name !== "Player Occurrence Line") continue;
        const lbl = String(bo?.criterion?.label || "").trim();
        const low = lbl.toLowerCase();
        if (/1st half|2nd half|first half|second half|0:00|penalty|header|outside|red card|or give|or get|1st goalscorer|last goalscorer|at least 3|at least 4/i.test(low)) continue;

        let mkey = "";
        let fixedLine = null;
        if (low === "to score") { mkey = "anytime_goal"; fixedLine = 0.5; }
        else if (low === "to score at least 2 goals") { mkey = "goals_2plus"; fixedLine = 1.5; }
        else if (low.startsWith("to give an assist")) { mkey = "assists"; fixedLine = 0.5; }
        else if (low === "to get a card") { mkey = "player_card"; fixedLine = 0.5; }
        else if (low.startsWith("player's shots on target") || low.startsWith("player’s shots on target")) { mkey = "shots_on_target"; }
        else if (low.startsWith("player's shots") || low.startsWith("player’s shots")) { mkey = "total_shots"; }
        if (!mkey) continue;

        for (const oc of (bo.outcomes || [])) {
          if (oc?.status !== "OPEN") continue;
          const rawPlayer = String(oc?.participant || "").trim();
          if (!rawPlayer) continue;
          const cleanP = cleanPlayerName(rawPlayer);
          if (cleanP.length < 4) continue;
          const rawOdd = Number(oc?.odds);
          if (!Number.isFinite(rawOdd) || rawOdd <= 1020) continue;
          const oddVal = Number((rawOdd / 1000).toFixed(2));
          if (oddVal < 1.03 || oddVal > 28) continue;

          const side = String(oc?.label || "").toLowerCase();
          if (side !== "over" && side !== "under" && side !== "yes") continue;

          let lval = fixedLine;
          if (lval == null) {
            const rawLine = Number(oc?.line);
            if (!Number.isFinite(rawLine) || rawLine <= 0) continue;
            lval = Number((rawLine / 1000).toFixed(1));
          }

          const pk = `${cleanP}|${mkey}|${lval.toFixed(1)}`;
          const slot = pairMap.get(pk) || { player: cleanP, mkey, line: lval, overOdd: null, underOdd: null };
          if (side === "under") slot.underOdd = oddVal;
          else slot.overOdd = oddVal;
          pairMap.set(pk, slot);
        }
      }

      return [...pairMap.values()]
        .filter(s => s.overOdd != null)
        .map(s => ({ ...s, game: g }));
    }));

    return { rows: results.flat() };
  }

  async function scanStakeFootball(iddaaMatchesRef = []) {
    const STAKE_BASE = "https://stake3117.com";
    const STAKE_LEAGUES = [
      { path: "/tr/sports/soccer/england/premier-league", short: "Premier League", group: "top5", label: "Premier League" },
      { path: "/tr/sports/soccer/spain/la-liga", short: "La Liga", group: "top5", label: "La Liga" },
      { path: "/tr/sports/soccer/italy/serie-a", short: "Serie A", group: "top5", label: "Serie A" },
      { path: "/tr/sports/soccer/germany/bundesliga", short: "Bundesliga", group: "top5", label: "Bundesliga" },
      { path: "/tr/sports/soccer/france/ligue-1", short: "Ligue 1", group: "top5", label: "Ligue 1" },
      { path: "/tr/sports/soccer/international-clubs/uefa-champions-league", short: "UCL", group: "uefa", label: "UEFA Champions League" },
      { path: "/tr/sports/soccer/international-clubs/uefa-europa-league", short: "UEL", group: "uefa", label: "UEFA Europa League" }
    ];

    function findFixtureLists(node, out) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const it of node) findFixtureLists(it, out);
        return;
      }
      if (Array.isArray(node.fixtureList)) {
        for (const fx of node.fixtureList) {
          if (fx && typeof fx === "object") out.push(fx);
        }
      }
      for (const v of Object.values(node)) {
        if (v && typeof v === "object") findFixtureLists(v, out);
      }
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const maxSec = nowSec + 72 * 3600;
    const pageBatches = await Promise.all(STAKE_LEAGUES.map(async lg => {
      const html = await fetchText(`${STAKE_BASE}${lg.path}`, 3200);
      if (!html) return [];
      const fl = [];
      const re = /<script type="application\/json" data-sveltekit-fetched[^>]*>([\s\S]*?)<\/script>/g;
      let m;
      while ((m = re.exec(html)) !== null) {
        try {
          const blob = JSON.parse(m[1]);
          const body = typeof blob?.body === "string" ? JSON.parse(blob.body) : blob;
          findFixtureLists(body, fl);
        } catch (_) {}
      }
      return fl.map(fx => ({ lg, fx }));
    }));

    const targetGames = [];
    const seenSlugs = new Set();
    for (const { lg, fx } of pageBatches.flat()) {
      const slug = String(fx?.slug || "").trim();
      const comps = fx?.data?.competitors || [];
      if (!slug || comps.length < 2 || seenSlugs.has(slug)) continue;
      const home = String(comps[0]?.name || "").trim();
      const away = String(comps[1]?.name || "").trim();
      if (!home || !away) continue;
      const startTs = fx?.data?.startTime ? Math.floor(new Date(fx.data.startTime).getTime() / 1000) : 0;
      if (startTs && (startTs < nowSec - 3600 || startTs > maxSec)) continue;
      seenSlugs.add(slug);
      const matchedIddaa = findMatchingIddaaMatch(home, away, startTs, iddaaMatchesRef);
      targetGames.push({
        gid: slug,
        url: `${STAKE_BASE}${lg.path}/${slug}`,
        league: matchedIddaa?.league || lg.label,
        lg: { short: matchedIddaa?.leagueShort || lg.short, group: matchedIddaa?.leagueGroup || lg.group },
        home,
        away,
        startTs,
        priority: matchedIddaa ? 0 : 1
      });
    }
    targetGames.sort((a, b) => (a.priority - b.priority) || (a.startTs - b.startTs));

    const inspectGames = targetGames.slice(0, 12);
    const plusRe = /\s+(\d+)\+\s*$/;
    const orMoreRe = /(\d+)\s+or\s+more/i;

    const results = await Promise.all(inspectGames.map(async g => {
      const html = await fetchText(g.url, 3200);
      if (!html) return [];
      const pairMap = new Map();
      const re = /<script type="application\/json" data-sveltekit-fetched[^>]*>([\s\S]*?)<\/script>/g;
      let m;
      while ((m = re.exec(html)) !== null) {
        try {
          const blob = JSON.parse(m[1]);
          const body = typeof blob?.body === "string" ? JSON.parse(blob.body) : blob;
          const sf = body?.data?.slugFixture;
          if (!sf || typeof sf !== "object") continue;
          for (const grp of (sf.groups || [])) {
            if (grp?.name !== "players" && grp?.name !== "goalscorers") continue;
            for (const tmpl of (grp.templates || [])) {
              const eid = String(tmpl?.extId || "");
              const tname = String(tmpl?.name || "");
              for (const mk of (tmpl.markets || [])) {
                if (mk?.status && mk.status !== "active") continue;
                for (const oc of (mk.outcomes || [])) {
                  if (!oc || oc.active === false) continue;
                  const rawName = String(oc.name || "").trim();
                  const oddF = Number(oc.odds);
                  if (!rawName || !Number.isFinite(oddF) || oddF < 1.03 || oddF > 28) continue;
                  const pm = rawName.match(plusRe);
                  const cntVal = pm ? Number(pm[1]) : null;
                  const cleanP = cleanPlayerName(pm ? rawName.slice(0, pm.index) : rawName);
                  if (cleanP.length < 4) continue;

                  let mkey = "";
                  let lval = 0.5;
                  if (eid === "40") { mkey = "anytime_goal"; lval = 0.5; }
                  else if (eid === "775" && (cntVal === 1 || cntVal === 2)) {
                    mkey = cntVal === 1 ? "anytime_goal" : "goals_2plus";
                    lval = cntVal === 1 ? 0.5 : 1.5;
                  }
                  else if (eid === "7121") { mkey = "goals_2plus"; lval = 1.5; }
                  else if (eid === "776" && cntVal) { mkey = "total_shots"; lval = Number((cntVal - 0.5).toFixed(1)); }
                  else if (["16136", "16137", "16138", "16139"].includes(eid)) {
                    const om = tname.match(orMoreRe);
                    if (om) { mkey = "total_shots"; lval = Number((Number(om[1]) - 0.5).toFixed(1)); }
                  }
                  else if (eid === "777" && cntVal) { mkey = "shots_on_target"; lval = Number((cntVal - 0.5).toFixed(1)); }
                  else if (["16143", "16144", "16145", "16146"].includes(eid)) {
                    const om = tname.match(orMoreRe);
                    if (om) { mkey = "shots_on_target"; lval = Number((Number(om[1]) - 0.5).toFixed(1)); }
                  }
                  else if (eid === "770" && cntVal === 1) { mkey = "assists"; lval = 0.5; }
                  else if (["1191", "1628", "7143"].includes(eid) && (cntVal == null || cntVal === 1)) {
                    mkey = "player_card"; lval = 0.5;
                  }
                  if (!mkey) continue;

                  const pk = `${cleanP}|${mkey}|${lval.toFixed(1)}`;
                  const oddFixed = Number(oddF.toFixed(2));
                  const prev = pairMap.get(pk);
                  if (!prev || oddFixed > prev.overOdd) {
                    pairMap.set(pk, { player: cleanP, mkey, line: lval, overOdd: oddFixed, underOdd: null, bookUrl: g.url });
                  }
                }
              }
            }
          }
        } catch (_) {}
      }
      return [...pairMap.values()].map(s => ({ ...s, game: g }));
    }));

    return { rows: results.flat() };
  }

  try {
    const iddaaRes = await scanIddaaFootball();
    const [xbetRes, unibetRes, stakeRes] = await Promise.all([
      scanXbetFootball(iddaaRes.matches),
      scanUnibetFootball(iddaaRes.matches),
      scanStakeFootball(iddaaRes.matches)
    ]);

    const matches = [...iddaaRes.matches];
    const props = [...iddaaRes.props];
    const matchKeySet = new Set(matches.map(m => `${norm(m.home)}|${norm(m.away)}`));

    // Index existing İddaa props by all player name keys + market + exact line
    const propIndex = new Map();
    for (const p of props) {
      const lk = Number(p.line || 0).toFixed(1);
      for (const pk of playerNameKeys(p.player)) {
        const key = `${pk}|${p.marketKey}|${lk}`;
        if (!propIndex.has(key)) propIndex.set(key, p);
      }
    }

    function mergeBookRows(bookName, defaultBookUrl, rows, idPrefix) {
      let matchedCount = 0;
      let addedCount = 0;
      for (const xr of (rows || [])) {
        const lk = Number(xr.line || 0).toFixed(1);
        const pkeys = playerNameKeys(xr.player);
        let existing = null;
        for (const pk of pkeys) {
          const hit = propIndex.get(`${pk}|${xr.mkey}|${lk}`);
          if (hit) {
            existing = hit;
            break;
          }
        }

        const bookEntry = {
          book: bookName,
          status: "live_prop",
          overOdd: xr.overOdd,
          underOdd: xr.underOdd ?? null,
          targetOdd: xr.overOdd,
          url: xr.bookUrl || defaultBookUrl
        };

        if (existing) {
          const others = (existing.books || []).filter(b => b.book !== bookName);
          const nextBooks = [...others, bookEntry].sort((a, b) => Number(b.targetOdd || b.overOdd || 0) - Number(a.targetOdd || a.overOdd || 0));
          existing.books = nextBooks;
          existing.openBookNames = nextBooks.map(b => b.book);
          const top = nextBooks[0];
          if (top) {
            existing.bestBook = top.book;
            existing.bestBookOdd = top.targetOdd || top.overOdd;
            existing.bestBookUrl = top.url || existing.bestBookUrl;
            existing.overOdd = top.overOdd;
            existing.underOdd = top.underOdd ?? existing.underOdd ?? null;
          }
          matchedCount += 1;
        } else {
          const g = xr.game;
          const meta = MARKET_META[xr.mkey] || { label: xr.mkey, short: xr.mkey };
          const kickoff = g.startTs ? new Date(g.startTs * 1000).toISOString() : "";
          const matchedExistingMatch = findMatchingIddaaMatch(g.home, g.away, g.startTs, matches);
          let eventId = matchedExistingMatch ? matchedExistingMatch.eventId : `fb-live-${idPrefix}-${g.gid}`;
          const canonicalHome = matchedExistingMatch ? matchedExistingMatch.home : g.home;
          const canonicalAway = matchedExistingMatch ? matchedExistingMatch.away : g.away;
          const canonicalMatch = matchedExistingMatch ? matchedExistingMatch.match : `${g.home} - ${g.away}`;
          const canonicalLeague = matchedExistingMatch ? matchedExistingMatch.league : g.league;
          const canonicalLgShort = matchedExistingMatch ? matchedExistingMatch.leagueShort : g.lg.short;
          const canonicalLgGroup = matchedExistingMatch ? matchedExistingMatch.leagueGroup : g.lg.group;
          if (matchedExistingMatch) {
            matchedExistingMatch.propsCount = Number(matchedExistingMatch.propsCount || 0) + 1;
          } else {
            const mk = `${norm(g.home)}|${norm(g.away)}`;
            if (!matchKeySet.has(mk)) {
              matchKeySet.add(mk);
              matches.push({
                eventId,
                sport: "football",
                league: canonicalLeague,
                leagueShort: canonicalLgShort,
                leagueGroup: canonicalLgGroup,
                match: canonicalMatch,
                home: canonicalHome,
                away: canonicalAway,
                kickoff,
                isLive: false,
                propsCount: 1
              });
            } else {
              const foundM = matches.find(m => `${norm(m.home)}|${norm(m.away)}` === mk);
              if (foundM) {
                eventId = foundM.eventId;
                foundM.propsCount = Number(foundM.propsCount || 0) + 1;
              }
            }
          }
          const newProp = {
            id: `fb-live-${idPrefix}-${g.gid}-${norm(xr.player).replace(/\s+/g, "_")}-${xr.mkey}-${String(xr.line).replace(".", "_")}`,
            sport: "football",
            league: canonicalLeague,
            leagueShort: canonicalLgShort,
            leagueGroup: canonicalLgGroup,
            eventId,
            match: canonicalMatch,
            home: canonicalHome,
            away: canonicalAway,
            kickoff,
            isLive: false,
            athleteId: norm(xr.player),
            player: xr.player,
            team: "",
            pos: "",
            playerOut: "",
            marketKey: xr.mkey,
            marketLabel: formatMarketLabel(xr.mkey, xr.line),
            marketShort: meta.short,
            line: xr.line,
            openLine: xr.line,
            lineMove: 0,
            overOdd: xr.overOdd,
            underOdd: xr.underOdd ?? null,
            bookmaker: bookName,
            books: [bookEntry],
            openBookNames: [bookName],
            bestBook: bookName,
            bestBookOdd: xr.overOdd,
            bestBookUrl: bookEntry.url,
            last5: [],
            last10: [],
            gamesCount: 0,
            recSide: "",
            recPct: 0,
            recHitStr: "",
            ladder: []
          };
          props.push(newProp);
          for (const pk of pkeys) {
            const key = `${pk}|${xr.mkey}|${lk}`;
            if (!propIndex.has(key)) propIndex.set(key, newProp);
          }
          addedCount += 1;
        }
      }
      return { matchedCount, addedCount };
    }

    const xbStats = mergeBookRows("1xBet / Betandyou", "/api/book-redirect?book=1xbet", xbetRes.rows, "xb");
    const ubStats = mergeBookRows("Unibet", "/api/book-redirect?book=unibet", unibetRes.rows, "ub");
    const stStats = mergeBookRows("Stake", "/api/book-redirect?book=stake", stakeRes.rows, "st");

    return res.status(200).json({
      version: "v1363-live-football-props-4books",
      generatedAt: new Date().toISOString(),
      matchesCount: matches.length,
      totalProps: props.length,
      sources: {
        iddaa: iddaaRes.props.length,
        xbetMirror: xbetRes.mirror,
        xbetTotal: (xbetRes.rows || []).length,
        xbetMatched: xbStats.matchedCount,
        xbetAdded: xbStats.addedCount,
        unibetTotal: (unibetRes.rows || []).length,
        unibetMatched: ubStats.matchedCount,
        unibetAdded: ubStats.addedCount,
        stakeTotal: (stakeRes.rows || []).length,
        stakeMatched: stStats.matchedCount,
        stakeAdded: stStats.addedCount
      },
      matches,
      props
    });
  } catch (err) {
    return res.status(500).json({ error: "Live football props failed", detail: String(err?.message || err) });
  }
}
