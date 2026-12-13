// Live Football Player Props API (/api/football-props)
// Automatically pulls today's & upcoming live Football player props from Iddaa (Goals, Shots 1+/2+/3+, SOT 1+/2+, Assists, Cards)
// Cached 15 min at Vercel edge so Football Player Props stay fresh every day with zero manual runs.

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=1800");
  if (req.method === "OPTIONS") return res.status(200).end();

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

  function mapLeague(cname) {
    const low = String(cname || "").toLowerCase();
    if (low.includes("süper lig") || low.includes("super lig")) return { short: "Süper Lig", group: "superlig" };
    if (low.includes("premier") && !low.includes("iskoc") && !low.includes("ukrayna") && !low.includes("rusya")) return { short: "Premier League", group: "top5" };
    if (low.includes("laliga") || low.includes("la liga")) return { short: "La Liga", group: "top5" };
    if (low.includes("serie a") && !low.includes("brezil")) return { short: "Serie A", group: "top5" };
    if (low.includes("bundesliga") && !low.includes("avusturya")) return { short: "Bundesliga", group: "top5" };
    if (low.includes("ligue 1") || low.includes("fransa lig 1")) return { short: "Ligue 1", group: "top5" };
    if (low.includes("şampiyonlar") || low.includes("sampiyonlar") || low.includes("champions")) return { short: "UCL", group: "uefa" };
    if (low.includes("avrupa ligi") || low.includes("europa league")) return { short: "UEL", group: "uefa" };
    if (low.includes("konferans") || low.includes("conference")) return { short: "UECL", group: "uefa" };
    if (low.includes("championship")) return { short: "Championship", group: "extra3" };
    if (low.includes("eredivisie") || low.includes("hollanda")) return { short: "Eredivisie", group: "extra3" };
    if (low.includes("portekiz") || low.includes("primeira")) return { short: "Primeira Liga", group: "extra3" };
    return null;
  }

  const ST_MAP = {
    12: { key: "anytime_goal", label: "Gol Atar (0.5 Üst)", short: "Gol" },
    797: { key: "assists", label: "Asist Yapar (0.5 Üst / 1+)", short: "Asist" },
    852: { key: "total_shots", label: "Toplam Şut", short: "Şut" },
    799: { key: "shots_on_target", label: "İsabetli Şut", short: "İsabetli Şut" },
    794: { key: "player_card", label: "Kart Görür (0.5 Üst)", short: "Kart" }
  };

  try {
    const [compData, evData] = await Promise.all([
      fetchJson("https://sportsbookv2.iddaa.com/sportsbook/competitions", 4500),
      fetchJson("https://sportsbookv2.iddaa.com/sportsbook/events?st=1&type=0&version=0", 5000)
    ]);

    const compMap = new Map();
    for (const c of (compData?.data || [])) {
      if (c && c.i != null) compMap.set(String(c.i), String(c.n || ""));
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const maxSec = nowSec + 72 * 3600;
    const rawEvents = (evData?.data?.events || []).filter(e => {
      if (!e || !e.i || !e.hn || !e.an) return false;
      const ts = Number(e.d || 0);
      if (ts && (ts < nowSec - 3600 || ts > maxSec)) return false;
      const cname = compMap.get(String(e.ci || "")) || "";
      if (/u19|u20|u21|amatör|rezerv/i.test(cname)) return false;
      return Boolean(mapLeague(cname));
    });

    rawEvents.sort((a, b) => Number(b.mc || b.mbc || (b.m?.length || 0)) - Number(a.mc || a.mbc || (a.m?.length || 0)));
    const targetEvents = rawEvents.slice(0, 26);

    const dets = await Promise.all(targetEvents.map(async ev => {
      const det = await fetchJson(`https://sportsbookv2.iddaa.com/sportsbook/event/${ev.i}`, 4000);
      return { ev, det };
    }));

    const matches = [];
    const props = [];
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
        const meta = ST_MAP[m?.st];
        if (!meta) continue;
        for (const o of (m.o || [])) {
          const rawName = String(o?.n || "").trim();
          const oddVal = Number(o?.odd);
          if (!rawName || !Number.isFinite(oddVal) || oddVal < 1.04 || oddVal > 28) continue;
          const pm = rawName.match(/^(.+?)\s+(\d+)\+\s*$/);
          const cnt = pm ? Number(pm[2]) : null;
          const cleanPlayer = (pm ? pm[1] : rawName).replace(/\(.*?\)/g, "").trim();
          if (cleanPlayer.length < 4) continue;
          const line = cnt ? Number((cnt - 0.5).toFixed(1)) : 0.5;
          const marketLabel = cnt
            ? `${meta.label} (${line} Üst / ${cnt}+)`
            : meta.label;
          const pid = `fb-live-${ev.i}-${norm(cleanPlayer).replace(/\s+/g, "_")}-${meta.key}-${String(line).replace(".", "_")}`;
          if (seenIds.has(pid)) continue;
          seenIds.add(pid);
          matchPropsCount += 1;

          const oddFixed = Number(oddVal.toFixed(2));
          props.push({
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
            marketKey: meta.key,
            marketLabel,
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
        matches.push({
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

    return res.status(200).json({
      version: "v1347-live-football-props",
      generatedAt: new Date().toISOString(),
      matchesCount: matches.length,
      totalProps: props.length,
      matches,
      props
    });
  } catch (err) {
    return res.status(500).json({ error: "Live football props failed", detail: String(err?.message || err) });
  }
}
