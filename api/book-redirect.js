// Live Bookmaker Mirror & Telegram Redirector (/api/book-redirect?book=<slug>)
// Resolves current live working domains from official shortlinks & public Telegram channels.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const DIRECT_REDIRECTS = {
  iddaa: "https://www.iddaa.com",
  nesine: "https://www.iddaa.com",
  betandyou: "https://refpa05287.com/L?tag=d_1320643m_15789c_&site=1320643&ad=15789&r=tr/",
  "1xbet": "https://refpa05287.com/L?tag=d_1320643m_15789c_&site=1320643&ad=15789&r=tr/",
  melbet: "https://refpa05287.com/L?tag=d_1320643m_15789c_&site=1320643&ad=15789&r=tr/",
  metawin: "https://metawin.com/sports/",
  rainbet: "https://rainbet.com/sports",
  shuffle: "https://shuffle.com/sports",
  roobet: "https://roobet.com/sports",
  bcgame: "https://bc.game/sports"
};

const DYNAMIC_SOURCES = {
  stake: {
    shortlink: "",
    tg: ["https://t.me/s/StakeTR", "https://t.me/s/stakecom"],
    regex: /(?:https?:\/\/)?(?:www\.)?(stake\d{3,5}\.com)/gi,
    probePrefix: "https://stake",
    probeSuffix: ".com/tr/",
    probeStart: 3117,
    probeEnd: 3145,
    fallback: "https://stake3117.com/tr/"
  },
  gamdom: {
    shortlink: "http://shrtio.com/GamdomTR",
    tg: ["https://t.me/s/GamdomTR", "https://t.me/s/gamdom"],
    regex: /https?:\/\/(?:www\.)?gamdom\d*\.[a-z]{2,6}/gi,
    fallback: "http://shrtio.com/GamdomTR"
  },
  holigan: {
    shortlink: "http://dub.run/holiguncel",
    tg: ["https://t.me/s/holigantg"],
    regex: /(?:https?:\/\/)?(?:www\.)?(holiganbet\d*\.com)/gi,
    fallback: "http://dub.run/holiguncel"
  },
  holiganbet: {
    shortlink: "http://dub.run/holiguncel",
    tg: ["https://t.me/s/holigantg"],
    regex: /(?:https?:\/\/)?(?:www\.)?(holiganbet\d*\.com)/gi,
    fallback: "http://dub.run/holiguncel"
  },
  betsmove: {
    shortlink: "https://dub.is/betsmovetelegram",
    tg: ["https://t.me/s/moveresmi"],
    regex: /(?:https?:\/\/)?(?:www\.)?\b(betsmove\d{3,5}\.com)/gi,
    fallback: "https://www.betsmove2017.com"
  },
  turkbet: {
    shortlink: "https://bit.ly/TB-Telegram2026",
    tg: ["https://t.me/s/Bigbahiss"],
    regex: /(?:https?:\/\/)?(?:www\.)?(turkbet\d*\.com)/gi,
    fallback: "https://bit.ly/TB-Telegram2026"
  },
  betsat: {
    shortlink: "https://bit.ly/BS-Telegram2026",
    tg: ["https://t.me/s/Bigbahiss"],
    regex: /(?:https?:\/\/)?(?:www\.)?(betsat\d*\.com)/gi,
    fallback: "https://bit.ly/BS-Telegram2026"
  },
  tempobet: {
    shortlink: "",
    tg: ["https://t.me/s/Tempobet_Turk"],
    regex: /(?:https?:\/\/)?(?:www\.)?(\d{3,5}tempobet\.com)/gi,
    probeStart: 3019,
    probeEnd: 3055,
    fallback: "https://www.3019tempobet.com"
  }
};

async function probeNumericMirrorLive(startNum, endNum, prefix = "https://www.", suffix = "tempobet.com") {
  const nums = [];
  for (let n = endNum; n >= startNum; n -= 1) nums.push(n);
  const checks = await Promise.all(nums.map(async n => {
    const url = `${prefix}${n}${suffix}`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2200);
    try {
      const r = await fetch(url, { method: "HEAD", headers: { "User-Agent": UA }, redirect: "manual", signal: ctrl.signal });
      if ((r.status >= 200 && r.status < 400) || r.status === 403 || r.status === 429) return { n, url };
    } catch (_) {
    } finally {
      clearTimeout(t);
    }
    return null;
  }));
  const live = checks.filter(Boolean).sort((a, b) => b.n - a.n);
  return live.length ? live[0].url : "";
}

async function fetchText(url, timeoutMs = 4200) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*" },
      redirect: "follow",
      signal: ctrl.signal
    });
    const finalUrl = r.url || url;
    const text = r.ok ? await r.text() : "";
    return { finalUrl, text, status: r.status };
  } catch (_) {
    return { finalUrl: "", text: "", status: 0 };
  } finally {
    clearTimeout(t);
  }
}

async function resolveLiveMirror(cfg) {
  // 1) Try shortlink redirect first (fast & official)
  if (cfg.shortlink) {
    const res = await fetchText(cfg.shortlink, 3500);
    if (res.finalUrl && !/shrtio|dub\.run|dub\.is|bit\.ly|t\.me/i.test(res.finalUrl)) {
      if (/\/hub\/registration/i.test(res.finalUrl)) {
        try {
          const u = new URL(res.finalUrl);
          return `${u.origin}/tr/sports`;
        } catch (_) {}
      }
      return res.finalUrl;
    }
  }
  // 2) Scrape public Telegram channel preview for the latest posted domain
  for (const tgUrl of (cfg.tg || [])) {
    const res = await fetchText(tgUrl, 4000);
    if (!res.text) continue;
    const matches = [];
    let m;
    const re = new RegExp(cfg.regex.source, "gi");
    while ((m = re.exec(res.text)) !== null) {
      const hit = m[1] || m[0];
      if (hit) matches.push(hit);
    }
    if (matches.length) {
      const latest = matches[matches.length - 1];
      return latest.startsWith("http") ? latest : `https://www.${latest.replace(/^www\./i, "")}`;
    }
  }
  // 3) For numeric mirror sites like Stake & Tempobet, probe live numbers directly
  if (cfg.probeStart && cfg.probeEnd) {
    const probed = await probeNumericMirrorLive(cfg.probeStart, cfg.probeEnd, cfg.probePrefix || "https://www.", cfg.probeSuffix || "tempobet.com");
    if (probed) return probed;
  }
  return cfg.fallback;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  if (req.method === "OPTIONS") return res.status(200).end();

  const rawBook = String(req.query?.book || "").toLowerCase().trim()
    .replace(/[^a-z0-9]/g, "");

  if (!rawBook) {
    return res.status(400).json({ error: "Missing book parameter" });
  }

  let key = rawBook;
  if (key.includes("betandyou") || key.includes("1xbet") || key.includes("melbet")) key = "betandyou";
  else if (key.includes("gamdom")) key = "gamdom";
  else if (key.includes("holigan")) key = "holigan";
  else if (key.includes("betsmove")) key = "betsmove";
  else if (key.includes("turkbet") || key.includes("trkbet")) key = "turkbet";
  else if (key.includes("betsat")) key = "betsat";
  else if (key.includes("tempobet")) key = "tempobet";
  else if (key.includes("stake")) key = "stake";
  else if (key.includes("iddaa") || key.includes("nesine")) key = "iddaa";
  else if (key.includes("metawin")) key = "metawin";
  else if (key.includes("rainbet")) key = "rainbet";
  else if (key.includes("shuffle")) key = "shuffle";
  else if (key.includes("roobet")) key = "roobet";
  else if (key.includes("bcgame")) key = "bcgame";

  if (DIRECT_REDIRECTS[key]) {
    res.setHeader("Location", DIRECT_REDIRECTS[key]);
    return res.status(302).end();
  }

  const dyn = DYNAMIC_SOURCES[key];
  if (dyn) {
    const target = await resolveLiveMirror(dyn);
    res.setHeader("Location", target || dyn.fallback);
    return res.status(302).end();
  }

  return res.status(404).json({ error: "Unknown bookmaker", book: rawBook });
}
