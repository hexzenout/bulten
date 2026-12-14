const _isYouthFootball = (h = '', a = '', l = '') => /\b(u23|u21|u19|u18|u17|u16|sub-?23|sub-?21|sub-?19)\b/i.test(`${h} ${a} ${l}`);
// Zero-key Real-Time Short-Term Polymarket Hunter API (V3)
// Strict Domain Whitelist: ONLY Crypto (BTC/ETH/SOL/XRP/DOGE/BNB), Football & Basketball (NBA/EuroLeague)
// Generates clean Turkish titles, exact TSİ schedules, and true cross-market mathematical edge (no fake 99 scores!)
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
  if (req.method === "OPTIONS") return res.status(200).end();

  const headers = {
    "User-Agent": "Mozilla/5.0 (compatible; MatrikaHunter/3.0)",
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
    return { homeProb: pH / sum, awayProb: pA / sum, drawProb: pD / sum };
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

  async function fetchCryptoPrices() {
    const map = {};
    const symbols = encodeURIComponent('["BTCUSDT","ETHUSDT","SOLUSDT","XRPUSDT","DOGEUSDT","BNBUSDT"]');
    const data = await fetchJsonSafe(`https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${symbols}`, 4500);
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

  async function fetchSharpSports() {
    const urls = [
      "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.2/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/fra.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/tur.1/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard",
      "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa/scoreboard"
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

  // STRICT WHITELIST: Only allow Crypto, Football, and NBA/EuroLeague Basketball!
  // Reject elections, politics, esports, NFL, MLB, NHL, tennis, long-term futures!
  function classifyStrictDomain(raw) {
    const ev = Array.isArray(raw?.events) && raw.events[0] ? raw.events[0] : {};
    const q = String(raw?.question || raw?.title || "");
    const full = `${q} ${ev?.title || ""} ${raw?.slug || ""} ${raw?.category || ""} ${ev?.category || ""}`.toLowerCase();

    // Block long-term futures, elections, politics, esports, American football/baseball/hockey, tennis
    if (/\b(election|seat|parliament|president|prime minister|senate|governor|turnout|vote|party|trump|biden|fed |fomc|cpi|gdp|2026-27|2027|2028|championship\?|nba finals|super bowl|world series|stanley cup|mvp|counter-strike|cs2|valorant|dota|league of legends|pgl|bo1|bo3|bo5|esports|nfl|mlb|nhl|cricket|golf|tennis|atp|wta|challenger|ufc|browns|raiders|cowboys|chiefs|eagles|packers|steelers|ravens|49ers|jets|giants|bears|lions|vikings|falcons|saints|buccaneers|panthers|cardinals|rams|seahawks|broncos|chargers|texans|colts|jaguars|titans|bills|dolphins|bengals|commanders)\b/.test(full)) {
      return null;
    }

    if (/\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|doge|dogecoin|bnb)\b/.test(full)) {
      return { key: "crypto", label: "Kripto" };
    }

    if (/\b(nba|euroleague|lakers|celtics|warriors|bucks|nuggets|knicks|suns|mavericks|clippers|heat|76ers|thunder|timberwolves|cavaliers|magic|pacers|rockets|spurs|grizzlies|kings|hawks|bulls|raptors|nets|hornets|pistons|wizards|blazers|trail blazers|jazz|pelicans)\b/.test(full)) {
      return { key: "sports", sub: "Basketbol (NBA)", label: "NBA" };
    }

    if (/\b(premier league|champions league|europa league|conference league|la liga|serie a|bundesliga|ligue 1|super lig|eredivisie|primeira liga|championship|mls|fc |fk |afc |sc |cf |real madrid|barcelona|atletico|arsenal|liverpool|manchester|chelsea|tottenham|newcastle|aston villa|brighton|fulham|west ham|everton|bayern|dortmund|leverkusen|leipzig|inter|milan|juventus|napoli|roma|lazio|atalanta|psg|marseille|lyon|monaco|lille|galatasaray|fenerbahce|besiktas|trabzonspor|win on 202|end in a draw|both teams to score)\b/.test(full)) {
      return { key: "sports", sub: "Futbol", label: "Futbol" };
    }

    return null;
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

  function fmtTrClock(isoStr) {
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

  function fmtHmOnly(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (!Number.isFinite(d.getTime())) return "";
    try {
      return d.toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
    } catch (_) {
      return "";
    }
  }

  function buildCleanTurkishCard(raw, question, dom, outcomes, coin) {
    const q = String(question || "").trim();
    const low = q.toLowerCase();
    const out0 = String(outcomes[0] || "EVET");
    const out1 = String(outcomes[1] || "HAYIR");
    const coinName = coin || "Bitcoin";

    const endIso = raw?.endDate || raw?.endDateIso || raw?.events?.[0]?.endDate || null;
    const gameStartIso = raw?.gameStartTime || raw?.eventStartTime || raw?.events?.[0]?.startTime || null;
    const endTr = fmtTrClock(endIso);
    const startTr = fmtTrClock(gameStartIso);

    // 1. Crypto Up or Down
    if (/up or down/i.test(q)) {
      const is15m = /(\d{1,2}:\d{2})\s*(am|pm)?\s*-\s*(\d{1,2}:\d{2})/i.test(q);
      const endMs = endIso ? Date.parse(endIso) : NaN;
      const startHm = is15m && Number.isFinite(endMs) ? fmtHmOnly(new Date(endMs - 15 * 60000).toISOString()) : fmtHmOnly(gameStartIso);
      const endHm = fmtHmOnly(endIso);
      const rangeStr = startHm && endHm ? `(${startHm} – ${endHm})` : "";
      return {
        trTitle: `${coinName} ${is15m ? "15 Dakikalık" : "Saatlik"} Yön ${rangeStr}`.trim(),
        trDesc: `Kapanış fiyatı başlangıçtan yüksekse YUKARI (Up), düşükse AŞAĞI (Down) kazanır.`,
        trSchedule: startHm && endHm ? `Başlangıç: ${startHm} · Sonuçlanma: ${endHm} TSİ` : `Sonuçlanma: ${endTr} TSİ`
      };
    }

    // 2. Crypto Price Target
    const strikeMatch = q.match(/\$([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)/);
    if (dom.key === "crypto" && strikeMatch) {
      const target = "$" + strikeMatch[1];
      if (/\b(dip|drop|fall|below|under)\b/i.test(low)) {
        return {
          trTitle: `${coinName} ${target} Seviyesine Düşer mi?`,
          trDesc: `Süre bitmeden ${target} veya altına inerse EVET, hiç inmezse HAYIR kazanır.`,
          trSchedule: `Sonuçlanma: ${endTr} TSİ`
        };
      }
      if (/\b(reach|hit|touch)\b/i.test(low)) {
        return {
          trTitle: `${coinName} ${target} Seviyesine Ulaşır mı?`,
          trDesc: `Süre bitmeden ${target} fiyatına dokunursa EVET, ulaşamazsa HAYIR kazanır.`,
          trSchedule: `Sonuçlanma: ${endTr} TSİ`
        };
      }
      return {
        trTitle: `${coinName} ${target} Üzerinde Kapanır mı?`,
        trDesc: `Kapanış saatinde ${target} üzerindeyse EVET, altındaysa HAYIR kazanır.`,
        trSchedule: `Sonuçlanma: ${endTr} TSİ`
      };
    }

    // 3. Football: "Will [Team] win on YYYY-MM-DD?"
    const winMatch = q.match(/^Will\s+(.+?)\s+win\b/i);
    if (winMatch) {
      const team = winMatch[1].replace(/\b(FC|AFC|CF|SC)\b/gi, "").replace(/\s+/g, " ").trim();
      return {
        trTitle: `${team} Bugünkü Maçını Kazanır mı?`,
        trDesc: `${team} maçı kazanırsa EVET, berabere biter veya kaybederse HAYIR kazanır.`,
        trSchedule: startTr ? `Maç: ${startTr} · Maç bitiminde sonuçlanır` : `Sonuçlanma: ${endTr} TSİ`
      };
    }

    // 4. Draw: "Will X vs Y end in a draw?"
    if (/end in a draw/i.test(low)) {
      const teams = q.replace(/^Will\s+/i, "").replace(/\s+end in a draw\??$/i, "").replace(/\bvs\.?\b/i, "-").trim();
      return {
        trTitle: `${teams} Maçı Berabere Biter mi?`,
        trDesc: `Maç berabere biterse EVET, bir takım kazanırsa HAYIR kazanır.`,
        trSchedule: startTr ? `Maç: ${startTr} · 90 dk sonunda sonuçlanır` : `Sonuçlanma: ${endTr} TSİ`
      };
    }

    // 5. Head-to-head: "Timberwolves vs. Kings" / Spread / O/U
    if (/^spread:/i.test(low)) {
      return {
        trTitle: `Handikap: ${q.replace(/^spread:\s*/i, "")}`,
        trDesc: `Seçilen takım belirtilen sayı handikapını korur/aşarsa kazanır.`,
        trSchedule: startTr ? `Maç: ${startTr} · Maç bitiminde sonuçlanır` : `Sonuçlanma: ${endTr} TSİ`
      };
    }
    if (/\bo\/u\b|over\/under/i.test(low)) {
      return {
        trTitle: `Toplam Sayı/Gol: ${q}`,
        trDesc: `Maçtaki toplam skor baremi aşarsa Üst, altında kalırsa Alt kazanır.`,
        trSchedule: startTr ? `Maç: ${startTr} · Maç bitiminde sonuçlanır` : `Sonuçlanma: ${endTr} TSİ`
      };
    }
    if (/\bvs\.?\b/i.test(low)) {
      return {
        trTitle: `${out0} - ${out1} (Kim Kazanır?)`,
        trDesc: `Maçı kazanan takım tarafı doğrudan $1.00 öder.`,
        trSchedule: startTr ? `Maç: ${startTr} · Maç bitiminde sonuçlanır` : `Sonuçlanma: ${endTr} TSİ`
      };
    }

    return {
      trTitle: q,
      trDesc: `Koşul gerçekleşirse ${out0}, gerçekleşmezse ${out1} kazanır.`,
      trSchedule: endTr ? `Sonuçlanma: ${endTr} TSİ` : ""
    };
  }

  try {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const max48hIso = new Date(nowMs + 48 * 3600 * 1000).toISOString();
    const max12hIso = new Date(nowMs + 12 * 3600 * 1000).toISOString();

    const url12h = `https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=100&order=volume24hr&ascending=false&end_date_min=${encodeURIComponent(nowIso)}&end_date_max=${encodeURIComponent(max12hIso)}`;
    const url48h = `https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=100&order=volume24hr&ascending=false&end_date_min=${encodeURIComponent(nowIso)}&end_date_max=${encodeURIComponent(max48hIso)}`;
    const urlSoon = `https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=80&order=endDate&ascending=true&end_date_min=${encodeURIComponent(nowIso)}&end_date_max=${encodeURIComponent(max48hIso)}`;

    const [m12, m48, mSoon, cryptoPrices, sharpGames] = await Promise.all([
      fetchJsonSafe(url12h, 8000),
      fetchJsonSafe(url48h, 8000),
      fetchJsonSafe(urlSoon, 8000),
      fetchCryptoPrices(),
      fetchSharpSports()
    ]);

    const merged = [
      ...(Array.isArray(m12) ? m12 : []),
      ...(Array.isArray(mSoon) ? mSoon : []),
      ...(Array.isArray(m48) ? m48 : [])
    ];

    const seen = new Set();
    const markets = [];

    for (const raw of merged) {
      const id = String(raw?.id || raw?.conditionId || raw?.slug || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const ev0 = Array.isArray(raw?.events) && raw.events[0] ? raw.events[0] : {};
      // Strictly hide closed, archived, resolved, or non-order-accepting contracts
      if (
        raw?.closed === true ||
        raw?.archived === true ||
        raw?.acceptingOrders === false ||
        String(raw?.umaResolutionStatus || "").toLowerCase() === "resolved" ||
        ev0?.closed === true ||
        ev0?.archived === true
      ) {
        continue;
      }

      const dom = classifyStrictDomain(raw);
      if (!dom) continue;

      const endDate = raw?.endDate || raw?.endDateIso || ev0?.endDate || null;
      const endMs = endDate ? Date.parse(endDate) : NaN;
      if (!Number.isFinite(endMs) || endMs <= nowMs + 90000) continue;
      const hoursLeft = (endMs - nowMs) / 36e5;
      if (hoursLeft < 0.04 || hoursLeft > 48) continue;

      // Hide sports games that already started >2.75 hours ago (already finished awaiting oracle settlement)
      const gameStartIso = raw?.gameStartTime || raw?.eventStartTime || ev0?.startTime || null;
      if (gameStartIso) {
        const startMs = Date.parse(gameStartIso);
        if (Number.isFinite(startMs) && nowMs - startMs > 2.75 * 3600 * 1000) continue;
      }

      // Hide contracts with an explicit past date (YYYY-MM-DD) in question
      const qDateMatch = String(raw?.question || "").match(/\b(202\d-\d{2}-\d{2})\b/);
      if (qDateMatch) {
        const qDayEndMs = Date.parse(`${qDateMatch[1]}T23:59:59Z`);
        if (Number.isFinite(qDayEndMs) && qDayEndMs < nowMs) continue;
      }

      const outcomes = safeParseArray(raw?.outcomes);
      const prices = safeParseArray(raw?.outcomePrices).map(Number);
      const tokenIds = safeParseArray(raw?.clobTokenIds).map(String);
      if (prices.length < 2 || !Number.isFinite(prices[0]) || !Number.isFinite(prices[1])) continue;

      const p0 = prices[0];
      const p1 = prices[1];
      if (p0 > 0.88 || p0 < 0.12 || p1 > 0.88 || p1 < 0.12) continue;

      const liquidity = Number(raw?.liquidityNum ?? raw?.liquidity ?? 0);
      const volume24h = Number(raw?.volume24hr ?? raw?.volume24hrClob ?? 0);
      if (liquidity < 2000 && volume24h < 3000) continue;

      const question = String(raw?.question || raw?.title || "Polymarket");
      const qNorm = normText(question);
      const oneDayChange = Number(raw?.oneDayPriceChange ?? 0);
      const oneDayChangePct = Number.isFinite(oneDayChange) ? Number((oneDayChange * 100).toFixed(1)) : 0;

      let pickIdx = p0 >= p1 ? 0 : 1;
      let pickPrice = pickIdx === 0 ? p0 : p1;
      let pickLabel = String(outcomes[pickIdx] || (pickIdx === 0 ? "EVET" : "HAYIR"));
      if (pickLabel.toLowerCase() === "yes") pickLabel = "EVET";
      if (pickLabel.toLowerCase() === "no") pickLabel = "HAYIR";
      if (pickLabel.toLowerCase() === "up") pickLabel = "YUKARI (Up)";
      if (pickLabel.toLowerCase() === "down") pickLabel = "AŞAĞI (Down)";

      let signalLabel = "";
      let edgePct = 0;
      let info = "";

      // REAL EDGE 1: Sharp Sportsbook Fair Prob vs Polymarket Price
      if (dom.key === "sports" && sharpGames.length) {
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
              if (ev0 >= ev1 && ev0 >= 3 && p0 >= 0.20 && p0 <= 0.86) {
                pickIdx = 0;
                pickPrice = p0;
                pickLabel = String(outcomes[0] || "EVET");
                if (pickLabel.toLowerCase() === "yes") pickLabel = "EVET";
                edgePct = Number(ev0.toFixed(1));
                signalLabel = "Keskin Oran Farkı";
                info = `Keskin bahis ihtimali %${(fair0 * 100).toFixed(0)} iken Polymarket'te ${(p0 * 100).toFixed(0)}¢ seviyesinde ucuz kalmış!`;
              } else if (ev1 >= 3 && p1 >= 0.20 && p1 <= 0.86) {
                pickIdx = 1;
                pickPrice = p1;
                pickLabel = String(outcomes[1] || "HAYIR");
                if (pickLabel.toLowerCase() === "no") pickLabel = "HAYIR";
                edgePct = Number(ev1.toFixed(1));
                signalLabel = "Keskin Oran Farkı";
                info = `Keskin bahis ihtimali %${(fair1 * 100).toFixed(0)} iken Polymarket'te ${(p1 * 100).toFixed(0)}¢ seviyesinde ucuz kalmış!`;
              }
              break;
            }
          }
        }
      }

      // REAL EDGE 2: Live Binance Spot Price vs Polymarket Strike
      const coin = dom.key === "crypto" ? detectCryptoAsset(question) : null;
      const coinSpot = coin && cryptoPrices[coin] ? cryptoPrices[coin] : null;
      if (coinSpot && !edgePct) {
        const strikeMatch = question.match(/\$([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)/);
        const strike = strikeMatch ? Number(strikeMatch[1].replace(/,/g, "")) : null;
        if (strike && strike > 0 && !/\b(dip|reach|hit)\b/i.test(question)) {
          const diffPct = ((coinSpot.price - strike) / strike) * 100;
          if (diffPct >= 0.8 && p0 <= 0.84) {
            pickIdx = 0;
            pickPrice = p0;
            pickLabel = "EVET";
            edgePct = Number(Math.min(16, diffPct * 2.5).toFixed(1));
            signalLabel = "Borsa Fiyat Farkı";
            info = `Anlık ${coin} ($${coinSpot.price.toLocaleString("en-US")}) hedef fiyatın üzerinde seyrediyor.`;
          } else if (diffPct <= -0.8 && p1 <= 0.84) {
            pickIdx = 1;
            pickPrice = p1;
            pickLabel = "HAYIR";
            edgePct = Number(Math.min(16, Math.abs(diffPct) * 2.5).toFixed(1));
            signalLabel = "Borsa Fiyat Farkı";
            info = `Anlık ${coin} ($${coinSpot.price.toLocaleString("en-US")}) hedef fiyatın altında seyrediyor.`;
          }
        } else if (/up or down/i.test(question) && hoursLeft <= 1) {
          signalLabel = "15dk Canlı Mum";
          info = `Anlık ${coin}: $${coinSpot.price.toLocaleString("en-US")} · Hızlı yön kontratı.`;
        }
      }

      const impliedOdd = Number((1 / pickPrice).toFixed(2));
      if (impliedOdd < 1.14 || impliedOdd > 5.0) continue;

      const trCard = buildCleanTurkishCard(raw, question, dom, outcomes, coin);

      // Realistic score (ONLY real edge gets 82-96; normal markets get 62-76!)
      const baseScore = 58 + Math.min(14, Math.log10(Math.max(100, volume24h + 100)) * 2.5) + (hoursLeft <= 4 ? 5 : 0);
      const score = Math.round(Math.min(97, baseScore + (edgePct > 0 ? 10 + edgePct * 1.4 : 0)));

      const eventSlug = raw?.events?.[0]?.slug || "";
      const slug = raw?.slug || "";
      const url = (eventSlug && slug && eventSlug !== slug)
        ? `https://polymarket.com/event/${eventSlug}/${slug}`
        : eventSlug
          ? `https://polymarket.com/event/${eventSlug}`
          : slug
            ? `https://polymarket.com/market/${slug}`
            : "https://polymarket.com";

      const tickSize = String(raw?.orderPriceMinTickSize ?? raw?.minimum_tick_size ?? "0.01");
      const negRisk = Boolean(raw?.negRisk);
      const totalVolume = Math.round(Number(raw?.volumeNum ?? raw?.volume ?? volume24h) || 0);
      const bestBid = Number(raw?.bestBid);
      const bestAsk = Number(raw?.bestAsk);
      const spreadPct = (Number.isFinite(bestBid) && Number.isFinite(bestAsk) && bestAsk > bestBid)
        ? Number(((bestAsk - bestBid) * 100).toFixed(1))
        : null;

      markets.push({
        id,
        slug,
        eventSlug,
        url,
        question: trCard.trTitle,
        enQuestion: question,
        category: dom.key,
        eventType: dom.label,
        league: dom.label,
        outcome: `${pickLabel} (${Math.round(pickPrice * 100)}¢)`,
        rawOutcome: pickLabel,
        pickIdx,
        pickPrice: Number(pickPrice.toFixed(3)),
        yesLabel: String(outcomes[0] || "EVET"),
        noLabel: String(outcomes[1] || "HAYIR"),
        yesPrice: Number(p0.toFixed(3)),
        noPrice: Number(p1.toFixed(3)),
        yesTokenId: tokenIds[0] || "",
        noTokenId: tokenIds[1] || "",
        tickSize,
        negRisk,
        current: impliedOdd,
        opening: impliedOdd,
        oneDayChangePct,
        liquidity: Math.round(liquidity),
        volume24h: Math.round(volume24h),
        totalVolume,
        spreadPct,
        expiresAt: endDate,
        gameStartTime: gameStartIso,
        hoursLeft: Number(hoursLeft.toFixed(2)),
        edgePct,
        isHotEdge: edgePct >= 3 || hoursLeft <= 1,
        score,
        signalLabel,
        coin,
        trDesc: trCard.trDesc,
        trSchedule: trCard.trSchedule,
        info,
        bookmaker: "polymarket",
        sourceType: "prediction_market",
        dataMode: "live"
      });
    }

    // Sort: Real mathematical edge FIRST, then ultra-short 15m/1h crypto, then highest volume
    markets.sort((a, b) => {
      const aPri = (a.edgePct > 0 ? 1000 + a.edgePct * 20 : 0) + (a.hoursLeft <= 1 ? 300 : 0) + a.score;
      const bPri = (b.edgePct > 0 ? 1000 + b.edgePct * 20 : 0) + (b.hoursLeft <= 1 ? 300 : 0) + b.score;
      return bPri - aPri;
    });

    return res.status(200).json({
      ok: true,
      ts: nowMs,
      source: "polymarket_hunter_v3",
      cryptoPrices,
      count: markets.length,
      hotCount: markets.filter(m => m.isHotEdge).length,
      markets: markets.slice(0, 80)
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      ts: Date.now(),
      source: "polymarket_hunter_v3",
      error: String(err?.message || err),
      count: 0,
      markets: []
    });
  }
}
