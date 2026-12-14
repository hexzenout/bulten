// Live Team Form API: Last 5 & Last 10 Matches (/api/team-form?sport=football&home=...&away=...)
// Fetches real completed results via ESPN public search + team schedule endpoints.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

async function fetchJson(url, timeoutMs = 4500) {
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

function summarize(games, isBasket) {
  const n = games.length;
  if (!n) return { n: 0, w: 0, d: 0, l: 0, avgFor: 0, avgAgainst: 0, avgTotal: 0, over25Pct: 0, bttsPct: 0 };
  let w = 0, d = 0, l = 0, sumFor = 0, sumAg = 0, over25 = 0, btts = 0;
  for (const g of games) {
    if (g.res === "W") w += 1;
    else if (g.res === "D") d += 1;
    else l += 1;
    sumFor += g.gf;
    sumAg += g.ga;
    if (!isBasket) {
      if (g.gf + g.ga >= 3) over25 += 1;
      if (g.gf >= 1 && g.ga >= 1) btts += 1;
    }
  }
  return {
    n, w, d, l,
    avgFor: Number((sumFor / n).toFixed(1)),
    avgAgainst: Number((sumAg / n).toFixed(1)),
    avgTotal: Number(((sumFor + sumAg) / n).toFixed(1)),
    over25Pct: Math.round((over25 / n) * 100),
    bttsPct: Math.round((btts / n) * 100)
  };
}

async function fetchTeamFormTsdb(cleanName, sport) {
  const isBasket = sport === "basketball";
  const wantSport = isBasket ? "basketball" : "soccer";
  const queries = [cleanName];
  const parts = cleanName.split(/\s+/).filter(Boolean);
  if (parts.length >= 3) queries.push(`${parts[0]} ${parts[1]}`);

  let team = null;
  for (const q of queries) {
    const sr = await fetchJson(`https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(q)}`, 4000);
    const list = Array.isArray(sr?.teams) ? sr.teams : [];
    team = list.find(t => String(t?.strSport || "").toLowerCase() === wantSport) || list[0] || null;
    if (team?.idTeam) break;
  }
  if (!team?.idTeam) return null;

  const evRes = await fetchJson(`https://www.thesportsdb.com/api/v1/json/123/eventslast.php?id=${encodeURIComponent(team.idTeam)}`, 4200);
  const results = Array.isArray(evRes?.results) ? evRes.results : [];
  const completed = [];
  for (const ev of results) {
    const hs = Number(ev?.intHomeScore);
    const as = Number(ev?.intAwayScore);
    if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
    const isHome = String(ev?.idHomeTeam || "") === String(team.idTeam) || norm(ev?.strHomeTeam) === norm(team.strTeam);
    const gf = isHome ? hs : as;
    const ga = isHome ? as : hs;
    const opp = isHome ? (ev?.strAwayTeam || "") : (ev?.strHomeTeam || "");
    completed.push({
      date: ev?.dateEvent || "",
      res: gf > ga ? "W" : (gf < ga ? "L" : "D"),
      gf,
      ga,
      isHome,
      opp
    });
  }
  completed.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const last10 = completed.slice(0, 10);
  const last5 = last10.slice(0, 5);
  if (!last10.length) return null;
  return {
    name: team.strTeam || cleanName,
    found: true,
    last5,
    last10,
    stats5: summarize(last5, isBasket),
    stats10: summarize(last10, isBasket)
  };
}

async function fetchTeamForm(teamName, sport) {
  const cleanName = String(teamName || "").trim();
  if (!cleanName) return null;
  const isBasket = sport === "basketball";
  const espnSport = isBasket ? "basketball" : "soccer";

  const searchData = await fetchJson(
    `https://site.api.espn.com/apis/common/v3/search?query=${encodeURIComponent(cleanName)}&limit=8&type=team`,
    4000
  );
  const items = searchData?.items || [];
  const targetNorm = norm(cleanName);
  const candidate = items.find(it => String(it?.sport || "").toLowerCase() === espnSport && norm(it?.displayName || "").includes(targetNorm.split(" ")[0]))
    || items.find(it => String(it?.sport || "").toLowerCase() === espnSport)
    || null;

  if (!candidate?.id) {
    const tsdbFallback = await fetchTeamFormTsdb(cleanName, sport);
    if (tsdbFallback) return tsdbFallback;
    return { name: cleanName, found: false, last5: [], last10: [], stats5: summarize([], isBasket), stats10: summarize([], isBasket) };
  }

  const league = candidate.league || (isBasket ? "nba" : "all");
  const schedUrl = isBasket
    ? `https://site.api.espn.com/apis/site/v2/sports/basketball/${encodeURIComponent(league)}/teams/${encodeURIComponent(candidate.id)}/schedule`
    : `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${encodeURIComponent(candidate.id)}/schedule?fixture=false`;

  const sched = await fetchJson(schedUrl, 4500);
  const events = Array.isArray(sched?.events) ? sched.events : [];
  const completed = [];

  for (const ev of events) {
    const comp = ev?.competitions?.[0];
    if (!comp?.status?.type?.completed) continue;
    const comps = comp.competitors || [];
    const me = comps.find(c => String(c?.team?.id) === String(candidate.id));
    const opp = comps.find(c => String(c?.team?.id) !== String(candidate.id));
    if (!me || !opp) continue;
    const gf = Number(me.score?.value ?? me.score?.displayValue ?? me.score);
    const ga = Number(opp.score?.value ?? opp.score?.displayValue ?? opp.score);
    if (!Number.isFinite(gf) || !Number.isFinite(ga)) continue;
    const res = gf > ga ? "W" : (gf < ga ? "L" : "D");
    completed.push({
      date: ev.date || "",
      res,
      gf,
      ga,
      isHome: me.homeAway === "home",
      opp: opp.team?.shortDisplayName || opp.team?.displayName || ""
    });
  }

  completed.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const last10 = completed.slice(0, 10);
  const last5 = last10.slice(0, 5);

  if (!last10.length) {
    const tsdbFallback = await fetchTeamFormTsdb(cleanName, sport);
    if (tsdbFallback) return tsdbFallback;
  }

  return {
    name: candidate.displayName || cleanName,
    found: last10.length > 0,
    last5,
    last10,
    stats5: summarize(last5, isBasket),
    stats10: summarize(last10, isBasket)
  };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=1800");
  if (req.method === "OPTIONS") return res.status(200).end();

  const sport = String(req.query?.sport || "football").toLowerCase();
  const home = String(req.query?.home || "").trim();
  const away = String(req.query?.away || "").trim();
  if (!home && !away) return res.status(400).json({ error: "Missing home or away team" });

  try {
    const [homeForm, awayForm] = await Promise.all([
      home ? fetchTeamForm(home, sport) : null,
      away ? fetchTeamForm(away, sport) : null
    ]);
    return res.status(200).json({ sport, home: homeForm, away: awayForm });
  } catch (err) {
    return res.status(500).json({ error: "Team form fetch failed", detail: String(err?.message || err) });
  }
}
