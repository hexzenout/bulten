const _isYouthFootball = (h = '', a = '', l = '') => /\b(u23|u21|u19|u18|u17|u16|sub-?23|sub-?21|sub-?19)\b/i.test(`${h} ${a} ${l}`);
// Live NBA Player Props, Last-5/10 Form & Alternate Ladder API (/api/nba-props)
// Fetches DraftKings live NBA player props via ESPN Core API + real player game logs + star injury boosts.

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=180, stale-while-revalidate=360");
  if (req.method === "OPTIONS") return res.status(200).end();

  const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

  const PROP_META = {
    "1": { key: "points", label: "Sayı (Puan)", short: "Sayı", step: 2, stat: "PTS" },
    "3": { key: "rebounds", label: "Ribaund", short: "Ribaund", step: 1, stat: "REB" },
    "2": { key: "assists", label: "Asist", short: "Asist", step: 1, stat: "AST" },
    "4": { key: "threes", label: "Üçlük (3PT)", short: "3PT", step: 1, stat: "3PT" },
    "5": { key: "steals", label: "Top Çalma", short: "Top Çalma", step: 1, stat: "STL" },
    "6": { key: "blocks", label: "Blok", short: "Blok", step: 1, stat: "BLK" },
    "88": { key: "pts_reb", label: "Puan + Ribaund", short: "P+R", step: 2, stat: "PTS+REB" },
    "87": { key: "pts_ast", label: "Puan + Asist", short: "P+A", step: 2, stat: "PTS+AST" },
    "89": { key: "ast_reb", label: "Asist + Ribaund", short: "A+R", step: 2, stat: "AST+REB" },
    "90": { key: "pra", label: "Puan + Ribaund + Asist", short: "PRA", step: 3, stat: "PRA" },
    "91": { key: "stl_blk", label: "Top Çalma + Blok", short: "Ç+B", step: 1, stat: "STL+BLK" },
    "92": { key: "dd", label: "Double-Double", short: "DD", step: 0, stat: "DD" },
    "93": { key: "td", label: "Triple-Double", short: "TD", step: 0, stat: "TD" }
  };

  async function fetchJson(url, timeoutMs = 5000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, "Accept": "application/json" }, signal: ctrl.signal });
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

  function parseMade(v) {
    const s = String(v || "").split("-")[0];
    return Number(s) || 0;
  }

  function buildLadder(line, step, vals10) {
    if (!vals10.length || step <= 0) return [];
    const n = vals10.length;
    const out = [];
    const seen = new Set();
    for (const off of [-2 * step, -step, 0, step, 2 * step]) {
      const alt = Number((line + off).toFixed(1));
      if (alt < 0.5 || seen.has(alt)) continue;
      seen.add(alt);
      const hitsOver = vals10.filter(v => v > alt).length;
      const pctOver = Math.round((hitsOver / n) * 100);
      const pEmp = Math.max(0.06, Math.min(0.94, hitsOver / n));
      out.push({ line: alt, isMain: Math.abs(off) < 0.01, hitsOver, total: n, pctOver, estOdd: Number((1 / pEmp).toFixed(2)) });
    }
    return out;
  }

  function teamTokens(s) {
    return norm(s).split(" ").filter(w => w.length >= 3 && !["los", "new", "san", "the", "city", "club", "basketball", "basket"].includes(w));
  }

  function matchesByTeamAndTime(h1, a1, ts1Sec, refGames) {
    const th1 = teamTokens(h1), ta1 = teamTokens(a1);
    if (!th1.length || !ta1.length) return false;
    for (const g of (refGames || [])) {
      if (ts1Sec && g.tsSec && Math.abs(ts1Sec - g.tsSec) > 4 * 3600) continue;
      const direct = th1.some(t => g.hToks.includes(t)) && ta1.some(t => g.aToks.includes(t));
      const swapped = th1.some(t => g.aToks.includes(t)) && ta1.some(t => g.hToks.includes(t));
      if (direct || swapped) return true;
    }
    return false;
  }

  try {
    const sb = await fetchJson("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard", 5000);
    const events = (sb?.events || []).filter(e => e?.competitions?.[0]?.status?.type?.state !== "post");
    const espnRefGames = events.map(ev => {
      const comps = ev?.competitions?.[0]?.competitors || [];
      const hC = comps.find(c => c.homeAway === "home") || comps[0] || {};
      const aC = comps.find(c => c.homeAway === "away") || comps[1] || {};
      const hName = `${hC.team?.displayName || ""} ${hC.team?.shortDisplayName || ""} ${hC.team?.location || ""}`;
      const aName = `${aC.team?.displayName || ""} ${aC.team?.shortDisplayName || ""} ${aC.team?.location || ""}`;
      const tsSec = ev.date ? Math.floor(new Date(ev.date).getTime() / 1000) : 0;
      return { hToks: teamTokens(hName), aToks: teamTokens(aName), tsSec };
    });

    const IDDAA_NBA_ST = { 831: "points", 832: "rebounds", 833: "assists", 834: "steals", 835: "blocks", 836: "threes" };
    const IDDAA_MKEY_META = {
      points: { label: "Sayı (Puan)", short: "Sayı" },
      rebounds: { label: "Ribaund", short: "Ribaund" },
      assists: { label: "Asist", short: "Asist" },
      threes: { label: "Üçlük (3PT)", short: "3PT" },
      steals: { label: "Top Çalma", short: "Top Çalma" },
      blocks: { label: "Blok", short: "Blok" }
    };
    async function fetchIddaaNbaProps() {
      const map = new Map();
      const extraMatches = [];
      const extraProps = [];
      try {
        const [compData, bkPre, bkLive] = await Promise.all([
          fetchJson("https://sportsbookv2.iddaa.com/sportsbook/competitions", 3500),
          fetchJson("https://sportsbookv2.iddaa.com/sportsbook/events?st=2&type=0&version=0", 3800),
          fetchJson("https://sportsbookv2.iddaa.com/sportsbook/events?st=2&type=1&version=0", 3200)
        ]);
        const compMap = new Map((compData?.data || []).filter(c => c && c.i != null).map(c => [String(c.i), String(c.n || "").toLowerCase()]));
        const allEvs = [...(bkPre?.data?.events || []), ...(bkLive?.data?.events || [])];
        const seenEv = new Set();
        const evs = allEvs.filter(e => {
          if (!e || !e.i || seenEv.has(e.i)) return false;
          const cname = compMap.get(String(e.ci || "")) || "";
          if (/kolej|kadın|kadin|u19|u20|u21|g-?lig/i.test(cname)) return false;
          const byTeamTime = matchesByTeamAndTime(e.hn, e.an, Number(e.d || 0), espnRefGames);
          const byLeague = cname.includes("nba") || cname.includes("amerika basketbol") || cname.includes("euroleague") || cname.includes("eurolig");
          if (!byTeamTime && !byLeague) return false;
          seenEv.add(e.i);
          return true;
        }).slice(0, 16);
        const dets = await Promise.all(evs.map(async e => {
          const det = await fetchJson(`https://sportsbookv2.iddaa.com/sportsbook/event/${e.i}`, 3500);
          return { ev: e, det };
        }));
        for (const { ev, det } of dets) {
          const cname = compMap.get(String(ev.ci || "")) || "";
          const isEl = cname.includes("euroleague") || cname.includes("eurolig");
          const lgShort = isEl ? "EuroLeague" : "NBA";
          const lgGroup = isEl ? "euroleague" : "nba";
          const home = String(ev.hn || "").trim();
          const away = String(ev.an || "").trim();
          const matchName = `${home} - ${away}`;
          const kickoff = ev.d ? new Date(Number(ev.d) * 1000).toISOString() : "";
          const eventId = `iddaa-bk-${ev.i}`;
          const bestByPlayerMkt = new Map();
          for (const m of (det?.data?.m || [])) {
            const mkey = IDDAA_NBA_ST[m?.st];
            if (!mkey) continue;
            for (const o of (m.o || [])) {
              const rawName = String(o?.n || "").trim();
              const oddVal = Number(o?.odd);
              if (!rawName || !Number.isFinite(oddVal) || oddVal <= 1.05 || oddVal > 25) continue;
              const pm = rawName.match(/^(.+?)\s+(\d+)\+\s*$/);
              if (!pm) continue;
              const cleanPlayer = pm[1].trim();
              const pnorm = norm(cleanPlayer);
              const lineVal = Number((Number(pm[2]) - 0.5).toFixed(1));
              const oddFixed = Number(oddVal.toFixed(2));
              map.set(`${pnorm}|${mkey}|${lineVal.toFixed(1)}`, oddFixed);
              const pmKey = `${pnorm}|${mkey}`;
              const prev = bestByPlayerMkt.get(pmKey);
              if (!prev || Math.abs(oddFixed - 1.85) < Math.abs(prev.odd - 1.85)) {
                bestByPlayerMkt.set(pmKey, { player: cleanPlayer, pnorm, mkey, line: lineVal, odd: oddFixed });
              }
            }
          }
          let evPropCnt = 0;
          for (const item of bestByPlayerMkt.values()) {
            evPropCnt += 1;
            const mm = IDDAA_MKEY_META[item.mkey] || { label: item.mkey, short: item.mkey };
            const bk = { book: "İddaa", status: "live_prop", overOdd: item.odd, underOdd: null, targetOdd: item.odd, url: "https://www.iddaa.com/program/basketbol" };
            extraProps.push({
              id: `iddaa-bk-prop-${ev.i}-${item.pnorm.replace(/\s+/g, "_")}-${item.mkey}-${String(item.line).replace(".", "_")}`,
              sport: "basketball", leagueShort: lgShort, leagueGroup: lgGroup,
              eventId, match: matchName, home, away, kickoff, isLive: false,
              athleteId: item.pnorm, player: item.player, playerOut: "", team: "", pos: "",
              marketKey: item.mkey, marketLabel: mm.label, marketShort: mm.short,
              line: item.line, openLine: item.line, lineMove: 0,
              overOdd: item.odd, underOdd: null,
              books: [bk], openBookNames: ["İddaa"],
              bestBook: "İddaa", bestBookOdd: item.odd, bestBookUrl: "https://www.iddaa.com/program/basketbol",
              last5: [], last10: [], gamesCount: 0, recSide: "", recPct: 0, recHitStr: "", starsOut: [], edgeScore: 48, ladder: []
            });
          }
          if (evPropCnt > 0) {
            extraMatches.push({
              eventId, sport: "basketball", leagueShort: lgShort, leagueGroup: lgGroup,
              match: matchName, home, away, homeShort: home, awayShort: away,
              kickoff, isLive: false, propsCount: evPropCnt
            });
          }
        }
      } catch (_) {}
      return { map, extraMatches, extraProps };
    }

    const XBET_HEADERS = {
      "User-Agent": UA,
      "X-Svc-Source": "__BETTING_APP__",
      "X-app-n": "__BETTING_APP__",
      "Accept": "application/json, text/plain, */*"
    };
    const XBET_MIRRORS = [
      { base: "https://afropari.com", gr: 2470, ref: 300, fc: 190 },
      { base: "https://melbet.com", gr: 8, ref: 8, fc: 190 },
      { base: "https://linebet.com", gr: 65, ref: 65, fc: 190 }
    ];
    const XBET_BK_GT52 = {
      850: ["points", "param", 1807, 1806],
      3355: ["points", "int_plus", 4649, null],
      749: ["rebounds", "param", 1489, 1490],
      751: ["assists", "param", 1491, 1492],
      755: ["threes", "param", 1495, 1496],
      11293: ["threes", "int_plus", 15979, null],
      7035: ["pts_reb", "param", 5671, 5672],
      7037: ["pts_ast", "param", 5673, 5674],
      8073: ["ast_reb", "param", 7141, 7142],
      11481: ["pra", "param", 16427, 16428],
      11473: ["steals", "param", 16415, 16416],
      11477: ["blocks", "param", 16421, 16422],
      11475: ["stl_blk", "param", 16418, 16419],
      8057: ["dd", 0.5, 7115, null],
      9124: ["td", 0.5, 9298, null]
    };

    async function fetchXbetNbaProps() {
      const map = new Map();
      const extraMatches = [];
      const extraProps = [];
      try {
        let activeMir = null;
        let targetGames = [];
        for (const mir of XBET_MIRRORS) {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 3800);
          try {
            const r = await fetch(`${mir.base}/service-api/LineFeed/Get1x2_VZip?sports=3&count=60&lng=tr&mode=4&country=${mir.fc}&gr=${mir.gr}`, { headers: XBET_HEADERS, signal: ctrl.signal });
            if (r.ok) {
              const d = await r.json();
              const vals = Array.isArray(d?.Value) ? d.Value : [];
              const filtered = vals.filter(v => {
                const lg = String(v?.L || v?.LE || "");
                const h = String(v?.O1 || v?.O1E || "");
                const a = String(v?.O2 || v?.O2E || "");
                if (/g-?lig|g league|women|kadın|kadin|u19|u20|u21|cyber|siber|esport|e-?sport|virtual|sanal|nba\s*2k|2k\d|sim\b|simulated|3x3|4x4|short|\(w\)|\(k\)/i.test(`${lg} ${h} ${a}`)) return false;
                const byTeamTime = matchesByTeamAndTime(h, a, Number(v.S || 0), espnRefGames);
                return byTeamTime || /\bnba\b|amerika basketbol|euroleague|eurolig/i.test(lg);
              });
              if (filtered.length) {
                activeMir = mir;
                targetGames = filtered.slice(0, 14).map(v => ({
                  gid: String(v.I),
                  league: String(v.L || v.LE || "NBA"),
                  isEuroLeague: /euroleague|eurolig/i.test(String(v.L || v.LE || "")),
                  home: String(v.O1 || v.O1E || "").trim(),
                  away: String(v.O2 || v.O2E || "").trim(),
                  startTs: Number(v.S || 0)
                }));
                break;
              }
            }
          } catch (_) {} finally { clearTimeout(t); }
        }
        if (!activeMir || !targetGames.length) return { map, extraMatches, extraProps };

        const MKEY_META = {
          points: { label: "Sayı (Puan)", short: "Sayı" },
          rebounds: { label: "Ribaund", short: "Ribaund" },
          assists: { label: "Asist", short: "Asist" },
          threes: { label: "Üçlük (3PT)", short: "3PT" },
          steals: { label: "Top Çalma", short: "Top Çalma" },
          blocks: { label: "Blok", short: "Blok" },
          pts_reb: { label: "Puan + Ribaund", short: "P+R" },
          pts_ast: { label: "Puan + Asist", short: "P+A" },
          ast_reb: { label: "Asist + Ribaund", short: "A+R" },
          pra: { label: "Puan + Ribaund + Asist", short: "PRA" },
          stl_blk: { label: "Top Çalma + Blok", short: "Ç+B" },
          dd: { label: "Double-Double", short: "DD" },
          td: { label: "Triple-Double", short: "TD" }
        };

        await Promise.all(targetGames.map(async g => {
          const gid = g.gid;
          const fetchXb = async (url, ms) => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), ms);
            try {
              const r = await fetch(url, { headers: XBET_HEADERS, signal: ctrl.signal });
              return r.ok ? await r.json() : null;
            } catch (_) { return null; } finally { clearTimeout(t); }
          };
          const [info, evd] = await Promise.all([
            fetchXb(`${activeMir.base}/service-api/main-line-feed/v3/gameInfo?country=${activeMir.fc}&fcountry=${activeMir.fc}&gameId=${gid}&gr=${activeMir.gr}&lng=tr&ref=${activeMir.ref}`, 3200),
            fetchXb(`${activeMir.base}/service-api/main-line-feed/v3/gameEvents?cfView=3&countEvents=1200&country=${activeMir.fc}&fcountry=${activeMir.fc}&gameId=${gid}&gr=${activeMir.gr}&grMode=4&lng=tr&marketType=1&ref=${activeMir.ref}`, 3500)
          ]);
          if (!info || !evd) return;
          const sgMeta = new Map((info.subGamesForMainGame || []).filter(s => s?.id).map(s => [Number(s.id), s]));
          const elPairMap = new Map();
          for (const sg of (evd.subGamesForMainGame || [])) {
            const meta = sgMeta.get(Number(sg?.id || 0));
            if (!meta || meta.gameTypeId !== 52 || meta.period) continue;
            for (const eg of (sg.eventGroups || [])) {
              const spec = XBET_BK_GT52[eg?.groupId];
              if (!spec) continue;
              const [mkey, lineMode, overT, underT] = spec;
              const flatEvs = (eg.events || []).flatMap(c => Array.isArray(c) ? c : [c]).filter(Boolean);
              for (const ev of flatEvs) {
                const evT = ev?.type;
                if (evT !== overT && evT !== underT) continue;
                let pname = String(ev?.playerName || ev?.player?.name || "").replace(/\(.*?\)/g, "").trim();
                if (!pname || pname.includes("/")) continue;
                if (pname.includes(",")) {
                  const ps = pname.split(",").map(x => x.trim()).filter(Boolean);
                  if (ps.length === 2) pname = `${ps[1]} ${ps[0]}`;
                }
                const cf = Number(ev?.cf);
                if (!Number.isFinite(cf) || cf < 1.03 || cf > 25) continue;
                let lval;
                if (typeof lineMode === "number") lval = Number(lineMode.toFixed(1));
                else {
                  const rawP = Number(ev?.parameter);
                  if (!Number.isFinite(rawP)) continue;
                  lval = Number((lineMode === "int_plus" ? rawP - 0.5 : rawP).toFixed(1));
                }
                const pnorm = norm(pname);
                const toks = pnorm.split(" ").filter(Boolean);
                const pkeys = [pnorm];
                if (toks.length >= 3) pkeys.push(`${toks[0]} ${toks[toks.length - 1]}`);
                for (const pk of pkeys) {
                  const k = `${pk}|${mkey}|${lval.toFixed(1)}`;
                  const prev = map.get(k) || { overOdd: null, underOdd: null };
                  if (evT === overT) prev.overOdd = Number(cf.toFixed(2));
                  else if (evT === underT) prev.underOdd = Number(cf.toFixed(2));
                  map.set(k, prev);
                }
                if (g.isEuroLeague) {
                  const ek = `${pname}|${mkey}|${lval.toFixed(1)}`;
                  const slot = elPairMap.get(ek) || { player: pname, mkey, line: lval, overOdd: null, underOdd: null };
                  if (evT === overT) slot.overOdd = Number(cf.toFixed(2));
                  else if (evT === underT) slot.underOdd = Number(cf.toFixed(2));
                  elPairMap.set(ek, slot);
                }
              }
            }
          }
          if (g.isEuroLeague && elPairMap.size > 0) {
            const kickoff = g.startTs ? new Date(g.startTs * 1000).toISOString() : "";
            const eventId = `el-live-xb-${gid}`;
            let elCnt = 0;
            for (const slot of elPairMap.values()) {
              if (!slot.overOdd) continue;
              elCnt += 1;
              const mm = MKEY_META[slot.mkey] || { label: slot.mkey, short: slot.mkey };
              const bk = { book: "1xBet / Betandyou", status: "live_prop", overOdd: slot.overOdd, underOdd: slot.underOdd, targetOdd: slot.overOdd, url: "/api/book-redirect?book=1xbet" };
              extraProps.push({
                id: `el-prop-${gid}-${norm(slot.player).replace(/\s+/g, "_")}-${slot.mkey}-${String(slot.line).replace(".", "_")}`,
                sport: "basketball", leagueShort: "EuroLeague", leagueGroup: "euroleague",
                eventId, match: `${g.home} - ${g.away}`, home: g.home, away: g.away, kickoff, isLive: false,
                athleteId: norm(slot.player), player: slot.player, playerOut: "", team: "", pos: "",
                marketKey: slot.mkey, marketLabel: mm.label, marketShort: mm.short,
                line: slot.line, openLine: slot.line, lineMove: 0,
                overOdd: slot.overOdd, underOdd: slot.underOdd,
                books: [bk], openBookNames: ["1xBet / Betandyou"],
                bestBook: "1xBet / Betandyou", bestBookOdd: slot.overOdd, bestBookUrl: "/api/book-redirect?book=1xbet",
                last5: [], last10: [], gamesCount: 0, recSide: "", recPct: 0, recHitStr: "", starsOut: [], edgeScore: 50, ladder: []
              });
            }
            if (elCnt > 0) {
              extraMatches.push({
                eventId, sport: "basketball", leagueShort: "EuroLeague", leagueGroup: "euroleague",
                match: `${g.home} - ${g.away}`, home: g.home, away: g.away, homeShort: g.home, awayShort: g.away,
                kickoff, isLive: false, propsCount: elCnt
              });
            }
          }
        }));
      } catch (_) {}
      return { map, extraMatches, extraProps };
    }

    async function fetchUnibetNbaProps() {
      const map = new Map();
      const extraMatches = [];
      const extraProps = [];
      const UB_MKEY_META = {
        points: { label: "Sayı (Puan)", short: "Sayı" },
        rebounds: { label: "Ribaund", short: "Ribaund" },
        assists: { label: "Asist", short: "Asist" },
        threes: { label: "Üçlük (3PT)", short: "3PT" },
        pts_reb: { label: "Puan + Ribaund", short: "P+R" },
        pts_ast: { label: "Puan + Asist", short: "P+A" },
        ast_reb: { label: "Asist + Ribaund", short: "A+R" },
        pra: { label: "Puan + Ribaund + Asist", short: "PRA" },
        steals: { label: "Top Çalma", short: "Top Çalma" },
        blocks: { label: "Blok", short: "Blok" },
        stl_blk: { label: "Top Çalma + Blok", short: "Ç+B" },
        dd: { label: "Double-Double", short: "DD" },
        td: { label: "Triple-Double", short: "TD" }
      };
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const maxSec = nowSec + 72 * 3600;
        const [nbaList, elList] = await Promise.all([
          fetchJson("https://eu-offering-api.kambicdn.com/offering/v2018/ub/listView/basketball/nba/all/all/matches.json?lang=en_GB&market=ZZ", 3200),
          fetchJson("https://eu-offering-api.kambicdn.com/offering/v2018/ub/listView/basketball/euroleague/all/all/matches.json?lang=en_GB&market=ZZ", 3200)
        ]);
        const targetEvs = [];
        const seenEv = new Set();
        for (const [isEl, arr] of [[false, nbaList?.events || []], [true, elList?.events || []]]) {
          for (const item of arr) {
            const ev = item?.event;
            if (!ev || !ev.id || seenEv.has(ev.id)) continue;
            const startTs = ev.start ? Math.floor(new Date(ev.start).getTime() / 1000) : 0;
            if (startTs && (startTs < nowSec - 3600 || startTs > maxSec)) continue;
            const home = String(ev.homeName || "").trim();
            const away = String(ev.awayName || "").trim();
            if (!home || !away) continue;
            seenEv.add(ev.id);
            targetEvs.push({ id: ev.id, home, away, startTs, isEl });
          }
        }
        targetEvs.sort((a, b) => a.startTs - b.startTs);
        await Promise.all(targetEvs.slice(0, 14).map(async g => {
          const det = await fetchJson(`https://eu-offering-api.kambicdn.com/offering/v2018/ub/betoffer/event/${g.id}.json?lang=en_GB&market=ZZ&includeParticipants=true`, 3200);
          const bos = det?.betOffers || [];
          if (!bos.length) return;
          const pairMap = new Map();
          for (const bo of bos) {
            if (bo?.betOfferType?.name !== "Player Occurrence Line") continue;
            const low = String(bo?.criterion?.label || "").toLowerCase();
            if (/quarter|1st half|2nd half|first basket|first to|\d+\+/i.test(low)) continue;
            let mkey = "";
            let fixedLine = null;
            if (low.startsWith("points scored by the player")) mkey = "points";
            else if (low.startsWith("rebounds by the player")) mkey = "rebounds";
            else if (low.startsWith("assists by the player")) mkey = "assists";
            else if (low.startsWith("3-point field goals made by the player")) mkey = "threes";
            else if (low.startsWith("points & rebounds by the player")) mkey = "pts_reb";
            else if (low.startsWith("points & assists by the player")) mkey = "pts_ast";
            else if (low.startsWith("rebounds & assists by the player")) mkey = "ast_reb";
            else if (low.startsWith("points, rebounds & assists by the player")) mkey = "pra";
            else if (low.startsWith("steals by the player")) mkey = "steals";
            else if (low.startsWith("blocks by the player")) mkey = "blocks";
            else if (low.startsWith("steals & blocks by the player")) mkey = "stl_blk";
            else if (low.includes("double-double")) { mkey = "dd"; fixedLine = 0.5; }
            else if (low.includes("triple-double")) { mkey = "td"; fixedLine = 0.5; }
            if (!mkey) continue;

            for (const oc of (bo.outcomes || [])) {
              if (oc?.status !== "OPEN") continue;
              let pname = String(oc?.participant || "").replace(/\(.*?\)/g, "").trim();
              if (!pname || pname.length < 4) continue;
              if (pname.includes(",")) {
                const ps = pname.split(",").map(x => x.trim()).filter(Boolean);
                if (ps.length === 2) pname = `${ps[1]} ${ps[0]}`;
              }
              const rawOdd = Number(oc?.odds);
              if (!Number.isFinite(rawOdd) || rawOdd <= 1020) continue;
              const oddVal = Number((rawOdd / 1000).toFixed(2));
              if (oddVal < 1.03 || oddVal > 25) continue;
              const side = String(oc?.label || "").toLowerCase();
              if (side !== "over" && side !== "under" && side !== "yes") continue;

              let lval = fixedLine;
              if (lval == null) {
                const rawLine = Number(oc?.line);
                if (!Number.isFinite(rawLine) || rawLine <= 0) continue;
                lval = Number((rawLine / 1000).toFixed(1));
              }

              const pnorm = norm(pname);
              const toks = pnorm.split(" ").filter(Boolean);
              const pkeys = [pnorm];
              if (toks.length >= 3) pkeys.push(`${toks[0]} ${toks[toks.length - 1]}`);
              for (const pk of pkeys) {
                const k = `${pk}|${mkey}|${lval.toFixed(1)}`;
                const prev = map.get(k) || { overOdd: null, underOdd: null };
                if (side === "under") prev.underOdd = oddVal;
                else prev.overOdd = oddVal;
                map.set(k, prev);
              }
              const ek = `${pname}|${mkey}|${lval.toFixed(1)}`;
              const slot = pairMap.get(ek) || { player: pname, mkey, line: lval, overOdd: null, underOdd: null };
              if (side === "under") slot.underOdd = oddVal;
              else slot.overOdd = oddVal;
              pairMap.set(ek, slot);
            }
          }
          if (pairMap.size > 0) {
            const kickoff = g.startTs ? new Date(g.startTs * 1000).toISOString() : "";
            const lgShort = g.isEl ? "EuroLeague" : "NBA";
            const lgGroup = g.isEl ? "euroleague" : "nba";
            const eventId = `ub-bk-${g.id}`;
            let cnt = 0;
            for (const slot of pairMap.values()) {
              if (!slot.overOdd) continue;
              cnt += 1;
              const mm = UB_MKEY_META[slot.mkey] || { label: slot.mkey, short: slot.mkey };
              const bk = { book: "Unibet", status: "live_prop", overOdd: slot.overOdd, underOdd: slot.underOdd, targetOdd: slot.overOdd, url: "/api/book-redirect?book=unibet" };
              extraProps.push({
                id: `ub-bk-prop-${g.id}-${norm(slot.player).replace(/\s+/g, "_")}-${slot.mkey}-${String(slot.line).replace(".", "_")}`,
                sport: "basketball", leagueShort: lgShort, leagueGroup: lgGroup,
                eventId, match: `${g.home} - ${g.away}`, home: g.home, away: g.away, kickoff, isLive: false,
                athleteId: norm(slot.player), player: slot.player, playerOut: "", team: "", pos: "",
                marketKey: slot.mkey, marketLabel: mm.label, marketShort: mm.short,
                line: slot.line, openLine: slot.line, lineMove: 0,
                overOdd: slot.overOdd, underOdd: slot.underOdd,
                books: [bk], openBookNames: ["Unibet"],
                bestBook: "Unibet", bestBookOdd: slot.overOdd, bestBookUrl: "/api/book-redirect?book=unibet",
                last5: [], last10: [], gamesCount: 0, recSide: "", recPct: 0, recHitStr: "", starsOut: [], edgeScore: 50, ladder: []
              });
            }
            if (cnt > 0) {
              extraMatches.push({
                eventId, sport: "basketball", leagueShort: lgShort, leagueGroup: lgGroup,
                match: `${g.home} - ${g.away}`, home: g.home, away: g.away, homeShort: g.home, awayShort: g.away,
                kickoff, isLive: false, propsCount: cnt
              });
            }
          }
        }));
      } catch (_) {}
      return { map, extraMatches, extraProps };
    }

    const [dirData, injData, iddaaBkRes, xbetBkRes, unibetBkRes] = await Promise.all([
      fetchJson("https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false&page=1&limit=350&sort=general.avgMinutes:desc", 5000),
      fetchJson("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries", 5000),
      fetchIddaaNbaProps(),
      fetchXbetNbaProps(),
      fetchUnibetNbaProps()
    ]);
    const iddaaNbaMap = iddaaBkRes?.map || new Map();
    const xbetNbaMap = xbetBkRes?.map || new Map();
    const unibetNbaMap = unibetBkRes?.map || new Map();

    if (!events.length && !iddaaBkRes?.extraProps?.length && !xbetBkRes?.extraProps?.length && !unibetBkRes?.extraProps?.length) {
      return res.status(200).json({ version: "v1363-nba-player-props", generatedAt: new Date().toISOString(), matchesCount: 0, playersCount: 0, totalProps: 0, hotStreaksCount: 0, starBoostCount: 0, lineMovesCount: 0, matches: [], props: [] });
    }

    // Athlete directory + PPG/MPG for star injury filtering
    const athDir = new Map();
    const ppgMap = new Map();
    for (const row of (dirData?.athletes || [])) {
      const a = row?.athlete || {};
      const aid = String(a.id || "").trim();
      if (!aid) continue;
      athDir.set(aid, { name: a.displayName || "", team: a.teamName || a.teamShortName || "", pos: a.position?.abbreviation || "" });
      const off = (row.categories || []).find(c => c.name === "offensive");
      const ppg = Number((off?.totals || off?.values || [])[0]) || 0;
      ppgMap.set(norm(a.displayName || ""), ppg);
    }

    // Build OUT players & Star teammate map
    const outPlayers = new Map();
    const starsOutByTeam = new Map();
    for (const tObj of (injData?.injuries || [])) {
      const tn = norm(tObj?.displayName || "").replace("la clippers", "los angeles clippers");
      for (const inj of (tObj.injuries || [])) {
        const st = String(inj?.status || "").toLowerCase();
        const pname = String(inj?.athlete?.displayName || "").trim();
        if (!pname) continue;
        if (st === "out" || st === "doubtful" || st === "suspension") {
          outPlayers.set(norm(pname), st === "out" ? "OYNAMAYACAK (OUT)" : "ŞÜPHELİ");
          const ppg = ppgMap.get(norm(pname)) || 0;
          if (ppg >= 15) {
            const arr = starsOutByTeam.get(tn) || [];
            arr.push(`${pname} (${ppg.toFixed(1)} sayı)`);
            starsOutByTeam.set(tn, arr);
          }
        }
      }
    }

    // Fetch props for all upcoming NBA games concurrently
    const evPropBatches = await Promise.all(events.map(async ev => {
      const eid = String(ev.id || "");
      const comp = ev.competitions?.[0] || {};
      const comps = comp.competitors || [];
      const hC = comps.find(c => c.homeAway === "home") || comps[0] || {};
      const aC = comps.find(c => c.homeAway === "away") || comps[1] || {};
      const home = hC.team?.displayName || "";
      const away = aC.team?.displayName || "";
      const homeShort = hC.team?.shortDisplayName || home;
      const awayShort = aC.team?.shortDisplayName || away;
      const isLive = comp.status?.type?.state === "in";
      const kickoff = ev.date || "";

      const [p1, p2] = await Promise.all([
        fetchJson(`https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/${eid}/competitions/${eid}/odds/100/propBets?limit=250&page=1`, 5200),
        fetchJson(`https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/${eid}/competitions/${eid}/odds/100/propBets?limit=250&page=2`, 5200)
      ]);
      const items = [...(p1?.items || []), ...(p2?.items || [])];
      const grouped = new Map();
      for (const it of items) {
        const tid = String(it?.type?.id || "");
        if (!PROP_META[tid]) continue;
        const m = String(it?.athlete?.$ref || "").match(/\/athletes\/(\d+)/);
        if (!m) continue;
        const key = `${m[1]}|${tid}`;
        const arr = grouped.get(key) || [];
        arr.push(it);
        grouped.set(key, arr);
      }
      const list = [];
      for (const [k, pair] of grouped.entries()) {
        const [aid, tid] = k.split("|");
        const meta = PROP_META[tid];
        const a0 = pair[0], a1 = pair[1];
        let line = Number(a0?.current?.target?.value ?? a0?.odds?.total?.value);
        if (!Number.isFinite(line) && (tid === "92" || tid === "93")) line = 0.5;
        const openLine = Number(a0?.open?.target?.value ?? a0?.odds?.total?.open ?? line);
        const overOdd = Number(a0?.odds?.decimal?.value);
        const underOdd = a1 ? Number(a1?.odds?.decimal?.value) : null;
        if (!Number.isFinite(line) || !Number.isFinite(overOdd)) continue;
        list.push({
          eventId: eid, match: `${home} - ${away}`, home, away, homeShort, awayShort, kickoff, isLive,
          athleteId: aid, marketKey: meta.key, marketLabel: meta.label, marketShort: meta.short, statCol: meta.stat, step: meta.step,
          line: Number(line.toFixed(1)), openLine: Number((Number.isFinite(openLine) ? openLine : line).toFixed(1)),
          lineMove: Number((line - (Number.isFinite(openLine) ? openLine : line)).toFixed(1)),
          overOdd: Number(overOdd.toFixed(2)), underOdd: Number.isFinite(underOdd) ? Number(underOdd.toFixed(2)) : null
        });
      }
      return { meta: { eventId: eid, sport: "basketball", leagueShort: "NBA", leagueGroup: "nba", match: `${home} - ${away}`, home, away, homeShort, awayShort, kickoff, isLive, propsCount: list.length }, list };
    }));

    const matches = evPropBatches.filter(b => b.list.length > 0).map(b => b.meta);
    const rawProps = evPropBatches.flatMap(b => b.list);
    const uniqueAids = [...new Set(rawProps.map(p => p.athleteId))].slice(0, 65);

    const gamelogs = new Map();
    await Promise.all(uniqueAids.map(async aid => {
      const gl = await fetchJson(`https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${aid}/gamelog`, 4500);
      if (!gl || !Array.isArray(gl.labels)) return;
      const idx = {};
      gl.labels.forEach((l, i) => { idx[l] = i; });
      const games = [];
      for (const st of (gl.seasonTypes || [])) {
        for (const cat of (st.categories || [])) {
          for (const ev of (cat.events || [])) {
            const v = ev.stats || [];
            const g = k => { const i = idx[k]; return i == null ? 0 : (k === "3PT" ? parseMade(v[i]) : (Number(v[i]) || 0)); };
            const mins = g("MIN"), pts = g("PTS"), reb = g("REB"), ast = g("AST"), stl = g("STL"), blk = g("BLK"), t3 = g("3PT");
            if (mins <= 0 && pts === 0 && reb === 0 && ast === 0) continue;
            const c10 = [pts, reb, ast, stl, blk].filter(x => x >= 10).length;
            games.push({ MIN: mins, PTS: pts, REB: reb, AST: ast, "3PT": t3, STL: stl, BLK: blk, "PTS+REB": pts + reb, "PTS+AST": pts + ast, "AST+REB": ast + reb, PRA: pts + reb + ast, "STL+BLK": stl + blk, DD: c10 >= 2 ? 1 : 0, TD: c10 >= 3 ? 1 : 0 });
          }
        }
        if (games.length) break;
      }
      gamelogs.set(aid, games.slice(0, 10));
    }));

    const props = [];
    for (const p of rawProps) {
      const ainfo = athDir.get(p.athleteId);
      if (!ainfo?.name) continue;
      const games = gamelogs.get(p.athleteId) || [];
      const vals10 = games.map(g => g[p.statCol] || 0);
      const vals5 = vals10.slice(0, 5);
      const n10 = vals10.length, n5 = vals5.length;
      const avg10 = n10 ? Number((vals10.reduce((a, b) => a + b, 0) / n10).toFixed(1)) : null;
      const avg5 = n5 ? Number((vals5.reduce((a, b) => a + b, 0) / n5).toFixed(1)) : null;
      const avgMin5 = n5 ? Number((games.slice(0, 5).reduce((a, b) => a + (b.MIN || 0), 0) / n5).toFixed(1)) : null;

      const hit5Over = vals5.filter(v => v > p.line).length;
      const hit10Over = vals10.filter(v => v > p.line).length;
      const hit5Under = vals5.filter(v => v < p.line).length;
      const hit10Under = vals10.filter(v => v < p.line).length;
      const pct5Over = n5 ? Math.round((hit5Over / n5) * 100) : 0;
      const pct10Over = n10 ? Math.round((hit10Over / n10) * 100) : 0;
      const pct5Under = n5 ? Math.round((hit5Under / n5) * 100) : 0;
      const pct10Under = n10 ? Math.round((hit10Under / n10) * 100) : 0;

      let recSide = "", recPct = 0, recHitStr = "", edgeScore = 40;
      const playerOut = outPlayers.get(norm(ainfo.name)) || "";
      if (!playerOut && n5 >= 4) {
        if (pct5Over >= 80 && pct10Over >= 70 && avg5 > p.line) {
          recSide = "Üst"; recPct = pct10Over;
          recHitStr = `Son 5: ${hit5Over}/${n5} · Son ${n10}: ${hit10Over}/${n10} (%${pct10Over})`;
          edgeScore = Math.min(99, Math.round(55 + (pct5Over - 60) * 0.5 + (pct10Over - 60) * 0.5));
        } else if (pct5Under >= 80 && pct10Under >= 70 && p.underOdd && avg5 < p.line) {
          recSide = "Alt"; recPct = pct10Under;
          recHitStr = `Son 5: ${hit5Under}/${n5} · Son ${n10}: ${hit10Under}/${n10} (%${pct10Under})`;
          edgeScore = Math.min(99, Math.round(55 + (pct5Under - 60) * 0.5 + (pct10Under - 60) * 0.5));
        } else {
          edgeScore = Math.round(30 + Math.max(pct5Over, pct5Under) * 0.4);
        }
      } else if (playerOut) {
        edgeScore = 5;
      }

      const tn = norm(ainfo.team).replace("la clippers", "los angeles clippers");
      const hn = norm(p.home).replace("la clippers", "los angeles clippers");
      const an = norm(p.away).replace("la clippers", "los angeles clippers");
      const matchedTn = tn && (tn.includes(hn) || hn.includes(tn)) ? hn : (tn && (tn.includes(an) || an.includes(tn)) ? an : "");
      const teamLabel = matchedTn === hn ? p.homeShort : (matchedTn === an ? p.awayShort : ainfo.team);
      const starsOut = (starsOutByTeam.get(matchedTn) || []).filter(s => !s.toLowerCase().includes(ainfo.name.toLowerCase())).slice(0, 2);
      if (starsOut.length && recSide === "Üst" && !playerOut) edgeScore = Math.min(99, edgeScore + 6);

      const pnorm = norm(ainfo.name);
      const lineStr = Number(p.line.toFixed(1)).toFixed(1);
      const exactIddaaOdd = iddaaNbaMap.get(`${pnorm}|${p.marketKey}|${lineStr}`);
      const exactXbet = xbetNbaMap.get(`${pnorm}|${p.marketKey}|${lineStr}`);
      const exactUnibet = unibetNbaMap.get(`${pnorm}|${p.marketKey}|${lineStr}`);
      const books = [];
      if (Number.isFinite(p.overOdd) && p.overOdd > 1.01) {
        const stakeTarget = (recSide === "Alt" && p.underOdd) ? p.underOdd : p.overOdd;
        books.push({
          book: "Stake",
          status: "live_prop",
          overOdd: p.overOdd,
          underOdd: p.underOdd,
          targetOdd: stakeTarget,
          url: "https://stake3117.com/tr/sports/basketball/usa/nba"
        });
      }
      if (exactIddaaOdd) {
        books.push({
          book: "İddaa",
          status: "live_prop",
          overOdd: exactIddaaOdd,
          underOdd: null,
          targetOdd: exactIddaaOdd,
          url: "https://www.iddaa.com/program/basketbol"
        });
      }
      if (exactXbet && (exactXbet.overOdd || exactXbet.underOdd)) {
        const xbTarget = (recSide === "Alt" && exactXbet.underOdd) ? exactXbet.underOdd : (exactXbet.overOdd || exactXbet.underOdd);
        books.push({
          book: "1xBet / Betandyou",
          status: "live_prop",
          overOdd: exactXbet.overOdd || exactXbet.underOdd,
          underOdd: exactXbet.underOdd ?? null,
          targetOdd: xbTarget,
          url: "/api/book-redirect?book=1xbet"
        });
      }
      if (exactUnibet && (exactUnibet.overOdd || exactUnibet.underOdd)) {
        const ubTarget = (recSide === "Alt" && exactUnibet.underOdd) ? exactUnibet.underOdd : (exactUnibet.overOdd || exactUnibet.underOdd);
        books.push({
          book: "Unibet",
          status: "live_prop",
          overOdd: exactUnibet.overOdd || exactUnibet.underOdd,
          underOdd: exactUnibet.underOdd ?? null,
          targetOdd: ubTarget,
          url: "/api/book-redirect?book=unibet"
        });
      }
      books.sort((a, b) => (Number(b.targetOdd || 0) - Number(a.targetOdd || 0)));
      const openBookNames = books.map(b => b.book);
      const topBook = books[0] || null;

      props.push({
        id: `nba-prop-${p.eventId}-${p.athleteId}-${p.marketKey}`,
        sport: "basketball", leagueShort: "NBA", leagueGroup: "nba",
        eventId: p.eventId, match: p.match, home: p.home, away: p.away, kickoff: p.kickoff, isLive: p.isLive,
        athleteId: p.athleteId, player: ainfo.name, playerOut, team: teamLabel, pos: ainfo.pos,
        marketKey: p.marketKey, marketLabel: p.marketLabel, marketShort: p.marketShort,
        line: p.line, openLine: p.openLine, lineMove: p.lineMove,
        overOdd: topBook ? topBook.overOdd : p.overOdd,
        underOdd: topBook ? topBook.underOdd : p.underOdd,
        books, openBookNames,
        bestBook: topBook ? topBook.book : "Stake",
        bestBookOdd: topBook ? topBook.targetOdd : p.overOdd,
        bestBookUrl: topBook ? topBook.url : "https://stake3117.com/tr/sports/basketball/usa/nba",
        last5: vals5, last10: vals10, avg5, avg10, avgMin5, gamesCount: n10,
        hit5Over, hit10Over, pct5Over, pct10Over, hit5Under, hit10Under, pct5Under, pct10Under,
        recSide, recPct, recHitStr, starsOut, edgeScore, ladder: buildLadder(p.line, p.step, vals10)
      });
    }

    const existingExact = new Set(props.map(p => `${norm(p.player)}|${p.marketKey}|${Number(p.line || 0).toFixed(1)}`));
    const existingMatchNorms = new Set(matches.map(m => `${norm(m.home)}|${norm(m.away)}`));

    function attachExtraBooks(ep, ek) {
      const hasBook = name => (ep.books || []).some(b => b.book === name);
      const xbHit = xbetNbaMap.get(ek);
      if (xbHit && (xbHit.overOdd || xbHit.underOdd) && !hasBook("1xBet / Betandyou")) {
        ep.books.push({ book: "1xBet / Betandyou", status: "live_prop", overOdd: xbHit.overOdd || xbHit.underOdd, underOdd: xbHit.underOdd ?? null, targetOdd: xbHit.overOdd || xbHit.underOdd, url: "/api/book-redirect?book=1xbet" });
      }
      const ubHit = unibetNbaMap.get(ek);
      if (ubHit && (ubHit.overOdd || ubHit.underOdd) && !hasBook("Unibet")) {
        ep.books.push({ book: "Unibet", status: "live_prop", overOdd: ubHit.overOdd || ubHit.underOdd, underOdd: ubHit.underOdd ?? null, targetOdd: ubHit.overOdd || ubHit.underOdd, url: "/api/book-redirect?book=unibet" });
      }
      ep.books.sort((a, b) => Number(b.targetOdd || 0) - Number(a.targetOdd || 0));
      ep.openBookNames = ep.books.map(b => b.book);
      if (ep.books[0]) {
        ep.bestBook = ep.books[0].book;
        ep.bestBookOdd = ep.books[0].targetOdd;
        ep.bestBookUrl = ep.books[0].url;
        ep.overOdd = ep.books[0].overOdd;
        ep.underOdd = ep.books[0].underOdd ?? ep.underOdd ?? null;
      }
    }

    for (const resObj of [iddaaBkRes, xbetBkRes, unibetBkRes]) {
      for (const ep of (resObj?.extraProps || [])) {
        const ek = `${norm(ep.player)}|${ep.marketKey}|${Number(ep.line || 0).toFixed(1)}`;
        if (existingExact.has(ek)) continue;
        existingExact.add(ek);
        attachExtraBooks(ep, ek);
        props.push(ep);
      }
      for (const em of (resObj?.extraMatches || [])) {
        const mk = `${norm(em.home)}|${norm(em.away)}`;
        if (!existingMatchNorms.has(mk)) {
          existingMatchNorms.add(mk);
          matches.push(em);
        }
      }
    }
    props.sort((a, b) => (Boolean(b.recSide) - Boolean(a.recSide)) || (b.edgeScore - a.edgeScore) || (b.starsOut.length - a.starsOut.length));

    return res.status(200).json({
      version: "v1363-nba-player-props-4books",
      generatedAt: new Date().toISOString(),
      matchesCount: matches.length,
      playersCount: new Set(props.map(x => x.athleteId)).size,
      totalProps: props.length,
      hotStreaksCount: props.filter(x => x.recSide).length,
      starBoostCount: props.filter(x => x.starsOut.length).length,
      lineMovesCount: props.filter(x => Math.abs(x.lineMove) >= 0.5).length,
      matches,
      props
    });
  } catch (err) {
    return res.status(500).json({ error: "NBA props fetch failed", detail: String(err?.message || err) });
  }
}
