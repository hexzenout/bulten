// Zero-key real-time Football & Basketball live/final score endpoint (Flashscore feed)
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=10, stale-while-revalidate=15");
  if (req.method === "OPTIONS") return res.status(200).end();

  const headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "x-fsign": "SW9D1eZo",
  };

  const nowSec = Math.floor(Date.now() / 1000);

  function parseMinute(sportId, ac, ao) {
    if (ac === "3" || ac === "10" || ac === "11") return "MS";
    if (ac === "38") return "İY";
    if (sportId === 3) {
      if (ac === "22") return "1Ç";
      if (ac === "23") return "2Ç";
      if (ac === "24") return "3Ç";
      if (ac === "25") return "4Ç";
      if (ac === "26" || ac === "46") return "UZ";
      return "CANLI";
    }
    const aoNum = Number(ao || 0);
    if (ac === "12") {
      if (aoNum > 0) return `${Math.max(1, Math.min(45, Math.floor((nowSec - aoNum) / 60) + 1))}'`;
      return "1Y";
    }
    if (ac === "13") {
      if (aoNum > 0) return `${Math.max(46, Math.min(90, Math.floor((nowSec - aoNum) / 60) + 46))}'`;
      return "2Y";
    }
    if (ac === "46" || ac === "47") return "UZ";
    return "CANLI";
  }

  async function fetchSport(sportId) {
    const t = sportId === 1 ? "futbol" : "basketbol";
    const out = [];
    const seen = new Set();
    for (const dayOffset of [0, -1]) {
      try {
        const r = await fetch(`https://global.flashscore.ninja/2/x/feed/f_${sportId}_${dayOffset}_3_en_1`, { headers });
        if (!r.ok) continue;
        const raw = await r.text();
        const blocks = raw.split("~AA÷");
        for (let i = 1; i < blocks.length; i++) {
          const parts = blocks[i].split("¬");
          const f = {};
          for (let j = 0; j < parts.length; j++) {
            const idx = parts[j].indexOf("÷");
            if (idx > 0) f[parts[j].slice(0, idx)] = parts[j].slice(idx + 1);
          }
          const ab = f.AB;
          if (ab !== "2" && ab !== "3") continue;
          if (f.AE == null || f.AF == null || f.AG == null || f.AH == null) continue;
          const key = `${t}|${f.AE}|${f.AF}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const st = ab === "2" ? "live" : "ft";
          const mn = st === "ft" ? "MS" : parseMinute(sportId, f.AC, f.AO);
          out.push({ t, h: f.AE, a: f.AF, hs: f.AG, as: f.AH, st, mn });
        }
      } catch (_) {}
    }
    return out;
  }

  async function fetchEspnNba() {
    const out = [];
    try {
      const r = await fetch("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard", { headers });
      if (!r.ok) return out;
      const d = await r.json();
      const events = Array.isArray(d?.events) ? d.events : [];
      for (const ev of events) {
        const comp = ev?.competitions?.[0];
        if (!comp) continue;
        const stObj = comp.status || {};
        const state = stObj?.type?.state; // "pre" | "in" | "post"
        if (state !== "in" && state !== "post") continue;
        const cs = Array.isArray(comp.competitors) ? comp.competitors : [];
        const home = cs.find(c => c.homeAway === "home") || cs[0];
        const away = cs.find(c => c.homeAway === "away") || cs[1];
        if (!home || !away) continue;
        const hName = home?.team?.displayName || "";
        const aName = away?.team?.displayName || "";
        if (!hName || !aName) continue;
        const st = state === "in" ? "live" : "ft";
        let mn = "MS";
        if (st === "live") {
          const desc = String(stObj?.type?.description || "").toLowerCase();
          const period = Number(stObj?.period || 0);
          const clock = String(stObj?.displayClock || "").trim();
          if (desc.includes("halftime")) mn = "İY";
          else if (period >= 1 && period <= 4) mn = clock ? `${period}Ç ${clock}` : `${period}Ç`;
          else if (period > 4) mn = clock ? `UZ ${clock}` : "UZ";
          else mn = "CANLI";
        }
        out.push({
          t: "basketbol",
          h: hName,
          a: aName,
          hs: String(home.score ?? "0"),
          as: String(away.score ?? "0"),
          st,
          mn,
        });
      }
    } catch (_) {}
    return out;
  }

  try {
    const [fb, bk, nba] = await Promise.all([fetchSport(1), fetchSport(3), fetchEspnNba()]);
    // ESPN NBA comes first so live NBA scores & exact quarter clock override slower Flashscore NBA entries
    return res.status(200).json({ ok: true, ts: Date.now(), scores: [...nba, ...fb, ...bk] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err?.message || err), scores: [] });
  }
}
