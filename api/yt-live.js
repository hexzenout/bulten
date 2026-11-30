// Vercel Serverless Function: Scans configured official YouTube channels
// for currently active LIVE streams using multi-layer detection + verified live search.

const CHANNELS = [
  { handle: "@b.leagueinternational", channelId: "UCx4M7pOU3Yhq9VAxmEbe1Vg", name: "B.LEAGUE", group: "match" },
  { handle: "@BaloncestoSuperiorNacionalPR", channelId: "UCZOFf3DbBqAMSwmzYl8RPnA", name: "BSN PR", group: "match" },
  { handle: "@BasketballCL", channelId: "UCZUkv6tSC5OfX54gLgjV9aw", name: "BCL", group: "match" },
  { handle: "@dpbcolombia", channelId: "UCsgwugwJ4DQXhYr2dES3EBA", name: "DPB Colombia", group: "match" },
  { handle: "fiba", channelId: "UCtInrnU3QbWqFGsdKT1GZtg", name: "FIBA", group: "match" },
  { handle: "@MPBLOfficial", channelId: "UCbxiLsJzOnnpDOZSwB5HWUQ", name: "MPBL", group: "match" },
  { handle: "@nbl", channelId: "UCQOt5-Mc5m03JCO_W9SWySA", name: "NBL", group: "match" },
  { handle: "@OneSportsPHL", channelId: "UCXDG9ue-emCN8Ad3h7lERqQ", name: "One Sports", group: "match" },
  { handle: "@PLEAGUEofficial", channelId: "UCBGpG-uiIlxb348HZrEprEA", name: "P.LEAGUE+", group: "match" },
  { handle: "@TBF", channelId: "UC0BH4JA92bO7AOtqOWBNqdg", name: "TBF", group: "match" },
  { handle: "@NBLPilipinas", channelId: "UCJDBLldRGVJPEvyjJdSHefw", name: "NBL Pilipinas", group: "match" },
  { handle: "@EuroLeague", channelId: "UCGr3nR_XH9r6E5b09ZJAT9w", name: "EuroLeague", group: "match" },
  { handle: "@FIBA3x3", channelId: "UC7LpyJP5fupiJu2CdzRQheg", name: "FIBA 3x3", group: "match" }
];

const CHANNEL_BY_ID = new Map(CHANNELS.map((c) => [c.channelId, c]));
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
let cache = { ts: 0, streams: [] };
const CACHE_TTL_MS = 45 * 1000;

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x27;/g, "'");
}

function makeStreamEntry(videoId, title, meta, channelText) {
  return {
    videoId,
    title: decodeHtmlEntities(title || meta.name),
    channelHandle: meta.handle || "",
    channelId: meta.channelId || "",
    channelName: channelText || meta.name,
    group: meta.group || "match",
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    embedUrl: `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0&playsinline=1&enablejsapi=1`,
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`
  };
}

async function fetchText(url, timeoutMs = 5500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": UA,
        "Accept-Language": "en-US,en;q=0.9,tr;q=0.8",
        "Cookie": "CONSENT=YES+cb.20210328-17-p0.en+FX+667"
      }
    });
    if (!res.ok) return "";
    return await res.text();
  } catch (_) {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

function extractYtPlayerResponse(html) {
  const marker = "var ytInitialPlayerResponse = ";
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  let i = idx + marker.length;
  while (i < html.length && html[i] !== "{") i++;
  if (i >= html.length) return null;
  let depth = 0, inStr = false, esc = false;
  const start = i;
  for (; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === "\\") { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, i + 1)); } catch (_) { return null; }
      }
    }
  }
  return null;
}

function extractYtInitialData(html) {
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (_) { return null; }
}

function isLiveRenderer(r) {
  if (!r || typeof r !== "object" || !r.videoId) return false;
  for (const ov of (Array.isArray(r.thumbnailOverlays) ? r.thumbnailOverlays : [])) {
    if (ov?.thumbnailOverlayTimeStatusRenderer?.style === "LIVE") return true;
  }
  for (const b of (Array.isArray(r.badges) ? r.badges : [])) {
    const style = b?.metadataBadgeRenderer?.style || "";
    const label = String(b?.metadataBadgeRenderer?.label || "").toUpperCase();
    if (style.includes("LIVE") || label === "LIVE" || label === "CANLI") return true;
  }
  const vc = JSON.stringify(r.viewCountText || "").toLowerCase();
  return vc.includes("watching") || vc.includes("izliyor");
}

function getTitleText(r) {
  if (r?.title?.simpleText) return r.title.simpleText;
  if (Array.isArray(r?.title?.runs)) return r.title.runs.map((x) => x.text || "").join("");
  return "";
}

function getBrowseId(r) {
  return (
    r?.ownerText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId ||
    r?.longBylineText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId ||
    r?.shortBylineText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId ||
    ""
  );
}

function collectLiveVideos(node, meta, out, seen, strictChannelMatch = false) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectLiveVideos(item, meta, out, seen, strictChannelMatch);
    return;
  }
  const vr = node.videoRenderer || node.gridVideoRenderer || node.videoWithContextRenderer || node.richItemRenderer?.content?.videoRenderer;
  if (vr && isLiveRenderer(vr) && !seen.has(vr.videoId)) {
    const browseId = getBrowseId(vr);
    if (strictChannelMatch) {
      const matchedCh = CHANNEL_BY_ID.get(browseId);
      if (matchedCh) {
        seen.add(vr.videoId);
        out.push(makeStreamEntry(vr.videoId, getTitleText(vr), matchedCh, matchedCh.name));
      }
      return;
    }
    seen.add(vr.videoId);
    const title = getTitleText(vr);
    const channelText = vr?.ownerText?.runs?.[0]?.text || vr?.longBylineText?.runs?.[0]?.text || meta.name;
    out.push(makeStreamEntry(vr.videoId, title, meta, channelText));
    return;
  }
  for (const k of Object.keys(node)) {
    collectLiveVideos(node[k], meta, out, seen, strictChannelMatch);
  }
}

async function scanChannelDirect(ch) {
  const out = [];
  const seen = new Set();
  const liveHtml = await fetchText(`https://www.youtube.com/channel/${ch.channelId}/live`, 4000);
  if (liveHtml) {
    const pr = extractYtPlayerResponse(liveHtml);
    const ps = pr?.playabilityStatus || {};
    const vd = pr?.videoDetails || {};
    if (ps.status === "OK" && vd.isLive === true && !vd.isUpcoming && vd.videoId) {
      seen.add(vd.videoId);
      out.push(makeStreamEntry(vd.videoId, vd.title || ch.name, ch, ch.name));
    }
  }
  return out;
}

async function scanVerifiedLiveSearch(queryTerm, seen, out) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(queryTerm)}&sp=EgJAAQ%253D%253D`;
  const html = await fetchText(url, 5000);
  if (!html) return;
  const data = extractYtInitialData(html);
  if (!data) return;
  collectLiveVideos(data, { handle: "", channelId: "", name: "", group: "match" }, out, seen, true);
}

async function getAllChannelLives(forceRefresh) {
  if (!forceRefresh && Date.now() - cache.ts < CACHE_TTL_MS && cache.streams.length) {
    return cache.streams;
  }
  const merged = [];
  const seen = new Set();

  // 1. Direct /channel/{id}/live check
  const directSettled = await Promise.allSettled(CHANNELS.map(scanChannelDirect));
  for (const r of directSettled) {
    if (r.status !== "fulfilled") continue;
    for (const v of r.value) {
      if (!seen.has(v.videoId)) {
        seen.add(v.videoId);
        merged.push(v);
      }
    }
  }

  // 2. Verified Live Search (strictly filtered by official channelId so zero fake streams)
  const searchTerms = [
    "MPBL live",
    "FIBA basketball live",
    "B.LEAGUE live",
    "P.LEAGUE+ live",
    "One Sports live",
    "EuroLeague live",
    "NBL live",
    "TBF basketbol canlı"
  ];
  await Promise.allSettled(searchTerms.map((term) => scanVerifiedLiveSearch(term, seen, merged)));

  cache = { ts: Date.now(), streams: merged };
  return merged;
}

async function searchLiveQuery(query) {
  const clean = String(query || "").trim();
  if (!clean) return [];
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(clean + " canlı")}&sp=EgJAAQ%253D%253D`;
  const html = await fetchText(url, 5500);
  if (!html) return [];
  const data = extractYtInitialData(html);
  if (!data) return [];
  const out = [];
  collectLiveVideos(data, { handle: "", channelId: "", name: "YouTube", group: "match" }, out, new Set(), false);
  return out.slice(0, 6);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");
  if (req.method === "OPTIONS") {
    res.status(200).end();
    return;
  }
  try {
    const q = (req.query && req.query.q) ? String(req.query.q) : "";
    const force = req.query && (req.query.refresh === "1" || req.query.fresh === "1");
    if (q) {
      const results = await searchLiveQuery(q);
      res.status(200).json({ ok: true, query: q, streams: results });
      return;
    }
    const streams = await getAllChannelLives(force);
    res.status(200).json({ ok: true, count: streams.length, updatedAt: Date.now(), streams });
  } catch (err) {
    res.status(200).json({ ok: false, streams: [], error: String(err?.message || err) });
  }
};
