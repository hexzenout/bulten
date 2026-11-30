// Live Multi-Source Global & Turkish Sports Intelligence API (/api/sports-intel)
// Aggregates verified public ESPN Injury/News JSON APIs + Turkish & Global RSS/Atom feeds
// across Football, Basketball, Tennis, and Volleyball with Turkish severity/category tagging.

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=180, stale-while-revalidate=360");
  if (req.method === "OPTIONS") return res.status(200).end();

  const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

  const ESPN_FEEDS = [
    { id: "espn_soccer_all", name: "ESPN Global Futbol", sport: "football", region: "Uluslararası", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/all/news?limit=10" },
    { id: "espn_soccer_tur", name: "ESPN Süper Lig", sport: "football", region: "Türkiye", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/tur.1/news?limit=6" },
    { id: "espn_soccer_eng", name: "ESPN Premier League", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/news?limit=6" },
    { id: "espn_soccer_esp", name: "ESPN La Liga", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/news?limit=6" },
    { id: "espn_soccer_ita", name: "ESPN Serie A", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/news?limit=6" },
    { id: "espn_soccer_ger", name: "ESPN Bundesliga", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/news?limit=6" },
    { id: "espn_soccer_ucl", name: "ESPN Şampiyonlar Ligi", sport: "football", region: "Uluslararası", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/news?limit=6" },
    { id: "espn_bra1", name: "ESPN Brezilya Série A", sport: "football", region: "Amerika", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/bra.1/news?limit=5" },
    { id: "espn_arg1", name: "ESPN Arjantin LPF", sport: "football", region: "Amerika", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/arg.1/news?limit=5" },
    { id: "espn_usa1", name: "ESPN MLS", sport: "football", region: "Amerika", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/usa.1/news?limit=5" },
    { id: "espn_ksa1", name: "ESPN Saudi Pro League", sport: "football", region: "Asya & Orta Doğu", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ksa.1/news?limit=5" },
    { id: "espn_nba_news", name: "ESPN NBA", sport: "basketball", region: "Amerika", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/news?limit=8" },
    { id: "espn_ncaam_news", name: "ESPN NCAA Basketbol", sport: "basketball", region: "Amerika", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/news?limit=6" },
    { id: "espn_atp_news", name: "ESPN ATP Tenis", sport: "tennis", region: "Uluslararası", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/tennis/atp/news?limit=6" },
    { id: "espn_wta_news", name: "ESPN WTA Tenis", sport: "tennis", region: "Uluslararası", lang: "global", url: "https://site.api.espn.com/apis/site/v2/sports/tennis/wta/news?limit=6" }
  ];

  const RSS_FEEDS = [
    // Turkish Feeds (All 4 Sports)
    { id: "ntvspor_fut", name: "NTV Spor Futbol", sport: "football", region: "Türkiye", lang: "tr", url: "https://www.ntvspor.net/rss/kategori/futbol", limit: 10 },
    { id: "ntvspor_dunya", name: "NTV Spor Dünya Futbolu", sport: "football", region: "Uluslararası", lang: "tr", url: "https://www.ntvspor.net/rss/kategori/dunyadan-futbol", limit: 8 },
    { id: "aa_spor", name: "Anadolu Ajansı Spor", sport: "football", region: "Türkiye", lang: "tr", url: "https://www.aa.com.tr/tr/rss/default?cat=spor", limit: 10 },
    { id: "ajansspor", name: "Ajansspor", sport: "football", region: "Türkiye", lang: "tr", url: "https://ajansspor.com/rss", limit: 8 },
    { id: "eurohoops_tr", name: "Eurohoops Türkiye", sport: "basketball", region: "Türkiye", lang: "tr", url: "https://www.eurohoops.net/tr/feed/", limit: 10 },
    { id: "basketfaul", name: "BasketFaul", sport: "basketball", region: "Türkiye", lang: "tr", url: "https://www.basketfaul.com.tr/rss", limit: 8 },
    { id: "ntvspor_bsk", name: "NTV Spor Basketbol", sport: "basketball", region: "Türkiye", lang: "tr", url: "https://www.ntvspor.net/rss/kategori/basketbol", limit: 8 },
    { id: "kortdergi", name: "Kort Dergisi", sport: "tennis", region: "Türkiye", lang: "tr", url: "https://www.kortdergi.com/feed/", limit: 6 },
    { id: "ntvspor_ten", name: "NTV Spor Tenis", sport: "tennis", region: "Türkiye", lang: "tr", url: "https://www.ntvspor.net/rss/kategori/tenis", limit: 6 },
    { id: "voleybolunsesi", name: "Voleybolun Sesi", sport: "volleyball", region: "Türkiye", lang: "tr", url: "https://voleybolunsesi.com/feed/", limit: 10 },
    { id: "voleybolplus", name: "Voleybol Plus", sport: "volleyball", region: "Türkiye", lang: "tr", url: "https://www.voleybolplus.com/feed/", limit: 8 },
    { id: "ntvspor_vol", name: "NTV Spor Voleybol", sport: "volleyball", region: "Türkiye", lang: "tr", url: "https://www.ntvspor.net/rss/kategori/voleybol", limit: 6 },
    // Global & Country-Level Verified Feeds
    { id: "bbc_football", name: "BBC Sport Football", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://feeds.bbci.co.uk/sport/football/rss.xml", limit: 8 },
    { id: "skysports_fb", name: "Sky Sports Football", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://www.skysports.com/rss/12040", limit: 8 },
    { id: "sosfanta_it", name: "SOS Fanta (İtalya Sakat/11)", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://www.sosfanta.com/feed/", limit: 10 },
    { id: "kicker_de", name: "Kicker (Almanya)", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://newsfeed.kicker.de/news/aktuell", limit: 6 },
    { id: "marca_es", name: "Marca La Liga", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://e00-marca.uecdn.es/rss/futbol/primera-division.xml", limit: 6 },
    { id: "rmc_fr", name: "RMC Sport (Fransa)", sport: "football", region: "Avrupa Büyük 5", lang: "global", url: "https://rmcsport.bfmtv.com/rss/football/", limit: 6 },
    { id: "sporza_be", name: "Sporza (Belçika)", sport: "football", region: "Batı & Kuzey Avrupa", lang: "global", url: "https://sporza.be/nl/categorie/voetbal.rss.xml", limit: 5 },
    { id: "tv2_no", name: "TV 2 Sport (Norveç)", sport: "football", region: "Batı & Kuzey Avrupa", lang: "global", url: "https://www.tv2.no/rss/sport", limit: 5 },
    { id: "weszlo_pl", name: "Weszło (Polonya)", sport: "football", region: "Orta & Doğu Avrupa", lang: "global", url: "https://weszlo.com/feed/", limit: 5 },
    { id: "gsp_ro", name: "GSP.ro (Romanya)", sport: "football", region: "Balkanlar & Akdeniz", lang: "global", url: "https://www.gsp.ro/rss.xml", limit: 5 },
    { id: "ole_ar", name: "Olé (Arjantin)", sport: "football", region: "Amerika", lang: "global", url: "https://www.ole.com.ar/rss/ultimas-noticias/", limit: 6 },
    { id: "ge_br", name: "ge.globo (Brezilya)", sport: "football", region: "Amerika", lang: "global", url: "https://ge.globo.com/rss/ge/futebol/", limit: 6 },
    { id: "kingfut_eg", name: "KingFut (Mısır & Afrika)", sport: "football", region: "Afrika & Okyanusya", lang: "global", url: "https://www.kingfut.com/feed/", limit: 5 },
    { id: "eurohoops", name: "Eurohoops Global", sport: "basketball", region: "Uluslararası", lang: "global", url: "https://www.eurohoops.net/feed/", limit: 8 },
    { id: "sportando", name: "Sportando", sport: "basketball", region: "Avrupa Büyük 5", lang: "global", url: "https://sportando.basketball/en/feed/", limit: 6 },
    { id: "bbc_tennis", name: "BBC Sport Tennis", sport: "tennis", region: "Uluslararası", lang: "global", url: "https://feeds.bbci.co.uk/sport/tennis/rss.xml", limit: 6 },
    { id: "ubitennis", name: "Ubitennis", sport: "tennis", region: "Uluslararası", lang: "global", url: "https://www.ubitennis.net/feed/", limit: 6 },
    { id: "volleynews_it", name: "VolleyNews (İtalya A1)", sport: "volleyball", region: "Avrupa Büyük 5", lang: "global", url: "https://www.volleynews.it/feed/", limit: 6 },
    { id: "webvolei_br", name: "Web Vôlei (Brezilya)", sport: "volleyball", region: "Amerika", lang: "global", url: "https://webvolei.com.br/feed/", limit: 6 }
  ];

  const INJURY_RE = /\b(sakat|sakatl[ıi]k|sakatland[ıi]|ameliyat|kadro d[ıi][şs][ıi]|forma giyemeyecek|oynayamayacak|eksik|y[ıi]rt[ıi]k|k[ıi]r[ıi]k|tedavi|dinlendirilecek|injur\w*|ruled out|sidelined|hamstring|acl|knee|ankle|groin|calf|concussion|surgery|fracture|doubtful|questionable|day-to-day|withdraw\w*|pulled out|infortun\w*|lesi[oó]n\w*|verletzt|bless[eé]|contus[aã]o|desfalque)\b/i;
  const SUSP_RE = /\b(cezal[ıi]|pfdk|disiplin|k[ıi]rm[ıi]z[ıi] kart|sar[ıi] kart|men cezas[ıi]|suspend\w*|red card|banned|squalific\w*|sanci[oó]n\w*|gesperrt)\b/i;
  const LINEUP_RE = /\b(ilk 11|muhtemel 11|ilk be[şs]|kadrosu|rotasyon|kamp kadrosu|starting xi|starting lineup|line-?up|team news|predicted xi|probable|squad list|rested|benched|probabili formazioni|aufstellung|escala[çc][aã]o)\b/i;
  const COACH_RE = /\b(teknik direkt[öo]r|istifa|g[öo]revden|ayr[ıi]l[ıi]k|transfer|anla[şs]t[ıi]|imza|kriz|sacked|fired|resigns?|appointed|new manager|head coach|trade[ds]?|waived|signs? for)\b/i;

  const BASKET_RE = /\b(nba|euroleague|eurocup|basketbol|bsl|fiba|ncaa|wnba|acb|anadolu efes|fenerbah[çc]e beko|tbf)\b/i;
  const TENNIS_RE = /\b(tenis|tennis|atp|wta|challenger|grand slam|wimbledon|roland garros|us open|australian open)\b/i;
  const VOLLEY_RE = /\b(voleybol|volleyball|sultanlar ligi|efeler ligi|filenin sultanlar|vak[ıi]fbank|eczac[ıi]ba[şs][ıi]|plusliga|superlega|cev|vnl|tvf)\b/i;
  const NON_CORE_RE = /\b(motogp|formula 1|f1|grand prix|nascar|rugby|cricket|kriket|snooker|golf|darts|boxing|boks|ufc|mma|nfl|nhl|mlb|baseball|hockey|hokey|cycling|bisiklet|y[üu]zme|g[üu]re[şs]|halter|atletizm|hentbol|handball|satran[çc])\b/i;

  function decodeHtml(str) {
    return String(str || "")
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/\s+/g, " ")
      .trim();
  }

  function normKey(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9çğıöşü]+/g, " ").trim().slice(0, 80);
  }

  function normTeam(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u")
      .replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\b(fc|sk|fk|sc|ac|bc|cf|cd|ud|sd|rc|afc|club|spor)\b/g, " ")
      .replace(/\s+/g, " ").trim();
  }

  function toIso(dStr) {
    const d = new Date(dStr || "");
    return Number.isFinite(d.getTime()) ? d.toISOString() : new Date().toISOString();
  }

  function classify(title, summary, defaultSport, feedId) {
    const blob = `${title} ${summary}`;
    let sport = defaultSport;
    if (["aa_spor", "ajansspor", "tv2_no"].includes(feedId)) {
      if (VOLLEY_RE.test(blob)) sport = "volleyball";
      else if (TENNIS_RE.test(blob)) sport = "tennis";
      else if (BASKET_RE.test(blob)) sport = "basketball";
    }
    if (INJURY_RE.test(blob)) return { sport, category: "injury", categoryLabel: "Sakat / Eksik", priority: 95 };
    if (SUSP_RE.test(blob)) return { sport, category: "suspension", categoryLabel: "Cezalı / Disiplin", priority: 92 };
    if (LINEUP_RE.test(blob)) return { sport, category: "lineup", categoryLabel: "İlk 11 / Kadro", priority: 88 };
    if (COACH_RE.test(blob)) return { sport, category: "coach", categoryLabel: "Hoca / Kriz / Transfer", priority: 78 };
    return { sport, category: "news", categoryLabel: "Haber / Analiz", priority: 55 };
  }

  async function fetchSafe(url, timeoutMs = 4500, asJson = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": UA, "Accept": asJson ? "application/json,*/*" : "application/rss+xml,application/xml,text/xml,*/*" },
        signal: controller.signal
      });
      if (!r.ok) return null;
      return asJson ? await r.json() : await r.text();
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function parseXmlItems(xml, cfg) {
    if (!xml || !xml.includes("<")) return [];
    const out = [];
    const limit = cfg.limit || 8;
    const isAtom = /<entry[\s>]/i.test(xml) && !/<item[\s>]/i.test(xml);
    const blockRe = isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
    let m;
    while ((m = blockRe.exec(xml)) !== null && out.length < limit) {
      const blk = m[0];
      const tMatch = blk.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const dMatch = blk.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i);
      const pMatch = blk.match(/<(?:pubDate|published|updated|dc:date)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated|dc:date)>/i);
      let href = "";
      if (isAtom) {
        const lAttr = blk.match(/<link[^>]+href=["']([^"']+)["']/i);
        href = lAttr ? lAttr[1] : "";
      } else {
        const lTag = blk.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
        href = lTag ? decodeHtml(lTag[1]) : "";
      }
      const title = decodeHtml(tMatch ? tMatch[1] : "");
      if (!title || title.length < 8) continue;
      const summary = decodeHtml(dMatch ? dMatch[1] : "").slice(0, 220);
      if (["aa_spor", "ajansspor", "tv2_no", "kicker_de"].includes(cfg.id) && NON_CORE_RE.test(`${title} ${summary}`)) continue;
      const cls = classify(title, summary, cfg.sport, cfg.id);
      out.push({
        id: `${cfg.id}:${out.length}:${normKey(title).slice(0, 20)}`,
        title,
        summary,
        url: href,
        publishedAt: toIso(pMatch ? decodeHtml(pMatch[1]) : ""),
        sourceId: cfg.id,
        sourceName: cfg.name,
        sport: cls.sport,
        region: cfg.region,
        lang: cfg.lang,
        category: cls.category,
        categoryLabel: cls.categoryLabel,
        priority: cls.priority
      });
    }
    return out;
  }

  async function fetchNbaPlayerImpact() {
    const url = "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false&page=1&limit=300&sort=general.avgMinutes:desc";
    const data = await fetchSafe(url, 4800, true);
    if (!data || !Array.isArray(data.athletes)) return new Map();
    let minIdx = 1, ptsIdx = 0;
    for (const cat of (data.categories || [])) {
      const names = cat.names || [];
      if (cat.name === "general" && names.includes("avgMinutes")) minIdx = names.indexOf("avgMinutes");
      if (cat.name === "offensive" && names.includes("avgPoints")) ptsIdx = names.indexOf("avgPoints");
    }
    const map = new Map();
    for (const row of data.athletes) {
      const nm = normKey(row?.athlete?.displayName || "");
      if (!nm) continue;
      let mpg = 0, ppg = 0;
      for (const cat of (row.categories || [])) {
        const vals = cat.totals || cat.values || [];
        if (cat.name === "general" && vals.length > minIdx) mpg = Number(vals[minIdx]) || 0;
        if (cat.name === "offensive" && vals.length > ptsIdx) ppg = Number(vals[ptsIdx]) || 0;
      }
      map.set(nm, { mpg: Number(mpg.toFixed(1)), ppg: Number(ppg.toFixed(1)) });
    }
    return map;
  }

  async function fetchNbaInjuries() {
    const [data, impactMap] = await Promise.all([
      fetchSafe("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries", 4800, true),
      fetchNbaPlayerImpact()
    ]);
    if (!data || !Array.isArray(data.injuries)) return { structured: [], items: [] };
    const statusMap = {
      out: "OYNAMAYACAK (OUT)",
      doubtful: "ŞÜPHELİ / ZOR (DOUBTFUL)",
      questionable: "BELİRSİZ (GTD)",
      "day-to-day": "GÜNLÜK TAKİP (DTD)",
      suspension: "CEZALI"
    };
    const structured = [];
    const items = [];
    for (const teamObj of data.injuries) {
      const teamName = String(teamObj?.displayName || "").trim();
      if (!teamName) continue;
      for (const inj of (teamObj.injuries || [])) {
        const stRaw = String(inj?.status || "").trim();
        const stLow = stRaw.toLowerCase();
        const player = String(inj?.athlete?.displayName || "").trim();
        if (!player) continue;
        const comment = decodeHtml(inj?.shortComment || inj?.longComment || "").slice(0, 200);
        const href = (inj?.athlete?.links || []).find(l => l?.href)?.href || "https://www.espn.com/nba/injuries";
        const stats = impactMap.get(normKey(player)) || { mpg: 0, ppg: 0 };
        const role = (stats.ppg >= 15 || stats.mpg >= 28) ? "star" : ((stats.ppg >= 9 || stats.mpg >= 20) ? "rotation" : "bench");
        const roleTr = role === "star" ? "Yıldız / İlk 5" : (role === "rotation" ? "Ana Rotasyon" : "Yedek / Rotasyon Dışı");
        const isKey = role === "star" || role === "rotation";
        const sev = (isKey && (stLow === "out" || stLow === "suspension")) ? "high" : ((isKey && stLow === "doubtful") ? "medium" : "watch");
        const stTr = statusMap[stLow] || stRaw.toUpperCase();
        const statTag = stats.mpg > 0 ? `${stats.ppg.toFixed(1)} sayı · ${stats.mpg.toFixed(1)} dk` : "";
        const pub = toIso(inj?.date);
        structured.push({
          team: teamName,
          teamNorm: normTeam(teamName),
          player,
          status: stRaw,
          statusTr: stTr,
          severity: sev,
          role,
          roleTr,
          mpg: stats.mpg,
          ppg: stats.ppg,
          statTag,
          comment,
          date: pub,
          url: href
        });
        if (isKey && (stLow === "out" || stLow === "doubtful" || stLow === "suspension")) {
          const prio = (role === "star" && (stLow === "out" || stLow === "suspension")) ? 100 : (role === "star" ? 96 : 92);
          items.push({
            id: `nba_inj:${inj?.id || normKey(player + teamName)}`,
            title: `[NBA ${stTr}] ${teamName} — ${player}${statTag ? ` (${statTag})` : ""}`,
            summary: comment,
            url: href,
            publishedAt: pub,
            sourceId: "espn_nba_inj",
            sourceName: `ESPN NBA · ${roleTr}`,
            sport: "basketball",
            region: "Amerika",
            lang: "global",
            category: stLow === "suspension" ? "suspension" : "injury",
            categoryLabel: stLow === "suspension" ? "Cezalı / Disiplin" : "Sakat / Eksik",
            priority: prio,
            team: teamName,
            player,
            role,
            mpg: stats.mpg,
            ppg: stats.ppg,
            injuryStatus: stTr
          });
        }
      }
    }
    const rRank = { star: 0, rotation: 1, bench: 2 };
    const sRank = { high: 0, medium: 1, watch: 2 };
    structured.sort((a, b) => (rRank[a.role] - rRank[b.role]) || (sRank[a.severity] - sRank[b.severity]) || (b.ppg - a.ppg));
    return { structured, items };
  }

  try {
    const activeFeeds = new Set();
    const [nbaRes, espnLists, rssLists] = await Promise.all([
      fetchNbaInjuries(),
      Promise.all(ESPN_FEEDS.map(async cfg => {
        const data = await fetchSafe(cfg.url, 4200, true);
        if (!data || !Array.isArray(data.articles)) return [];
        activeFeeds.add(cfg.id);
        return data.articles.slice(0, 8).map(art => {
          const title = decodeHtml(art?.headline || "");
          if (!title) return null;
          const summary = decodeHtml(art?.description || "").slice(0, 220);
          const cls = classify(title, summary, cfg.sport, cfg.id);
          return {
            id: `${cfg.id}:${art?.id || normKey(title).slice(0, 20)}`,
            title,
            summary,
            url: art?.links?.web?.href || "",
            publishedAt: toIso(art?.published || art?.lastModified),
            sourceId: cfg.id,
            sourceName: cfg.name,
            sport: cls.sport,
            region: cfg.region,
            lang: cfg.lang,
            category: cls.category,
            categoryLabel: cls.categoryLabel,
            priority: cls.priority
          };
        }).filter(Boolean);
      })),
      Promise.all(RSS_FEEDS.map(async cfg => {
        const xml = await fetchSafe(cfg.url, 4500, false);
        const rows = parseXmlItems(xml, cfg);
        if (rows.length) activeFeeds.add(cfg.id);
        return rows;
      }))
    ]);

    if (nbaRes.structured.length) activeFeeds.add("espn_nba_inj");
    const rawAll = [
      ...nbaRes.items.slice(0, 45),
      ...espnLists.flat(),
      ...rssLists.flat()
    ];

    const seen = new Set();
    const deduped = [];
    for (const it of rawAll) {
      const k = normKey(it.title);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      deduped.push(it);
    }

    deduped.sort((a, b) => (b.priority - a.priority) || String(b.publishedAt).localeCompare(String(a.publishedAt)));

    const caps = {
      "football:tr": 45, "football:global": 90,
      "basketball:tr": 28, "basketball:global": 55,
      "tennis:tr": 12, "tennis:global": 22,
      "volleyball:tr": 24, "volleyball:global": 16
    };
    const usedSl = {};
    const used = { football: 0, basketball: 0, tennis: 0, volleyball: 0 };
    const items = [];
    for (const it of deduped) {
      const sp = it.sport || "football";
      const lg = it.lang || "global";
      const k = `${sp}:${lg}`;
      if ((usedSl[k] || 0) < (caps[k] || 20)) {
        usedSl[k] = (usedSl[k] || 0) + 1;
        used[sp] = (used[sp] || 0) + 1;
        items.push(it);
      }
    }

    const countsByCategory = {};
    const countsByLang = {};
    for (const it of items) {
      countsByCategory[it.category] = (countsByCategory[it.category] || 0) + 1;
      countsByLang[it.lang] = (countsByLang[it.lang] || 0) + 1;
    }

    const teamAlerts = {};
    for (const inj of nbaRes.structured) {
      if ((inj.role !== "star" && inj.role !== "rotation") || (inj.severity !== "high" && inj.severity !== "medium")) continue;
      const key = `basketball:${inj.teamNorm}`;
      if (!teamAlerts[key]) teamAlerts[key] = [];
      if (teamAlerts[key].length < 3) {
        teamAlerts[key].push({
          category: "injury",
          categoryLabel: inj.statusTr,
          title: `${inj.player} (${inj.roleTr}${inj.statTag ? " · " + inj.statTag : ""})`,
          summary: inj.comment,
          sourceName: "ESPN NBA Sakatlık",
          url: inj.url,
          severity: inj.severity
        });
      }
    }

    return res.status(200).json({
      version: "v1309-live-sports-intel",
      mode: "live",
      generatedAt: new Date().toISOString(),
      activeFeedsCount: activeFeeds.size,
      totalItems: items.length,
      nbaInjuriesCount: nbaRes.structured.length,
      countsBySport: used,
      countsByCategory,
      countsByLang,
      nbaInjuries: nbaRes.structured.slice(0, 120),
      teamAlerts,
      items
    });
  } catch (err) {
    return res.status(500).json({ error: "Intel fetch failed", detail: String(err?.message || err) });
  }
}
