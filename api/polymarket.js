// Zero-key real-time Polymarket live markets endpoint (Gamma API)
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=25, stale-while-revalidate=60");
  if (req.method === "OPTIONS") return res.status(200).end();

  const headers = {
    "User-Agent": "Mozilla/5.0 (compatible; MatrikaTerminal/1.0)",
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

  function classifyCategory(raw) {
    const ev = Array.isArray(raw?.events) && raw.events[0] ? raw.events[0] : {};
    const tagText = Array.isArray(ev?.tags)
      ? ev.tags.map(t => (typeof t === "string" ? t : t?.label || t?.slug || "")).join(" ")
      : "";
    const text = [
      raw?.category,
      ev?.category,
      ev?.seriesSlug,
      tagText,
      raw?.question,
      raw?.slug,
      ev?.title
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    if (/\b(nba|nfl|nhl|mlb|ufc|mma|fifa|uefa|premier league|champions league|la liga|serie a|bundesliga|ligue 1|euroleague|tennis|atp|wta|f1|formula 1|boxing|super bowl|world cup|playoffs|mvp|win on 202|fc |vs\.|match|goal|score|basketball|football|soccer|baseball|hockey|cricket)\b/.test(text)) {
      return { key: "sports", label: "Spor" };
    }
    if (/\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|crypto|doge|dogecoin|bnb|cardano|ada|token|coinbase|binance|microstrategy|mstr|etf|stablecoin|usdt|usdc|memecoin|altcoin|defi|nft|satoshi|halving)\b/.test(text)) {
      return { key: "crypto", label: "Kripto" };
    }
    if (/\b(fed|fomc|interest rate|rate cut|rate hike|cpi|inflation|gdp|recession|unemployment|payroll|treasury|s&p|sp500|nasdaq|dow jones|gold|oil|brent|stock|earnings|nvidia|nvda|apple|aapl|tesla|tsla|amazon|amzn|microsoft|msft|google|googl|meta|ipo|tariff|economy|macro|ecb|boj|dollar|dxy)\b/.test(text)) {
      return { key: "economy", label: "Ekonomi" };
    }
    return { key: "news", label: "Haber" };
  }

  async function fetchGamma(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const r = await fetch(url, { headers, signal: controller.signal });
      if (!r.ok) return [];
      const data = await r.json();
      return Array.isArray(data) ? data : [];
    } catch (_) {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const volumeUrl = "https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=65&order=volume24hr&ascending=false";
    const closingUrl = `https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=45&order=endDate&ascending=true&end_date_min=${encodeURIComponent(nowIso)}`;

    const [byVolume, byClosing] = await Promise.all([
      fetchGamma(volumeUrl),
      fetchGamma(closingUrl)
    ]);

    const merged = [...byVolume, ...byClosing];
    const seen = new Set();
    const markets = [];

    for (const raw of merged) {
      const id = String(raw?.id || raw?.conditionId || raw?.slug || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const outcomes = safeParseArray(raw?.outcomes);
      const prices = safeParseArray(raw?.outcomePrices).map(Number);
      if (prices.length < 2 || !Number.isFinite(prices[0]) || !Number.isFinite(prices[1])) continue;

      const yesPrice = Math.max(0.001, Math.min(0.999, prices[0]));
      const noPrice = Math.max(0.001, Math.min(0.999, prices[1]));
      if (yesPrice <= 0.005 && noPrice <= 0.005) continue;

      const liquidity = Number(raw?.liquidityNum ?? raw?.liquidity ?? 0);
      const volume24h = Number(raw?.volume24hr ?? raw?.volume24hrClob ?? 0);
      const volumeTotal = Number(raw?.volumeNum ?? raw?.volume ?? 0);
      if (liquidity < 500 && volume24h < 1000) continue;

      const endDate = raw?.endDate || raw?.endDateIso || raw?.events?.[0]?.endDate || null;
      const endMs = endDate ? Date.parse(endDate) : NaN;
      const hoursLeft = Number.isFinite(endMs) ? (endMs - nowMs) / 36e5 : null;
      if (hoursLeft != null && hoursLeft <= 0) continue;

      const cat = classifyCategory(raw);
      const oneDayChange = Number(raw?.oneDayPriceChange ?? 0);
      const oneDayChangePct = Number.isFinite(oneDayChange) ? Number((oneDayChange * 100).toFixed(1)) : 0;

      const bestBid = Number(raw?.bestBid ?? NaN);
      const bestAsk = Number(raw?.bestAsk ?? NaN);
      const spread = Number.isFinite(bestBid) && Number.isFinite(bestAsk) && bestAsk >= bestBid
        ? Number(((bestAsk - bestBid) * 100).toFixed(1))
        : null;

      const favIsYes = yesPrice >= noPrice;
      const favPrice = favIsYes ? yesPrice : noPrice;
      const favLabel = String((favIsYes ? outcomes[0] : outcomes[1]) || (favIsYes ? "YES" : "NO"));
      const impliedOdd = Number((1 / favPrice).toFixed(2));

      let signalLabel = "";
      let edgePct = 0;
      let info = "";

      if (hoursLeft != null && hoursLeft <= 48 && favPrice >= 0.84 && favPrice <= 0.97 && liquidity >= 8000) {
        const netYield = ((1 - favPrice) / favPrice) * 100;
        signalLabel = "Kısa Vade Kapanış";
        edgePct = Number(netYield.toFixed(1));
        info = `Kapanışa ${hoursLeft < 1 ? Math.max(1, Math.round(hoursLeft * 60)) + " dk" : hoursLeft.toFixed(1) + " saat"} kaldı · Net getiri potansiyeli +%${netYield.toFixed(1)}.`;
      } else if (Math.abs(oneDayChangePct) >= 6 && liquidity >= 5000) {
        signalLabel = oneDayChangePct > 0 ? "Sert Yükseliş" : "Sert Düşüş";
        edgePct = Number(Math.abs(oneDayChangePct).toFixed(1));
        info = `Son 24 saatte ${oneDayChangePct > 0 ? "+" : ""}${oneDayChangePct.toFixed(1)}¢ fiyat hareketi yakalandı.`;
      } else if (volume24h >= 200000) {
        signalLabel = "Yüksek Hacim";
        edgePct = Number(Math.min(12, Math.abs(oneDayChangePct) + (spread != null && spread <= 2 ? 3 : 1)).toFixed(1));
        info = `24 saatlik yüksek hacim ve güçlü piyasa derinliği.`;
      }

      const liqScore = Math.min(28, Math.log10(Math.max(10, liquidity)) * 4.5);
      const volScore = Math.min(26, Math.log10(Math.max(10, volume24h || volumeTotal)) * 4.0);
      const shortScore = hoursLeft != null && hoursLeft <= 48 ? Math.max(4, 22 - hoursLeft * 0.35) : 4;
      const moveScore = Math.min(18, Math.abs(oneDayChangePct) * 1.4);
      const spreadBonus = spread != null && spread <= 2 ? 6 : 2;
      const score = Math.round(Math.min(99, Math.max(45, liqScore + volScore + shortScore + moveScore + spreadBonus)));

      const eventSlug = raw?.events?.[0]?.slug || "";
      const slug = raw?.slug || "";
      const url = eventSlug
        ? `https://polymarket.com/event/${eventSlug}`
        : slug
          ? `https://polymarket.com/market/${slug}`
          : "https://polymarket.com";

      markets.push({
        id,
        slug,
        url,
        question: String(raw?.question || raw?.title || "Polymarket"),
        category: cat.key,
        eventType: cat.label,
        league: cat.label,
        outcome: favLabel,
        yesLabel: String(outcomes[0] || "YES"),
        noLabel: String(outcomes[1] || "NO"),
        yesPrice: Number(yesPrice.toFixed(4)),
        noPrice: Number(noPrice.toFixed(4)),
        current: impliedOdd,
        opening: Number((1 / Math.max(0.01, Math.min(0.99, favPrice - (favIsYes ? oneDayChange : -oneDayChange)))).toFixed(2)),
        oneDayChangePct,
        spreadCents: spread,
        liquidity: Math.round(liquidity),
        volume24h: Math.round(volume24h),
        volumeTotal: Math.round(volumeTotal),
        expiresAt: endDate,
        hoursLeft: hoursLeft != null ? Number(hoursLeft.toFixed(2)) : null,
        edgePct,
        score,
        signalLabel,
        info,
        bookmaker: "polymarket",
        sourceType: "prediction_market",
        dataMode: "live"
      });
    }

    markets.sort((a, b) => b.score - a.score || b.volume24h - a.volume24h);

    return res.status(200).json({
      ok: true,
      ts: nowMs,
      source: "polymarket_live",
      count: markets.length,
      markets: markets.slice(0, 80)
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      ts: Date.now(),
      source: "polymarket_live",
      error: String(err?.message || err),
      count: 0,
      markets: []
    });
  }
}
