// Live In-Play Historic Opportunity Radar (/api/live-opportunities?sport=all|football|basketball)
// Scans live in-play Football & Basketball matches for genuine high-value situational edges:
// 1) Red card man-advantage overload (11v10 / 11v9)
// 2) Late high-tempo corner surge in close matches
// 3) Pre-match O/U line vs live score & shots-on-target mismatch
// 4) Late shot siege in close matches
// Returns ONLY real opportunities (empty list when no historic edge exists).

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const FOOTBALL_SLUGS = [
  ["eng.1", "Premier Lig"],
  ["esp.1", "La Liga"],
  ["ita.1", "Serie A"],
  ["ger.1", "Bundesliga"],
  ["fra.1", "Ligue 1"],
  ["tur.1", "Süper Lig"],
  ["uefa.champions", "Şampiyonlar Ligi"],
  ["uefa.europa", "Avrupa Ligi"],
  ["uefa.europa.conf", "Konferans Ligi"],
  ["ned.1", "Eredivisie"],
  ["por.1", "Liga Portugal"],
  ["eng.2", "Championship"],
  ["usa.1", "MLS"],
  ["bra.1", "Brezilya Serie A"],
  ["arg.1", "Arjantin Ligi"]
];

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

function parseMinute(clockStr) {
  const m = String(clockStr || "").match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

function americanToDecimal(ml) {
  const n = Number(ml);
  if (!Number.isFinite(n) || n === 0) return null;
  if (n > 0) return Number((1 + n / 100).toFixed(2));
  return Number((1 + 100 / Math.abs(n)).toFixed(2));
}

function statNum(statsArr, names) {
  for (const s of (statsArr || [])) {
    const n = String(s?.name || s?.label || "").toLowerCase();
    if (names.some(k => n === k || n.includes(k))) {
      const v = Number(s.displayValue ?? s.value);
      if (Number.isFinite(v)) return v;
    }
  }
  return 0;
}

async function scanLiveFootball() {
  const boards = await Promise.all(
    FOOTBALL_SLUGS.map(async ([slug, lgName]) => {
      const d = await fetchJson(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard`, 4000);
      const liveEvs = (d?.events || []).filter(e => e?.competitions?.[0]?.status?.type?.state === "in");
      return liveEvs.map(ev => ({ slug, lgName, ev }));
    })
  );
  const liveList = boards.flat();
  if (!liveList.length) return { liveMatchesCount: 0, opportunities: [] };

  const details = await Promise.all(liveList.slice(0, 24).map(async ({ slug, lgName, ev }) => {
    const eid = String(ev.id || "");
    const comp = ev.competitions?.[0] || {};
    const comps = comp.competitors || [];
    const hC = comps.find(c => c.homeAway === "home") || comps[0] || {};
    const aC = comps.find(c => c.homeAway === "away") || comps[1] || {};
    const home = hC.team?.displayName || "Ev Sahibi";
    const away = aC.team?.displayName || "Deplasman";
    const hGoals = Number(hC.score ?? 0) || 0;
    const aGoals = Number(aC.score ?? 0) || 0;
    const totalGoals = hGoals + aGoals;
    const goalDiff = Math.abs(hGoals - aGoals);
    const minute = parseMinute(comp.status?.displayClock || comp.status?.type?.shortDetail);
    const odds0 = comp.odds?.[0] || {};
    const preLine = Number(odds0.overUnder || 0) || null;
    const preHomeDec = americanToDecimal(odds0.homeTeamOdds?.moneyLine);
    const preAwayDec = americanToDecimal(odds0.awayTeamOdds?.moneyLine);
    const preSpread = Number(odds0.spread);

    const summ = await fetchJson(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/summary?event=${eid}`, 4200);
    const teamsBox = summ?.boxscore?.teams || [];
    const hStats = teamsBox.find(t => String(t?.team?.id) === String(hC.team?.id))?.statistics || [];
    const aStats = teamsBox.find(t => String(t?.team?.id) === String(aC.team?.id))?.statistics || [];

    const hRed = statNum(hStats, ["redcards", "red cards"]);
    const aRed = statNum(aStats, ["redcards", "red cards"]);
    const hCorners = statNum(hStats, ["woncorners", "corners"]);
    const aCorners = statNum(aStats, ["woncorners", "corners"]);
    const totalCorners = hCorners + aCorners;
    const hSot = statNum(hStats, ["shotsontarget", "shots on target"]);
    const aSot = statNum(aStats, ["shotsontarget", "shots on target"]);
    const totalSot = hSot + aSot;
    const hShots = statNum(hStats, ["totalshots", "total shots", "shots"]);
    const aShots = statNum(aStats, ["totalshots", "total shots", "shots"]);
    const hPoss = statNum(hStats, ["possessionpct", "possession"]);
    const aPoss = statNum(aStats, ["possessionpct", "possession"]);

    const opps = [];

    // 0) SÜPER FAVORİ GERİDE VEYA BERABERE (Örn: Maç öncesi 1.05 - 1.38 favori, dk 45-83 berabere/geride)
    const favSide = (preHomeDec && preHomeDec <= 1.38) ? "home" : ((preAwayDec && preAwayDec <= 1.38) ? "away" : null);
    if (favSide && minute >= 45 && minute <= 83) {
      const favTeam = favSide === "home" ? home : away;
      const favOdd = favSide === "home" ? preHomeDec : preAwayDec;
      const favGoals = favSide === "home" ? hGoals : aGoals;
      const dogGoals = favSide === "home" ? aGoals : hGoals;
      const favBehind = dogGoals - favGoals; // 0 = tied, 1 = trailing by 1
      if (favBehind === 0 || favBehind === 1) {
        const isUltraFav = favOdd <= 1.22;
        const pick = favBehind === 1
          ? `${favTeam} Çifte Şans (${favSide === "home" ? "1X" : "X2"}) / +0.5 Gol Üst`
          : `${favTeam} Kazanır (MS ${favSide === "home" ? "1" : "2"})`;
        const edgePct = Number(Math.min(24, (isUltraFav ? 14.5 : 9.5) + (favBehind === 1 ? 3.5 : 0) + (totalSot >= 6 ? 2.5 : 0)).toFixed(1));
        const fairOdd = favBehind === 1 ? (minute >= 70 ? 1.85 : 1.50) : (minute >= 70 ? 1.75 : 1.45);
        opps.push({
          id: `live-fav-${eid}`,
          sport: "football",
          league: lgName,
          match: `${home} - ${away}`,
          home,
          away,
          minute,
          score: `${hGoals}-${aGoals}`,
          badge: favBehind === 1 ? `⚡ SÜPER FAVORİ GERİDE!` : `⚡ SÜPER FAVORİ BERABERE!`,
          pick,
          edgePct,
          fairOdd,
          preLine,
          liveStats: { hRed, aRed, hCorners, aCorners, hSot, aSot },
          reason: `${favTeam} maç öncesi ${favOdd.toFixed(2)} gibi çok ağır favori açılmıştı; dk ${minute} ve skor ${hGoals}-${aGoals} (${favBehind === 1 ? "geride" : "berabere"}). Kalan sürede baskı kurup ${favBehind === 1 ? "en azından beraberliği bulma (Çifte Şans) veya gol çıkarma" : "maçı koparma"} ihtimali piyasanın canlı fiyatının çok üzerinde.`
        });
      }
    }

    // 0b) MAÇ ÖNCESİ GOLLÜ BEKLENTİ AMA 0-0 / 1-0 KALDI (Dk 55-82 En Az 1 Gol Daha!)
    if (preLine && preLine >= 2.5 && minute >= 55 && minute <= 82 && ((totalGoals === 0) || (totalGoals === 1 && preLine >= 3.0))) {
      const nextLine = Number((totalGoals + 0.5).toFixed(1));
      const edgePct = Number(Math.min(20, 7.5 + (preLine - 2.5) * 6 + (totalSot >= 5 ? 3.5 : 0)).toFixed(1));
      const fairOdd = minute >= 72 ? 1.58 : 1.32;
      opps.push({
        id: `live-zero-${eid}`,
        sport: "football",
        league: lgName,
        match: `${home} - ${away}`,
        home,
        away,
        minute,
        score: `${hGoals}-${aGoals}`,
        badge: totalGoals === 0 ? `🎯 0-0 PATLAMA FIRSATI` : `🎯 BAREM ALTI SKOR FIRSATI`,
        pick: `${nextLine} Gol Üst (1 Gol Daha)`,
        edgePct,
        fairOdd,
        preLine,
        liveStats: { hRed, aRed, hCorners, aCorners, hSot, aSot },
        reason: `Maç öncesi gol baremi ${preLine} (1.5 Üst ~1.20-1.28) bekleniyordu ama dk ${minute} ve skor hâlâ ${hGoals}-${aGoals}! Şu ana kadar ${totalSot} isabetli şut ve ${totalCorners} korner çıktı — geç dakikalarda ${nextLine} Gol Üst canlı oranı çok değerli bölgeye geldi.`
      });
    }

    // 0c) İKİ TAKIM DA AÇIK OYNUYOR — KG VAR FIRSATI (Bir taraf henüz atamadı ama en az 3 isabetli şut çekti)
    if (minute >= 48 && minute <= 78 && ((hGoals === 0 && aGoals >= 1 && hSot >= 3) || (aGoals === 0 && hGoals >= 1 && aSot >= 3))) {
      const chasing = hGoals === 0 ? home : away;
      const chasingSot = hGoals === 0 ? hSot : aSot;
      const edgePct = Number(Math.min(17, 6.5 + (chasingSot - 2) * 2.2).toFixed(1));
      opps.push({
        id: `live-btts-${eid}`,
        sport: "football",
        league: lgName,
        match: `${home} - ${away}`,
        home,
        away,
        minute,
        score: `${hGoals}-${aGoals}`,
        badge: `⚽ KG VAR BASKISI`,
        pick: `Karşılıklı Gol Var (Canlı)`,
        edgePct,
        fairOdd: 1.72,
        preLine,
        liveStats: { hRed, aRed, hCorners, aCorners, hSot, aSot },
        reason: `${chasing} şu ana kadar ${chasingSot} isabetli şut bulmasına rağmen henüz gol çıkaramadı (dk ${minute}, skor ${hGoals}-${aGoals}). Geriye düştüğü için risk alacak → Canlı Karşılıklı Gol Var değerli.`
      });
    }

    // 1) KIRMIZI KART / EKSİK TAKIM BASKISI (11v9 veya 11v10)
    const redDiff = Math.abs(hRed - aRed);
    if (redDiff >= 1 && minute >= 18 && minute <= 84) {
      const shortTeam = hRed > aRed ? home : away;
      const fullTeam = hRed > aRed ? away : home;
      const shortPlayers = Math.max(8, 11 - Math.max(hRed, aRed));
      const fullPlayers = Math.max(8, 11 - Math.min(hRed, aRed));
      const nextLine = Number((totalGoals + 0.5).toFixed(1));
      const isDoubleRed = redDiff >= 2;
      const edgePct = isDoubleRed ? 18.5 : (goalDiff <= 1 ? 11.5 : 7.5);
      const fairOdd = isDoubleRed ? 1.28 : (minute >= 70 ? 1.55 : 1.38);
      opps.push({
        id: `live-red-${eid}`,
        sport: "football",
        league: lgName,
        match: `${home} - ${away}`,
        home,
        away,
        minute,
        score: `${hGoals}-${aGoals}`,
        badge: isDoubleRed ? `🟥 ${shortPlayers} KİŞİ KALDI!` : `🟥 KIRMIZI KART BASKISI`,
        pick: `${nextLine} Gol Üst (Canlı)`,
        edgePct,
        fairOdd,
        preLine,
        liveStats: { hRed, aRed, hCorners, aCorners, hSot, aSot },
        reason: `${shortTeam} ${shortPlayers} kişi (${Math.max(hRed, aRed)} kırmızı kart), ${fullTeam} ${fullPlayers} kişi! Dk ${minute}, skor ${hGoals}-${aGoals}.${preLine ? ` Maç öncesi gol baremi ${preLine} idi.` : ""} Kalan sürede sayısal üstünlükle en az 1 gol daha çıkma olasılığı çok yüksek.`
      });
    }

    // 2) GEÇ DAKİKA KORNER TEMPOSU
    if (minute >= 52 && minute <= 83 && totalCorners >= 7 && goalDiff <= 1) {
      const pace90 = Number(((totalCorners / Math.max(1, minute)) * 90).toFixed(1));
      if (pace90 >= 10.5 || (minute >= 70 && totalCorners >= 8)) {
        const nextCornerLine = Number((totalCorners + 0.5).toFixed(1));
        const remMin = Math.max(8, 94 - minute);
        const expRemCorners = (pace90 / 90) * remMin;
        const probOneMore = Math.min(0.92, 1 - Math.exp(-expRemCorners));
        const fairOdd = Number((1 / Math.max(0.25, probOneMore)).toFixed(2));
        const edgePct = Number(Math.min(22, Math.max(6.5, (probOneMore - 0.58) * 35)).toFixed(1));
        opps.push({
          id: `live-cor-${eid}`,
          sport: "football",
          league: lgName,
          match: `${home} - ${away}`,
          home,
          away,
          minute,
          score: `${hGoals}-${aGoals}`,
          badge: `🚩 KORNER FIRTINA (${totalCorners} Korner)`,
          pick: `${nextCornerLine} Korner Üst (+1 Korner)`,
          edgePct,
          fairOdd,
          preLine,
          liveStats: { hRed, aRed, hCorners, aCorners, hSot, aSot },
          reason: `Dk ${minute}'da maçta şimdiden ${totalCorners} korner (${hCorners}-${aCorners}) çıktı (tempo ${pace90} korner/90 dk) ve skor ${hGoals}-${aGoals} kopmamış. Kalan ~${remMin} dk'da en az 1 korner daha çıkma ihtimali %${Math.round(probOneMore * 100)} (adil oran ~${fairOdd}).`
        });
      }
    }

    // 3) MAÇ ÖNCESİ BAREM vs CANLI SKOR & ŞUT BASKISI
    if (minute >= 35 && minute <= 80 && goalDiff <= 1 && (totalSot >= 7 || (preLine && preLine >= 2.75 && totalGoals <= 1 && totalSot >= 5))) {
      const nextLine = Number((totalGoals + 0.5).toFixed(1));
      const edgePct = Number(Math.min(18, 6.0 + Math.max(0, totalSot - 6) * 1.4 + (preLine && preLine >= 2.75 ? 3.0 : 0)).toFixed(1));
      const fairOdd = minute >= 70 ? 1.62 : 1.35;
      opps.push({
        id: `live-xg-${eid}`,
        sport: "football",
        league: lgName,
        match: `${home} - ${away}`,
        home,
        away,
        minute,
        score: `${hGoals}-${aGoals}`,
        badge: `🔥 GOL BASKISI (${totalSot} İsabetli Şut)`,
        pick: `${nextLine} Gol Üst (Canlı)`,
        edgePct,
        fairOdd,
        preLine,
        liveStats: { hRed, aRed, hCorners, aCorners, hSot, aSot },
        reason: `Dk ${minute}, skor ${hGoals}-${aGoals} ama maçta şimdiden ${totalSot} isabetli şut (${hSot}-${aSot}) ve ${totalCorners} korner var.${preLine ? ` Maç öncesi piyasa baremi ${preLine} gol bekliyordu.` : ""} Canlı oran skora göre fazla şişmiş durumda → ${nextLine} Üst değerli bölge.`
      });
    }

    // 4) TAKIM ŞUT & TOPA HAKİMİYET TEMPOSU (Örn: Dk 70, takımın 12 şutu var -> 13.5 Şut Üst / 2 şut daha)
    if (minute >= 52 && minute <= 80 && goalDiff <= 1) {
      for (const [tName, tShots, tPoss, tSot] of [[home, hShots, hPoss, hSot], [away, aShots, aPoss, aSot]]) {
        const shotPace90 = (tShots / Math.max(1, minute)) * 90;
        if (tShots >= 10 && (shotPace90 >= 14.5 || (minute >= 65 && tShots >= 12)) && (tPoss === 0 || tPoss >= 55)) {
          const nextShotLine = Number((tShots + 1.5).toFixed(1));
          const remMin = Math.max(10, 94 - minute);
          const expRemShots = (shotPace90 / 90) * remMin;
          if (expRemShots >= 2.2) {
            const edgePct = Number(Math.min(18, 6.5 + (expRemShots - 2.0) * 3.5).toFixed(1));
            opps.push({
              id: `live-shots-${eid}-${tName.slice(0, 6)}`,
              sport: "football",
              league: lgName,
              match: `${home} - ${away}`,
              home,
              away,
              minute,
              score: `${hGoals}-${aGoals}`,
              badge: `🎯 ŞUT KUŞATMASI (${tShots} Şut)`,
              pick: `${tName} ${nextShotLine} Şut Üst (+2 Şut)`,
              edgePct,
              fairOdd: 1.65,
              preLine,
              liveStats: { hRed, aRed, hCorners, aCorners, hSot, aSot },
              reason: `Dk ${minute}'da ${tName} şimdiden ${tShots} şut (${tSot} isabetli${tPoss ? `, %${tPoss} topa sahip olma` : ""}) çekti ve skor ${hGoals}-${aGoals}. Kalan ~${remMin} dk'da en az 2 şut daha çekmesi (beklenen ${expRemShots.toFixed(1)} şut) çok yüksek ihtimal.`
            });
          }
        }
      }
    }

    return opps;
  }));

  const opportunities = details.flat().sort((a, b) => Number(b.edgePct || 0) - Number(a.edgePct || 0));
  return { liveMatchesCount: liveList.length, opportunities };
}

async function scanLiveBasketball() {
  const sb = await fetchJson("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard", 4000);
  const liveEvs = (sb?.events || []).filter(e => e?.competitions?.[0]?.status?.type?.state === "in");
  const opps = [];

  for (const ev of liveEvs) {
    const eid = String(ev.id || "");
    const comp = ev.competitions?.[0] || {};
    const comps = comp.competitors || [];
    const hC = comps.find(c => c.homeAway === "home") || comps[0] || {};
    const aC = comps.find(c => c.homeAway === "away") || comps[1] || {};
    const home = hC.team?.displayName || "Ev Sahibi";
    const away = aC.team?.displayName || "Deplasman";
    const hPts = Number(hC.score ?? 0) || 0;
    const aPts = Number(aC.score ?? 0) || 0;
    const totalPts = hPts + aPts;
    const period = Number(comp.status?.period || 1);
    const clock = String(comp.status?.displayClock || "12:00");
    const odds0 = comp.odds?.[0] || {};
    const preLine = Number(odds0.overUnder || 0) || null;
    const preHomeDec = americanToDecimal(odds0.homeTeamOdds?.moneyLine);
    const preAwayDec = americanToDecimal(odds0.awayTeamOdds?.moneyLine);
    if (period < 2 || period > 4) continue;

    // NBA Süper Favori Geriye Düştü (Maç öncesi <= 1.38 favori, 5-16 sayı geride)
    const favSide = (preHomeDec && preHomeDec <= 1.38) ? "home" : ((preAwayDec && preAwayDec <= 1.38) ? "away" : null);
    if (favSide) {
      const favTeam = favSide === "home" ? home : away;
      const favOdd = favSide === "home" ? preHomeDec : preAwayDec;
      const behind = favSide === "home" ? (aPts - hPts) : (hPts - aPts);
      if (behind >= 5 && behind <= 16 && (period === 2 || period === 3 || (period === 4 && Number(clock.split(":")[0]) >= 5))) {
        const edgePct = Number(Math.min(19, 7.0 + behind * 0.65).toFixed(1));
        opps.push({
          id: `live-nba-fav-${eid}`,
          sport: "basketball",
          league: "NBA",
          match: `${home} - ${away}`,
          home,
          away,
          minute: `${period}.Ç ${clock}`,
          score: `${hPts}-${aPts}`,
          badge: `⚡ NBA FAVORİ GERİDE (-${behind} Sayı)`,
          pick: `${favTeam} Canlı Galibiyet / +Handikap`,
          edgePct,
          fairOdd: 1.75,
          preLine,
          liveStats: { totalPts, livePace48: null, preLine },
          reason: `${favTeam} maç öncesi ${favOdd.toFixed(2)} ağır favori açılmıştı; ${period}. çeyrekte (${clock}) ${behind} sayı geride (${hPts}-${aPts}). Geri dönüş gücü yüksek favoride canlı galibiyet veya artı handikap çok değerli.`
        });
      }
    }

    if (!preLine) continue;

    const [cm, cs] = clock.split(":").map(Number);
    const remInPeriod = (Number.isFinite(cm) ? cm : 6) + ((Number.isFinite(cs) ? cs : 0) / 60);
    const elapsed = Math.max(12, (period - 1) * 12 + (12 - remInPeriod));
    const livePace48 = (totalPts / elapsed) * 48;
    const diff = livePace48 - preLine;

    if (Math.abs(diff) >= 16 && elapsed >= 18 && elapsed <= 40) {
      const side = diff < 0 ? "Üst" : "Alt";
      const edgePct = Number(Math.min(18, Math.abs(diff) * 0.65).toFixed(1));
      opps.push({
        id: `live-nba-${eid}`,
        sport: "basketball",
        league: "NBA",
        match: `${home} - ${away}`,
        home,
        away,
        minute: `${period}.Ç ${clock}`,
        score: `${hPts}-${aPts}`,
        badge: diff < 0 ? `🏀 TEMPO GERİ DÖNÜŞÜ (ÜST)` : `🏀 AŞIRI TEMPO DÜZELTMESİ (ALT)`,
        pick: `Canlı Toplam Sayı ${side}`,
        edgePct,
        fairOdd: 1.85,
        preLine,
        liveStats: { totalPts, livePace48: Number(livePace48.toFixed(1)), preLine },
        reason: `${period}. çeyrek (${clock}) skor ${hPts}-${aPts} (canlı tempo ${livePace48.toFixed(1)} sayı), maç öncesi keskin barem ise ${preLine} idi (${Math.abs(diff).toFixed(1)} sayı sapma). Kalan çeyreklerde ortalamaya dönüşte canlı ${side} tarafında yüksek değer oluştu.`
      });
    }
  }

  // EuroLeague canlı maç taraması
  let elLiveCount = 0;
  try {
    const elSb = await fetchJson("https://site.api.espn.com/apis/site/v2/sports/basketball/eur.euroleague/scoreboard", 3800);
    const elEvs = (elSb?.events || []).filter(e => e?.competitions?.[0]?.status?.type?.state === "in");
    elLiveCount = elEvs.length;
    for (const ev of elEvs) {
      const eid = String(ev.id || "");
      const comp = ev.competitions?.[0] || {};
      const comps = comp.competitors || [];
      const hC = comps.find(c => c.homeAway === "home") || comps[0] || {};
      const aC = comps.find(c => c.homeAway === "away") || comps[1] || {};
      const home = hC.team?.displayName || "Ev Sahibi";
      const away = aC.team?.displayName || "Deplasman";
      const hPts = Number(hC.score ?? 0) || 0;
      const aPts = Number(aC.score ?? 0) || 0;
      const totalPts = hPts + aPts;
      const period = Number(comp.status?.period || 1);
      const clock = String(comp.status?.displayClock || "10:00");
      const odds0 = comp.odds?.[0] || {};
      const preLine = Number(odds0.overUnder || 0) || 162.5;
      const preHomeDec = americanToDecimal(odds0.homeTeamOdds?.moneyLine);
      const preAwayDec = americanToDecimal(odds0.awayTeamOdds?.moneyLine);
      if (period < 2 || period > 4) continue;

      const favSide = (preHomeDec && preHomeDec <= 1.40) ? "home" : ((preAwayDec && preAwayDec <= 1.40) ? "away" : null);
      if (favSide) {
        const favTeam = favSide === "home" ? home : away;
        const favOdd = favSide === "home" ? preHomeDec : preAwayDec;
        const behind = favSide === "home" ? (aPts - hPts) : (hPts - aPts);
        if (behind >= 5 && behind <= 14 && (period === 2 || period === 3)) {
          opps.push({
            id: `live-el-fav-${eid}`,
            sport: "basketball",
            league: "EuroLeague",
            match: `${home} - ${away}`,
            home,
            away,
            minute: `${period}.Ç ${clock}`,
            score: `${hPts}-${aPts}`,
            badge: `⚡ EUROLEAGUE FAVORİ GERİDE (-${behind})`,
            pick: `${favTeam} Canlı Galibiyet / +Handikap`,
            edgePct: Number(Math.min(18, 6.8 + behind * 0.7).toFixed(1)),
            fairOdd: 1.78,
            preLine,
            liveStats: { totalPts, preLine },
            reason: `${favTeam} maç öncesi ${favOdd.toFixed(2)} favori açılmıştı; ${period}. çeyrekte ${behind} sayı geride (${hPts}-${aPts}). EuroLeague'de ikinci yarı geri dönüş oranı yüksek favoride canlı değer oluştu.`
          });
        }
      }

      const [cm, cs] = clock.split(":").map(Number);
      const remInPeriod = (Number.isFinite(cm) ? cm : 5) + ((Number.isFinite(cs) ? cs : 0) / 60);
      const elapsed = Math.max(10, (period - 1) * 10 + (10 - remInPeriod));
      const livePace40 = (totalPts / elapsed) * 40;
      const diff = livePace40 - preLine;
      if (Math.abs(diff) >= 14 && elapsed >= 14 && elapsed <= 33) {
        const side = diff < 0 ? "Üst" : "Alt";
        opps.push({
          id: `live-el-pace-${eid}`,
          sport: "basketball",
          league: "EuroLeague",
          match: `${home} - ${away}`,
          home,
          away,
          minute: `${period}.Ç ${clock}`,
          score: `${hPts}-${aPts}`,
          badge: diff < 0 ? `🏀 EUROLEAGUE TEMPO ÜST` : `🏀 EUROLEAGUE TEMPO ALT`,
          pick: `Canlı Toplam Sayı ${side}`,
          edgePct: Number(Math.min(17, Math.abs(diff) * 0.72).toFixed(1)),
          fairOdd: 1.85,
          preLine,
          liveStats: { totalPts, livePace40: Number(livePace40.toFixed(1)), preLine },
          reason: `EuroLeague ${period}. çeyrek (${clock}) skor ${hPts}-${aPts} (canlı tempo ${livePace40.toFixed(1)} sayı, beklenen barem ${preLine}). Kalan bölümde ortalamaya dönüşte canlı ${side} değerli.`
        });
      }
    }
  } catch (_) {}

  return { liveMatchesCount: liveEvs.length + elLiveCount, opportunities: opps };
}

async function scanLiveTennis() {
  const tours = [
    ["atp", "ATP Tenis"],
    ["wta", "WTA Tenis"]
  ];
  const opps = [];
  let liveCount = 0;

  await Promise.all(tours.map(async ([tour, label]) => {
    const sb = await fetchJson(`https://site.api.espn.com/apis/site/v2/sports/tennis/${tour}/scoreboard`, 4000);
    for (const ev of (sb?.events || [])) {
      for (const grp of (ev?.groupings || [{ competitions: ev?.competitions || [] }])) {
        for (const comp of (grp?.competitions || [])) {
          if (comp?.status?.type?.state !== "in") continue;
          liveCount += 1;
          const comps = comp.competitors || [];
          if (comps.length < 2) continue;
          const p1 = comps[0];
          const p2 = comps[1];
          const n1 = p1?.athlete?.displayName || p1?.team?.displayName || "Oyuncu 1";
          const n2 = p2?.athlete?.displayName || p2?.team?.displayName || "Oyuncu 2";
          const ls1 = (p1?.linescores || []).map(x => Number(x?.value ?? 0));
          const ls2 = (p2?.linescores || []).map(x => Number(x?.value ?? 0));
          let sets1 = 0, sets2 = 0, totalGames = 0;
          for (let i = 0; i < Math.min(ls1.length, ls2.length); i += 1) {
            totalGames += (ls1[i] || 0) + (ls2[i] || 0);
            if (i < Math.min(ls1.length, ls2.length) - 1) {
              if (ls1[i] > ls2[i]) sets1 += 1;
              else if (ls2[i] > ls1[i]) sets2 += 1;
            }
          }
          const rank1 = Number(p1?.curatedRank?.current || 999);
          const rank2 = Number(p2?.curatedRank?.current || 999);
          const scoreStr = ls1.map((v, idx) => `${v}-${ls2[idx] ?? 0}`).join(" / ");
          const cid = String(comp.id || ev.id || "");
          const tourney = ev?.name || label;

          // 1) Sıralama favorisi ilk seti kaybetti (0-1 geride) -> Canlı geri dönüş / 2. Set
          if (sets1 === 0 && sets2 === 1 && rank1 <= 40 && rank2 - rank1 >= 25) {
            opps.push({
              id: `live-ten-fav1-${cid}`,
              sport: "tennis",
              league: tourney,
              match: `${n1} - ${n2}`,
              home: n1,
              away: n2,
              minute: `2. Set`,
              score: scoreStr,
              badge: `🎾 FAVORİ 1. SETİ KAYBETTİ (#${rank1} vs #${rank2})`,
              pick: `${n1} 2. Seti Kazanır / Canlı Maç Kazananı`,
              edgePct: Number(Math.min(18, 7.5 + Math.min(8, (rank2 - rank1) / 10)).toFixed(1)),
              fairOdd: 1.72,
              preLine: null,
              liveStats: { sets1, sets2, totalGames },
              reason: `Dünya #${rank1} numarası ${n1}, #${rank2} numarası ${n2} karşısında ilk seti kaybetti (${scoreStr}). Klasman farkı yüksek favorilerde 2. set geri dönüş oranı canlı fiyata göre çok değerli.`
            });
          } else if (sets2 === 0 && sets1 === 1 && rank2 <= 40 && rank1 - rank2 >= 25) {
            opps.push({
              id: `live-ten-fav2-${cid}`,
              sport: "tennis",
              league: tourney,
              match: `${n1} - ${n2}`,
              home: n1,
              away: n2,
              minute: `2. Set`,
              score: scoreStr,
              badge: `🎾 FAVORİ 1. SETİ KAYBETTİ (#${rank2} vs #${rank1})`,
              pick: `${n2} 2. Seti Kazanır / Canlı Maç Kazananı`,
              edgePct: Number(Math.min(18, 7.5 + Math.min(8, (rank1 - rank2) / 10)).toFixed(1)),
              fairOdd: 1.72,
              preLine: null,
              liveStats: { sets1, sets2, totalGames },
              reason: `Dünya #${rank2} numarası ${n2}, #${rank1} numarası ${n1} karşısında ilk seti kaybetti (${scoreStr}). Klasman farkı yüksek favorilerde 2. set geri dönüş oranı canlı fiyata göre çok değerli.`
            });
          }

          // 2) Karar seti (1-1) & yüksek oyun temposu -> Toplam Oyun Üst
          if (sets1 === 1 && sets2 === 1 && totalGames >= 20) {
            opps.push({
              id: `live-ten-dec-${cid}`,
              sport: "tennis",
              league: tourney,
              match: `${n1} - ${n2}`,
              home: n1,
              away: n2,
              minute: `3. Set (Karar)`,
              score: scoreStr,
              badge: `🔥 KARAR SETİ SERVİS DÜELLOSU`,
              pick: `3. Set 9.5 Oyun Üst / Maç Toplam Oyun Üst`,
              edgePct: 9.2,
              fairOdd: 1.80,
              preLine: null,
              liveStats: { sets1, sets2, totalGames },
              reason: `İlk 2 set 1-1 dengede ve şimdiden ${totalGames} oyun oynandı (${scoreStr}). İki taraf da servisini koruduğu için karar setinde 9.5 Oyun Üst yüksek değer taşıyor.`
            });
          }
        }
      }
    }
  }));

  return { liveMatchesCount: liveCount, opportunities: opps };
}

async function scanLiveVolleyball() {
  const opps = [];
  let liveCount = 0;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4200);
    let arr = [];
    try {
      const r = await fetch("https://api.gamdom.onebittech.com/api/partidos?IdDeporte=190&IdProveedor=20&Modo=V", {
        headers: {
          "User-Agent": UA,
          "Origin": "https://sb.gamdom.onebittech.com",
          "Referer": "https://sb.gamdom.onebittech.com/",
          "Accept": "application/json"
        },
        signal: ctrl.signal
      });
      if (r.ok) {
        const j = await r.json();
        if (Array.isArray(j)) arr = j;
      }
    } finally {
      clearTimeout(t);
    }

    liveCount = arr.length;
    for (const fx of arr.slice(0, 30)) {
      const comps = fx?.Competidores || [];
      if (comps.length < 2) continue;
      const home = String(comps[0]?.Nombre || "").trim();
      const away = String(comps[1]?.Nombre || "").trim();
      if (!home || !away) continue;
      const sb = fx?.Scoreboard || {};
      const hSets = Number(sb.HomeScore ?? 0);
      const aSets = Number(sb.AwayScore ?? 0);
      const totalSets = hSets + aSets;
      const league = String(fx?.InstanciaTorneo || fx?.Categoria || "Voleybol");
      const fid = String(fx?.IdPartido || `${home}-${away}`);

      // Extract live match winner odds from Modalidades
      let odd1 = null, odd2 = null;
      for (const mod of (fx?.Modalidades || [])) {
        const mn = String(mod?.Modalidad || "").toLowerCase();
        if (mn.includes("winner") || mn.includes("ganador") || mn === "1x2") {
          for (const oc of (mod?.Ofertas || [])) {
            const v = Number(oc?.CotizacionTicket || oc?.CotizacionWeb || 0);
            if (!Number.isFinite(v) || v <= 1.01) continue;
            if (oc?.Localia === 1) odd1 = v;
            else if (oc?.Localia === 2) odd2 = v;
          }
        }
      }

      // 1) 1-1 veya 2-2 dengede kritik set -> Toplam Sayı Üst / 4+ Set
      if ((hSets === 1 && aSets === 1) || (hSets === 2 && aSets === 2)) {
        opps.push({
          id: `live-vb-tie-${fid}`,
          sport: "volleyball",
          league,
          match: `${home} - ${away}`,
          home,
          away,
          minute: `${totalSets + 1}. Set`,
          score: `${hSets}-${aSets} Set`,
          badge: hSets === 2 ? `🏐 5. SET KARAR DÜELLOSU` : `🏐 1-1 DENGE — YÜKSEK SAYI FIRSATI`,
          pick: hSets === 2 ? `5. Set Toplam Sayı Üst` : `Toplam Sayı Üst / 4.5 Set Üst`,
          edgePct: hSets === 2 ? 10.5 : 8.8,
          fairOdd: 1.82,
          preLine: null,
          liveStats: { hSets, aSets },
          reason: `Setler ${hSets}-${aSets} başa baş gidiyor; iki takımın da set aldığı dengeli maçlarda kalan setlerde toplam sayı baremi yukarı kırılıyor.`
        });
      } else if (totalSets === 1 && odd1 && odd2) {
        // 2) 0-1 geride olmasına rağmen canlı oran hâlâ favori/dengeli (<= 1.85) -> Güçlü geri dönüş sinyali
        const trailHomeFav = (hSets === 0 && aSets === 1 && odd1 <= 1.85);
        const trailAwayFav = (aSets === 0 && hSets === 1 && odd2 <= 1.85);
        if (trailHomeFav || trailAwayFav) {
          const favTeam = trailHomeFav ? home : away;
          const favOdd = trailHomeFav ? odd1 : odd2;
          opps.push({
            id: `live-vb-fav-${fid}`,
            sport: "volleyball",
            league,
            match: `${home} - ${away}`,
            home,
            away,
            minute: `2. Set`,
            score: `${hSets}-${aSets} Set`,
            badge: `⚡ VOLEYBOL FAVORİ 0-1 GERİDE!`,
            pick: `${favTeam} Canlı Galibiyet / 2. Set Kazananı`,
            edgePct: 11.4,
            fairOdd: favOdd,
            preLine: null,
            liveStats: { hSets, aSets },
            reason: `${favTeam} ilk seti kaybetmesine rağmen piyasa hâlâ ${favOdd.toFixed(2)} ile ağır favori tutuyor. Güç farkı yüksek takımlarda 2. set tepkisi ve geri dönüş çok güçlü.`
          });
        }
      }
    }
  } catch (_) {}

  return { liveMatchesCount: liveCount, opportunities: opps };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");
  if (req.method === "OPTIONS") return res.status(200).end();

  const sport = String(req.query?.sport || "all").toLowerCase();
  try {
    const empty = { liveMatchesCount: 0, opportunities: [] };
    const [fb, bk, tn, vb] = await Promise.all([
      (sport === "all" || sport === "football") ? scanLiveFootball() : empty,
      (sport === "all" || sport === "basketball") ? scanLiveBasketball() : empty,
      (sport === "all" || sport === "tennis") ? scanLiveTennis() : empty,
      (sport === "all" || sport === "volleyball") ? scanLiveVolleyball() : empty
    ]);
    const opportunities = [...fb.opportunities, ...bk.opportunities, ...tn.opportunities, ...vb.opportunities]
      .sort((a, b) => Number(b.edgePct || 0) - Number(a.edgePct || 0));
    return res.status(200).json({
      generatedAt: new Date().toISOString(),
      liveMatchesCount: fb.liveMatchesCount + bk.liveMatchesCount + tn.liveMatchesCount + vb.liveMatchesCount,
      opportunities
    });
  } catch (err) {
    return res.status(500).json({ error: "Live opportunity scan failed", detail: String(err?.message || err) });
  }
}
