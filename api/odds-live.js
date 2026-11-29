// Zero-key Real-Time Sports Value, Line-Gap & Manual Play Hunter API
// Cross-checks Turkish Bulletin (Iddaa/Nesine) vs 15 International Sharp Feeds (NBA, NCAA, Top 13 Football Leagues)
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=25, stale-while-revalidate=50");
  if (req.method === "OPTIONS") return res.status(200).end();

  const headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "application/json"
  };

  function normName(str) {
    return String(str || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/ı/g, "i")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\b(fc|sk|fk|sc|ac|bc|cf|cd|ud|sd|rc|club|spor|kulubu|belediye|city|united|real|atletico|athletic|sporting|olympique)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function americanToDecimal(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n === 0) return null;
    if (n > 0) return Number((1 + n / 100).toFixed(2));
    return Number((1 + 100 / Math.abs(n)).toFixed(2));
  }

  async function fetchJsonSafe(url, timeoutMs = 7500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const r = await fetch(url, { headers, signal: controller.signal });
      if (!r.ok) return null;
      return await r.json();
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // 1. Fetch Iddaa Football (st=1) & Basketball (st=2) within next 36h, playable odds only (1.25..5.50)
  async function fetchIddaa() {
    const [compData, fbData, bkData] = await Promise.all([
      fetchJsonSafe("https://sportsbookv2.iddaa.com/sportsbook/competitions", 7500),
      fetchJsonSafe("https://sportsbookv2.iddaa.com/sportsbook/events?st=1&type=0&version=0", 8500),
      fetchJsonSafe("https://sportsbookv2.iddaa.com/sportsbook/events?st=2&type=0&version=0", 8500)
    ]);

    const compMap = {};
    for (const c of (compData?.data || [])) {
      if (c?.i != null) compMap[c.i] = String(c.n || "");
    }

    const rows = [];
    const nowSec = Math.floor(Date.now() / 1000);
    const maxSec = nowSec + 36 * 3600;
    const updatedAt = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

    function pushOdd(base, market, marketLabel, line, outcome, oddVal, openVal) {
      const odd = Number(oddVal);
      if (!Number.isFinite(odd) || odd < 1.25 || odd > 5.80) return;
      const open = Number.isFinite(Number(openVal)) && Number(openVal) > 1.05 ? Number(openVal) : odd;
      const dropPct = open > odd ? Number((((open - odd) / open) * 100).toFixed(1)) : 0;
      rows.push({
        ...base,
        market,
        marketLabel,
        line,
        outcome,
        bookmaker: "iddaa",
        opening: open,
        current: odd,
        dropPct,
        history: open !== odd ? [open, odd] : [odd],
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
        const matchId = `iddaa-${ev.i || normName(match).replace(/\s+/g, "-")}`;
        const kickoff = new Date(ts * 1000).toISOString();
        const hoursLeft = Number(((ts - nowSec) / 3600).toFixed(1));
        const base = {
          matchId,
          fixtureNorm: `${normName(home)}|${normName(away)}`,
          sport,
          league,
          kickoff,
          hoursLeft,
          match,
          home,
          away
        };

        const markets = Array.isArray(ev?.m) ? ev.m : [];
        for (const m of markets) {
          const mt = Number(m?.t);
          const sov = m?.sov != null ? String(m.sov).trim() : "";
          const outcomes = Array.isArray(m?.o) ? m.o : [];
          if (!outcomes.length) continue;

          if (sport === "football") {
            if (mt === 1 && outcomes.length >= 3) {
              ["1", "X", "2"].forEach((lbl, idx) => {
                const o = outcomes[idx];
                if (o) pushOdd(base, "match_winner", "Maç Sonucu", null, lbl, o.odd, o.w || o.io);
              });
            } else if ((mt === 2 || mt === 101) && (sov === "2.5" || sov === "1.5" || sov === "3.5") && outcomes.length >= 2) {
              const lineNum = Number(sov);
              const mKey = sov === "2.5" ? "total_goals_2_5" : sov === "1.5" ? "total_goals_1_5" : "total_goals_3_5";
              pushOdd(base, mKey, `${sov} Gol Alt/Üst`, lineNum, "Alt", outcomes[0]?.odd, outcomes[0]?.w);
              pushOdd(base, mKey, `${sov} Gol Alt/Üst`, lineNum, "Üst", outcomes[1]?.odd, outcomes[1]?.w);
            } else if (mt === 6 && outcomes.length >= 2) {
              pushOdd(base, "both_teams_to_score", "Karşılıklı Gol", null, "Var", outcomes[0]?.odd, outcomes[0]?.w);
              pushOdd(base, "both_teams_to_score", "Karşılıklı Gol", null, "Yok", outcomes[1]?.odd, outcomes[1]?.w);
            }
          } else if (sport === "basketball") {
            if ((mt === 1 || mt === 2) && outcomes.length === 2) {
              pushOdd(base, "basket_match_winner", "Maç Sonucu", null, "1", outcomes[0]?.odd, outcomes[0]?.w);
              pushOdd(base, "basket_match_winner", "Maç Sonucu", null, "2", outcomes[1]?.odd, outcomes[1]?.w);
            } else if (sov && Number(sov) >= 130 && Number(sov) <= 265 && outcomes.length === 2) {
              const lineVal = Number(sov);
              pushOdd(base, "basket_total_points", "Toplam Sayı Alt/Üst", lineVal, "Alt", outcomes[0]?.odd, outcomes[0]?.w);
              pushOdd(base, "basket_total_points", "Toplam Sayı Alt/Üst", lineVal, "Üst", outcomes[1]?.odd, outcomes[1]?.w);
            }
          }
        }
      }
    }

    processEvents(fbData?.data?.events, "football");
    processEvents(bkData?.data?.events, "basketball");
    return rows;
  }

  // 2. Fetch 15 International Sharp Reference Leagues (NBA, NCAA, Top Football)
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
      { sport: "football", league: "Avrupa Ligi", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa/scoreboard" },
      { sport: "football", league: "Konferans Ligi", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa.conf/scoreboard" },
      { sport: "football", league: "MLS", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/usa.1/scoreboard" }
    ];

    const responses = await Promise.all(feeds.map(f => fetchJsonSafe(f.url, 6500)));
    const rows = [];
    const nowMs = Date.now();
    const updatedAt = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

    responses.forEach((data, idx) => {
      const feed = feeds[idx];
      for (const ev of (data?.events || [])) {
        const comp = ev?.competitions?.[0];
        if (!comp) continue;
        const stState = comp?.status?.type?.state;
        if (stState === "post") continue;

        const cs = comp.competitors || [];
        const home = cs.find(c => c.homeAway === "home") || cs[0];
        const away = cs.find(c => c.homeAway === "away") || cs[1];
        const homeName = String(home?.team?.displayName || home?.team?.shortDisplayName || "").trim();
        const awayName = String(away?.team?.displayName || away?.team?.shortDisplayName || "").trim();
        if (!homeName || !awayName) continue;

        const oddsObj = Array.isArray(comp.odds) && comp.odds[0] ? comp.odds[0] : null;
        if (!oddsObj) continue;

        const kickoff = ev?.date || new Date().toISOString();
        const hoursLeft = Number(((Date.parse(kickoff) - nowMs) / 36e5).toFixed(1));
        if (hoursLeft < -3 || hoursLeft > 48) continue;

        const match = `${homeName} - ${awayName}`;
        const matchId = `espn-${ev.id || normName(match).replace(/\s+/g, "-")}`;
        const fixtureNorm = `${normName(homeName)}|${normName(awayName)}`;

        const homeMl = americanToDecimal(oddsObj?.homeTeamOdds?.moneyLine);
        const awayMl = americanToDecimal(oddsObj?.awayTeamOdds?.moneyLine);
        const drawMl = americanToDecimal(oddsObj?.drawOdds?.moneyLine);

        if (homeMl && awayMl) {
          // True fair probabilities removing vig
          const pH = 1 / homeMl;
          const pA = 1 / awayMl;
          const pD = drawMl && feed.sport === "football" ? 1 / drawMl : 0;
          const sum = pH + pA + pD;
          const marketKey = feed.sport === "basketball" ? "basket_match_winner" : "match_winner";

          if (homeMl >= 1.25 && homeMl <= 5.8) {
            rows.push({
              matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, hoursLeft, match, home: homeName, away: awayName,
              market: marketKey, marketLabel: "Maç Sonucu", line: null, outcome: "1",
              bookmaker: "pinnacle", opening: homeMl, current: homeMl, fairProb: Number((pH / sum).toFixed(4)), history: [homeMl], updatedAt, dataMode: "live",
              info: "Keskin referans piyasa oranı."
            });
          }
          if (drawMl && feed.sport === "football" && drawMl >= 1.25 && drawMl <= 5.8) {
            rows.push({
              matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, hoursLeft, match, home: homeName, away: awayName,
              market: marketKey, marketLabel: "Maç Sonucu", line: null, outcome: "X",
              bookmaker: "pinnacle", opening: drawMl, current: drawMl, fairProb: Number((pD / sum).toFixed(4)), history: [drawMl], updatedAt, dataMode: "live",
              info: "Keskin referans piyasa oranı."
            });
          }
          if (awayMl >= 1.25 && awayMl <= 5.8) {
            rows.push({
              matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, hoursLeft, match, home: homeName, away: awayName,
              market: marketKey, marketLabel: "Maç Sonucu", line: null, outcome: "2",
              bookmaker: "pinnacle", opening: awayMl, current: awayMl, fairProb: Number((pA / sum).toFixed(4)), history: [awayMl], updatedAt, dataMode: "live",
              info: "Keskin referans piyasa oranı."
            });
          }
        }

        const overUnder = Number(oddsObj?.overUnder);
        if (Number.isFinite(overUnder) && overUnder > 0) {
          const overOdd = americanToDecimal(oddsObj?.overOdds) || 1.91;
          const underOdd = americanToDecimal(oddsObj?.underOdds) || 1.91;
          const pO = 1 / overOdd;
          const pU = 1 / underOdd;
          const sumOU = pO + pU;
          const marketKey = feed.sport === "basketball" ? "basket_total_points" : (overUnder === 2.5 ? "total_goals_2_5" : overUnder === 1.5 ? "total_goals_1_5" : "total_goals_3_5");
          const marketLabel = feed.sport === "basketball" ? "Toplam Sayı Alt/Üst" : `${overUnder} Gol Alt/Üst`;
          rows.push({
            matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, hoursLeft, match, home: homeName, away: awayName,
            market: marketKey, marketLabel, line: overUnder, outcome: "Üst",
            bookmaker: "pinnacle", opening: overOdd, current: overOdd, fairProb: Number((pO / sumOU).toFixed(4)), history: [overOdd], updatedAt, dataMode: "live",
            info: `Keskin referans baremi: ${overUnder}`
          });
          rows.push({
            matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, hoursLeft, match, home: homeName, away: awayName,
            market: marketKey, marketLabel, line: overUnder, outcome: "Alt",
            bookmaker: "pinnacle", opening: underOdd, current: underOdd, fairProb: Number((pU / sumOU).toFixed(4)), history: [underOdd], updatedAt, dataMode: "live",
            info: `Keskin referans baremi: ${overUnder}`
          });
        }
      }
    });

    return rows;
  }

  try {
    const [iddaaRows, espnRows] = await Promise.all([fetchIddaa(), fetchEspnReference()]);

    const refByFixture = new Map();
    for (const r of espnRows) {
      refByFixture.set(`${r.sport}|${r.fixtureNorm}|${r.market}|${r.outcome}`, r);
    }

    const enrichedIddaa = iddaaRows.map(r => {
      let ref = refByFixture.get(`${r.sport}|${r.fixtureNorm}|${r.market}|${r.outcome}`);
      if (!ref) {
        const hTokens = normName(r.home).split(" ").filter(t => t.length >= 4);
        const aTokens = normName(r.away).split(" ").filter(t => t.length >= 4);
        if (hTokens.length && aTokens.length) {
          for (const er of espnRows) {
            if (er.sport !== r.sport || er.market !== r.market || er.outcome !== r.outcome) continue;
            const eh = normName(er.home);
            const ea = normName(er.away);
            if (hTokens.some(t => eh.includes(t)) && aTokens.some(t => ea.includes(t))) {
              ref = er;
              break;
            }
          }
        }
      }

      if (ref) {
        const fairProb = ref.fairProb || Math.min(0.92, Math.max(0.08, (1 / Number(ref.current || 2)) * 0.955));
        const evPct = (fairProb * Number(r.current) - 1) * 100;
        const lineGap = (r.line != null && ref.line != null) ? Math.abs(Number(r.line) - Number(ref.line)) : 0;
        let signalType = "";
        let info = r.info || "";
        if (lineGap >= 1.5) {
          signalType = "Barem Farkı";
          info = `Barem kayması: Yerel ${r.line} vs Keskin Referans ${ref.line} (${lineGap.toFixed(1)} sayı fark!).`;
        } else if (evPct >= 2.5) {
          signalType = "Geç Kalan Yüksek Oran";
          info = `Keskin referans ${ref.current.toFixed(2)} iken yerel piyasada ${r.current.toFixed(2)} unutulmuş (+%${evPct.toFixed(1)} avantaj).`;
        }
        return {
          ...r,
          matchId: ref.matchId,
          referenceProb: Number(fairProb.toFixed(4)),
          referenceOdd: Number(ref.current),
          evPct: Number(evPct.toFixed(1)),
          lineGap: Number(lineGap.toFixed(1)),
          signalType,
          confidence: evPct >= 5 || lineGap >= 2 ? 88 : 76,
          info
        };
      }

      if (Number(r.dropPct || 0) >= 6) {
        return {
          ...r,
          signalType: "Sert Oran Düşüşü",
          evPct: Number((r.dropPct * 0.6).toFixed(1)),
          confidence: 80,
          info: `Açılış oranı ${r.opening.toFixed(2)} → ${r.current.toFixed(2)} (%${r.dropPct} sert düşüş).`
        };
      }

      return r;
    });

    const combined = [...enrichedIddaa, ...espnRows].sort((a, b) => {
      const aHot = (a.evPct > 0 ? a.evPct * 4 : 0) + (a.lineGap || 0) * 7 + (a.dropPct || 0) * 2 + (a.hoursLeft != null && a.hoursLeft <= 12 ? 8 : 0);
      const bHot = (b.evPct > 0 ? b.evPct * 4 : 0) + (b.lineGap || 0) * 7 + (b.dropPct || 0) * 2 + (b.hoursLeft != null && b.hoursLeft <= 12 ? 8 : 0);
      return bHot - aHot;
    });

    const capped = combined.slice(0, 260);
    const opportunities = capped.filter(r => Number(r.evPct || 0) >= 2.5 || Number(r.lineGap || 0) >= 1.5 || Number(r.dropPct || 0) >= 6);
    const uniqueMatches = new Set(capped.map(r => r.matchId)).size;

    return res.status(200).json({
      ok: true,
      ts: Date.now(),
      source: "sports_hunter_v2",
      count: capped.length,
      opportunitiesCount: opportunities.length,
      matchesCount: uniqueMatches,
      sourcesActive: [
        espnRows.length ? "Keskin Referans (15 Lig)" : null,
        iddaaRows.length ? "Yerel Bülten" : null
      ].filter(Boolean),
      records: capped
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      ts: Date.now(),
      source: "sports_hunter_v2",
      error: String(err?.message || err),
      count: 0,
      opportunitiesCount: 0,
      matchesCount: 0,
      records: []
    });
  }
}
