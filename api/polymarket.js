// Zero-key Real-Time Short-Term Polymarket Hunter API
// Strictly filters out 1.00 dead odds & multi-month futures; cross-checks Live Binance & ESPN Sharp Odds
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=20, stale-while-revalidate=40");
  if (req.method === "OPTIONS") return res.status(200).end();

  const headers = {
    "User-Agent": "Mozilla/5.0 (compatible; MatrikaHunter/2.0)",
    "Accept": "application/json"
  };

  function safeParseArray(value) {
    if (Array.isArray(value)) return value;
    if (typeof value === "string") {
      try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }
    return [];
  }

  function normText(s) {
    return String(s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function americanToFairProb(mlHome, mlAway, mlDraw = null) {
    const toDec = v => {
      const n = Number(v);
      if (!Number.isFinite(n) || n === 0) return null;
      return n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n);
    };
    const dH = toDec(mlHome);
    const dA = toDec(mlAway);
    const dD = mlDraw != null ? toDec(mlDraw) : null;
    if (!dH || !dA) return null;
    const pH = 1 / dH;
    const pA = 1 / dA;
    const pD = dD ? 1 / dD : 0;
    const sum = pH + pA + pD;
    if (sum <= 0) return null;
    return { homeProb: pH / sum, awayProb: pA / sum, drawProb: pD / sum, homeDec: Number(dH.toFixed(2)), awayDec: Number(dA.toFixed(2)) };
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

  // 1. Live Crypto Spot Prices (Binance Vision global public endpoint)
  async function fetchCryptoPrices() {
    const map = {};
    const symbols = encodeURIComponent('["BTCUSDT","ETHUSDT","SOLUSDT","XRPUSDT","DOGEUSDT","BNBUSDT"]');
    const data = await fetchJsonSafe(`https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${symbols}`, 5000);
    if (Array.isArray(data)) {
      for (const item of data) {
        const sym = String(item?.symbol || "").replace("USDT", "");
        const price = Number(item?.lastPrice);
        const chg = Number(item?.priceChangePercent);
        if (sym && Number.isFinite(price) && price > 0) {
          map[sym] = { price, change24h: Number.isFinite(chg) ? Number(chg.toFixed(2)) : 0 };
        }
      }
    }
    return map;
  }

  // 2. Live Sharp Sports Reference Probabilities (NBA + Top Football)
  async function fetchSharpSports() {
    const urls = [
      "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard"
    ];
    const results = await Promise.all(urls.map(u => fetchJsonSafe(u, 5500)));
    const games = [];
    for (const d of results) {
      for (const ev of (d?.events || [])) {
        const comp = ev?.competitions?.[0];
        const odds = comp?.odds?.[0];
        if (!comp || !odds) continue;
        const cs = comp.competitors || [];
        const home = cs.find(c => c.homeAway === "home") || cs[0];
        const away = cs.find(c => c.homeAway === "away") || cs[1];
        const hName = home?.team?.displayName || "";
        const aName = away?.team?.displayName || "";
        const hShort = home?.team?.shortDisplayName || home?.team?.name || "";
        const aShort = away?.team?.shortDisplayName || away?.team?.name || "";
        const fair = americanToFairProb(
          odds?.homeTeamOdds?.moneyLine,
          odds?.awayTeamOdds?.moneyLine,
          odds?.drawOdds?.moneyLine
        );
        if (hName && aName && fair) {
          games.push({
            hNorm: normText(hName),
            aNorm: normText(aName),
            hShort: normText(hShort),
            aShort: normText(aShort),
            hName,
            aName,
            ...fair
          });
        }
      }
    }
    return games;
  }

  // Long-term futures & unwanted sports filter
  function isGarbageOrUnwantedSport(raw) {
    const ev = Array.isArray(raw?.events) && raw.events[0] ? raw.events[0] : {};
    const q = String(raw?.question || raw?.title || "").toLowerCase();
    const full = `${q} ${ev?.title || ""} ${raw?.slug || ""}`.toLowerCase();

    // Block multi-month season/tournament outright winners & awards
    if (/\b(2026-27|2027|2028|championship\?|win the 2026|win the 2027|nba finals|super bowl|world series|stanley cup|ballon d'or|mvp|rookie of the year|cy young|heisman|playoffs\?|relegated|top 4|qualify for)\b/.test(full)) {
      return true;
    }
    // Block NFL, MLB, NHL, Cricket, Golf, Tennis Challengers so sports stays clean Football/Basketball/UFC
    if (/\b(nfl|mlb|nhl|cricket|ipl|pga|golf|nascar|indycar|browns|raiders|cowboys|patriots|chiefs|eagles|packers|steelers|ravens|49ers|jets|giants|bears|lions|vikings|falcons|saints|buccaneers|panthers|cardinals|rams|seahawks|broncos|chargers|texans|colts|jaguars|titans|bills|dolphins|bengals|commanders|yankees|dodgers|red sox|mets|cubs|astros|braves|phillies|padres)\b/.test(full)) {
      return true;
    }
    return false;
  }

  function classifyCategory(raw) {
    const ev = Array.isArray(raw?.events) && raw.events[0] ? raw.events[0] : {};
    const tagText = Array.isArray(ev?.tags)
      ? ev.tags.map(t => (typeof t === "string" ? t : t?.label || t?.slug || "")).join(" ")
      : "";
    const text = [raw?.category, ev?.category, ev?.seriesSlug, tagText, raw?.question, raw?.slug, ev?.title]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    if (/\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|crypto|doge|dogecoin|bnb|cardano|ada|token|coinbase|binance|microstrategy|mstr|etf|stablecoin|memecoin|altcoin|defi|up or down)\b/.test(text)) {
      return { key: "crypto", label: "Kripto" };
    }
    if (/\b(nba|ufc|mma|fifa|uefa|premier league|champions league|europa league|la liga|serie a|bundesliga|ligue 1|super lig|euroleague|counter-strike|cs2|valorant|dota|lol|esports|fc |fk |afc |vs\.| vs |win on 202|end in a draw|lakers|celtics|warriors|bucks|nuggets|knicks|suns|mavericks|clippers|heat|76ers|thunder|timberwolves|cavaliers|magic|pacers|rockets|spurs|grizzlies|kings|hawks|bulls|raptors|nets|hornets|pistons|wizards|blazers|jazz|pelicans|real madrid|barcelona|arsenal|liverpool|manchester|chelsea|tottenham|bayern|dortmund|inter|milan|juventus|napoli|psg|galatasaray|fenerbahce|besiktas|goal|both teams to score|o\/u)\b/.test(text)) {
      return { key: "sports", label: "Spor" };
    }
    if (/\b(fed|fomc|interest rate|rate cut|rate hike|cpi|inflation|gdp|recession|unemployment|payroll|treasury|s&p|sp500|nasdaq|dow|gold|oil|brent|stock|earnings|nvidia|nvda|apple|tesla|tsla|tariff|economy|macro|ecb|dollar)\b/.test(text)) {
      return { key: "economy", label: "Ekonomi" };
    }
    return { key: "news", label: "Gündem" };
  }

  function detectCryptoAsset(text) {
    const low = String(text || "").toLowerCase();
    if (/\b(bitcoin|btc)\b/.test(low)) return "BTC";
    if (/\b(ethereum|eth)\b/.test(low)) return "ETH";
    if (/\b(solana|sol)\b/.test(low)) return "SOL";
    if (/\b(xrp|ripple)\b/.test(low)) return "XRP";
    if (/\b(doge|dogecoin)\b/.test(low)) return "DOGE";
    if (/\b(bnb)\b/.test(low)) return "BNB";
    return null;
  }

  function fmtTrDateTime(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (!Number.isFinite(d.getTime())) return "";
    try {
      const nowTr = new Date().toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });
      const dTr = d.toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });
      const hm = d.toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
      if (dTr === nowTr) return `Bugün ${hm}`;
      const tmr = new Date(Date.now() + 86400000).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });
      if (dTr === tmr) return `Yarın ${hm}`;
      const dm = d.toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit" });
      return `${dm} ${hm}`;
    } catch (_) {
      return "";
    }
  }

  function buildTurkishExplanation(raw, question, catKey, outcomes, coin) {
    const q = String(question || "").trim();
    const low = q.toLowerCase();
    const out0 = String(outcomes[0] || "EVET");
    const out1 = String(outcomes[1] || "HAYIR");
    const coinName = coin || "Kripto";

    const endIso = raw?.endDate || raw?.endDateIso || raw?.events?.[0]?.endDate || null;
    const gameStartIso = raw?.gameStartTime || raw?.eventStartTime || raw?.events?.[0]?.startTime || null;
    const endTr = fmtTrDateTime(endIso);
    const startTr = fmtTrDateTime(gameStartIso);

    let trDesc = "";
    let trSchedule = "";

    // 1. Crypto Up or Down (15m / 1h / 4h candles)
    if (/up or down/i.test(q)) {
      const is15m = /(\d{1,2}:\d{2})\s*(am|pm)?\s*-\s*(\d{1,2}:\d{2})/i.test(q);
      const endMs = endIso ? Date.parse(endIso) : NaN;
      const winStartTr = is15m && Number.isFinite(endMs) ? fmtTrDateTime(new Date(endMs - 15 * 60000).toISOString()) : startTr;
      trDesc = `${coinName} ${is15m ? "15 dakikalık" : "kısa vadeli"} yön tahmini: Süre sonundaki kapanış fiyatı başlangıç fiyatından yüksekse "${out0}" (Yukarı), düşükse "${out1}" (Aşağı) kazanır.`;
      trSchedule = winStartTr && endTr
        ? `Başlangıç: ${winStartTr} · Sonuçlanma: ${endTr} (TSİ)`
        : endTr ? `Sonuçlanma: ${endTr} (TSİ)` : "";
      return { trDesc, trSchedule };
    }

    // 2. Crypto price target (above / reach / dip)
    const strikeMatch = q.match(/\$([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)/);
    if (catKey === "crypto" && strikeMatch) {
      const target = "$" + strikeMatch[1];
      if (/\b(dip|drop|fall|below|under)\b/i.test(low)) {
        trDesc = `${coinName} fiyatı süre bitmeden ${target} seviyesine veya altına inerse EVET, hiç inmezse süre sonunda HAYIR kazanır.`;
      } else if (/\b(reach|hit|touch)\b/i.test(low)) {
        trDesc = `${coinName} fiyatı süre bitmeden ${target} seviyesine ulaşırsa anında EVET, ulaşamazsa süre sonunda HAYIR kazanır.`;
      } else {
        trDesc = `${coinName} fiyatı kapanış anında ${target} seviyesinin üzerindeyse EVET, altındaysa HAYIR kazanır.`;
      }
      trSchedule = endTr ? `Sonuçlanma: ${endTr} (TSİ)` : "";
      return { trDesc, trSchedule };
    }

    // 3. Sports: "Will [Team] win on YYYY-MM-DD?"
    const winMatch = q.match(/^Will\s+(.+?)\s+win\b/i);
    if (catKey === "sports" && winMatch) {
      const team = winMatch[1].trim();
      trDesc = `${team} bu maçı kazanırsa EVET, berabere biter veya kaybederse HAYIR kazanır.`;
      trSchedule = startTr
        ? `Maç Başlangıcı: ${startTr} · Sonuçlanma: Maç bitimi`
        : endTr ? `Sonuçlanma: ${endTr} (TSİ)` : "";
      return { trDesc, trSchedule };
    }

    // 4. Sports: "... end in a draw?"
    if (/end in a draw/i.test(low)) {
      const teams = q.replace(/^Will\s+/i, "").replace(/\s+end in a draw\??$/i, "").trim();
      trDesc = `${teams} maçı berabere biterse EVET, herhangi bir takım kazanırsa HAYIR kazanır.`;
      trSchedule = startTr
        ? `Maç Başlangıcı: ${startTr} · Sonuçlanma: Maç bitimi`
        : endTr ? `Sonuçlanma: ${endTr} (TSİ)` : "";
      return { trDesc, trSchedule };
    }

    // 5. Sports: Spread / Over-Under / Team A vs Team B
    if (catKey === "sports") {
      if (/^spread:/i.test(low)) {
        trDesc = `Handikap tahmini: Seçtiğiniz takım belirtilen sayı farkını korur veya aşarsa kazanır.`;
      } else if (/\bo\/u\b|over\/under|total/i.test(low)) {
        trDesc = `Toplam sayı/gol Alt-Üst tahmini: Maçtaki toplam skor baremi aşarsa Üst, altında kalırsa Alt kazanır.`;
      } else if (/\bvs\.?\b/i.test(low)) {
        trDesc = `${out0} ile ${out1} karşılaşmasında maçı kazanan taraf doğrudan kazanır.`;
      } else {
        trDesc = `Spor karşılaşması tahmini; müsabaka tamamlandığında resmi sonuca göre otomatik sonuçlanır.`;
      }
      trSchedule = startTr
        ? `Başlangıç: ${startTr} · Sonuçlanma: Maç bitimi${endTr ? " (~" + endTr + ")" : ""}`
        : endTr ? `Tahmini Sonuçlanma: ${endTr} (TSİ)` : "";
      return { trDesc, trSchedule };
    }

    // 6. Economy & General News
    if (catKey === "economy") {
      trDesc = `Ekonomi/piyasa beklenti kontratı: Belirtilen resmi veri veya karar gerçekleşirse "${out0}", gerçekleşmezse "${out1}" kazanır.`;
    } else {
      trDesc = `Gündem tahmin kontratı: Başlıktaki koşul resmi olarak doğrulanırsa "${out0}", aksi durumda "${out1}" kazanır.`;
    }
    trSchedule = endTr ? `Sonuçlanma: ${endTr} (TSİ)` : "";
    return { trDesc, trSchedule };
  }

  try {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const max72hIso = new Date(nowMs + 72 * 3600 * 1000).toISOString();
    const max24hIso = new Date(nowMs + 24 * 3600 * 1000).toISOString();

    // Fetch strictly short-term closing markets (<24h and <72h) + top active short markets + Binance + ESPN Sharp
    const url24h = `https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=100&order=volume24hr&ascending=false&end_date_min=${encodeURIComponent(nowIso)}&end_date_max=${encodeURIComponent(max24hIso)}`;
    const url72h = `https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=100&order=volume24hr&ascending=false&end_date_min=${encodeURIComponent(nowIso)}&end_date_max=${encodeURIComponent(max72hIso)}`;
    const urlClosingSoon = `https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=80&order=endDate&ascending=true&end_date_min=${encodeURIComponent(nowIso)}&end_date_max=${encodeURIComponent(max72hIso)}`;

    const [m24, m72, mSoon, cryptoPrices, sharpGames] = await Promise.all([
      fetchJsonSafe(url24h, 8500),
      fetchJsonSafe(url72h, 8500),
      fetchJsonSafe(urlClosingSoon, 8500),
      fetchCryptoPrices(),
      fetchSharpSports()
    ]);

    const merged = [
      ...(Array.isArray(m24) ? m24 : []),
      ...(Array.isArray(mSoon) ? mSoon : []),
      ...(Array.isArray(m72) ? m72 : [])
    ];

    const seen = new Set();
    const markets = [];

    for (const raw of merged) {
      const id = String(raw?.id || raw?.conditionId || raw?.slug || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);

      if (isGarbageOrUnwantedSport(raw)) continue;

      const endDate = raw?.endDate || raw?.endDateIso || raw?.events?.[0]?.endDate || null;
      const endMs = endDate ? Date.parse(endDate) : NaN;
      if (!Number.isFinite(endMs)) continue;
      const hoursLeft = (endMs - nowMs) / 36e5;
      // STRICT SHORT-TERM WINDOW: at least 3 minutes left, MAX 72 hours! Never 183 days!
      if (hoursLeft < 0.05 || hoursLeft > 72) continue;

      const outcomes = safeParseArray(raw?.outcomes);
      const prices = safeParseArray(raw?.outcomePrices).map(Number);
      if (prices.length < 2 || !Number.isFinite(prices[0]) || !Number.isFinite(prices[1])) continue;

      const p0 = prices[0];
      const p1 = prices[1];

      // STRICT PLAYABLE ODDS FILTER: Reject dead/settled 99¢/100¢ (1.00x) markets!
      // Both sides must have real uncertainty (price between 0.10 and 0.90 -> odds 1.11x to 10.0x)
      if (p0 > 0.90 || p0 < 0.10 || p1 > 0.90 || p1 < 0.10) continue;

      const liquidity = Number(raw?.liquidityNum ?? raw?.liquidity ?? 0);
      const volume24h = Number(raw?.volume24hr ?? raw?.volume24hrClob ?? 0);
      if (liquidity < 1500 && volume24h < 2500) continue;

      const cat = classifyCategory(raw);
      const question = String(raw?.question || raw?.title || "Polymarket");
      const qNorm = normText(question);
      const oneDayChange = Number(raw?.oneDayPriceChange ?? 0);
      const oneDayChangePct = Number.isFinite(oneDayChange) ? Number((oneDayChange * 100).toFixed(1)) : 0;

      const bestBid = Number(raw?.bestBid ?? NaN);
      const bestAsk = Number(raw?.bestAsk ?? NaN);
      const spread = Number.isFinite(bestBid) && Number.isFinite(bestAsk) && bestAsk >= bestBid
        ? Number(((bestAsk - bestBid) * 100).toFixed(1))
        : null;

      // Default pick: side with stronger probability in sweet spot (0.45..0.86 -> odds 1.16..2.22)
      let pickIdx = p0 >= p1 ? 0 : 1;
      let pickPrice = pickIdx === 0 ? p0 : p1;
      let pickLabel = String(outcomes[pickIdx] || (pickIdx === 0 ? "EVET" : "HAYIR"));
      let signalLabel = hoursLeft <= 3 ? "Ultra Kısa Vade" : hoursLeft <= 12 ? "Bugün Kapanıyor" : "Kısa Vade";
      let edgePct = 0;
      let info = "";
      let referenceProb = null;

      // CROSS-CHECK 1: Sharp Sportsbook vs Polymarket Price!
      if (cat.key === "sports" && sharpGames.length) {
        for (const g of sharpGames) {
          const matchHome = g.hShort && g.hShort.length >= 4 && qNorm.includes(g.hShort);
          const matchAway = g.aShort && g.aShort.length >= 4 && qNorm.includes(g.aShort);
          if (matchHome || matchAway) {
            const out0Norm = normText(outcomes[0] || "");
            const out1Norm = normText(outcomes[1] || "");
            let fair0 = null;
            if (g.hShort && out0Norm.includes(g.hShort)) fair0 = g.homeProb;
            else if (g.aShort && out0Norm.includes(g.aShort)) fair0 = g.awayProb;
            else if (matchHome && !matchAway && out0Norm === "yes") fair0 = g.homeProb;
            else if (matchAway && !matchHome && out0Norm === "yes") fair0 = g.awayProb;

            if (fair0 != null) {
              const fair1 = 1 - fair0;
              const ev0 = ((fair0 - p0) / p0) * 100;
              const ev1 = ((fair1 - p1) / p1) * 100;
              if (ev0 >= ev1 && ev0 > 1.5 && p0 >= 0.18 && p0 <= 0.88) {
                pickIdx = 0;
                pickPrice = p0;
                pickLabel = String(outcomes[0] || "YES");
                referenceProb = Number(fair0.toFixed(3));
                edgePct = Number(ev0.toFixed(1));
                signalLabel = "Keskin Oran Farkı";
                info = `Keskin bahis ihtimali %${(fair0 * 100).toFixed(0)} (Oran ${(1 / fair0).toFixed(2)}), Polymarket'te ${(p0 * 100).toFixed(0)}¢ → +%${edgePct} fiyat avantajı!`;
              } else if (ev1 > 1.5 && p1 >= 0.18 && p1 <= 0.88) {
                pickIdx = 1;
                pickPrice = p1;
                pickLabel = String(outcomes[1] || "NO");
                referenceProb = Number(fair1.toFixed(3));
                edgePct = Number(ev1.toFixed(1));
                signalLabel = "Keskin Oran Farkı";
                info = `Keskin bahis ihtimali %${(fair1 * 100).toFixed(0)} (Oran ${(1 / fair1).toFixed(2)}), Polymarket'te ${(p1 * 100).toFixed(0)}¢ → +%${edgePct} fiyat avantajı!`;
              }
              break;
            }
          }
        }
      }

      // CROSS-CHECK 2: Live Binance Crypto Price Context + Momentum
      const coin = cat.key === "crypto" ? detectCryptoAsset(question) : null;
      const coinSpot = coin && cryptoPrices[coin] ? cryptoPrices[coin] : null;
      if (coinSpot && !info) {
        // Parse target strike if present (e.g. $95,000 or $3,200)
        const strikeMatch = question.match(/\$([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)/);
        const strike = strikeMatch ? Number(strikeMatch[1].replace(/,/g, "")) : null;
        if (strike && strike > 0) {
          const diffPct = ((coinSpot.price - strike) / strike) * 100;
          const isAboveQ = /\b(above|over|reach|hit|higher)\b/i.test(question);
          if (isAboveQ && diffPct > 0.6 && p0 < 0.86) {
            pickIdx = 0;
            pickPrice = p0;
            pickLabel = String(outcomes[0] || "YES");
            edgePct = Number(Math.min(18, Math.max(4, diffPct * 2.8 + (1 - p0) * 12)).toFixed(1));
            signalLabel = "Kripto Fiyat Avantajı";
            info = `Anlık ${coin}: $${coinSpot.price.toLocaleString("en-US")} (Hedef $${strike.toLocaleString("en-US")} üstünde +%${diffPct.toFixed(1)}) · Kontrat hâlâ ${(p0 * 100).toFixed(0)}¢!`;
          } else if (isAboveQ && diffPct < -0.6 && p1 < 0.86) {
            pickIdx = 1;
            pickPrice = p1;
            pickLabel = String(outcomes[1] || "NO");
            edgePct = Number(Math.min(18, Math.max(4, Math.abs(diffPct) * 2.4 + (1 - p1) * 10)).toFixed(1));
            signalLabel = "Kripto Fiyat Avantajı";
            info = `Anlık ${coin}: $${coinSpot.price.toLocaleString("en-US")} (Hedef $${strike.toLocaleString("en-US")} altında %${diffPct.toFixed(1)}) · HAYIR tarafı ${(p1 * 100).toFixed(0)}¢!`;
          } else {
            info = `Anlık ${coin}: $${coinSpot.price.toLocaleString("en-US")} (24s ${coinSpot.change24h >= 0 ? "+" : ""}%${coinSpot.change24h}) · Hızlı al-sat kontratı.`;
          }
        } else {
          info = `Anlık ${coin}: $${coinSpot.price.toLocaleString("en-US")} (24s ${coinSpot.change24h >= 0 ? "+" : ""}%${coinSpot.change24h}).`;
        }
      }

      // Momentum / Closing Soon High-Prob Sweet Spot (72¢..88¢ -> 1.14x..1.39x closing in <=24h)
      if (!edgePct) {
        if (hoursLeft <= 24 && pickPrice >= 0.72 && pickPrice <= 0.88 && liquidity >= 8000) {
          const netYield = ((1 - pickPrice) / pickPrice) * 100;
          edgePct = Number(Math.min(19, netYield * 0.45).toFixed(1));
          signalLabel = hoursLeft <= 4 ? "Saatlik Kapanış Fırsatı" : "Günlük Kapanış Fırsatı";
          if (!info) info = `Kapanış çok yakın · ${(pickPrice * 100).toFixed(0)}¢ fiyattan kapanışta $1.00 ödeme (Potansiyel +%${netYield.toFixed(0)} getiri).`;
        } else if (Math.abs(oneDayChangePct) >= 7 && liquidity >= 5000) {
          edgePct = Number(Math.min(15, Math.abs(oneDayChangePct) * 0.7).toFixed(1));
          signalLabel = oneDayChangePct > 0 ? "Sert Alım Dalga" : "Sert Düşüş Tepkisi";
          if (!info) info = `Son 24 saatte ${oneDayChangePct > 0 ? "+" : ""}${oneDayChangePct.toFixed(1)}¢ sert fiyat kayması.`;
        }
      }

      const impliedOdd = Number((1 / pickPrice).toFixed(2));
      if (impliedOdd < 1.12 || impliedOdd > 5.5) continue;

      const urgencyBoost = hoursLeft <= 3 ? 24 : hoursLeft <= 12 ? 18 : hoursLeft <= 24 ? 12 : 5;
      const edgeBoost = Math.min(30, edgePct * 2.2);
      const liqScore = Math.min(22, Math.log10(Math.max(100, liquidity)) * 4);
      const volScore = Math.min(20, Math.log10(Math.max(100, volume24h + 100)) * 3.5);
      const score = Math.round(Math.min(99, Math.max(55, urgencyBoost + edgeBoost + liqScore + volScore)));

      const eventSlug = raw?.events?.[0]?.slug || "";
      const slug = raw?.slug || "";
      const url = eventSlug
        ? `https://polymarket.com/event/${eventSlug}`
        : slug
          ? `https://polymarket.com/market/${slug}`
          : "https://polymarket.com";

      const trMeta = buildTurkishExplanation(raw, question, cat.key, outcomes, coin);

      markets.push({
        id,
        slug,
        url,
        question,
        category: cat.key,
        eventType: cat.label,
        league: cat.label,
        outcome: `AL: ${pickLabel} (${Math.round(pickPrice * 100)}¢)`,
        rawOutcome: pickLabel,
        pickPrice: Number(pickPrice.toFixed(3)),
        yesLabel: String(outcomes[0] || "EVET"),
        noLabel: String(outcomes[1] || "HAYIR"),
        yesPrice: Number(p0.toFixed(3)),
        noPrice: Number(p1.toFixed(3)),
        current: impliedOdd,
        opening: impliedOdd,
        referenceProb,
        oneDayChangePct,
        spreadCents: spread,
        liquidity: Math.round(liquidity),
        volume24h: Math.round(volume24h),
        expiresAt: endDate,
        hoursLeft: Number(hoursLeft.toFixed(2)),
        edgePct,
        score,
        signalLabel,
        coin,
        coinPrice: coinSpot?.price || null,
        trDesc: trMeta.trDesc,
        trSchedule: trMeta.trSchedule,
        info: info || "",
        bookmaker: "polymarket",
        sourceType: "prediction_market",
        dataMode: "live"
      });
    }

    // Prioritize real edge + ultra-short closing + liquidity
    markets.sort((a, b) => (b.edgePct * 3 + b.score) - (a.edgePct * 3 + a.score));

    return res.status(200).json({
      ok: true,
      ts: nowMs,
      source: "polymarket_hunter_v2",
      cryptoPrices,
      count: markets.length,
      markets: markets.slice(0, 60)
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      ts: Date.now(),
      source: "polymarket_hunter_v2",
      error: String(err?.message || err),
      count: 0,
      markets: []
    });
  }
}
