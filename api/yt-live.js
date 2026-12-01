// Vercel Serverless Function: Scans configured official YouTube channels
// for currently active LIVE streams (supports both legacy videoRenderer and 2026 lockupViewModel).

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

const FAKE_STREAM_RE = /\b(live score(?:board|s)?|match tracker|score updates|press conference|2k2[4567]|nba 2k|simulation)\b/i;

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

function extractBalancedJson(html, marker) {
  const markers = Array.isArray(marker) ? marker : [marker];
  let idx = -1;
  let usedLen = 0;
  for (const m of markers) {
    const pos = html.indexOf(m);
    if (pos !== -1) { idx = pos; usedLen = m.length; break; }
  }
  if (idx === -1) return null;
  let i = idx + usedLen;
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

function findFirstKey(obj, targetKey, maxDepth = 35) {
  if (!obj || typeof obj !== "object" || maxDepth <= 0) return null;
  if (Object.prototype.hasOwnProperty.call(obj, targetKey) && obj[targetKey] != null) {
    return obj[targetKey];
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const hit = findFirstKey(item, targetKey, maxDepth - 1);
      if (hit != null) return hit;
    }
    return null;
  }
  for (const k of Object.keys(obj)) {
    const hit = findFirstKey(obj[k], targetKey, maxDepth - 1);
    if (hit != null) return hit;
  }
  return null;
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
    findFirstKey(r, "browseId", 10) ||
    ""
  );
}

function parseLockupViewModel(lvm) {
  if (!lvm || typeof lvm !== "object") return null;
  const raw = JSON.stringify(lvm);
  const idMatch = raw.match(/"(?:contentId|videoId|addedVideoId|animationActivationTargetId)":"([A-Za-z0-9_-]{11})"/);
  const videoId = lvm.contentId || (idMatch ? idMatch[1] : "");
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  const isLive = raw.includes("THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE") || raw.includes("BADGE_STYLE_TYPE_LIVE_NOW") || raw.includes('"imageName":"LIVE"') || /"text":"(?:LIVE|CANLI)"/i.test(raw) || /\b(?:watching|izliyor)\b/i.test(raw);
  if (!isLive) return null;
  const titleObj = lvm?.metadata?.lockupMetadataViewModel?.title;
  const accMatch = raw.match(/"accessibilityText":"([^"]{10,180})"/);
  const title = (typeof titleObj === "string" ? titleObj : titleObj?.content) || (accMatch ? accMatch[1].split(" - ")[0] : "") || "";
  const browseId = findFirstKey(lvm, "browseId", 35) || "";
  const channelText =
    lvm?.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content || "";
  return { videoId, title, browseId, channelText };
}

function collectLiveVideos(node, meta, out, seen, strictChannelMatch = false) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectLiveVideos(item, meta, out, seen, strictChannelMatch);
    return;
  }

  // 2026 YouTube lockupViewModel support
  if (node.lockupViewModel) {
    const parsed = parseLockupViewModel(node.lockupViewModel);
    if (parsed && !seen.has(parsed.videoId) && !FAKE_STREAM_RE.test(parsed.title || "")) {
      if (strictChannelMatch) {
        const rawLower = JSON.stringify(node.lockupViewModel).toLowerCase();
        const metaText = (parsed.channelText || "").toLowerCase();
        const matchedCh = CHANNEL_BY_ID.get(parsed.browseId) || CHANNELS.find(c =>
          rawLower.includes(c.channelId.toLowerCase()) ||
          (c.handle && rawLower.includes(c.handle.toLowerCase())) ||
          metaText === c.name.toLowerCase() ||
          metaText.startsWith(c.name.toLowerCase() + " ") ||
          rawLower.includes('"content":"' + c.name.toLowerCase())
        );
        if (matchedCh) {
          seen.add(parsed.videoId);
          out.push(makeStreamEntry(parsed.videoId, parsed.title, matchedCh, matchedCh.name));
        }
        return;
      }
      seen.add(parsed.videoId);
      out.push(makeStreamEntry(parsed.videoId, parsed.title, meta, parsed.channelText || meta.name));
      return;
    }
  }

  // Legacy videoRenderer support
  const vr = node.videoRenderer || node.gridVideoRenderer || node.videoWithContextRenderer || node.richItemRenderer?.content?.videoRenderer;
  if (vr && isLiveRenderer(vr) && !seen.has(vr.videoId) && !FAKE_STREAM_RE.test(getTitleText(vr))) {
    const browseId = getBrowseId(vr);
    if (strictChannelMatch) {
      const vrRawLow = JSON.stringify(vr).toLowerCase();
      const chTxtLow = String(vr?.ownerText?.runs?.[0]?.text || vr?.longBylineText?.runs?.[0]?.text || "").toLowerCase();
      const matchedCh = CHANNEL_BY_ID.get(browseId) || CHANNELS.find(c =>
        vrRawLow.includes(c.channelId.toLowerCase()) ||
        (c.handle && vrRawLow.includes(c.handle.toLowerCase())) ||
        chTxtLow === c.name.toLowerCase()
      );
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
  const [liveHtml, streamsHtml] = await Promise.all([
    fetchText(`https://www.youtube.com/channel/${ch.channelId}/live`, 4000),
    fetchText(`https://www.youtube.com/channel/${ch.channelId}/streams`, 4500)
  ]);
  if (liveHtml) {
    const pr = extractBalancedJson(liveHtml, "var ytInitialPlayerResponse = ");
    const ps = pr?.playabilityStatus || {};
    const vd = pr?.videoDetails || {};
    if (ps.status === "OK" && vd.isLive === true && !vd.isUpcoming && vd.videoId) {
      seen.add(vd.videoId);
      out.push(makeStreamEntry(vd.videoId, vd.title || ch.name, ch, ch.name));
    }
  }
  if (streamsHtml) {
    const sData = extractBalancedJson(streamsHtml, ["var ytInitialData = ", 'window["ytInitialData"] = ', "ytInitialData = "]);
    if (sData) collectLiveVideos(sData, ch, out, seen, false);
  }
  return out;
}

async function scanVerifiedLiveSearch(queryTerm, seen, out) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(queryTerm)}&sp=EgJAAQ%253D%253D`;
  const html = await fetchText(url, 8500);
  if (!html) return;
  const data = extractBalancedJson(html, ["var ytInitialData = ", 'window["ytInitialData"] = ', "ytInitialData = "]);
  if (!data) return;
  collectLiveVideos(data, { handle: "", channelId: "", name: "", group: "match" }, out, seen, true);
}

async function getAllChannelLives(forceRefresh) {
  if (!forceRefresh && Date.now() - cache.ts < CACHE_TTL_MS && cache.streams.length) {
    return cache.streams;
  }
  const merged = [];
  const seen = new Set();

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

  const searchTerms = [
    "MPBL live", "MPBL National Finals live",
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
  const data = extractBalancedJson(html, ["var ytInitialData = ", 'window["ytInitialData"] = ', "ytInitialData = "]);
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
