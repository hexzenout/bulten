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

  try {
    const [fb, bk] = await Promise.all([fetchSport(1), fetchSport(3)]);
    return res.status(200).json({ ok: true, ts: Date.now(), scores: [...fb, ...bk] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err?.message || err), scores: [] });
  }
}
