// Secure, raw-body-preserving Polymarket CLOB V2 Relay for in-site browser wallet trading
// Preserves exact raw request body so EIP-712 & L2 HMAC signatures match byte-for-byte on clob.polymarket.com
export const config = {
  api: {
    bodyParser: false
  }
};

const ALLOWED_PREFIXES = [
  "time",
  "auth/",
  "tick-size",
  "neg-risk",
  "fee-rate",
  "order",
  "orders",
  "cancel",
  "data/",
  "book",
  "books",
  "price",
  "prices",
  "midpoint",
  "midpoints",
  "spread",
  "spreads",
  "last-trade-price",
  "last-trades-prices",
  "balance-allowance",
  "notifications",
  "order-scoring",
  "orders-scoring"
];

const POLY_HEADER_MAP = {
  "poly_address": "POLY_ADDRESS",
  "poly_signature": "POLY_SIGNATURE",
  "poly_timestamp": "POLY_TIMESTAMP",
  "poly_nonce": "POLY_NONCE",
  "poly_api_key": "POLY_API_KEY",
  "poly_passphrase": "POLY_PASSPHRASE",
  "poly-address": "POLY_ADDRESS",
  "poly-signature": "POLY_SIGNATURE",
  "poly-timestamp": "POLY_TIMESTAMP",
  "poly-nonce": "POLY_NONCE",
  "poly-api-key": "POLY_API_KEY",
  "poly-passphrase": "POLY_PASSPHRASE"
};

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, POLY_ADDRESS, POLY_SIGNATURE, POLY_TIMESTAMP, POLY_NONCE, POLY_API_KEY, POLY_PASSPHRASE, poly_address, poly_signature, poly_timestamp, poly_nonce, poly_api_key, poly_passphrase"
  );
  if (req.method === "OPTIONS") return res.status(200).end();

  try {
    const parsedUrl = new URL(req.url || "/", "https://thematrika.vercel.app");
    let subPath = String(parsedUrl.searchParams.get("__clob_path") || "").replace(/^\/+/, "");
    parsedUrl.searchParams.delete("__clob_path");

    if (!subPath) {
      const m = parsedUrl.pathname.match(/^\/api\/poly-clob\/(.+)$/);
      if (m) subPath = m[1];
    }

    if (!subPath || subPath.includes("..") || !ALLOWED_PREFIXES.some(p => subPath === p || subPath.startsWith(p))) {
      return res.status(400).json({ ok: false, error: "Geçersiz CLOB yolu." });
    }

    const qs = parsedUrl.searchParams.toString();
    const targetUrl = `https://clob.polymarket.com/${subPath}${qs ? "?" + qs : ""}`;

    const forwardHeaders = {
      "Accept": "application/json",
      "User-Agent": "Mozilla/5.0 (compatible; MatrikaCLOBRelay/1.0)"
    };

    if (req.headers["content-type"]) {
      forwardHeaders["Content-Type"] = req.headers["content-type"];
    }

    for (const [k, v] of Object.entries(req.headers || {})) {
      const mapped = POLY_HEADER_MAP[k.toLowerCase()];
      if (mapped && v != null) {
        forwardHeaders[mapped] = Array.isArray(v) ? v[0] : String(v);
      }
    }

    const method = String(req.method || "GET").toUpperCase();
    const hasBody = method !== "GET" && method !== "HEAD";
    const rawBody = hasBody ? await readRawBody(req) : null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const upstream = await fetch(targetUrl, {
        method,
        headers: forwardHeaders,
        ...(hasBody && rawBody && rawBody.length > 0 ? { body: rawBody } : {}),
        signal: controller.signal
      });

      const text = await upstream.text();
      res.status(upstream.status);
      res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json; charset=utf-8");
      return res.send(text);
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return res.status(502).json({
      ok: false,
      error: String(err?.message || err || "CLOB bağlantı hatası")
    });
  }
}
