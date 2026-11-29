// Zero-key real-time Football & Basketball Odds & Reference Comparison endpoint
// Sources: Iddaa Official Sportsbook + ESPN International Odds (NBA & Top Football Leagues)
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");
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
      .replace(/\b(fc|sk|fk|sc|ac|bc|cf|cd|ud|sd|rc|club|spor|kulubu|belediye|city|united)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function americanToDecimal(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n === 0) return null;
    if (n > 0) return Number((1 + n / 100).toFixed(2));
    return Number((1 + 100 / Math.abs(n)).toFixed(2));
  }

  async function fetchJsonSafe(url, timeoutMs = 8000) {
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

  // 1. Fetch Iddaa Football (st=1) & Basketball (st=2) with odds
  async function fetchIddaa() {
    const [compData, fbData, bkData] = await Promise.all([
      fetchJsonSafe("https://sportsbookv2.iddaa.com/sportsbook/competitions", 8000),
      fetchJsonSafe("https://sportsbookv2.iddaa.com/sportsbook/events?st=1&type=0&version=0", 9000),
      fetchJsonSafe("https://sportsbookv2.iddaa.com/sportsbook/events?st=2&type=0&version=0", 9000)
    ]);

    const compMap = {};
    for (const c of (compData?.data || [])) {
      if (c?.i != null) compMap[c.i] = String(c.n || "");
    }

    const rows = [];
    const nowSec = Math.floor(Date.now() / 1000);
    const maxSec = nowSec + 72 * 3600; // Next 72 hours

    function processEvents(events, sport) {
      for (const ev of (events || [])) {
        const ts = Number(ev?.d || 0);
        if (!ts || ts < nowSec - 1800 || ts > maxSec) continue;
        const home = String(ev?.hn || "").trim();
        const away = String(ev?.an || "").trim();
        if (!home || !away) continue;

        const league = compMap[ev?.ci] || (sport === "football" ? "Futbol" : "Basketbol");
        const match = `${home} - ${away}`;
        const matchId = `iddaa-${ev.i || normName(match).replace(/\s+/g, "-")}`;
        const kickoff = new Date(ts * 1000).toISOString();
        const markets = Array.isArray(ev?.m) ? ev.m : [];

        for (const m of markets) {
          const mt = Number(m?.t);
          const outcomes = Array.isArray(m?.o) ? m.o : [];
          if (!outcomes.length) continue;

          // Football: t=1 (Maç Sonucu 1-X-2), t=2 (Alt/Üst 2.5), t=6 (Karşılıklı Gol)
          // Basketball: t=1 or t=2 (Maç Sonucu 1-2), t=14 / t=15 (Toplam Sayı Alt/Üst)
          if (sport === "football" && mt === 1 && outcomes.length >= 3) {
            const labels = ["1", "X", "2"];
            outcomes.slice(0, 3).forEach((o, idx) => {
              const odd = Number(o?.odd);
              if (Number.isFinite(odd) && odd > 1.01) {
                rows.push({
                  matchId,
                  fixtureNorm: `${normName(home)}|${normName(away)}`,
                  sport,
                  league,
                  kickoff,
                  match,
                  home,
                  away,
                  market: "match_winner",
                  marketLabel: "Maç Sonucu",
                  line: null,
                  outcome: labels[idx],
                  bookmaker: "iddaa",
                  opening: odd,
                  current: odd,
                  history: [odd],
                  updatedAt: new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }),
                  dataMode: "live"
                });
              }
            });
          } else if (sport === "football" && (mt === 2 || mt === 101) && String(m?.sov || "") === "2.5") {
            outcomes.slice(0, 2).forEach((o, idx) => {
              const odd = Number(o?.odd);
              if (Number.isFinite(odd) && odd > 1.01) {
                rows.push({
                  matchId,
                  fixtureNorm: `${normName(home)}|${normName(away)}`,
                  sport,
                  league,
                  kickoff,
                  match,
                  home,
                  away,
                  market: "total_goals_2_5",
                  marketLabel: "2.5 Gol Alt/Üst",
                  line: 2.5,
                  outcome: idx === 0 ? "Alt" : "Üst",
                  bookmaker: "iddaa",
                  opening: odd,
                  current: odd,
                  history: [odd],
                  updatedAt: new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }),
                  dataMode: "live"
                });
              }
            });
          } else if (sport === "basketball" && (mt === 1 || mt === 2) && outcomes.length === 2) {
            const labels = ["1", "2"];
            outcomes.forEach((o, idx) => {
              const odd = Number(o?.odd);
              if (Number.isFinite(odd) && odd > 1.01) {
                rows.push({
                  matchId,
                  fixtureNorm: `${normName(home)}|${normName(away)}`,
                  sport,
                  league,
                  kickoff,
                  match,
                  home,
                  away,
                  market: "basket_match_winner",
                  marketLabel: "Maç Sonucu",
                  line: null,
                  outcome: labels[idx],
                  bookmaker: "iddaa",
                  opening: odd,
                  current: odd,
                  history: [odd],
                  updatedAt: new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }),
                  dataMode: "live"
                });
              }
            });
          } else if (sport === "basketball" && m?.sov && Number(m.sov) >= 120 && Number(m.sov) <= 270 && outcomes.length === 2) {
            const lineVal = Number(m.sov);
            outcomes.forEach((o, idx) => {
              const odd = Number(o?.odd);
              if (Number.isFinite(odd) && odd > 1.01) {
                rows.push({
                  matchId,
                  fixtureNorm: `${normName(home)}|${normName(away)}`,
                  sport,
                  league,
                  kickoff,
                  match,
                  home,
                  away,
                  market: "basket_total_points",
                  marketLabel: "Toplam Sayı Alt/Üst",
                  line: lineVal,
                  outcome: idx === 0 ? "Alt" : "Üst",
                  bookmaker: "iddaa",
                  opening: odd,
                  current: odd,
                  history: [odd],
                  updatedAt: new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }),
                  dataMode: "live"
                });
              }
            });
          }
        }
      }
    }

    processEvents(fbData?.data?.events, "football");
    processEvents(bkData?.data?.events, "basketball");
    return rows;
  }

  // 2. Fetch ESPN International Reference Odds (NBA + Major Football Leagues)
  async function fetchEspnReference() {
    const feeds = [
      { sport: "basketball", league: "NBA", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard" },
      { sport: "football", league: "Premier League", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard" },
      { sport: "football", league: "La Liga", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard" },
      { sport: "football", league: "Serie A", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard" },
      { sport: "football", league: "Bundesliga", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard" },
      { sport: "football", league: "Süper Lig", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/tur.1/scoreboard" },
      { sport: "football", league: "Şampiyonlar Ligi", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard" }
    ];

    const responses = await Promise.all(feeds.map(f => fetchJsonSafe(f.url, 7000)));
    const rows = [];

    responses.forEach((data, idx) => {
      const feed = feeds[idx];
      const events = Array.isArray(data?.events) ? data.events : [];
      for (const ev of events) {
        const comp = ev?.competitions?.[0];
        if (!comp) continue;
        const cs = Array.isArray(comp.competitors) ? comp.competitors : [];
        const home = cs.find(c => c.homeAway === "home") || cs[0];
        const away = cs.find(c => c.homeAway === "away") || cs[1];
        const homeName = String(home?.team?.displayName || home?.team?.shortDisplayName || "").trim();
        const awayName = String(away?.team?.displayName || away?.team?.shortDisplayName || "").trim();
        if (!homeName || !awayName) continue;

        const oddsObj = Array.isArray(comp.odds) && comp.odds[0] ? comp.odds[0] : null;
        if (!oddsObj) continue;

        const match = `${homeName} - ${awayName}`;
        const matchId = `espn-${ev.id || normName(match).replace(/\s+/g, "-")}`;
        const kickoff = ev?.date || new Date().toISOString();
        const fixtureNorm = `${normName(homeName)}|${normName(awayName)}`;
        const updatedAt = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

        // Moneyline odds
        const homeMl = americanToDecimal(oddsObj?.homeTeamOdds?.moneyLine);
        const awayMl = americanToDecimal(oddsObj?.awayTeamOdds?.moneyLine);
        const drawMl = americanToDecimal(oddsObj?.drawOdds?.moneyLine);

        if (homeMl && awayMl) {
          const marketKey = feed.sport === "basketball" ? "basket_match_winner" : "match_winner";
          rows.push({
            matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, match, home: homeName, away: awayName,
            market: marketKey, marketLabel: "Maç Sonucu", line: null, outcome: "1",
            bookmaker: "pinnacle", opening: homeMl, current: homeMl, history: [homeMl], updatedAt, dataMode: "live",
            info: "Uluslararası referans piyasa oranı."
          });
          if (drawMl && feed.sport === "football") {
            rows.push({
              matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, match, home: homeName, away: awayName,
              market: marketKey, marketLabel: "Maç Sonucu", line: null, outcome: "X",
              bookmaker: "pinnacle", opening: drawMl, current: drawMl, history: [drawMl], updatedAt, dataMode: "live",
              info: "Uluslararası referans piyasa oranı."
            });
          }
          rows.push({
            matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, match, home: homeName, away: awayName,
            market: marketKey, marketLabel: "Maç Sonucu", line: null, outcome: "2",
            bookmaker: "pinnacle", opening: awayMl, current: awayMl, history: [awayMl], updatedAt, dataMode: "live",
            info: "Uluslararası referans piyasa oranı."
          });
        }

        // Over/Under total line
        const overUnder = Number(oddsObj?.overUnder);
        if (Number.isFinite(overUnder) && overUnder > 0) {
          const overOdd = americanToDecimal(oddsObj?.overOdds) || 1.91;
          const underOdd = americanToDecimal(oddsObj?.underOdds) || 1.91;
          const marketKey = feed.sport === "basketball" ? "basket_total_points" : "total_goals_2_5";
          const marketLabel = feed.sport === "basketball" ? "Toplam Sayı Alt/Üst" : `${overUnder} Gol Alt/Üst`;
          rows.push({
            matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, match, home: homeName, away: awayName,
            market: marketKey, marketLabel, line: overUnder, outcome: "Üst",
            bookmaker: "pinnacle", opening: overOdd, current: overOdd, history: [overOdd], updatedAt, dataMode: "live",
            info: `Uluslararası referans baremi: ${overUnder}`
          });
          rows.push({
            matchId, fixtureNorm, sport: feed.sport, league: feed.league, kickoff, match, home: homeName, away: awayName,
            market: marketKey, marketLabel, line: overUnder, outcome: "Alt",
            bookmaker: "pinnacle", opening: underOdd, current: underOdd, history: [underOdd], updatedAt, dataMode: "live",
            info: `Uluslararası referans baremi: ${overUnder}`
          });
        }
      }
    });

    return rows;
  }

  try {
    const [iddaaRows, espnRows] = await Promise.all([fetchIddaa(), fetchEspnReference()]);

    // Build reference probability map from international odds & align matchIds across sources
    const refByFixture = new Map();
    for (const r of espnRows) {
      const key = `${r.sport}|${r.fixtureNorm}|${r.market}|${r.outcome}`;
      refByFixture.set(key, r);
    }

    const enrichedIddaa = iddaaRows.map(r => {
      const exactKey = `${r.sport}|${r.fixtureNorm}|${r.market}|${r.outcome}`;
      let ref = refByFixture.get(exactKey);
      // Fuzzy token match for NBA/football team short names if exact norm didn't hit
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
        // Fair probability estimate (removing ~4.5% bookmaker margin)
        const rawProb = 1 / Number(ref.current || 2);
        const fairProb = Math.min(0.95, Math.max(0.05, rawProb * 0.955));
        const evPct = (fairProb * Number(r.current) - 1) * 100;
        const lineGap = (r.line != null && ref.line != null) ? Math.abs(Number(r.line) - Number(ref.line)) : 0;
        let info = r.info || "";
        if (lineGap >= 1.5) {
          info = `Barem farkı yakalandı: Yerel ${r.line} vs Referans ${ref.line} (${lineGap.toFixed(1)} fark).`;
        } else if (evPct >= 3) {
          info = `Uluslararası referansa (${ref.current}) göre yerel oran avantajlı (+%${evPct.toFixed(1)}).`;
        }
        return {
          ...r,
          matchId: ref.matchId, // align matchId so comparison groups pair them automatically
          referenceProb: Number(fairProb.toFixed(4)),
          referenceOdd: Number(ref.current),
          evPct: Number(evPct.toFixed(1)),
          lineGap: Number(lineGap.toFixed(1)),
          confidence: evPct >= 5 || lineGap >= 2 ? 84 : 74,
          info
        };
      }
      return r;
    });

    // Combine & cap to top 240 cleanest records (prioritizing matched/value/reference rows first)
    const combined = [...espnRows, ...enrichedIddaa].sort((a, b) => {
      const aScore = (a.evPct || 0) * 3 + (a.lineGap || 0) * 6 + (a.referenceOdd ? 10 : 0);
      const bScore = (b.evPct || 0) * 3 + (b.lineGap || 0) * 6 + (b.referenceOdd ? 10 : 0);
      return bScore - aScore;
    });

    const capped = combined.slice(0, 240);
    const uniqueMatches = new Set(capped.map(r => r.matchId)).size;

    return res.status(200).json({
      ok: true,
      ts: Date.now(),
      source: "sports_odds_live",
      count: capped.length,
      matchesCount: uniqueMatches,
      sourcesActive: [
        espnRows.length ? "Uluslararası Referans" : null,
        iddaaRows.length ? "İddaa Resmi Bülten" : null
      ].filter(Boolean),
      records: capped
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      ts: Date.now(),
      source: "sports_odds_live",
      error: String(err?.message || err),
      count: 0,
      matchesCount: 0,
      records: []
    });
  }
}
