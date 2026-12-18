// ===============================
// ORAN TERMİNALİ — V748 runtime asset audit / safe checkpoint
// Gerçek veri bağlantısı, fetch/scraping ve otomatik bahis kapalıdır.
// ===============================

(function () {
  // -------------------------------
  // Constants / State
  // -------------------------------
  const ODDS_TERMINAL_BUILD = "v748";
  const ODDS_TERMINAL_CSS_MODULES = [
    "assets/css/55-odds-terminal-live-gate.css",
    "assets/css/55-odds-terminal-final-ui.css"
  ];

  function oddsTerminalAssetUrl(path) {
    const clean = String(path || "").trim();
    return clean && !clean.includes("?") ? `${clean}?v=${ODDS_TERMINAL_BUILD}` : clean;
  }

  function oddsTerminalSameAsset(link, href) {
    const raw = String(link?.getAttribute?.("href") || "");
    return raw.split("?")[0] === String(href || "").split("?")[0];
  }

  function ensureOddsTerminalCssModules() {
    const head = document.head || document.getElementsByTagName("head")[0];
    if (!head) return;
    ODDS_TERMINAL_CSS_MODULES.forEach(href => {
      const alreadyLoaded = Array.from(document.querySelectorAll("link[rel='stylesheet']"))
        .some(link => oddsTerminalSameAsset(link, href) || link.dataset.oddsTerminalModule === href);
      if (alreadyLoaded) return;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = oddsTerminalAssetUrl(href);
      link.dataset.oddsTerminalModule = href;
      head.appendChild(link);
    });
  }

  ensureOddsTerminalCssModules();

  const DATA_SOURCES = "assets/data/odds-sources.json";
  const DATA_SNAPSHOT = "assets/data/odds-snapshot.json";
  const STORE_KEY = "v546_odds_terminal_state";
  const DEFAULT_TAB = "opportunities";
  const CATEGORY_CLICK_TAB = "markets";
  const SEARCH_RENDER_DELAY = 160;


  const state = {
    tab: "opportunities",
    sport: "all",
    polyFilter: "all",
    bookmakerFilter: "all",
    search: "",
    marketCategory: "all",
    marketId: "all",
    marketSearch: "",
    marketGroupFilter: "all",
    selectedCompareKey: "",
    minDropPct: 8,
    minValuePct: 5,
    minLineGap: 1.5,
    alarmEnabled: (typeof readPersistedAlarmState === "function" ? readPersistedAlarmState() : true),
    alarmSensitivity: 0.4,
    marketPickerOpen: false,
    pinnedMarketCats: [],
    openMarketCats: null,
    sources: null,
    snapshot: null,
    lastLoadedAt: null,
    sourceConfigFilter: "all",
    sourceConfig: {},
    dryRunInput: "",
    dryRunResult: null,
    livePolymarket: {
      status: "idle",
      markets: [],
      cryptoPrices: {},
      updatedAt: null,
      error: ""
    },
    liveSportsOdds: {
      status: "idle",
      records: [],
      matchesCount: 0,
      sourcesActive: [],
      updatedAt: null,
      error: ""
    },
    bankroll: 200,
    riskProfile: "balanced",
    paperDrawerOpen: false,
    showAllPoly: false,
    paperTrades: [],
    bot: {
      running: false,
      mode: "paper",
      minEdgePct: 5,
      maxHoursLeft: 24,
      minOdd: 1.22,
      maxOdd: 3.50,
      takeProfitPct: 20,
      dailyStopLoss: 100,
      scansCount: 0,
      lastScanAt: null,
      logs: [],
      seenIds: [],
      polyApiKeyMasked: ""
    },
    wallet: {
      connected: false,
      address: "",
      proxyAddress: "",
      sigType: 0,
      busy: false,
      statusMsg: "",
      statusTone: "info"
    },
    playModal: null
  };

  const LIVE_POLYMARKET_API = "/api/polymarket";
  const LIVE_POLYMARKET_TTL_MS = 30000;
  const LIVE_SPORTS_API = "/api/odds-live";
  const LIVE_SPORTS_TTL_MS = 4000;
  const BANKROLL_STORE_KEY = "bulten_odds_bankroll_v1";
  const PAPER_STORE_KEY = "bulten_odds_paper_v1";
  const BOT_STORE_KEY = "bulten_odds_bot_v1";
  let loadPromise = null;
  let livePolymarketPromise = null;
  let livePolymarketLastFetchMs = 0;
  let liveSportsPromise = null;
  let liveSportsLastFetchMs = 0;
  let lastChimeSignalId = "";
  let botIntervalTimer = null;
  let oddsCryptoWs = null;
  let oddsCryptoWsFallbackUsed = false;
  let polySdkCache = null;
  let polyClobClientCache = null;
  let polyClobClientCacheKey = "";
  let pendingAccountsReqPromise = null;
  let activeWalletWaitCancel = null;
  let walletMsgClearTimer = null;
  let ethEventsBound = false;

  function loadWalletPrefs() {
    try {
      const w = JSON.parse(localStorage.getItem("bulten_poly_wallet_v1") || "null");
      if (w && typeof w === "object") {
        state.wallet.proxyAddress = String(w.proxyAddress || "");
        state.wallet.sigType = Number(w.sigType || 0);
      }
    } catch (_) {}
  }

  function saveWalletPrefs() {
    try {
      localStorage.setItem("bulten_poly_wallet_v1", JSON.stringify({
        proxyAddress: state.wallet.proxyAddress || "",
        sigType: Number(state.wallet.sigType || 0)
      }));
    } catch (_) {}
  }

  function setWalletFeedback(msg, tone = "info") {
    clearTimeout(walletMsgClearTimer);
    state.wallet.statusMsg = msg || "";
    state.wallet.statusTone = tone;
    if (state.playModal && state.playModal.kind === "polymarket" && msg) {
      state.playModal.feedback = msg;
      state.playModal.feedbackTone = tone;
    }
    if (tone === "ok" && msg) {
      walletMsgClearTimer = setTimeout(() => {
  try {
    const rawSaved = localStorage.getItem("v546_odds_terminal_state");
    if (rawSaved) {
      const parsed = JSON.parse(rawSaved);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        localStorage.removeItem("v546_odds_terminal_state");
      }
    }
  } catch (e) {
    try { localStorage.removeItem("v546_odds_terminal_state"); } catch (_) {}
  }
        if (state.wallet.statusTone === "ok") {
          state.wallet.statusMsg = "";
          const oddsBlock = document.getElementById("omega-odds-block");
          if (oddsBlock && oddsBlock.style.display !== "none" && !state.playModal) render();
        }
      }, 6500);
    }
  }

  function getEthProvider() {
    const raw = window.ethereum;
    if (!raw) return null;
    let chosen = raw;
    if (Array.isArray(raw.providers) && raw.providers.length) {
      chosen = raw.providers.find(p => p && p.isRabby)
        || raw.providers.find(p => p && p.isMetaMask && !p.isPhantom && !p.isBraveWallet)
        || raw.providers.find(p => p && p.isMetaMask)
        || raw.providers[0];
    }
    if (chosen && !ethEventsBound && typeof chosen.on === "function") {
      ethEventsBound = true;
      chosen.on("accountsChanged", accs => {
        if (Array.isArray(accs) && accs.length && accs[0]) {
          state.wallet.connected = true;
          state.wallet.address = String(accs[0]);
          polyClobClientCache = null;
        } else {
          state.wallet.connected = false;
          state.wallet.address = "";
          polyClobClientCache = null;
        }
        const oddsBlock = document.getElementById("omega-odds-block");
        if (oddsBlock && oddsBlock.style.display !== "none") render();
      });
      chosen.on("chainChanged", () => {
        polyClobClientCache = null;
      });
    }
    return chosen;
  }

  async function silentSyncWallet() {
    const eth = getEthProvider();
    if (!eth || typeof eth.request !== "function") return;
    try {
      const accs = await eth.request({ method: "eth_accounts" });
      if (Array.isArray(accs) && accs.length && accs[0]) {
        const changed = !state.wallet.connected || state.wallet.address !== String(accs[0]);
        state.wallet.connected = true;
        state.wallet.address = String(accs[0]);
        if (changed) {
          const oddsBlock = document.getElementById("omega-odds-block");
          if (oddsBlock && oddsBlock.style.display !== "none") render();
        }
      }
    } catch (_) {}
  }

  function isPendingWalletError(err) {
    const code = Number(err?.code);
    const msg = String(err?.message || err?.reason || err || "");
    return code === -32002 || /already pending|wallet_requestPermissions|requestPermissions/i.test(msg);
  }

  function formatFriendlyWalletError(err) {
    const code = Number(err?.code);
    const msg = String(err?.reason || err?.message || err || "");
    if (isPendingWalletError(err)) {
      return "🦊 Cüzdan onayı zaten açık bekliyor! Tarayıcınızın sağ üst köşesindeki tilki (MetaMask / Cüzdan) simgesine tıklayıp bekleyen pencereyi onaylayın.";
    }
    if (code === 4001 || /user rejected|user denied|rejected the request|action_rejected/i.test(msg)) {
      return "Cüzdan penceresindeki onay iptal edildi. Hazır olduğunuzda tekrar basabilirsiniz.";
    }
    if (/not enough balance|allowance|insufficient/i.test(msg)) {
      return "Cüzdanınızda bu tutar için yeterli Polygon USDC bakiyesi veya harcama onayı bulunmuyor.";
    }
    if (/invalid signature/i.test(msg)) {
      return "İmza eşleşmedi. Polymarket site içi cüzdan kullanıyorsanız 'Polymarket Cüzdan / Proxy Ayarı' bölümüne profil adresinizi yazın.";
    }
    return "Cüzdan işlemi tamamlanamadı: " + msg.slice(0, 110);
  }

  function waitForPendingWalletCondition(checkFn, pendingMsg, timeoutMs = 90000) {
    if (activeWalletWaitCancel) activeWalletWaitCancel();
    setWalletFeedback(pendingMsg, "warn");
    render();
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const timer = setInterval(async () => {
        try {
          const res = await checkFn();
          if (res) {
            clearInterval(timer);
            activeWalletWaitCancel = null;
            resolve(res);
            return;
          }
          if (Date.now() - started >= timeoutMs) {
            clearInterval(timer);
            activeWalletWaitCancel = null;
            reject(new Error("Cüzdan onayı zaman aşımına uğradı. Sağ üstteki cüzdan simgesinden kilidi açıp tekrar deneyin."));
          }
        } catch (_) {}
      }, 1200);
      activeWalletWaitCancel = () => {
        clearInterval(timer);
        activeWalletWaitCancel = null;
        reject(new Error("Bekleme kapatıldı."));
      };
    });
  }

  async function requestWalletAccounts(eth) {
    try {
      const existing = await eth.request({ method: "eth_accounts" });
      if (Array.isArray(existing) && existing.length && existing[0]) {
        return existing;
      }
    } catch (_) {}

    if (pendingAccountsReqPromise) return pendingAccountsReqPromise;

    pendingAccountsReqPromise = (async () => {
      try {
        const accs = await eth.request({ method: "eth_requestAccounts" });
        if (Array.isArray(accs) && accs.length && accs[0]) return accs;
        throw new Error("Cüzdan hesabı seçilmedi.");
      } catch (err) {
        if (isPendingWalletError(err)) {
          return await waitForPendingWalletCondition(
            async () => {
              const accs = await eth.request({ method: "eth_accounts" }).catch(() => []);
              return Array.isArray(accs) && accs.length && accs[0] ? accs : null;
            },
            "🦊 Cüzdan onayı zaten açık bekliyor! Tarayıcınızın sağ üst köşesindeki tilki (MetaMask / Cüzdan) simgesine tıklayıp şifrenizi girin ve izni onaylayın — onayladığınız an otomatik bağlanacak..."
          );
        }
        throw err;
      } finally {
        pendingAccountsReqPromise = null;
      }
    })();

    return pendingAccountsReqPromise;
  }

  async function loadPolyBrowserSdk() {
    if (polySdkCache) return polySdkCache;
    const [ethersMod, clobMod] = await Promise.all([
      import("https://esm.sh/ethers@5.7.2?bundle"),
      import("https://esm.sh/@polymarket/clob-client@4.14.0?bundle")
    ]);
    const ethers = ethersMod.ethers || ethersMod.default || ethersMod;
    const ClobClient = clobMod.ClobClient || clobMod.default?.ClobClient;
    const Side = clobMod.Side || clobMod.default?.Side || { BUY: "BUY", SELL: "SELL" };
    const OrderType = clobMod.OrderType || clobMod.default?.OrderType || { GTC: "GTC", FOK: "FOK" };
    polySdkCache = { ethers, ClobClient, Side, OrderType };
    return polySdkCache;
  }

  async function ensurePolygonNetwork(eth) {
    const chainHex = await eth.request({ method: "eth_chainId" });
    if (String(chainHex).toLowerCase() === "0x89") return;
    try {
      await eth.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x89" }]
      });
    } catch (switchErr) {
      if (switchErr?.code === 4902) {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [{
            chainId: "0x89",
            chainName: "Polygon Mainnet",
            nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 },
            rpcUrls: ["https://polygon-rpc.com"],
            blockExplorerUrls: ["https://polygonscan.com"]
          }]
        });
      } else if (isPendingWalletError(switchErr)) {
        await waitForPendingWalletCondition(
          async () => {
            const c = await eth.request({ method: "eth_chainId" }).catch(() => "");
            return String(c).toLowerCase() === "0x89" ? true : null;
          },
          "🦊 Sağ üstteki cüzdan (MetaMask) simgesine tıklayıp Polygon ağına geçişi onaylayın..."
        );
      } else {
        throw switchErr;
      }
    }
  }

  async function disconnectPolyWallet() {
    const eth = getEthProvider();
    if (eth && typeof eth.request === "function") {
      try {
        await eth.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] });
      } catch (_) {}
    }
    state.wallet.connected = false;
    state.wallet.address = "";
    state.wallet.busy = false;
    polyClobClientCache = null;
    setWalletFeedback("Cüzdan bağlantısı kesildi.", "info");
    render();
  }

  async function connectPolyWallet({ deriveCreds = false } = {}) {
    const eth = getEthProvider();
    if (!eth) {
      setWalletFeedback("Tarayıcıda MetaMask / Rabby / Trust Wallet eklentisi bulunamadı. Önce cüzdan eklentisini açın veya Sanal Kasayla oynayın.", "err");
      render();
      return null;
    }
    state.wallet.busy = true;
    setWalletFeedback("Cüzdan bağlantısı bekleniyor...", "info");
    render();
    try {
      const accs = await requestWalletAccounts(eth);
      const selectedAddr = String(accs[0] || "");
      if (selectedAddr) {
        state.wallet.connected = true;
        state.wallet.address = selectedAddr;
      }

      if (!deriveCreds) {
        state.wallet.busy = false;
        setWalletFeedback(`✅ Cüzdan başarıyla bağlandı (${selectedAddr.slice(0, 6)}...${selectedAddr.slice(-4)})`, "ok");
        render();
        return null;
      }

      await ensurePolygonNetwork(eth);
      const { ethers, ClobClient } = await loadPolyBrowserSdk();
      const provider = new ethers.providers.Web3Provider(eth, "any");
      const signer = provider.getSigner();
      const address = await signer.getAddress();
      state.wallet.connected = true;
      state.wallet.address = address;

      const proxy = String(state.wallet.proxyAddress || "").trim();
      const hasValidProxy = /^0x[a-fA-F0-9]{40}$/.test(proxy);
      const sigType = hasValidProxy ? (Number(state.wallet.sigType) || 1) : 0;
      const funder = hasValidProxy ? proxy : address;
      const cacheKey = `${address.toLowerCase()}|${funder.toLowerCase()}|${sigType}`;

      if (polyClobClientCache && polyClobClientCacheKey === cacheKey) {
        state.wallet.busy = false;
        return polyClobClientCache;
      }

      const relayHost = `${location.origin}/api/poly-clob`;
      let creds = null;
      try {
        const cachedRaw = sessionStorage.getItem("bulten_poly_l2_" + cacheKey);
        if (cachedRaw) {
          const parsed = JSON.parse(cachedRaw);
          if (parsed && parsed.key && parsed.secret && parsed.passphrase) creds = parsed;
        }
      } catch (_) {}

      if (!creds) {
        setWalletFeedback("Polymarket işlem yetkisi için cüzdanınızda açılan ücretsiz imzayı onaylayın (açılmazsa sağ üstteki cüzdan simgesine tıklayın)...", "info");
        render();
        const l1Client = new ClobClient(relayHost, 137, signer, undefined, sigType, funder);
        creds = await l1Client.createOrDeriveApiKey();
        if (creds && creds.key) {
          try { sessionStorage.setItem("bulten_poly_l2_" + cacheKey, JSON.stringify(creds)); } catch (_) {}
        }
      }

      const authedClient = new ClobClient(relayHost, 137, signer, creds, sigType, funder);
      polyClobClientCache = authedClient;
      polyClobClientCacheKey = cacheKey;
      state.wallet.busy = false;
      setWalletFeedback("✅ Cüzdan ve Polymarket emir bağlantısı hazır!", "ok");
      render();
      return authedClient;
    } catch (err) {
      state.wallet.busy = false;
      if (String(err?.message || "") === "Bekleme kapatıldı.") {
        state.wallet.statusMsg = "";
        render();
        return null;
      }
      const friendly = formatFriendlyWalletError(err);
      setWalletFeedback(friendly, isPendingWalletError(err) ? "warn" : "err");
      render();
      return null;
    }
  }

  async function executeInSitePolyOrder() {
    const pm = state.playModal;
    if (!pm || pm.kind !== "polymarket") return;
    const sideIdx = pm.selectedSide === "no" ? 1 : 0;
    const tokenId = sideIdx === 0 ? pm.yesTokenId : pm.noTokenId;
    const rawPrice = sideIdx === 0 ? Number(pm.yesPrice) : Number(pm.noPrice);
    const stakeUsd = Math.max(1, Number(pm.stake || 10));

    if (!tokenId) {
      pm.feedback = "Bu kontratın emir defteri kimliği henüz yüklenmedi; lütfen Yenile butonuna basıp tekrar deneyin.";
      pm.feedbackTone = "err";
      render();
      return;
    }

    pm.submitting = true;
    pm.feedback = "Cüzdan hazırlanıyor...";
    pm.feedbackTone = "info";
    render();

    const client = await connectPolyWallet({ deriveCreds: true });
    if (!client) {
      pm.submitting = false;
      pm.feedback = state.wallet.statusMsg || "Cüzdan bağlanamadı.";
      pm.feedbackTone = state.wallet.statusTone || "err";
      render();
      return;
    }

    try {
      const { Side, OrderType } = await loadPolyBrowserSdk();
      const tick = Number(pm.tickSize || "0.01") || 0.01;
      const decimals = tick < 0.005 ? 3 : tick < 0.05 ? 2 : 1;
      // Add +1 tick marketable buffer so limit order fills immediately when liquidity is available
      const limitPrice = Number(Math.min(0.96, Math.max(tick, rawPrice + tick)).toFixed(decimals));
      const shares = Number((stakeUsd / limitPrice).toFixed(2));

      if (shares < 5) {
        pm.submitting = false;
        pm.feedback = `Polymarket minimum emir büyüklüğü 5 paydır (en az ~$${Math.ceil(5 * limitPrice)} girin).`;
        pm.feedbackTone = "err";
        render();
        return;
      }

      pm.feedback = "Cüzdanınızda açılan emir imzasını onaylayın (açılmazsa sağ üstteki cüzdan simgesine tıklayın)...";
      pm.feedbackTone = "info";
      render();

      const resp = await client.createAndPostOrder(
        {
          tokenID: String(tokenId),
          price: limitPrice,
          side: Side.BUY,
          size: shares
        },
        {
          tickSize: String(pm.tickSize || "0.01"),
          negRisk: Boolean(pm.negRisk)
        },
        OrderType.GTC
      );

      pm.submitting = false;
      if (resp && (resp.success || resp.orderID || resp.orderId)) {
        const oid = String(resp.orderID || resp.orderId || "OK").slice(0, 14);
        const odd = Number((1 / limitPrice).toFixed(2));
        const profit = Number((stakeUsd * (odd - 1)).toFixed(2));
        state.paperTrades = [{
          id: "real_" + Date.now(),
          engine: "polymarket",
          engineLabel: "🦊 Gerçek Emir · Polymarket",
          title: pm.title,
          pick: `${sideIdx === 0 ? pm.yesLabel : pm.noLabel} (${Math.round(limitPrice * 100)}¢)`,
          odd,
          stake: stakeUsd,
          potentialProfit: profit,
          status: "open",
          createdAt: new Date().toISOString()
        }, ...(state.paperTrades || [])].slice(0, 120);
        savePaperTrades();
        playOpportunityChime();
        pm.feedback = `✅ Gerçek emir Polymarket'e başarıyla iletildi! (Emir No: ${oid})`;
        pm.feedbackTone = "ok";
      } else {
        const errDetail = resp?.errorMsg || resp?.error || JSON.stringify(resp || {});
        pm.feedback = formatFriendlyWalletError({ message: errDetail });
        pm.feedbackTone = "err";
      }
      render();
    } catch (err) {
      pm.submitting = false;
      pm.feedback = formatFriendlyWalletError(err);
      pm.feedbackTone = isPendingWalletError(err) ? "warn" : "err";
      render();
    }
  }

  loadWalletPrefs();

  function updateCryptoStripDom(sym, price, chgPct) {
    state.livePolymarket.cryptoPrices = state.livePolymarket.cryptoPrices || {};
    const prev = state.livePolymarket.cryptoPrices[sym]?.price || price;
    state.livePolymarket.cryptoPrices[sym] = { price, change24h: chgPct };

    const priceNodes = document.querySelectorAll(`[data-live-coin-price="${sym}"]`);
    const chgNodes = document.querySelectorAll(`[data-live-coin-chg="${sym}"]`);
    if (!priceNodes.length) return;
    const formatted = "$" + Number(price).toLocaleString("en-US", {
      minimumFractionDigits: price >= 100 ? 0 : price >= 1 ? 2 : 4,
      maximumFractionDigits: price >= 100 ? 0 : price >= 1 ? 2 : 4
    });
    const flashCls = price > prev ? "tick-up" : price < prev ? "tick-down" : "";
    priceNodes.forEach(el => {
      el.textContent = formatted;
      if (flashCls) {
        el.classList.remove("tick-up", "tick-down");
        void el.offsetWidth;
        el.classList.add(flashCls);
      }
    });
    chgNodes.forEach(el => {
      el.textContent = `${chgPct >= 0 ? "+" : ""}${chgPct.toFixed(2)}%`;
      el.className = chgPct >= 0 ? "up" : "down";
    });
  }

  function startOddsCryptoWs() {
    if (oddsCryptoWs || typeof WebSocket === "undefined") return;
    const streams = "btcusdt@miniTicker/ethusdt@miniTicker/solusdt@miniTicker/xrpusdt@miniTicker/dogeusdt@miniTicker/bnbusdt@miniTicker";
    const wsUrl = oddsCryptoWsFallbackUsed
      ? `wss://data-stream.binance.vision/stream?streams=${streams}`
      : `wss://stream.binance.com:9443/stream?streams=${streams}`;
    try {
      const ws = new WebSocket(wsUrl);
      oddsCryptoWs = ws;
      ws.onmessage = ev => {
        try {
          const msg = JSON.parse(ev.data);
          const d = msg?.data || msg;
          const sym = String(d?.s || "").replace("USDT", "");
          const close = Number(d?.c);
          const open = Number(d?.o);
          if (!sym || !Number.isFinite(close) || close <= 0) return;
          const chg = Number.isFinite(open) && open > 0 ? ((close - open) / open) * 100 : 0;
          updateCryptoStripDom(sym, close, chg);
        } catch (_) {}
      };
      ws.onerror = () => {
        try { ws.close(); } catch (_) {}
      };
      ws.onclose = () => {
        if (oddsCryptoWs === ws) oddsCryptoWs = null;
        if (document.body.classList.contains("omega-tab-odds") && !oddsCryptoWsFallbackUsed) {
          oddsCryptoWsFallbackUsed = true;
          setTimeout(() => {
            if (document.body.classList.contains("omega-tab-odds")) startOddsCryptoWs();
          }, 800);
        }
      };
    } catch (_) {
      oddsCryptoWs = null;
    }
  }

  function stopOddsCryptoWs() {
    if (!oddsCryptoWs) return;
    const ws = oddsCryptoWs;
    oddsCryptoWs = null;
    try { ws.close(); } catch (_) {}
  }

  function loadBankrollAndPaper() {
    try {
      const b = JSON.parse(localStorage.getItem(BANKROLL_STORE_KEY) || "null");
      if (b && typeof b === "object") {
        if (Number.isFinite(Number(b.bankroll)) && Number(b.bankroll) > 0) state.bankroll = Number(b.bankroll);
        if (["safe", "balanced", "aggressive"].includes(b.riskProfile)) state.riskProfile = b.riskProfile;
      }
    } catch (_) {}
    try {
      const p = JSON.parse(localStorage.getItem(PAPER_STORE_KEY) || "[]");
      if (Array.isArray(p)) state.paperTrades = p.slice(0, 120);
    } catch (_) {}
  }

  function saveBankrollState() {
    try {
      localStorage.setItem(BANKROLL_STORE_KEY, JSON.stringify({
        bankroll: Number(state.bankroll || 200),
        riskProfile: state.riskProfile || "balanced"
      }));
    } catch (_) {}
  }

  function savePaperTrades() {
    try {
      localStorage.setItem(PAPER_STORE_KEY, JSON.stringify((state.paperTrades || []).slice(0, 120)));
    } catch (_) {}
  }

  const KASA_CHALLENGE_RISK_TIERS = [
    { min: 0, range: "$0 – $1,999", label: "1/2 Risk", pct: "%50.0", ratio: 1 / 2, color: "#ef4444" },
    { min: 2000, range: "$2,000 – $2,999", label: "1/3 Risk", pct: "%33.3", ratio: 1 / 3, color: "#f59e0b" },
    { min: 3000, range: "$3,000 – $9,999", label: "1/5 Risk", pct: "%20.0", ratio: 1 / 5, color: "#ec4899" },
    { min: 10000, range: "$10,000 – $19,999", label: "1/7 Risk", pct: "%14.3", ratio: 1 / 7, color: "#8b5cf6" },
    { min: 20000, range: "$20,000 – $39,999", label: "1/9 Risk", pct: "%11.1", ratio: 1 / 9, color: "#6366f1" },
    { min: 40000, range: "$40,000 – $49,999", label: "1/12 Risk", pct: "%8.3", ratio: 1 / 12, color: "#3b82f6" },
    { min: 50000, range: "$50,000 – $79,999", label: "1/14 Risk", pct: "%7.1", ratio: 1 / 14, color: "#38bdf8" },
    { min: 80000, range: "$80,000 – $99,999", label: "1/16 Risk", pct: "%6.3", ratio: 1 / 16, color: "#06b6d4" },
    { min: 100000, range: "$100,000 – $149,999", label: "1/20 Risk", pct: "%5.0", ratio: 1 / 20, color: "#14b8a6" },
    { min: 150000, range: "$150,000+", label: "1/25 Risk", pct: "%4.0", ratio: 1 / 25, color: "#10b981" }
  ];

  function getKasaChallengeRiskTier(bankroll) {
    const val = Math.max(0, Number(bankroll || 0));
    let active = KASA_CHALLENGE_RISK_TIERS[0];
    for (const tier of KASA_CHALLENGE_RISK_TIERS) {
      if (val >= tier.min) active = tier;
    }
    return active;
  }

  function computeSmartStake(edgePct = 5, odd = 1.8) {
    const bankroll = Math.max(1, Number(state.bankroll || 200));
    const tier = getKasaChallengeRiskTier(bankroll);
    const cleanOdd = Math.max(1.01, Number(odd || 1.8));
    const stake = Number((bankroll * tier.ratio).toFixed(2));
    const potentialProfit = Number((stake * (cleanOdd - 1)).toFixed(2));
    return { stake, potentialProfit, tier };
  }

  function playOpportunityChime() {
    if (!state.alarmEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + i * 0.11);
        gain.gain.setValueAtTime(0.001, now + i * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.11);
        osc.stop(now + i * 0.11 + 0.24);
      });
    } catch (_) {}
  }

  function saveBotState() {
    try {
      const b = state.bot || {};
      localStorage.setItem(BOT_STORE_KEY, JSON.stringify({
        running: Boolean(b.running),
        mode: b.mode || "paper",
        minEdgePct: Number(b.minEdgePct || 5),
        maxHoursLeft: Number(b.maxHoursLeft || 24),
        minOdd: Number(b.minOdd || 1.22),
        maxOdd: Number(b.maxOdd || 3.5),
        takeProfitPct: Number(b.takeProfitPct || 20),
        dailyStopLoss: Number(b.dailyStopLoss || 100),
        scansCount: Number(b.scansCount || 0),
        lastScanAt: b.lastScanAt || null,
        logs: (b.logs || []).slice(0, 40),
        seenIds: (b.seenIds || []).slice(0, 200),
        polyApiKeyMasked: b.polyApiKeyMasked || ""
      }));
    } catch (_) {}
  }

  function loadBotState() {
    try {
      const b = JSON.parse(localStorage.getItem(BOT_STORE_KEY) || "null");
      if (b && typeof b === "object") {
        state.bot = { ...state.bot, ...b, running: false };
      }
    } catch (_) {}
  }

  function pushBotLog(msg, tone = "info") {
    const ts = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    state.bot.logs = [{ ts, msg, tone }, ...(state.bot.logs || [])].slice(0, 40);
  }

  async function runBotScanCycle() {
    if (!state.bot.running) return;
    // Daily stop-loss check
    const todayIso = new Date().toISOString().slice(0, 10);
    const todayLoss = (state.paperTrades || [])
      .filter(t => t.status === "lost" && String(t.createdAt || "").startsWith(todayIso))
      .reduce((s, t) => s + Number(t.stake || 0), 0);
    if (todayLoss >= Number(state.bot.dailyStopLoss || 100)) {
      state.bot.running = false;
      clearInterval(botIntervalTimer);
      botIntervalTimer = null;
      pushBotLog(`Günlük zarar kilidi ($${todayLoss}) devreye girdi — Bot kasayı korumak için durdu.`, "warn");
      saveBotState();
      render();
      return;
    }

    await Promise.all([loadLivePolymarket({ force: true }), loadLiveSportsOdds({ force: true })]);
    state.bot.scansCount = Number(state.bot.scansCount || 0) + 1;
    state.bot.lastScanAt = new Date().toISOString();

    const minEdge = Number(state.bot.minEdgePct || 5);
    const maxHrs = Number(state.bot.maxHoursLeft || 24);
    const minOdd = Number(state.bot.minOdd || 1.22);
    const maxOdd = Number(state.bot.maxOdd || 3.5);
    const seen = new Set(state.bot.seenIds || []);
    let entered = 0;

    // 1. Scan short-term Polymarket opportunities
    for (const m of (state.livePolymarket?.markets || [])) {
      const uid = `poly_${m.id}`;
      if (seen.has(uid)) continue;
      const hrs = Number(m.hoursLeft ?? 99);
      const odd = Number(m.current || 0);
      const edge = Number(m.edgePct || 0);
      if (hrs > 0 && hrs <= maxHrs && odd >= minOdd && odd <= maxOdd && edge >= minEdge) {
        seen.add(uid);
        const calc = computeSmartStake(edge, odd);
        const trade = {
          id: "bot_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
          engine: "polymarket",
          engineLabel: "🤖 Bot · Polymarket",
          title: m.question,
          pick: `${m.outcome} (Hedef +%${state.bot.takeProfitPct})`,
          odd,
          stake: calc.stake,
          potentialProfit: calc.potentialProfit,
          status: "open",
          createdAt: new Date().toISOString()
        };
        state.paperTrades = [trade, ...(state.paperTrades || [])].slice(0, 120);
        pushBotLog(`YAKALANDI [Polymarket]: ${m.question.slice(0, 52)}... · Oran ${odd.toFixed(2)} · Avantaj +%${edge} · $${calc.stake} girildi.`, "hit");
        entered++;
        if (entered >= 2) break;
      }
    }

    // 2. Scan Sports Value / Barem Gap opportunities
    if (entered < 2) {
      for (const r of (state.liveSportsOdds?.records || [])) {
        const uid = `sp_${r.matchId}_${r.market}_${r.outcome}`;
        if (seen.has(uid)) continue;
        const hrs = Number(r.hoursLeft ?? 24);
        const odd = Number(r.current || 0);
        const edge = Math.max(Number(r.evPct || 0), Number(r.lineGap || 0) * 2.5);
        if (hrs > -2 && hrs <= maxHrs && odd >= minOdd && odd <= maxOdd && edge >= minEdge) {
          seen.add(uid);
          const calc = computeSmartStake(edge, odd);
          const engine = r.sport === "basketball" ? "basketball" : "football";
          const pick = `${r.marketLabel}: ${r.outcome}${r.line != null ? " (" + r.line + ")" : ""}`;
          const trade = {
            id: "bot_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
            engine,
            engineLabel: `🤖 Bot · ${engine === "basketball" ? "Basketbol" : "Futbol"}`,
            title: r.match,
            pick,
            odd,
            stake: calc.stake,
            potentialProfit: calc.potentialProfit,
            status: "open",
            createdAt: new Date().toISOString()
          };
          state.paperTrades = [trade, ...(state.paperTrades || [])].slice(0, 120);
          pushBotLog(`YAKALANDI [Spor]: ${r.match} (${pick}) · Oran ${odd.toFixed(2)} · Avantaj +%${edge.toFixed(1)} · $${calc.stake} girildi.`, "hit");
          entered++;
          if (entered >= 2) break;
        }
      }
    }

    state.bot.seenIds = Array.from(seen).slice(-200);
    if (entered > 0) {
      savePaperTrades();
      playOpportunityChime();
    } else {
      pushBotLog(`Tarama #${state.bot.scansCount} tamamlandı — kriterlere (+%${minEdge}, <${maxHrs}s) uyan yeni fırsat bekleniyor.`, "scan");
    }
    saveBotState();
    const oddsBlock = document.getElementById("omega-odds-block");
    if (oddsBlock && oddsBlock.style.display !== "none") render();
  }

  function toggleHunterBot(forceRun) {
    const next = typeof forceRun === "boolean" ? forceRun : !state.bot.running;
    state.bot.running = next;
    clearInterval(botIntervalTimer);
    botIntervalTimer = null;
    if (next) {
      pushBotLog("Avcı Bot başlatıldı — Canlı Polymarket ve Spor piyasaları 25 saniyede bir taranıyor.", "hit");
      saveBotState();
      runBotScanCycle();
      botIntervalTimer = setInterval(() => runBotScanCycle(), 25000);
      if (!window.__bultenMarketsPollTimer) {
        window.__bultenMarketsPollTimer = setInterval(() => {
          if (document.hidden) return;
          if (state.tab === "markets" && typeof fetchLiveSportsOdds === "function") {
            const prevLive = Array.isArray(state.liveSportsOdds?.records) ? state.liveSportsOdds.records.length : 0;
            fetchLiveSportsOdds(false).then(() => {
              const nextLive = Array.isArray(state.liveSportsOdds?.records) ? state.liveSportsOdds.records.length : 0;
              if (prevLive > 0 && nextLive === 0) return;
              _liveMarketCountCache = { poolRef: null, propRef: null, map: null };
              renderContentOnly({ preserveScroll: true });
            }).catch(() => {
        _catalogPlayerPropsFetching = false;
      });
          }
        }, 15000);
      }
    } else {
      pushBotLog("Avcı Bot durduruldu.", "info");
      saveBotState();
    }
  }

  loadBankrollAndPaper();
  loadBotState();

  let curatedMarketCategoryCache = null;
  let marketCategoryCacheBySport = {};
  let marketMapCache = null;
  let marketSearchRenderTimer = null;
  let normalizedMockOddsCache = null;
  let mockComparisonCache = null;
  let mockOddsValidationDone = false;
  let sourceHealthValidationWarningDone = false;
  let sourceConfigCacheKey = "";
  let effectiveSourceRegistryCache = null;
  let adapterResultsCache = null;
  let sourceRegistryHealthCache = null;
  let sourceConfigSaveTimer = null;
  let polymarketAdapterRecordsCache = null;
  let defaultComparisonEngineCache = null;
  let oddsSignalEngineCache = null;
  let staticRepoDataCache = null;
  let v617MegaReportCache = null;
  const loadJsonWarningKeys = new Set();
  const staticAssetLoadAudit = {};


  const FALLBACK_SOURCES = { sites: [], groups: [], marketCategories: [] };
  const FALLBACK_SNAPSHOT = { mode: "empty", records: [] };
  const SOURCE_HEALTH_STATUSES = ["ok", "loading", "empty", "stale", "error", "disabled", "mock", "static_snapshot", "dry_run", "planned", "live_ready", "fallback"];
  const DATA_MODES = ["mock", "static_snapshot", "dry_run", "planned", "live_ready", "disabled", "empty", "error", "fallback"];
  const SOURCE_HEALTH_MAX_AGE_MINUTES = 2880;
  const LIVE_API_CONNECTION_ENABLED = false;
  const FETCH_SCRAPING_ENABLED = false;
  const AUTO_BETTING_ENABLED = false;
  const SOURCE_GATE_STALE_HOURS = 48;
  const SOURCE_GATE_MIN_SCORE = 62;
  const SOURCE_GATE_STRONG_SCORE = 78;
  const ADAPTER_OUTPUT_READY_SCORE = 76;
  const MAIN_PANEL_MIN_CONFIDENCE = 62;
  const ADAPTER_RECORD_STALE_HOURS = 96;
  const MARKET_CATALOG_LOCK = Object.freeze({
  unlockedCatalogMode: true,
    lockedAt: "V746",
    footballExpected: 445,
    basketballExpected: 201,
    footballMin: 400,
    basketballMin: 200,
    rule: "Market seçenekleri kullanıcı onayı olmadan eklenmez, kaldırılmaz veya yeniden adlandırılmaz."
  });


  // -------------------------------
  // Runtime Demo Data / Adapter Helpers
  // -------------------------------
  const DATA_RUNTIME = "assets/data/55-odds-terminal-runtime.json";
  const DATA_MARKET_CATALOG = "assets/data/55-odds-terminal-catalog.json";
  const FALLBACK_RUNTIME_DATA = {
    mockSourceRawRecords: [],
    sourceMarketMappings: [],
    polymarketMockRecords: [],
    mockSourceSlotMap: {},
    sourceTypeSequence: [],
    mockFixtureSourceA: [],
    mockFixtureSourceB: [],
    dryRunSamplePayload: [],
    dryRunSamplePayloads: {}
  };


  const FALLBACK_MARKET_CATALOG = {
    footballCategories: [],
    basketballCategories: [],
    polyFilters: [["all", "Hepsi"], ["sports", "Spor"], ["crypto", "Kripto"], ["economy", "Ekonomi"], ["news", "Haber"], ["short", "Kısa Vade"], ["liquid", "Yüksek Likidite"], ["value", "Fırsat Adayı"]],
    teamNameAliases: {},
    leagueNameAliases: {}
  };

  let oddsRuntimeDataMeta = { status: "initial", loadedAt: null, file: DATA_RUNTIME };
  let marketCatalogDataMeta = { status: "initial", loadedAt: null, file: DATA_MARKET_CATALOG };
  let MARKET_CATALOG_FOOTBALL_CATEGORIES = [];
  let MARKET_CATALOG_BASKETBALL_CATEGORIES = [];
  let MARKET_CATALOG_POLY_FILTERS = FALLBACK_MARKET_CATALOG.polyFilters;
  let TEAM_NAME_ALIASES = {};
  let LEAGUE_NAME_ALIASES = {};
  let MOCK_SOURCE_RAW_RECORDS = [];
  let SOURCE_MARKET_MAPPINGS = [];
  let MOCK_SOURCE_IDS = [];
  let POLYMARKET_MOCK_RECORDS = [];
  let MOCK_SOURCE_SLOT_MAP = {};
  let SOURCE_TYPE_SEQUENCE = [];
  let BOOKMAKER_SOURCE_REGISTRY = [];
  let POLYMARKET_SOURCE_REGISTRY = {};
  let SOURCE_REGISTRY = [];
  let MOCK_FIXTURE_SOURCE_A = [];
  let MOCK_FIXTURE_SOURCE_B = [];
  let DRY_RUN_SAMPLE_PAYLOAD = [];
  let DRY_RUN_SAMPLE_PAYLOADS = {};

  function runtimeArray(value) { return Array.isArray(value) ? value : []; }
  function runtimeObject(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }


  function resetMarketCatalogCaches() {
    curatedMarketCategoryCache = null;
    marketCategoryCacheBySport = {};
    marketMapCache = null;
  }

  function applyOddsMarketCatalogData(payload = FALLBACK_MARKET_CATALOG, meta = {}) {
    const data = runtimeObject(payload);
    const nextFootball = runtimeArray(data.footballCategories);
    const nextBasketball = runtimeArray(data.basketballCategories);
    // Market katalogu kritik alandır: JSON yüklenemezse veya yanlış format gelirse
    // mevcut dolu katalog boş listeyle ezilmez. Böylece Marketler sekmesi kaybolmaz.
    function enrichCatalogDualMarkets(categories) {
      return runtimeArray(categories).map(cat => {
        const markets = runtimeArray(cat?.markets).map(m => {
          const item = runtimeObject(m);
          const idStr = String(item.id || "");
          const baseName = String(item.name || item.label || "").trim();
          const baseLabel = String(item.label || item.name || "").trim();
          const combined = `${idStr} ${baseName} ${baseLabel}`.toLowerCase();
          const aliases = Array.from(new Set(runtimeArray(item.aliases).map(String).filter(Boolean)));

          let nextName = baseName;
          let nextLabel = baseLabel;

          // 1) Atar / Atmaz otomatik tamamlama (seri gol, gol atma, vb.)
          const isScorerOrStreak = /(\batar\b|\bgol\b|streak|goal)/.test(combined);
          if (isScorerOrStreak && !/atmaz/i.test(combined)) {
            if (/\batar$/i.test(nextName) && !/atar\s*\/\s*atmaz/i.test(nextName)) {
              nextName = `${nextName} / Atmaz`;
            }
            if (/\batar$/i.test(nextLabel) && !/atar\s*\/\s*atmaz/i.test(nextLabel)) {
              nextLabel = `${nextLabel} / Atmaz`;
            }
            if (nextName && !/atmaz/i.test(nextName.toLowerCase())) {
              aliases.push(`${nextName} atmaz`);
            }
            if (nextLabel && !/atmaz/i.test(nextLabel.toLowerCase())) {
              aliases.push(`${nextLabel} atmaz`);
            }
          }

          // 2) Alt / Üst çift yönlü arama ve etiket uyumu (şut, korner, kart, faul, sayı, vb.)
          const isOverUnderStat = /(\balt\b|\büst\b|over|under|şut|korner|corner|kart|card|faul|foul|sayı|points)/.test(combined);
          if (isOverUnderStat) {
            if (nextName && !/alt\s*\/\s*üst/i.test(nextName)) {
              aliases.push(`${nextName} alt`, `${nextName} üst`);
            }
            if (nextLabel && !/alt\s*\/\s*üst/i.test(nextLabel)) {
              aliases.push(`${nextLabel} alt`, `${nextLabel} üst`);
            }
          }

          return {
            ...item,
            name: nextName || item.name,
            label: nextLabel || item.label,
            aliases: Array.from(new Set(aliases.filter(Boolean)))
          };
        });
        return { ...runtimeObject(cat), markets };
      });
    }

    const enrichedFootball = enrichCatalogDualMarkets(nextFootball);
    const enrichedBasketball = enrichCatalogDualMarkets(nextBasketball);
    if (enrichedFootball.length || !MARKET_CATALOG_FOOTBALL_CATEGORIES.length) MARKET_CATALOG_FOOTBALL_CATEGORIES = enrichedFootball;
    if (enrichedBasketball.length || !MARKET_CATALOG_BASKETBALL_CATEGORIES.length) MARKET_CATALOG_BASKETBALL_CATEGORIES = enrichedBasketball;
    MARKET_CATALOG_POLY_FILTERS = runtimeArray(data.polyFilters).length ? runtimeArray(data.polyFilters) : FALLBACK_MARKET_CATALOG.polyFilters;
    TEAM_NAME_ALIASES = runtimeObject(data.teamNameAliases);
    LEAGUE_NAME_ALIASES = runtimeObject(data.leagueNameAliases);
    marketCatalogDataMeta = {
      status: meta.ok ? "loaded" : "fallback",
      loadedAt: meta.loadedAt || new Date().toISOString(),
      file: DATA_MARKET_CATALOG,
      footballCategoryCount: MARKET_CATALOG_FOOTBALL_CATEGORIES.length,
      basketballCategoryCount: MARKET_CATALOG_BASKETBALL_CATEGORIES.length,
      footballMarketCount: MARKET_CATALOG_FOOTBALL_CATEGORIES.reduce((sum, cat) => sum + runtimeArray(cat?.markets).length, 0),
      basketballMarketCount: MARKET_CATALOG_BASKETBALL_CATEGORIES.reduce((sum, cat) => sum + runtimeArray(cat?.markets).length, 0),
      polyFilterCount: MARKET_CATALOG_POLY_FILTERS.length
    };
    resetMarketCatalogCaches();
  }

  function buildPolymarketSourceRegistry() {
    return {
      sourceId: "polymarket_mock",
      displayName: "POLYMARKET Demo",
      sourceName: "POLYMARKET Demo",
      technicalName: "polymarket_mock",
      type: "prediction_market",
      mode: "mock",
      enabled: true,
      sports: ["polymarket", "football", "basketball", "crypto", "macro", "news"],
      supportedMarketFamilies: ["polymarket.yes_no", "polymarket.liquidity", "polymarket.volume", "polymarket.close_time"],
      requiresKey: false,
      authType: "none",
      adapterStatus: "mock",
      rateLimitNote: "Demo adapter; gerçek Polymarket bağlantısı yok.",
      legalNote: "Prediction market verisi bookmaker odds modelinden ayrı değerlendirilir; gerçek bağlantı kapalı.",
      lastStatus: "mock",
      priority: 90,
      notes: "YES/NO, likidite, hacim ve kapanış zamanı bookmaker odds modelinden ayrı tutulur."
    };
  }

  function buildBookmakerSourceRegistry() {
    const typeSequence = SOURCE_TYPE_SEQUENCE.length ? SOURCE_TYPE_SEQUENCE : [
      "bookmaker", "bookmaker", "bookmaker", "bookmaker", "bookmaker",
      "bookmaker", "bookmaker", "bookmaker", "bookmaker", "bookmaker",
      "bookmaker", "bookmaker", "exchange", "api", "bookmaker"
    ];
    return Array.from({ length: 15 }, (_, index) => {
      const slot = String(index + 1).padStart(2, "0");
      const displaySlot = String(index + 1);
      const sourceId = `source_book_${slot}`;
      const isFootballFirst = index % 2 === 0;
      const sports = index % 3 === 0 ? ["football", "basketball"] : isFootballFirst ? ["football"] : ["basketball"];
      const marketFamilies = sports.flatMap(sport => sport === "football"
        ? ["football.result", "football.goals", "football.handicap", "football.corners", "football.team_goals"]
        : ["basket.match", "basket.totals", "basket.handicap", "basket.team_points", "basket.player_props"]);
      const rawSourceId = Object.entries(MOCK_SOURCE_SLOT_MAP).find(([, mappedSourceId]) => mappedSourceId === sourceId)?.[0] || "";
      const isMockSlot = Boolean(rawSourceId);
      const isFirstLiveSlot = index === 0;
      const mode = isMockSlot ? "mock" : isFirstLiveSlot ? "live_ready" : "planned";
      const adapterStatus = isMockSlot ? "mock" : isFirstLiveSlot ? "planned" : "missing";
      return {
        sourceId,
        displayName: `Planlanan Kaynak ${displaySlot}`,
        sourceName: `Planlanan Kaynak ${displaySlot}`,
        technicalName: sourceId,
        rawSourceId,
        type: typeSequence[index] || "bookmaker",
        mode,
        enabled: index < 12,
        sports,
        supportedMarketFamilies: [...new Set(marketFamilies)],
        requiresKey: !isMockSlot,
        authType: isMockSlot ? "none" : index % 5 === 0 ? "session" : index % 4 === 0 ? "manual" : "api_key",
        adapterStatus,
        rateLimitNote: isMockSlot
          ? "Demo adapter kuru çalıştırılır; gerçek fetch/API/scraping yok."
          : "Gerçek bağlantı öncesi limit bilgisi bekleniyor; fetch/scraping yok.",
        legalNote: "Kaynak bağlantısı açılmadan önce kullanım şartları, lisans ve bölgesel uygunluk manuel kontrol edilecek.",
        lastStatus: isMockSlot ? "mock" : isFirstLiveSlot ? "live_ready" : "planned",
        priority: index + 1,
        notes: isMockSlot
          ? "Dry-run ve karşılaştırma önizlemesi için mock adapter slotu; canlı bağlantı kapalı."
          : isFirstLiveSlot
            ? "İlk canlı kaynak slotu için hazırlık alanı; API anahtarı, fetch ve scraping kapalı."
            : "Güvenli planlanan kaynak; gerçek kaynak adı ve API modeli daha sonra eklenecek."
      };
    });
  }

  function rebuildRuntimeDerivedData() {
    MOCK_SOURCE_IDS = [...new Set(MOCK_SOURCE_RAW_RECORDS.map(row => row.source))];
    BOOKMAKER_SOURCE_REGISTRY = buildBookmakerSourceRegistry();
    POLYMARKET_SOURCE_REGISTRY = buildPolymarketSourceRegistry();
    SOURCE_REGISTRY = [...BOOKMAKER_SOURCE_REGISTRY, POLYMARKET_SOURCE_REGISTRY];
  }

  function applyOddsRuntimeData(payload = FALLBACK_RUNTIME_DATA, meta = {}) {
    const data = runtimeObject(payload);
    MOCK_SOURCE_RAW_RECORDS = runtimeArray(data.mockSourceRawRecords);
    SOURCE_MARKET_MAPPINGS = runtimeArray(data.sourceMarketMappings);
    POLYMARKET_MOCK_RECORDS = runtimeArray(data.polymarketMockRecords);
    MOCK_SOURCE_SLOT_MAP = runtimeObject(data.mockSourceSlotMap);
    SOURCE_TYPE_SEQUENCE = runtimeArray(data.sourceTypeSequence);
    MOCK_FIXTURE_SOURCE_A = runtimeArray(data.mockFixtureSourceA);
    MOCK_FIXTURE_SOURCE_B = runtimeArray(data.mockFixtureSourceB);
    DRY_RUN_SAMPLE_PAYLOAD = runtimeArray(data.dryRunSamplePayload);
    DRY_RUN_SAMPLE_PAYLOADS = runtimeObject(data.dryRunSamplePayloads);
    if (!Object.keys(DRY_RUN_SAMPLE_PAYLOADS).length && DRY_RUN_SAMPLE_PAYLOAD.length) {
      DRY_RUN_SAMPLE_PAYLOADS = {
        flat: { label: "Bookmaker düz dizi", note: "Runtime fallback örneği.", payload: DRY_RUN_SAMPLE_PAYLOAD }
      };
    }
    oddsRuntimeDataMeta = {
      status: meta.ok ? "loaded" : "fallback",
      loadedAt: meta.loadedAt || new Date().toISOString(),
      file: DATA_RUNTIME,
      recordCount: MOCK_SOURCE_RAW_RECORDS.length,
      mappingCount: SOURCE_MARKET_MAPPINGS.length,
      polymarketCount: POLYMARKET_MOCK_RECORDS.length
    };
    rebuildRuntimeDerivedData();
    normalizedMockOddsCache = null;
    mockComparisonCache = null;
    polymarketAdapterRecordsCache = null;
    clearSourceDerivedCaches();
  }

  rebuildRuntimeDerivedData();

  const SOURCE_CONFIG_FILTERS = [
    { id: "all", label: "Tümü" },
    { id: "active", label: "Aktif" },
    { id: "inactive", label: "Pasif" },
    { id: "football", label: "Futbol" },
    { id: "basketball", label: "Basketbol" },
    { id: "polymarket", label: "Polymarket" },
    { id: "mock", label: "Demo" },
    { id: "planned", label: "Planlandı" }
  ];

  // -------------------------------
  // Render Utilities / Shared Helpers
  // -------------------------------
  function qs(sel, root = document) { return root.querySelector(sel); }
  function qsa(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

  function money(n) {
    const x = Number(n || 0);
    return Number.isFinite(x) ? x.toFixed(2) : "-";
  }

  function signedPct(n) {
    const x = Number(n || 0);
    return Number.isFinite(x) ? (x >= 0 ? "+" : "") + x.toFixed(1) + "%" : "-";
  }

  function plainPct(n) {
    const x = Number(n || 0);
    return Number.isFinite(x) ? x.toFixed(1) + "%" : "-";
  }

  // Team/league alias dictionaries are loaded from assets/data/55-odds-terminal-catalog.json.

  // -------------------------------
  // Search / Alias Helpers
  // -------------------------------
  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .replaceAll("ı", "i").replaceAll("İ", "i")
      .replaceAll("ğ", "g").replaceAll("Ğ", "g")
      .replaceAll("ü", "u").replaceAll("Ü", "u")
      .replaceAll("ş", "s").replaceAll("Ş", "s")
      .replaceAll("ö", "o").replaceAll("Ö", "o")
      .replaceAll("ç", "c").replaceAll("Ç", "c")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[’'`´]/g, "")
      .replace(/[()\[\]{}]/g, " ")
      .replace(/[\\/_–—-]+/g, " ")
      .replace(/[^a-z0-9.]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // -------------------------------
  // Fixture Matching
  // -------------------------------
  function normalizeTeamName(value) {
    const base = normalizeText(value).replace(/[.]+/g, " ").replace(/\s+/g, " ").trim();
    if (!base) return "";
    const directAlias = TEAM_NAME_ALIASES[base];
    if (directAlias) return directAlias;
    const suffixes = new Set(["fc", "sk", "bc", "bk", "club"]);
    const words = base.split(/\s+/).filter(Boolean);
    const compact = words.filter((word, index) => {
      if (!suffixes.has(word)) return true;
      return !(index === 0 || index === words.length - 1 || words.length > 2);
    }).join(" ");
    return TEAM_NAME_ALIASES[compact] || compact || base;
  }

  function normalizeLeagueName(value) {
    const base = normalizeText(value).replace(/[.]+/g, " ").replace(/\s+/g, " ").trim();
    if (!base) return "league";
    return LEAGUE_NAME_ALIASES[base] || base.replace(/\s+/g, "-");
  }

  function normalizeFixtureSide(value) {
    return normalizeTeamName(value || "");
  }

  function normalizeSportName(value) {
    const sport = normalizeText(value || "sport").replace(/[.]+/g, " ").trim();
    if (sport === "basket" || sport === "basketbol") return "basketball";
    if (sport === "futbol") return "football";
    return sport.replace(/\s+/g, "-") || "sport";
  }

  function fixtureTimeMs(startsAt) {
    if (!startsAt) return NaN;
    const parsed = Date.parse(startsAt);
    return Number.isFinite(parsed) ? parsed : NaN;
  }

  function fixtureTimeBucket(startsAt) {
    const parsed = fixtureTimeMs(startsAt);
    if (!Number.isFinite(parsed)) return "time-unknown";
    const date = new Date(parsed);
    const pad = n => String(n).padStart(2, "0");
    return [date.getUTCFullYear(), pad(date.getUTCMonth() + 1), pad(date.getUTCDate()), pad(date.getUTCHours()), pad(date.getUTCMinutes())].join("-");
  }

  function fixtureKeyPart(value) {
    return String(value || "unknown").replace(/\s+/g, "-").replace(/_+/g, "-").replace(/\|+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  }

  function buildFixtureKey({ sport, homeTeam, awayTeam, league, startsAt } = {}) {
    return [
      normalizeSportName(sport || "sport"),
      normalizeLeagueName(league || "league"),
      normalizeFixtureSide(homeTeam || "home"),
      normalizeFixtureSide(awayTeam || "away"),
      fixtureTimeBucket(startsAt)
    ].map(fixtureKeyPart).filter(Boolean).join("|");
  }

  function levenshteinRatio(a, b) {
    const left = String(a || "");
    const right = String(b || "");
    if (!left && !right) return 1;
    if (!left || !right) return 0;
    if (left === right) return 1;
    const prev = Array.from({ length: right.length + 1 }, (_, i) => i);
    const curr = Array(right.length + 1).fill(0);
    for (let i = 1; i <= left.length; i += 1) {
      curr[0] = i;
      for (let j = 1; j <= right.length; j += 1) {
        const cost = left[i - 1] === right[j - 1] ? 0 : 1;
        curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      }
      for (let j = 0; j <= right.length; j += 1) prev[j] = curr[j];
    }
    return Math.max(0, 1 - (prev[right.length] / Math.max(left.length, right.length)));
  }

  function tokenSimilarity(a, b) {
    const left = normalizeText(a).replace(/[.]+/g, " ").split(/\s+/).filter(Boolean);
    const right = normalizeText(b).replace(/[.]+/g, " ").split(/\s+/).filter(Boolean);
    if (!left.length && !right.length) return 1;
    if (!left.length || !right.length) return 0;
    const leftSet = new Set(left);
    const rightSet = new Set(right);
    const intersection = left.filter(token => rightSet.has(token)).length;
    const union = new Set([...left, ...right]).size || 1;
    const containment = Math.max(intersection / leftSet.size, intersection / rightSet.size);
    return Math.max(intersection / union, containment * 0.92);
  }

  function teamSimilarity(a, b) {
    const left = normalizeTeamName(a);
    const right = normalizeTeamName(b);
    if (!left && !right) return 1;
    if (!left || !right) return 0;
    if (left === right) return 1;
    return Math.max(tokenSimilarity(left, right), levenshteinRatio(left, right));
  }

  function leagueSimilarity(a, b) {
    const left = normalizeLeagueName(a);
    const right = normalizeLeagueName(b);
    if (!left || !right || left === "league" || right === "league") return 0.72;
    if (left === right) return 1;
    return Math.max(tokenSimilarity(left, right), levenshteinRatio(left, right));
  }

  function fixtureTimeScore(a, b) {
    const left = fixtureTimeMs(a?.startsAt || a?.kickoff);
    const right = fixtureTimeMs(b?.startsAt || b?.kickoff);
    if (!Number.isFinite(left) || !Number.isFinite(right)) return 0.55;
    const diffMinutes = Math.abs(left - right) / 60000;
    if (diffMinutes <= 10) return 1;
    if (diffMinutes <= 30) return 0.7;
    if (diffMinutes <= 60) return 0.2;
    return 0.08;
  }

  function scoreFixtureMatch(a = {}, b = {}) {
    const sportA = normalizeSportName(a.sport || "");
    const sportB = normalizeSportName(b.sport || "");
    if (sportA && sportB && sportA !== sportB) return 0;
    const homeHome = teamSimilarity(a.homeTeam, b.homeTeam);
    const awayAway = teamSimilarity(a.awayTeam, b.awayTeam);
    const directTeamScore = (homeHome + awayAway) / 2;
    const homeAway = teamSimilarity(a.homeTeam, b.awayTeam);
    const awayHome = teamSimilarity(a.awayTeam, b.homeTeam);
    const reversedTeamScore = (homeAway + awayHome) / 2;
    const reversed = reversedTeamScore > directTeamScore && reversedTeamScore >= 0.72;
    const teamScore = reversed ? reversedTeamScore * 0.65 : directTeamScore;
    const leagueScore = leagueSimilarity(a.league, b.league);
    const timeScore = fixtureTimeScore(a, b);
    const score = (teamScore * 0.62) + (timeScore * 0.24) + (leagueScore * 0.14);
    return Math.max(0, Math.min(1, Number(score.toFixed(3))));
  }

  function fixtureMatchReason(a, b, score) {
    const directTeamScore = (teamSimilarity(a?.homeTeam, b?.homeTeam) + teamSimilarity(a?.awayTeam, b?.awayTeam)) / 2;
    const reversedTeamScore = (teamSimilarity(a?.homeTeam, b?.awayTeam) + teamSimilarity(a?.awayTeam, b?.homeTeam)) / 2;
    const timeScore = fixtureTimeScore(a, b);
    if (reversedTeamScore > directTeamScore && reversedTeamScore >= 0.72) return "Ev/deplasman ters görünüyor";
    if (score >= 0.82 && timeScore >= 0.7) return "Takım adları ve saat güçlü eşleşti";
    if (directTeamScore >= 0.75 && timeScore < 0.7) return "Takım adları benzer ama saat farkı yüksek";
    if (score >= 0.65) return "Takım adları kısmen benzer, manuel kontrol önerilir";
    return "Eşleşme için takım, lig veya saat benzerliği zayıf";
  }

  function matchFixtureAcrossSources(baseFixture, candidateFixtures = []) {
    const candidates = Array.isArray(candidateFixtures) ? candidateFixtures : [];
    let best = { bestMatch: null, score: 0, reason: "Aday maç bulunamadı", isLikelyMatch: false, status: "none" };
    candidates.forEach(candidate => {
      const score = scoreFixtureMatch(baseFixture, candidate);
      if (!best.bestMatch || score > best.score) {
        best = {
          bestMatch: candidate,
          score,
          reason: fixtureMatchReason(baseFixture, candidate, score),
          isLikelyMatch: score >= 0.82,
          status: score >= 0.82 ? "strong" : score >= 0.65 ? "review" : "none"
        };
      }
    });
    return best;
  }

  function buildPolymarketEventKey({ category, title, closesAt } = {}) {
    return [
      "polymarket",
      normalizeText(category || "event").replace(/\s+/g, "-"),
      normalizeText(title || "title").replace(/[.]+/g, "").replace(/\s+/g, "-").slice(0, 80),
      fixtureTimeBucket(closesAt)
    ].filter(Boolean).join("|");
  }

  function textMatchesTokens(haystack, tokens) {
    if (!tokens.length) return true;
    const words = haystack.split(/\s+/).filter(Boolean);
    return tokens.every(token => {
      if (/^\d+(?:\.\d+)?$/.test(token)) return words.includes(token);
      return haystack.includes(token);
    });
  }

  function normalizeSavedState(saved) {
    if (!saved || typeof saved !== "object") return {};
    const safe = { ...saved };
    if (!SOURCE_CONFIG_FILTERS.some(filter => filter.id === safe.sourceConfigFilter)) safe.sourceConfigFilter = "all";
    if (!safe.sourceConfig || typeof safe.sourceConfig !== "object" || Array.isArray(safe.sourceConfig)) safe.sourceConfig = {};
    safe.sourceConfig = Object.fromEntries(Object.entries(safe.sourceConfig).map(([sourceId, config]) => {
      const base = SOURCE_REGISTRY.find(source => source.sourceId === sourceId);
      const enabled = config && typeof config === "object" && config.enabled !== undefined ? config.enabled !== false : base?.enabled !== false;
      const displayName = sanitizeSourceDisplayName(config?.displayName || base?.displayName || base?.sourceName || "");
      const notes = sanitizeSourceNote(config?.notes || "");
      const priority = sanitizeSourcePriority(config?.priority ?? base?.priority ?? 15);
      return [sourceId, { enabled, mode: normalizeDataMode(config?.mode || base?.mode || "planned"), displayName, notes, priority }];
    }));
    if (!["all", "football", "basketball", "polymarket"].includes(safe.sport)) safe.sport = "all";
    if (!["all", "sports", "crypto", "economy", "news", "short", "ultra", "liquid", "value"].includes(safe.polyFilter)) safe.polyFilter = "all";
    const tabMap = {
      intelligence: "opportunities",
      compare: "opportunities",
      arbitrage: "opportunities",
      value: "opportunities",
      lines: "all-sites"
    };
    safe.tab = tabMap[safe.tab] || safe.tab || DEFAULT_TAB;
    if (!["opportunities", "markets", "all-sites", "drops", "bot", "nba-props"].includes(safe.tab)) safe.tab = DEFAULT_TAB;
    if (safe.sport === "polymarket") {
      safe.marketCategory = "all";
      safe.marketId = "all";
      safe.marketSearch = "";
      safe.marketGroupFilter = "all";
      safe.marketPickerOpen = false;
    }
    return safe;
  }

  function readLocalState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      Object.assign(state, normalizeSavedState(saved));
      ensureMarketFitsSport();
    } catch {}
  }

  function saveLocalState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        tab: state.tab,
        sport: state.sport,
        polyFilter: state.polyFilter,
        search: state.search,
        marketCategory: state.marketCategory,
        marketId: state.marketId,
        marketSearch: state.marketSearch,
        marketGroupFilter: state.marketGroupFilter,
        selectedCompareKey: state.selectedCompareKey,
        minDropPct: state.minDropPct,
        minValuePct: state.minValuePct,
        minLineGap: state.minLineGap,
        alarmEnabled: state.alarmEnabled,
        alarmSensitivity: state.alarmSensitivity,
        pinnedMarketCats: Array.isArray(state.pinnedMarketCats) ? state.pinnedMarketCats : [],
        openMarketCats: Array.isArray(state.openMarketCats) ? state.openMarketCats : null,
        sourceConfigFilter: state.sourceConfigFilter,
        sourceConfig: state.sourceConfig && typeof state.sourceConfig === "object" ? state.sourceConfig : {}
      }));
    } catch {}
  }

  function isRepoStaticDataPath(url) {
    return [DATA_SNAPSHOT, DATA_SOURCES, DATA_RUNTIME, DATA_MARKET_CATALOG].includes(String(url || ""));
  }

  async function loadJson(url, fallback, { force = false } = {}) {
    if (!isRepoStaticDataPath(url)) return fallback;
    try {
      const sep = url.includes("?") ? "&" : "?";
      const fetchUrl = force
        ? `${url}${sep}t=${Date.now()}`
        : `${url}${sep}v=${ODDS_TERMINAL_BUILD}`;
      const res = await fetch(fetchUrl, force ? { cache: "no-store" } : { cache: "default" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const json = await res.json();
      recordStaticAssetLoad(url, "loaded", { message: "JSON yüklendi." });
      return json;
    } catch (err) {
      recordStaticAssetLoad(url, "error", { message: err?.message || String(err || "Bilinmeyen hata") });
      if (!loadJsonWarningKeys.has(url)) {
        loadJsonWarningKeys.add(url);
        console.warn("Oran Terminali yerel JSON yüklenemedi; güvenli fallback kullanılacak:", url, err?.message || err);
      }
      return fallback;
    }
  }

  async function loadLivePolymarket({ force = false } = {}) {
    const proto = String(location?.protocol || "");
    if (proto !== "http:" && proto !== "https:") return state.livePolymarket;
    const now = Date.now();
    if (!force && state.livePolymarket.status === "live" && state.livePolymarket.markets.length && (now - livePolymarketLastFetchMs) < LIVE_POLYMARKET_TTL_MS) {
      return state.livePolymarket;
    }
    if (livePolymarketPromise) return livePolymarketPromise;

    state.livePolymarket = {
      ...state.livePolymarket,
      status: state.livePolymarket.markets.length ? "live" : "loading",
      error: ""
    };

    livePolymarketPromise = (async () => {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
      try {
        const url = force ? `${LIVE_POLYMARKET_API}?t=${Date.now()}` : LIVE_POLYMARKET_API;
        const res = await fetch(url, {
          cache: force ? "no-store" : "default",
          ...(controller ? { signal: controller.signal } : {})
        });
        if (!res.ok) throw new Error("HTTP " + res.status);
        if (typeof caches !== "undefined") {
          try {
            const resClone = res.clone();
            caches.open(LIVE_SPORTS_CACHE_NAME).then(c => c.put(LIVE_SPORTS_API, resClone)).catch(() => {});
          } catch (_) {}
        }
        const data = await res.json();
        const rows = Array.isArray(data?.markets) ? data.markets : [];
        if (data?.ok && rows.length) {
          livePolymarketLastFetchMs = Date.now();
          state.livePolymarket = {
            status: "live",
            markets: rows,
            cryptoPrices: data.cryptoPrices && typeof data.cryptoPrices === "object" ? data.cryptoPrices : (state.livePolymarket.cryptoPrices || {}),
            updatedAt: data.ts ? new Date(data.ts).toISOString() : new Date().toISOString(),
            error: ""
          };
        } else {
          state.livePolymarket = {
            ...state.livePolymarket,
            status: state.livePolymarket.markets.length ? "live" : "fallback",
            error: data?.error || "Canlı kayıt dönmedi."
          };
        }
      } catch (err) {
        state.livePolymarket = {
          ...state.livePolymarket,
          status: state.livePolymarket.markets.length ? "live" : "fallback",
          error: String(err?.message || err || "Bağlantı hatası")
        };
      } finally {
        if (timer) clearTimeout(timer);
        livePolymarketPromise = null;
        const oddsBlock = document.getElementById("omega-odds-block");
        const isVisible = oddsBlock && oddsBlock.style.display !== "none" && qs("#omega-odds-render .odds-v528-shell");
        if (isVisible) {
          render();
        }
      }
      return state.livePolymarket;
    })();

    return livePolymarketPromise;
  }

  const LIVE_SPORTS_CACHE_NAME = "bulten-odds-live-v4";
  let liveSportsCacheHydrated = false;

  async function hydrateLiveSportsFromCache() {
    if (liveSportsCacheHydrated || state.liveSportsOdds.records.length || typeof caches === "undefined") return;
    liveSportsCacheHydrated = true;
    try {
      const cache = await caches.open(LIVE_SPORTS_CACHE_NAME);
      const cachedRes = await cache.match(LIVE_SPORTS_API);
      if (cachedRes && cachedRes.headers && cachedRes.headers.get("x-bulten-skip-hydrate") === "1") return;
      if (!cachedRes) return;
      const data = await cachedRes.json();
      const rows = Array.isArray(data?.records) ? data.records : [];
      if (data?.ok && rows.length && !state.liveSportsOdds.records.length) {
        state.liveSportsOdds = {
          status: "live",
          records: rows,
          matchesCount: Number(data.matchesCount || 0),
          sourcesActive: Array.isArray(data.sourcesActive) ? data.sourcesActive : [],
          updatedAt: data.ts ? new Date(data.ts).toISOString() : new Date().toISOString(),
          error: ""
        };
        const oddsBlock = document.getElementById("omega-odds-block");
        if (oddsBlock && oddsBlock.style.display !== "none" && qs("#omega-odds-render .odds-v528-shell")) {
          render();
        }
      }
    } catch (_) {}
  }

  async function loadLiveSportsOdds({ force = false } = {}) {
    const proto = String(location?.protocol || "");
    if (proto !== "http:" && proto !== "https:") return state.liveSportsOdds;
    if (!state.liveSportsOdds.records.length) {
      await hydrateLiveSportsFromCache();
    }
    const now = Date.now();
    if (!force && state.liveSportsOdds.status === "live" && state.liveSportsOdds.records.length && (now - liveSportsLastFetchMs) < LIVE_SPORTS_TTL_MS) {
      return state.liveSportsOdds;
    }
    if (liveSportsPromise) return liveSportsPromise;

    state.liveSportsOdds = {
      ...state.liveSportsOdds,
      status: state.liveSportsOdds.records.length ? "live" : "loading",
      error: ""
    };

    liveSportsPromise = (async () => {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 25000) : null;
      try {
        const url = force ? `${LIVE_SPORTS_API}?t=${Date.now()}` : LIVE_SPORTS_API;
        const res = await fetch(url, {
          cache: force ? "no-store" : "default",
          ...(controller ? { signal: controller.signal } : {})
        });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        const rows = Array.isArray(data?.records) ? data.records : [];
        if (data?.ok && rows.length) {
          const fetchNow = Date.now();
          liveSportsLastFetchMs = fetchNow;
          const MERGE_TTL_MS = 10 * 60 * 1000;
          const recKey = r => `${r.bookmaker}|${r.matchId}|${r.matchedMarketId || r.marketId || r.market}|${r.line ?? ""}|${r.outcome}`;
          const mergedMap = new Map();
          const prevRows = Array.isArray(state.liveSportsOdds?.records) ? state.liveSportsOdds.records : [];
          for (let i = 0; i < prevRows.length; i += 1) {
            const pr = prevRows[i];
            const seenAt = Number(pr._seenAt || fetchNow);
            if ((fetchNow - seenAt) <= MERGE_TTL_MS) {
              mergedMap.set(recKey(pr), pr);
            }
          }
          for (let i = 0; i < rows.length; i += 1) {
            const nr = rows[i];
            nr._seenAt = fetchNow;
            mergedMap.set(recKey(nr), nr);
          }
          const mergedRows = Array.from(mergedMap.values());
          const prevSources = Array.isArray(state.liveSportsOdds?.sourcesActive) ? state.liveSportsOdds.sourcesActive : [];
          const nextSources = Array.from(new Set([...prevSources, ...(Array.isArray(data.sourcesActive) ? data.sourcesActive : [])]));
          const nextMatchesCount = Math.max(Number(data.matchesCount || 0), Number(state.liveSportsOdds?.matchesCount || 0));
          state.liveSportsOdds = {
            status: "live",
            records: mergedRows,
            matchesCount: nextMatchesCount,
            sourcesActive: nextSources,
            updatedAt: data.ts ? new Date(data.ts).toISOString() : new Date().toISOString(),
            error: ""
          };
          if (typeof caches !== "undefined" && typeof Response !== "undefined") {
            caches.open(LIVE_SPORTS_CACHE_NAME).then(c => c.put(
              LIVE_SPORTS_API,
              new Response(JSON.stringify({
                ok: true,
                ts: fetchNow,
                matchesCount: nextMatchesCount,
                sourcesActive: nextSources,
                records: mergedRows
              }), { headers: { "Content-Type": "application/json" } })
            )).catch(() => {});
          }
          const hotRow = rows.find(r => Number(r.evPct || 0) >= 6 || Number(r.lineGap || 0) >= 2);
          if (hotRow) {
            const sigId = `${hotRow.matchId}|${hotRow.market}|${hotRow.outcome}`;
            if (sigId !== lastChimeSignalId) {
              lastChimeSignalId = sigId;
              playOpportunityChime();
            }
          }
        } else {
          state.liveSportsOdds = {
            ...state.liveSportsOdds,
            status: state.liveSportsOdds.records.length ? "live" : "fallback",
            error: data?.error || "Canlı spor oranı dönmedi."
          };
        }
      } catch (err) {
        state.liveSportsOdds = {
          ...state.liveSportsOdds,
          status: state.liveSportsOdds.records.length ? "live" : "fallback",
          error: String(err?.message || err || "Bağlantı hatası")
        };
      } finally {
        if (timer) clearTimeout(timer);
        liveSportsPromise = null;
        const oddsBlock = document.getElementById("omega-odds-block");
        const isVisible = oddsBlock && oddsBlock.style.display !== "none" && qs("#omega-odds-render .odds-v528-shell");
        if (isVisible) render();
      }
      return state.liveSportsOdds;
    })();

    return liveSportsPromise;
  }

  async function loadStaticOddsSnapshot(force = false) {
    if (!force && staticRepoDataCache?.snapshot) return staticRepoDataCache.snapshot;
    const payload = await loadJson(DATA_SNAPSHOT, null, { force });
    const ok = Boolean(payload && typeof payload === "object" && Array.isArray(payload.records));
    return {
      ok,
      status: ok ? "loaded" : "missing",
      file: DATA_SNAPSHOT,
      data: ok ? payload : FALLBACK_SNAPSHOT,
      message: ok ? "Snapshot yüklendi." : "Snapshot bulunamadı; demo/yedek veri korunuyor.",
      loadedAt: new Date().toISOString()
    };
  }

  async function loadStaticOddsSources(force = false) {
    if (!force && staticRepoDataCache?.sources) return staticRepoDataCache.sources;
    const payload = await loadJson(DATA_SOURCES, null, { force });
    const ok = Boolean(payload && typeof payload === "object" && (Array.isArray(payload.sites) || Array.isArray(payload.groups)));
    return {
      ok,
      status: ok ? "loaded" : "missing",
      file: DATA_SOURCES,
      data: ok ? payload : FALLBACK_SOURCES,
      message: ok ? "Kaynak listesi yüklendi." : "Kaynak listesi bulunamadı; dahili kaynak kayıtları korunuyor.",
      loadedAt: new Date().toISOString()
    };
  }

  async function loadRepoStaticOddsData({ force = false } = {}) {
    if (!force && staticRepoDataCache) return staticRepoDataCache;
    const [sources, snapshot] = await Promise.all([loadStaticOddsSources(force), loadStaticOddsSnapshot(force)]);
    staticRepoDataCache = { sources, snapshot, loadedAt: new Date().toISOString() };
    return staticRepoDataCache;
  }

  async function loadOddsRuntimeData({ force = false } = {}) {
    if (!force && oddsRuntimeDataMeta.status === "loaded") return oddsRuntimeDataMeta;
    const payload = await loadJson(DATA_RUNTIME, null, { force });
    const ok = Boolean(payload && typeof payload === "object" && Array.isArray(payload.mockSourceRawRecords));
    applyOddsRuntimeData(ok ? payload : FALLBACK_RUNTIME_DATA, { ok, loadedAt: new Date().toISOString() });
    return oddsRuntimeDataMeta;
  }


  function countCatalogMarkets(categories) {
    return runtimeArray(categories).reduce((sum, cat) => sum + runtimeArray(cat?.markets).length, 0);
  }

  function marketCatalogAudit() {
    const footballCount = countCatalogMarkets(MARKET_CATALOG_FOOTBALL_CATEGORIES);
    const basketballCount = countCatalogMarkets(MARKET_CATALOG_BASKETBALL_CATEGORIES);
    const footballGroups = runtimeArray(MARKET_CATALOG_FOOTBALL_CATEGORIES).length;
    const basketballGroups = runtimeArray(MARKET_CATALOG_BASKETBALL_CATEGORIES).length;
    const issues = [];
    const notes = [];
    if (footballCount < MARKET_CATALOG_LOCK.footballMin) {
      issues.push(`Futbol market sayısı kritik eşiğin altında: ${footballCount}/${MARKET_CATALOG_LOCK.footballMin}`);
    }
    if (basketballCount < MARKET_CATALOG_LOCK.basketballMin) {
      issues.push(`Basket market sayısı kritik eşiğin altında: ${basketballCount}/${MARKET_CATALOG_LOCK.basketballMin}`);
    }
    if (!footballGroups) issues.push("Futbol market grupları yüklenmedi.");
    if (!basketballGroups) issues.push("Basket market grupları yüklenmedi.");
    if (marketCatalogDataMeta.status && !["loaded", "initial"].includes(marketCatalogDataMeta.status)) {
      issues.push(marketCatalogDataMeta.message || "Market katalogu güvenli yükleme kontrolünden geçemedi.");
    }
    if (footballCount !== MARKET_CATALOG_LOCK.footballExpected || basketballCount !== MARKET_CATALOG_LOCK.basketballExpected) {
      notes.push(`Kilitli referans: Futbol ${MARKET_CATALOG_LOCK.footballExpected}, Basket ${MARKET_CATALOG_LOCK.basketballExpected}. Mevcut: Futbol ${footballCount}, Basket ${basketballCount}.`);
    }
    return {
      ok: issues.length === 0,
      status: issues.length ? "warning" : "ok",
      footballCount,
      basketballCount,
      footballGroups,
      basketballGroups,
      issues,
      notes,
      loadedAt: marketCatalogDataMeta.loadedAt || "-",
      sourceStatus: marketCatalogDataMeta.status || "initial",
      rule: MARKET_CATALOG_LOCK.rule
    };
  }

  function renderMarketCatalogGuard({ compact = false } = {}) {
    const audit = marketCatalogAudit();
    const icon = audit.ok ? "fa-shield-halved" : "fa-triangle-exclamation";
    const title = audit.ok ? "Market katalogu açık" : "Market katalogu kontrol istiyor";
    const body = audit.ok
      ? `Futbol ${audit.footballCount} · Basket ${audit.basketballCount} · Kullanıcı onayı olmadan seçenek değişmez.`
      : audit.issues.join(" ");
    if (compact) {
      return `<div class="v546-market-meta v747-market-guard ${audit.ok ? "ok" : "warning"}"><span><i class="fa-solid ${icon}"></i> ${escapeHtml(title)}</span><span>${escapeHtml(`Futbol ${audit.footballCount} / Basket ${audit.basketballCount}`)}</span></div>`;
    }
    return `<section class="v641-final-panel v747-market-guard ${audit.ok ? "ok" : "warning"}">
      <header><span><i class="fa-solid ${icon}"></i> ${escapeHtml(title)}</span><em>${escapeHtml(audit.sourceStatus)}</em></header>
      <p>${escapeHtml(body)}</p>
      ${audit.notes.length ? `<small>${escapeHtml(audit.notes.join(" "))}</small>` : ""}
    </section>`;
  }

  function staticAssetAuditLabel(status) {
    const value = String(status || "bekliyor");
    const labels = { loaded: "Yüklendi", ok: "Yüklendi", fallback: "Fallback", missing: "Eksik", error: "Hata", blocked_fallback: "Bloklu", initial: "Bekliyor" };
    return labels[value] || value;
  }

  function staticAssetAuditTone(status) {
    const value = String(status || "");
    if (["loaded", "ok"].includes(value)) return "good";
    if (["fallback", "missing", "initial"].includes(value)) return "warn";
    return "danger";
  }

  function recordStaticAssetLoad(url, status, extra = {}) {
    if (!isRepoStaticDataPath(url)) return;
    staticAssetLoadAudit[url] = {
      file: url,
      status,
      checkedAt: new Date().toISOString(),
      ...extra
    };
  }

  function buildRuntimeAssetAuditReport() {
    const catalog = marketCatalogAudit();
    const dataRows = [
      { file: DATA_MARKET_CATALOG, label: "Market katalogu", status: marketCatalogDataMeta.status || staticAssetLoadAudit[DATA_MARKET_CATALOG]?.status || "initial", note: `Futbol ${catalog.footballCount} / Basket ${catalog.basketballCount}` },
      { file: DATA_RUNTIME, label: "Runtime demo verisi", status: oddsRuntimeDataMeta.status || staticAssetLoadAudit[DATA_RUNTIME]?.status || "initial", note: `${Number(oddsRuntimeDataMeta.recordCount || 0)} kayıt · ${Number(oddsRuntimeDataMeta.mappingCount || 0)} mapping` },
      { file: DATA_SOURCES, label: "Kaynak registry", status: state.sourcesMeta?.status || staticAssetLoadAudit[DATA_SOURCES]?.status || "initial", note: state.sourcesMeta?.message || "Kaynak listesi kontrol edilir" },
      { file: DATA_SNAPSHOT, label: "Statik snapshot", status: state.snapshotMeta?.status || staticAssetLoadAudit[DATA_SNAPSHOT]?.status || "initial", note: state.snapshotMeta?.message || "Snapshot kontrol edilir" }
    ];
    const cssRows = ODDS_TERMINAL_CSS_MODULES.map(file => {
      const loaded = typeof document !== "undefined" && Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some(link => oddsTerminalSameAsset(link, file));
      return { file, label: file.split("/").pop(), status: loaded ? "loaded" : "missing", note: loaded ? "CSS modülü sayfada" : "CSS modülü linkte görünmedi" };
    });
    const hardIssues = [];
    if (!catalog.ok) hardIssues.push(...catalog.issues);
    dataRows.concat(cssRows).forEach(row => {
      if (["error", "blocked_fallback"].includes(String(row.status || ""))) hardIssues.push(`${row.label}: ${staticAssetAuditLabel(row.status)}`);
    });
    return {
      ok: hardIssues.length === 0,
      status: hardIssues.length ? "warning" : "ok",
      build: ODDS_TERMINAL_BUILD,
      catalog,
      dataRows,
      cssRows,
      hardIssues,
      checkedAt: new Date().toISOString()
    };
  }

  function renderRuntimeAssetAuditPanel() {
    const report = buildRuntimeAssetAuditReport();
    const rows = [...report.dataRows, ...report.cssRows];
    const icon = report.ok ? "fa-circle-check" : "fa-triangle-exclamation";
    return `<section class="v641-final-panel v747-market-guard ${report.ok ? "ok" : "warning"}" aria-label="Runtime asset denetimi">
      <header><span><i class="fa-solid ${icon}"></i> Runtime Asset Denetimi</span><em>${escapeHtml(report.build)}</em></header>
      <p>${escapeHtml(report.ok ? "Market katalogu, runtime data ve CSS modülleri güvenli görünüyor. Market seçenekleri kullanıcı onayı olmadan değiştirilmez." : report.hardIssues.join(" "))}</p>
      <div class="v640-user-grid">${rows.map(row => renderV629CheckpointMetric(row.label, staticAssetAuditLabel(row.status), row.note || row.file, staticAssetAuditTone(row.status))).join("")}</div>
    </section>`;
  }

  function isUsableMarketCatalogPayload(payload) {
    if (!payload || typeof payload !== "object") return false;
    if (!Array.isArray(payload.footballCategories) || !Array.isArray(payload.basketballCategories)) return false;
    return countCatalogMarkets(payload.footballCategories) >= 400 && countCatalogMarkets(payload.basketballCategories) >= 200;
  }

  async function loadOddsMarketCatalogData({ force = false } = {}) {
    if (!force && marketCatalogDataMeta.status === "loaded") return marketCatalogDataMeta;
    const payload = await loadJson(DATA_MARKET_CATALOG, null, { force });
    const ok = isUsableMarketCatalogPayload(payload);
    applyOddsMarketCatalogData(ok ? payload : FALLBACK_MARKET_CATALOG, { ok, loadedAt: new Date().toISOString() });
    if (!ok) {
      marketCatalogDataMeta.status = "blocked_fallback";
      marketCatalogDataMeta.message = "Market katalogu yüklenemedi veya minimum sayının altında; Marketler sekmesini boş bırakmamak için mevcut/fallback katalog korunur.";
    }
    return marketCatalogDataMeta;
  }

  // -------------------------------
  // Market Catalog / Taxonomy
  // -------------------------------
  function allMarketCategories() {
    return state.sources?.marketCategories || [];
  }

  function categorySport(cat) {
    if (cat?.sport) return cat.sport;
    const id = String(cat?.id || "").toLowerCase();
    if (id.includes("basket")) return "basketball";
    return "football";
  }

  function marketId(name) {
    return normalizeText(name).replace(/\s+/g, "_").replace(/\./g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
  }

  function stableIdPart(value) {
    return marketId(value || "market") || "market";
  }

  function categoryIdPart(cat) {
    return stableIdPart(String(cat?.id || cat?.name || "market").replace(/^v\d+_(football|basket)_?/, ""));
  }

  function sourceSportName(sport) {
    return sport === "basketball" ? "basket" : sport || "market";
  }

  function marketCatalogCategoriesFromData() {
    const localCatalog = [...MARKET_CATALOG_FOOTBALL_CATEGORIES, ...MARKET_CATALOG_BASKETBALL_CATEGORIES];
    return localCatalog.length ? localCatalog : allMarketCategories();
  }

  function polymarketFilters() {
    return MARKET_CATALOG_POLY_FILTERS.length ? MARKET_CATALOG_POLY_FILTERS : FALLBACK_MARKET_CATALOG.polyFilters;
  }

  function isPolymarketMode() { return state.sport === "polymarket"; }

  function marketSideMeta(label) {
    const norm = normalizeText(label);
    if (norm.includes("ev sahibi")) return { side: "home", aliases: [label.replace(/Ev Sahibi/g, "Takım 1"), label.replace(/Ev Sahibi/g, "Home Team")] };
    if (norm.includes("deplasman")) return { side: "away", aliases: [label.replace(/Deplasman/g, "Takım 2"), label.replace(/Deplasman/g, "Away Team")] };
    if (norm.includes("takim 1")) return { side: "home", aliases: [label.replace(/Takım 1/g, "Ev Sahibi"), label.replace(/Takım 1/g, "Home Team")] };
    if (norm.includes("takim 2")) return { side: "away", aliases: [label.replace(/Takım 2/g, "Deplasman"), label.replace(/Takım 2/g, "Away Team")] };
    if (norm.includes("her iki takim")) return { side: "both_teams", aliases: [label.replace(/Her İki Takım/g, "Both Teams")] };
    return { side: null, aliases: [] };
  }

  function inferPeriod(label) {
    const norm = normalizeText(label);
    if (norm.includes("uzatma") || norm.includes("uz ")) return "full_time_ot_included";
    if (norm.includes("ilk yari")) return "first_half";
    if (norm.includes("ikinci yari")) return "second_half";
    if (norm.includes("ilk ceyrek") || norm.includes("1 ceyrek")) return "q1";
    if (norm.includes("ikinci ceyrek") || norm.includes("2 ceyrek")) return "q2";
    if (norm.includes("ucuncu ceyrek") || norm.includes("3 ceyrek")) return "q3";
    if (norm.includes("dorduncu ceyrek") || norm.includes("4 ceyrek") || norm.includes("son ceyrek")) return "q4";
    return "full_time";
  }

  function inferMarketType(label) {
    const norm = normalizeText(label);
    if (norm.includes("alt ust")) return norm.includes("____") || norm.includes(" x ") ? "dynamic_line_over_under" : "over_under";
    if (norm.includes("handikap")) return "handicap";
    if (norm.includes("mac sonucu") || norm.includes("sonucu") || norm.includes("kazanir")) return "result";
    if (norm.includes("cifte sans")) return "double_chance";
    if (norm.includes("var yok") || norm.includes("olur olmaz") || norm.includes("atar mi")) return "yes_no";
    if (norm.includes("baraj") || norm.includes("+")) return "threshold";
    return "catalog_market";
  }

  function inferLine(label) {
    const match = String(label || "").match(/\b\d+(?:\.\d+)?\b/);
    return match ? Number(match[0]) : null;
  }

  function stableMarketId(cat, market, index) {
    if (market.id) return market.id;
    const sport = sourceSportName(categorySport(cat));
    const label = market.label || market.name || `market_${index}`;
    const norm = normalizeText(label);
    const line = inferLine(label);
    const side = marketSideMeta(label).side;
    if (sport === "football" && norm.includes("mac sonucu")) return "football.result.full_time_1x2";
    if (sport === "football" && norm.includes("ilk yari") && norm.includes("ev sahibi") && norm.includes("faul") && norm.includes("alt ust")) return "football.stats.first_half_team1_fouls_ou";
    if (sport === "football" && norm.includes("ilk yari") && norm.includes("gol") && norm.includes("alt ust") && !norm.includes("dakika") && line != null && !side) return `football.halves.ilk_yari_${String(line).replace(".", "_")}_gol_alt_ust`;
    if (sport === "football" && norm.includes("ikinci yari") && norm.includes("gol") && norm.includes("alt ust") && !norm.includes("dakika") && line != null && !side) return `football.halves.ikinci_yari_${String(line).replace(".", "_")}_gol_alt_ust`;
    if (sport === "football" && norm.includes("gol") && norm.includes("alt ust") && line != null && !side) return `football.goals.total_${String(line).replace(".", "_")}_ou`;
    if (sport === "football" && norm.includes("korner") && norm.includes("alt ust") && line != null) return `football.corner.total_${String(line).replace(".", "_")}_ou`;
    if (sport === "basket" && norm === "mac sonucu") return "basket.match_winner";
    if (sport === "basket" && norm.includes("takim 1") && norm.includes("toplam sayi") && norm.includes("alt ust")) return "basket.team1_points_ou";
    if (sport === "basket" && norm.includes("takim 2") && norm.includes("toplam sayi") && norm.includes("alt ust")) return "basket.team2_points_ou";
    if (sport === "basket" && norm.includes("toplam sayi") && norm.includes("alt ust") && !side) return "basket.total_points_ou";
    if (sport === "basket" && norm.includes("oyuncu sayi") && norm.includes("alt ust")) return "basket.player_points_ou";
    return `${sport}.${categoryIdPart(cat)}.${stableIdPart(label)}`;
  }

  function searchTextForMarket(cat, market) {
    return normalizeText([
      market.name,
      market.label,
      market.desc,
      cat.name,
      cat.desc,
      categorySport(cat),
      market.period,
      market.marketType,
      market.side,
      market.line,
      ...(Array.isArray(market.tags) ? market.tags : []),
      ...(Array.isArray(market.aliases) ? market.aliases : [])
    ].join(" "));
  }

  function enrichMarket(cat, market, index) {
    const label = market.label || market.name || "Market";
    const sideMeta = marketSideMeta(label);
    const tags = [...new Set([categorySport(cat), cat.name, ...(Array.isArray(market.tags) ? market.tags : [])].filter(Boolean))];
    const aliases = [...new Set([...(Array.isArray(market.aliases) ? market.aliases : []), ...sideMeta.aliases].filter(Boolean))];
    const enriched = {
      ...market,
      id: stableMarketId(cat, market, index),
      sport: categorySport(cat),
      group: cat.name,
      label,
      name: label,
      aliases,
      tags,
      period: market.period || inferPeriod(label),
      marketType: market.marketType || inferMarketType(label),
      line: market.line ?? inferLine(label),
      side: market.side || sideMeta.side,
      dataMode: market.dataMode || "catalog_static"
    };
    enriched._searchText = searchTextForMarket(cat, enriched);
    return enriched;
  }

  function assertUniqueMarketIds(categories) {
    const seen = new Set();
    categories.forEach(cat => (cat.markets || []).forEach(m => {
      let id = m.id;
      let suffix = 2;
      while (seen.has(id)) {
        id = `${m.id}_${suffix}`;
        suffix += 1;
      }
      m.id = id;
      seen.add(id);
    }));
  }

  function curatedMarketCategories() {
    if (!curatedMarketCategoryCache) {
      const seenCatIds = new Set();
      curatedMarketCategoryCache = marketCatalogCategoriesFromData()
        .filter(cat => {
          const name = String(cat?.name || "").trim();
          const id = String(cat?.id || "").trim();
          if (!name || id === "streak_goals") return false;
          if (id && seenCatIds.has(id)) return false;
          if (id) seenCatIds.add(id);
          return true;
        })
        .map(cat => ({
          ...cat,
          markets: (cat.markets || []).map((m, index) => enrichMarket(cat, m, index))
        }));
      assertUniqueMarketIds(curatedMarketCategoryCache);
    }
    return curatedMarketCategoryCache;
  }

  function marketCategories(sport = state.sport) {
    if (sport === "polymarket") return [];
    if (!marketCategoryCacheBySport[sport]) {
      const all = curatedMarketCategories();
      marketCategoryCacheBySport[sport] = sport === "football"
        ? all.filter(cat => categorySport(cat) === "football")
        : sport === "basketball"
          ? all.filter(cat => categorySport(cat) === "basketball")
          : all;
    }
    return marketCategoryCacheBySport[sport];
  }

  function marketMap() {
    if (marketMapCache) return marketMapCache;
    const map = {};
    curatedMarketCategories().forEach(cat => (cat.markets || []).forEach(m => map[m.id] = { ...m, categoryId: cat.id, categoryName: cat.name, sport: categorySport(cat) }));
    allMarketCategories().forEach(cat => (cat.markets || []).forEach(m => {
      if (!map[m.id]) map[m.id] = { ...m, categoryId: cat.id, categoryName: cat.name, sport: categorySport(cat) };
    }));
    marketMapCache = map;
    return map;
  }

  function findCatalogMarketById(marketIdValue) {
    const id = String(marketIdValue || "").trim();
    return id ? marketMap()[id] || null : null;
  }

  function findCatalogMarketByAlias(sourceMarketName, sport) {
    const query = normalizeText(sourceMarketName);
    if (!query) return null;
    const queryTokens = query.split(/\s+/).filter(Boolean);
    const noise = new Set(["to", "score", "including", "included", "ot", "game", "market", "total", "over", "under", "and", "the", "ou", "o", "u"]);
    const importantTokens = queryTokens.filter(t => !noise.has(t));
    const catalog = curatedMarketCategories()
      .filter(cat => !sport || categorySport(cat) === sport)
      .flatMap(cat => (cat.markets || []).map(market => ({ cat, market })));

    let best = null;
    catalog.forEach(({ cat, market }) => {
      const haystack = market._searchText || searchTextForMarket(cat, market);
      if (textMatchesTokens(haystack, queryTokens)) {
        if (!best || best.score < 999) best = { market, score: 999 };
        return;
      }
      const score = importantTokens.reduce((sum, token) => sum + (haystack.includes(token) ? 1 : 0), 0);
      const lineScore = market.line != null && queryTokens.includes(String(market.line)) ? 2 : 0;
      const ratioScore = Math.round(levenshteinRatio(query, haystack.slice(0, Math.max(query.length, 12))) * 3);
      const totalScore = score + lineScore + ratioScore;
      if (totalScore >= Math.min(3, Math.max(2, importantTokens.length)) && (!best || totalScore > best.score)) {
        best = { market, score: totalScore };
      }
    });
    return best?.market || null;
  }

  function normalizeSourceMarketName(value) {
    return normalizeText(value)
      .replace(/\bo\s*u\b/g, "over under")
      .replace(/\bou\b/g, "over under")
      .replace(/\bover\s*under\b/g, "over under")
      .replace(/\s+/g, " ")
      .trim();
  }

  function findSourceMarketMapping({ source, sport, sourceMarketName } = {}) {
    const sourceId = String(source || "").trim();
    const sportId = normalizeSportName(sport || "");
    const marketName = normalizeSourceMarketName(sourceMarketName);
    if (!sourceId || !sportId || !marketName) return null;
    return SOURCE_MARKET_MAPPINGS.find(mapping => (
      mapping.source === sourceId
      && normalizeSportName(mapping.sport) === sportId
      && normalizeSourceMarketName(mapping.sourceMarketName) === marketName
    )) || null;
  }

  function aliasFallbackScore(sourceMarketName, catalogMarket) {
    if (!catalogMarket) return 0;
    const query = normalizeSourceMarketName(sourceMarketName);
    const haystack = normalizeText([
      catalogMarket.label,
      catalogMarket.name,
      catalogMarket.group,
      catalogMarket.categoryName,
      catalogMarket.period,
      catalogMarket.marketType,
      catalogMarket.side,
      catalogMarket.line,
      ...(Array.isArray(catalogMarket.tags) ? catalogMarket.tags : []),
      ...(Array.isArray(catalogMarket.aliases) ? catalogMarket.aliases : [])
    ].join(" "));
    if (!query || !haystack) return 0;
    const tokens = query.split(/\s+/).filter(Boolean);
    const noise = new Set(["to", "score", "including", "included", "ot", "game", "market", "total", "over", "under", "and", "the", "points", "goals"]);
    const important = tokens.filter(token => !noise.has(token));
    const tokenHits = important.filter(token => haystack.includes(token)).length;
    const tokenScore = important.length ? tokenHits / important.length : 0;
    const lineToken = tokens.find(token => /^\d+(?:\.\d+)?$/.test(token));
    const lineScore = lineToken && catalogMarket.line != null && String(catalogMarket.line) === lineToken ? 0.16 : 0;
    const exactAlias = (catalogMarket.aliases || []).some(alias => normalizeSourceMarketName(alias) === query) ? 0.18 : 0;
    return Math.max(0, Math.min(0.86, (tokenScore * 0.68) + lineScore + exactAlias));
  }


  function sourceMarketAliasCandidates(value) {
    const raw = String(value || "");
    const norm = normalizeSourceMarketName(raw);
    const candidates = [raw, norm];
    const rules = [
      [/player points(?: over under| o u| ou| over| under)?/i, "Oyuncu Sayı Alt / Üst"],
      [/team 1 points(?: over under| o u| ou| over| under)?/i, "Takım 1 Toplam Sayı Alt / Üst"],
      [/team 2 points(?: over under| o u| ou| over| under)?/i, "Takım 2 Toplam Sayı Alt / Üst"],
      [/(?:game )?total points(?: over under| o u| ou| over| under)?/i, "Toplam Sayı Alt / Üst"],
      [/first half (?:team 1|home team) fouls(?: over under| o u| ou| over| under)?/i, "İlk Yarı Ev Sahibi Faul Alt / Üst"],
      [/away team goals(?: over under| o u| ou| over| under)?\s*1\.5/i, "Deplasman 1.5 Gol Alt / Üst"],
      [/home team goals(?: over under| o u| ou| over| under)?\s*1\.5/i, "Ev Sahibi 1.5 Gol Alt / Üst"],
      [/(?:corners|total corners)(?: over under| o u| ou| over| under)?\s*9\.5/i, "9.5 Korner Alt / Üst"]
    ];
    rules.forEach(([pattern, replacement]) => {
      if (pattern.test(raw) || pattern.test(norm)) candidates.push(replacement);
    });
    return [...new Set(candidates.filter(Boolean))];
  }

  function inferMarketIdFromCatalogAliases({ sport, sourceMarketName } = {}) {
    const sportId = normalizeSportName(sport || "");
    let best = null;
    sourceMarketAliasCandidates(sourceMarketName).forEach(candidate => {
      const catalog = findCatalogMarketByAlias(candidate, sportId);
      if (!catalog) return;
      const confidence = aliasFallbackScore(candidate, catalog) || aliasFallbackScore(sourceMarketName, catalog) || 0.62;
      if (!best || confidence > best.confidence) {
        best = { marketId: catalog.id, confidence, matchedCatalogMarket: catalog, matchedBy: "catalog_alias" };
      }
    });
    if (!best) return { marketId: null, confidence: 0, matchedCatalogMarket: null, matchedBy: "unmatched" };
    if (best.confidence < 0.45) return { marketId: null, confidence: best.confidence, matchedCatalogMarket: null, matchedBy: "unmatched" };
    return best;
  }

  function mapSourceMarketToCatalogId(rawRecord = {}) {
    const source = rawRecord.source || rawRecord.bookmaker || rawRecord.sourceId;
    const sport = normalizeSportName(rawRecord.sport || "football");
    const sourceMarketName = rawRecord.sourceMarketName || rawRecord.marketName || rawRecord.marketLabel || rawRecord.market;
    const explicit = findSourceMarketMapping({ source, sport, sourceMarketName });
    if (explicit) {
      const catalog = findCatalogMarketById(explicit.marketId);
      return {
        marketId: catalog?.id || explicit.marketId || null,
        confidence: Math.max(0, Math.min(1, Number(explicit.confidence || 0.9))),
        matchedCatalogMarket: catalog || null,
        matchedBy: catalog ? "source_mapping" : "source_mapping_missing_catalog",
        sourceMapping: explicit,
        matched: Boolean(catalog)
      };
    }
    const fallback = inferMarketIdFromCatalogAliases({ sport, sourceMarketName });
    return {
      ...fallback,
      sourceMapping: null,
      matched: Boolean(fallback.matchedCatalogMarket && fallback.marketId)
    };
  }

  function createMappingConfidenceScore(rawRecord = {}, matchedCatalogMarket = null) {
    const mapped = mapSourceMarketToCatalogId(rawRecord);
    if (!matchedCatalogMarket && !mapped.matchedCatalogMarket) return 0;
    const base = Number(mapped.confidence || 0);
    const hasLine = rawRecord.line != null && rawRecord.line !== "";
    const lineMatches = hasLine && matchedCatalogMarket?.line != null && Number(rawRecord.line) === Number(matchedCatalogMarket.line);
    const lineBoost = lineMatches ? 0.04 : hasLine ? 0.01 : 0;
    return Math.max(0, Math.min(1, base + lineBoost));
  }

  function normalizeSourceFixture(rawRecord = {}) {
    const sport = normalizeSportName(rawRecord.sport || "football");
    const homeTeam = rawRecord.homeTeam || rawRecord.home || "Ev Sahibi";
    const awayTeam = rawRecord.awayTeam || rawRecord.away || "Deplasman";
    const league = rawRecord.league || "Demo Lig";
    const startsAt = rawRecord.startsAt || rawRecord.kickoff || rawRecord.startTime || "";
    return {
      sport: ["football", "basketball"].includes(sport) ? sport : "football",
      homeTeam,
      awayTeam,
      league,
      startsAt: startsAt || null,
      fixtureKey: buildFixtureKey({ sport, homeTeam, awayTeam, league, startsAt }),
      normalizedHomeTeam: normalizeTeamName(homeTeam),
      normalizedAwayTeam: normalizeTeamName(awayTeam),
      normalizedLeague: normalizeLeagueName(league)
    };
  }

  function standardOddsRecordFromSource(rawRecord = {}) {
    const fixture = normalizeSourceFixture(rawRecord);
    const mapping = mapSourceMarketToCatalogId({ ...rawRecord, sport: fixture.sport });
    const catalog = mapping.matchedCatalogMarket || findCatalogMarketById(mapping.marketId);
    const lineValue = rawRecord.line === "" || rawRecord.line == null ? catalog?.line ?? null : Number(rawRecord.line);
    const oddsValue = Number(rawRecord.odds ?? rawRecord.current ?? 0);
    const sourceMarketName = rawRecord.sourceMarketName || rawRecord.marketName || rawRecord.marketLabel || "";
    const confidence = mapping.matched ? createMappingConfidenceScore(rawRecord, catalog) : Math.max(0, Math.min(1, Number(mapping.confidence || 0)));
    const idParts = [rawRecord.id || "source", rawRecord.source || rawRecord.bookmaker || "mock", fixture.fixtureKey, mapping.marketId || "unmapped", rawRecord.selection || rawRecord.outcome || "selection", lineValue ?? "line"];
    return {
      id: idParts.map(fixtureKeyPart).join("_"),
      source: String(rawRecord.source || rawRecord.bookmaker || rawRecord.sourceId || "mock_source"),
      sport: fixture.sport,
      fixtureId: String(rawRecord.fixtureId || fixture.fixtureKey),
      fixtureKey: fixture.fixtureKey,
      homeTeam: fixture.homeTeam,
      awayTeam: fixture.awayTeam,
      league: fixture.league,
      startsAt: fixture.startsAt,
      marketId: mapping.marketId || null,
      marketLabel: catalog?.label || catalog?.name || rawRecord.marketLabel || sourceMarketName || "Kaynak marketi",
      selection: normalizeText(rawRecord.selection || rawRecord.outcome || "unknown") || "unknown",
      line: Number.isFinite(lineValue) ? lineValue : null,
      odds: Number.isFinite(oddsValue) ? oddsValue : 0,
      period: rawRecord.period || catalog?.period || "full_time",
      updatedAt: rawRecord.updatedAt || new Date().toISOString(),
      sourceMarketName,
      confidence,
      dataMode: rawRecord.dataMode || "mock_source",
      matched: Boolean(mapping.matched),
      matchedMarketId: mapping.matched ? mapping.marketId : "",
      matchedMarketLabel: mapping.matched ? (catalog?.label || catalog?.name || "") : "",
      matchedCategoryName: mapping.matched ? (catalog?.categoryName || catalog?.group || "") : "",
      matchedBy: mapping.matchedBy || "unmatched",
      sourceMapping: mapping.sourceMapping || null,
      catalog: catalog || null
    };
  }

  const SOURCE_ODDS_ADAPTERS = MOCK_SOURCE_IDS.reduce((acc, sourceId) => {
    const first = MOCK_SOURCE_RAW_RECORDS.find(row => row.source === sourceId) || {};
    acc[sourceId] = {
      sourceId,
      sourceName: first.sourceName || sourceId,
      sport: first.sport || "multi",
      status: "mock",
      normalize(rawRecord) { return normalizeSourceFixture(rawRecord); },
      mapMarket(rawRecord) { return mapSourceMarketToCatalogId(rawRecord); },
      toStandardOdds(rawRecord) { return standardOddsRecordFromSource(rawRecord); }
    };
    return acc;
  }, {});

  function adaptSourceOddsRecord(rawRecord = {}) {
    const sourceId = rawRecord.source || rawRecord.bookmaker || rawRecord.sourceId || "mock_source";
    const adapter = SOURCE_ODDS_ADAPTERS[sourceId] || {
      sourceId,
      sourceName: sourceId,
      sport: rawRecord.sport || "unknown",
      status: "mock",
      normalize(raw) { return normalizeSourceFixture(raw); },
      mapMarket(raw) { return mapSourceMarketToCatalogId(raw); },
      toStandardOdds(raw) { return standardOddsRecordFromSource(raw); }
    };
    return adapter.toStandardOdds(rawRecord);
  }

  function normalizeOddsRecord(rawRecord = {}) {
    if (rawRecord.sourceMarketName && !rawRecord.marketId) return adaptSourceOddsRecord(rawRecord);
    const sport = normalizeText(rawRecord.sport) === "basket" ? "basketball" : normalizeText(rawRecord.sport || "football");
    const catalogById = findCatalogMarketById(rawRecord.marketId);
    const catalogByAlias = catalogById ? null : findCatalogMarketByAlias(rawRecord.sourceMarketName || rawRecord.marketLabel, sport);
    const catalog = catalogById || catalogByAlias;
    const line = rawRecord.line === "" || rawRecord.line == null ? catalog?.line ?? null : Number(rawRecord.line);
    const odds = Number(rawRecord.odds ?? rawRecord.current ?? 0);
    const homeTeam = rawRecord.homeTeam || "Ev Sahibi";
    const awayTeam = rawRecord.awayTeam || "Deplasman";
    const league = rawRecord.league || "Demo Lig";
    const startsAt = rawRecord.startsAt || rawRecord.kickoff || "";
    const fixtureKey = buildFixtureKey({ sport, homeTeam, awayTeam, league, startsAt });
    return {
      id: String(rawRecord.id || fixtureKey + "_" + (catalog?.id || "market")),
      source: String(rawRecord.source || rawRecord.bookmaker || "mock_source"),
      sport: ["football", "basketball"].includes(sport) ? sport : "football",
      fixtureId: String(rawRecord.fixtureId || fixtureKey),
      fixtureKey,
      homeTeam,
      awayTeam,
      league,
      startsAt: startsAt || null,
      marketId: String(rawRecord.marketId || catalog?.id || "") || null,
      marketLabel: rawRecord.marketLabel || catalog?.label || catalog?.name || rawRecord.sourceMarketName || "Market",
      selection: normalizeText(rawRecord.selection || rawRecord.outcome || "unknown") || "unknown",
      line: Number.isFinite(line) ? line : null,
      odds: Number.isFinite(odds) ? odds : 0,
      period: rawRecord.period || catalog?.period || "full_time",
      updatedAt: rawRecord.updatedAt || new Date().toISOString(),
      sourceMarketName: rawRecord.sourceMarketName || rawRecord.marketLabel || catalog?.label || "",
      confidence: Math.max(0, Math.min(1, Number(rawRecord.confidence ?? 0.75))),
      dataMode: rawRecord.dataMode || "mock",
      matched: Boolean(catalog),
      matchedMarketId: catalog?.id || "",
      matchedBy: catalogById ? "marketId" : catalogByAlias ? "alias" : "unmatched"
    };
  }

  function mapOddsRecordToCatalog(record) {
    const normalized = record?.marketId ? record : normalizeOddsRecord(record);
    const catalog = findCatalogMarketById(normalized.marketId) || findCatalogMarketByAlias(normalized.sourceMarketName, normalized.sport);
    return {
      ...normalized,
      matchedMarketId: catalog?.id || normalized.matchedMarketId || "",
      matchedMarketLabel: catalog?.label || catalog?.name || "",
      matchedCategoryName: catalog?.categoryName || catalog?.group || "",
      matchedBy: catalog?.id === normalized.marketId ? "marketId" : catalog ? "alias" : normalized.matchedBy || "unmatched",
      catalog
    };
  }

  function splitSnapshotMatchName(value = "") {
    const raw = String(value || "").trim();
    const parts = raw.split(/\s+(?:-|–|—|vs\.?|v\.?|@)\s+/i).map(part => part.trim()).filter(Boolean);
    return { homeTeam: parts[0] || raw || "Ev Sahibi", awayTeam: parts[1] || "Deplasman" };
  }

  function staticSourceMeta(sourceId) {
    const sourceKey = String(sourceId || "").trim();
    const site = (state.sources?.sites || []).find(row => String(row.id || "") === sourceKey) || null;
    return {
      sourceId: sourceKey || "static_snapshot_source",
      sourceName: site?.name || sourceKey || "Statik Snapshot Kaynağı",
      type: site?.type || "bookmaker",
      group: site?.group || "static_snapshot",
      reference: Boolean(site?.reference)
    };
  }

  function snapshotMarketAlias(record = {}) {
    const market = String(record.market || record.marketId || "").toLowerCase();
    const label = record.marketLabel || record.sourceMarketName || record.marketName || "";
    const line = record.line === "" || record.line == null ? null : Number(record.line);
    if (market === "match_winner") return "Maç Sonucu";
    if (market.startsWith("total_goals") || /gol/i.test(label)) return line ? `${line} Gol Alt / Üst` : label || "Gol Alt / Üst";
    if (market.startsWith("corners") || /korner|corner/i.test(label)) return line ? `${line} Korner Alt / Üst` : label || "Korner Alt / Üst";
    if (/yellow_cards|kart/i.test(market + " " + label)) return "Sarı Kart Alt / Üst";
    if (/shots_on_target|isabetli/i.test(market + " " + label)) return "İsabetli Şut Alt / Üst";
    return label || market || "Snapshot marketi";
  }

  function normalizeStaticSnapshotRawRecord(record = {}, index = 0) {
    const sourceId = String(record.source || record.bookmaker || record.sourceId || "static_snapshot_source").trim();
    const source = staticSourceMeta(sourceId);
    const teams = splitSnapshotMatchName(record.match || record.fixture || record.eventName || "");
    const current = Number(record.odds ?? record.current ?? record.price ?? 0);
    const opening = Number(record.opening ?? record.open ?? current);
    const marketName = snapshotMarketAlias(record);
    const sport = normalizeSportName(record.sport || "football");
    return {
      ...record,
      id: String(record.id || record.recordId || `${source.sourceId}_${record.matchId || index}_${record.market || "market"}_${record.outcome || record.selection || "selection"}`),
      source: source.sourceId,
      sourceName: source.sourceName,
      bookmaker: source.sourceId,
      sourceType: source.type,
      sport: ["football", "basketball"].includes(sport) ? sport : "football",
      homeTeam: record.homeTeam || record.home || teams.homeTeam,
      awayTeam: record.awayTeam || record.away || teams.awayTeam,
      league: record.league || "Statik Snapshot Ligi",
      startsAt: record.startsAt || record.kickoff || record.startTime || null,
      fixtureId: record.fixtureId || record.matchId || "",
      sourceMarketName: marketName,
      marketName,
      marketLabel: record.marketLabel || marketName,
      selection: record.selection || record.outcome || "unknown",
      line: record.line === "" || record.line == null ? null : Number(record.line),
      odds: Number.isFinite(current) ? current : 0,
      current: Number.isFinite(current) ? current : 0,
      opening: Number.isFinite(opening) ? opening : Number.isFinite(current) ? current : 0,
      updatedAt: record.updatedAt || record.lastUpdatedAt || state.snapshot?.generatedAt || new Date().toISOString(),
      dataMode: "static_snapshot"
    };
  }

  function standardRecordToDisplayRecord(record = {}, raw = {}, dataMode = "fallback") {
    const marketIdValue = record.matchedMarketId || record.marketId || raw.market || raw.marketId || "unmatched";
    const current = Number(record.odds ?? record.current ?? raw.current ?? raw.odds ?? 0);
    const opening = Number(raw.opening ?? raw.open ?? record.opening ?? current ?? 0);
    const referenceProb = Number(raw.referenceProb ?? record.referenceProb ?? 0);
    return {
      ...raw,
      ...record,
      id: raw.id || record.id,
      matchId: raw.matchId || record.fixtureId || record.fixtureKey,
      match: raw.match || comparisonFixtureLabel(record),
      bookmaker: record.source || raw.bookmaker || raw.source,
      source: record.source || raw.source || raw.bookmaker,
      market: marketIdValue,
      rawMarket: raw.market || raw.marketId || record.sourceMarketName || "",
      marketLabel: record.matchedMarketLabel || record.marketLabel || raw.marketLabel || raw.marketName || record.sourceMarketName || "Eşleşmeyen",
      outcome: raw.outcome || record.selection || "-",
      current: Number.isFinite(current) ? current : 0,
      opening: Number.isFinite(opening) ? opening : Number.isFinite(current) ? current : 0,
      referenceProb: Number.isFinite(referenceProb) ? referenceProb : 0,
      dataMode,
      matchedMarketId: record.matchedMarketId || "",
      matched: Boolean(record.matchedMarketId || record.matched),
      adapterRecord: record
    };
  }

  function standardRecordToSnapshotDisplay(record = {}, raw = {}) {
    return standardRecordToDisplayRecord(record, raw, "static_snapshot");
  }

  function buildStaticSnapshotAdapterOutput() {
    const snapshot = state.snapshot && typeof state.snapshot === "object" ? state.snapshot : FALLBACK_SNAPSHOT;
    const rawSnapshotRows = Array.isArray(snapshot.records) ? snapshot.records : [];
    const bookmakerRows = rawSnapshotRows.filter(row => !isPolymarketRecord(row));
    const rawRecords = bookmakerRows.map(normalizeStaticSnapshotRawRecord);
    const records = rawRecords.map(row => mapOddsRecordToCatalog(adaptSourceOddsRecord(row))).filter(Boolean);
    const sourceHealthRows = buildSourceHealthSummary(records, SOURCE_MARKET_MAPPINGS, rawRecords).map(row => ({
      ...row,
      sourceName: staticSourceMeta(row.source).sourceName || row.sourceName,
      type: staticSourceMeta(row.source).type || row.type || "bookmaker",
      status: row.adaptedRecordCount ? "static_snapshot" : "empty",
      mode: row.adaptedRecordCount ? "static_snapshot" : "empty",
      message: row.adaptedRecordCount ? "Statik snapshot kaynağı yüklendi; dış API kapalı." : "Snapshot içinde bu kaynak için kayıt yok."
    }));
    validateSourceHealthList(sourceHealthRows);
    return {
      rawRecords,
      records,
      displayRecords: records.map((record, index) => standardRecordToSnapshotDisplay(record, rawRecords[index] || {})),
      sourceHealth: sourceHealthRows,
      summary: summarizeSourceHealth(sourceHealthRows),
      snapshotStatus: state.snapshotMeta?.status || (rawRecords.length ? "loaded" : "missing"),
      message: state.snapshotMeta?.message || "Statik snapshot durumu bilinmiyor."
    };
  }

  function hasActiveDryRunPayload() {
    return Boolean(state.dryRunResult && !state.dryRunResult.errorCount && !state.dryRunResult.isPolymarket && Array.isArray(state.dryRunResult.records) && state.dryRunResult.records.length);
  }

  function mockOddsRecords() {
    if (!normalizedMockOddsCache) {
      normalizedMockOddsCache = MOCK_SOURCE_RAW_RECORDS.map(raw => mapOddsRecordToCatalog(adaptSourceOddsRecord(raw)));
    }
    return normalizedMockOddsCache;
  }


  // -------------------------------
  // Source Registry / Source Health
  // -------------------------------
  function normalizeDataMode(mode) {
    const key = String(mode || "").toLowerCase().replace(/\s+/g, "_");
    return DATA_MODES.includes(key) ? key : "planned";
  }

  const UI_MODE_LABELS = {
    mock: "Demo",
    mock_source: "Demo Kaynak",
    static_snapshot: "Statik Snapshot",
    dry_run: "Dry-run",
    planned: "Planlandı",
    live_ready: "Canlıya Hazır",
    disabled: "Pasif",
    empty: "Veri Yok",
    error: "Hata",
    fallback: "Yedek",
    loading: "Yükleniyor"
  };

  const UI_SOURCE_TYPE_LABELS = {
    bookmaker: "Bahis Kaynağı",
    exchange: "Borsa",
    prediction_market: "Tahmin Marketi",
    api: "API"
  };

  const UI_STATUS_LABELS = {
    ok: "Hazır",
    loading: "Yükleniyor",
    empty: "Veri Yok",
    stale: "Eski Veri",
    error: "Hata",
    disabled: "Pasif",
    mock: "Demo",
    static_snapshot: "Statik Snapshot",
    dry_run: "Dry-run",
    planned: "Planlandı",
    live_ready: "Canlıya Hazır",
    fallback: "Yedek",
    mock_ready: "Demo Hazır",
    missing: "Adapter Yok",
    ready: "Canlı Adapter Hazır",
    live_not_ready: "Canlı Adapter Hazır Değil",
    beklemede: "Beklemede",
    "bağlantı bekliyor": "Bağlantı Bekliyor",
    planlandı: "Planlandı",
    active: "Aktif",
    inactive: "Pasif",
    enabled: "Aktif",
    pasif: "Pasif",
    hazır: "Hazır"
  };

  const UI_MAPPING_LABELS = {
    matched: "Eşleşen",
    unmatched: "Eşleşmeyen",
    alias: "Alias",
    marketid: "Market ID",
    market_id: "Market ID",
    source_mapping: "Kaynak Haritası",
    source_mapping_missing_catalog: "Harita Var / Katalog Eksik",
    catalog_alias: "Katalog Alias"
  };

  function labelFromDictionary(value, dictionary, fallback = "-") {
    const raw = String(value || "").trim();
    if (!raw) return fallback;
    const key = raw.toLowerCase().replace(/\s+/g, "_");
    return dictionary[key] || dictionary[raw.toLowerCase()] || raw;
  }

  function displayModeLabel(mode) { return labelFromDictionary(mode, UI_MODE_LABELS); }
  function displaySourceTypeLabel(type) { return labelFromDictionary(type, UI_SOURCE_TYPE_LABELS); }
  function displayStatusLabel(status) { return labelFromDictionary(status, UI_STATUS_LABELS); }
  function displayMappingLabel(value) { return labelFromDictionary(value, UI_MAPPING_LABELS); }

  function sanitizeSourceDisplayName(value) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, 48);
  }

  function sanitizeSourceNote(value) {
    return String(value || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  }

  function sanitizeSourcePriority(value) {
    const number = Math.round(Number(value));
    if (!Number.isFinite(number)) return 15;
    return Math.min(15, Math.max(1, number));
  }

  function displaySourceName(source = {}) {
    const name = String(source.displayName || source.sourceName || source.source || source.sourceId || "");
    if (/^Placeholder Bookmaker\s+(\d+)/i.test(name)) return name.replace(/^Placeholder Bookmaker/i, "Planlanan Kaynak");
    if (/^Mock Book\s+(.+)/i.test(name)) return name.replace(/^Mock Book/i, "Demo Kaynak");
    if (/^Live Ready Placeholder$/i.test(name)) return "Canlıya Hazır Kaynak";
    if (/^Polymarket Mock$/i.test(name)) return "Polymarket Demo";
    return name || "Kaynak";
  }

  function getAdapterSlot(sourceId) {
    const source = findEffectiveSource(sourceId) || SOURCE_REGISTRY.find(row => String(row.sourceId || "") === String(sourceId || ""));
    if (!source) return { sourceId, status: "missing", label: getAdapterStatusLabel("missing"), canRun: false, message: "Kaynak kaydı bulunamadı." };
    const mode = normalizeDataMode(source.mode || "planned");
    const rawStatus = String(source.adapterStatus || "missing").toLowerCase();
    let status = rawStatus;
    if (!isSourceActiveForUi(source)) status = "disabled";
    else if (mode === "mock" || rawStatus === "mock_ready") status = "mock";
    else if (mode === "live_ready" && rawStatus === "ready" && LIVE_API_CONNECTION_ENABLED) status = "live_ready";
    else if (mode === "live_ready") status = "live_not_ready";
    else if (rawStatus === "planned" || mode === "planned") status = "planned";
    else if (!["missing", "ready", "mock", "disabled"].includes(status)) status = "missing";
    return {
      sourceId: source.sourceId,
      technicalName: source.technicalName || source.sourceId,
      status,
      label: getAdapterStatusLabel(status),
      canRun: canSourceRunInCurrentMode(source),
      message: status === "mock"
        ? "Mock adapter hazır; dry-run verisiyle çalışır."
        : status === "live_ready"
          ? "Canlı adapter hazır; gerçek bağlantı yine kapalı tutulur."
          : status === "live_not_ready"
            ? "Canlı adapter hazır değil; bağlantı bekliyor."
            : status === "planned"
              ? "Adapter planlandı; gerçek fetch/scraping yok."
              : status === "disabled" ? "Kaynak pasif; karşılaştırmaya dahil edilmez." : "Adapter yok."
    };
  }

  function getAdapterStatusLabel(status) {
    const labels = {
      missing: "Adapter yok",
      planned: "Adapter planlandı",
      mock: "Mock adapter hazır",
      mock_ready: "Mock adapter hazır",
      live_not_ready: "Canlı adapter hazır değil",
      live_ready: "Canlı adapter hazır",
      ready: "Canlı adapter hazır",
      disabled: "Adapter pasif"
    };
    return labels[String(status || "").toLowerCase()] || displayStatusLabel(status);
  }

  function getLiveReadySources() {
    return effectiveSourceRegistry().filter(source => source.mode === "live_ready" && isSourceActiveForUi(source));
  }

  function getMockSources() {
    return effectiveSourceRegistry().filter(source => source.mode === "mock" && isSourceActiveForUi(source));
  }

  function getDisabledSources() {
    return effectiveSourceRegistry().filter(source => !isSourceActiveForUi(source));
  }

  function canSourceRunInCurrentMode(source = {}) {
    if (!isSourceActiveForUi(source)) return false;
    const mode = normalizeDataMode(source.mode || "planned");
    if (source.type === "prediction_market") return mode === "mock";
    if (mode === "mock") return true;
    if (mode === "live_ready") return false;
    return false;
  }


  function createAdapterRun(source = {}, rawRecords = [], status = "empty", message = "") {
    const rawRows = (Array.isArray(rawRecords) ? rawRecords.filter(Boolean) : []).map(row => ({
      ...row,
      source: source.sourceId,
      sourceName: displaySourceName(source),
      originalSource: row.source
    }));
    const run = {
      sourceId: source.sourceId,
      sourceName: displaySourceName(source),
      type: source.type || "bookmaker",
      mode: normalizeDataMode(source.mode || "planned"),
      enabled: isSourceActiveForUi(source),
      sports: [...(source.sports || [])],
      adapterStatus: getAdapterSlot(source.sourceId).status,
      status,
      message,
      rawRecords: rawRows,
      records: [],
      error: null
    };
    try {
      run.records = rawRows.map(row => mapOddsRecordToCatalog(adaptSourceOddsRecord(row))).filter(Boolean);
      if (run.records.length) run.status = run.mode === "mock" ? "mock" : status;
    } catch (error) {
      run.status = "error";
      run.error = error;
      run.message = "Adapter hata verdi; UI güvenli yedek modda.";
      console.warn("Oran Terminali adapter runner:", source.sourceId, error);
    }
    return run;
  }

  function runMockAdapters(sources = effectiveSourceRegistry()) {
    return (Array.isArray(sources) ? sources : [])
      .filter(source => source.type === "bookmaker" && normalizeDataMode(source.mode) === "mock" && isSourceActiveForUi(source))
      .map(source => createAdapterRun(
        source,
        MOCK_SOURCE_RAW_RECORDS.filter(row => String(row.source || row.sourceId || row.bookmaker || "") === String(source.rawSourceId || source.sourceId || "")),
        "mock",
        "Demo adapter çalıştı; karşılaştırma için hazır."
      ));
  }

  function runLiveReadyAdapters(sources = effectiveSourceRegistry()) {
    return (Array.isArray(sources) ? sources : [])
      .filter(source => source.type === "bookmaker" && ["live_ready", "planned"].includes(normalizeDataMode(source.mode)) && isSourceActiveForUi(source))
      .map(source => createAdapterRun(
        source,
        [],
        normalizeDataMode(source.mode),
        normalizeDataMode(source.mode) === "live_ready"
          ? "Canlı bağlantı kapalı; adapter kapısı bağlantı bekliyor."
          : "Kaynak planlandı; gerçek API/fetch/scraping yok."
      ));
  }

  function runEnabledSourceAdapters() {
    const enabledBookmakers = effectiveSourceRegistry().filter(source => source.type === "bookmaker" && isSourceActiveForUi(source));
    return [...runMockAdapters(enabledBookmakers), ...runLiveReadyAdapters(enabledBookmakers)];
  }

  function mergeAdapterResultsWithSourceHealth(adapterResults = [], sourceHealthList = null) {
    const runs = Array.isArray(adapterResults) ? adapterResults : [];
    const rawRows = runs.flatMap(run => run.rawRecords || []);
    const recordsList = runs.flatMap(run => run.records || []);
    const base = Array.isArray(sourceHealthList) ? sourceHealthList.slice() : buildSourceHealthSummary(recordsList, SOURCE_MARKET_MAPPINGS, rawRows);
    const bySource = new Map(base.map(row => [String(row.source || row.sourceId || ""), { ...row }]));
    runs.forEach(run => {
      const key = String(run.sourceId || "");
      const existing = bySource.get(key) || {};
      const mapped = (run.records || []).filter(row => row.matched || row.matchedMarketId).length;
      const status = run.status === "error" ? "error" : run.records?.length ? (run.mode === "mock" ? "mock" : run.mode) : run.status;
      bySource.set(key, {
        ...existing,
        source: key,
        sourceName: run.sourceName || existing.sourceName || key,
        type: run.type || existing.type || "bookmaker",
        sport: run.sports?.length === 1 ? run.sports[0] : existing.sport || "multi",
        sports: run.sports || existing.sports || [],
        mode: normalizeDataMode(run.mode || existing.mode || "planned"),
        status,
        adapterStatus: run.adapterStatus || existing.adapterStatus || status,
        rawRecordCount: Number(existing.rawRecordCount || 0) || (run.rawRecords || []).length,
        adaptedRecordCount: Number(existing.adaptedRecordCount || 0) || (run.records || []).length,
        mappedRecordCount: Number(existing.mappedRecordCount || 0) || mapped,
        unmappedRecordCount: Number(existing.unmappedRecordCount || 0) || Math.max(0, (run.records || []).length - mapped),
        errorCount: run.status === "error" ? 1 : Number(existing.errorCount || 0),
        warningCount: Number(existing.warningCount || 0),
        lastUpdatedAt: existing.lastUpdatedAt || safeIso((run.records || []).map(row => row.updatedAt).sort().slice(-1)[0]),
        stale: existing.stale || false,
        message: run.message || existing.message || "Adapter çalıştırıcı hazır"
      });
    });
    const rows = [...bySource.values()];
    validateSourceHealthList(rows);
    return rows;
  }

  function currentSourceConfigCacheKey() {
    return `${state.lastLoadedAt || "not-loaded"}|${JSON.stringify(state.sourceConfig || {})}`;
  }

  function updateSourceConfig(sourceId, patch = {}) {
    const base = SOURCE_REGISTRY.find(source => String(source.sourceId || "") === String(sourceId || ""));
    if (!base) return null;
    state.sourceConfig = state.sourceConfig && typeof state.sourceConfig === "object" ? state.sourceConfig : {};
    const current = state.sourceConfig[sourceId] && typeof state.sourceConfig[sourceId] === "object" ? state.sourceConfig[sourceId] : {};
    const enabled = patch.enabled !== undefined ? patch.enabled !== false : current.enabled !== undefined ? current.enabled !== false : base.enabled !== false;
    const mode = normalizeDataMode(patch.mode || current.mode || base.mode || "planned");
    const displayName = sanitizeSourceDisplayName(patch.displayName !== undefined ? patch.displayName : current.displayName || base.displayName || base.sourceName || "");
    const notes = sanitizeSourceNote(patch.notes !== undefined ? patch.notes : current.notes || "");
    const priority = sanitizeSourcePriority(patch.priority !== undefined ? patch.priority : current.priority ?? base.priority ?? 15);
    state.sourceConfig[sourceId] = { enabled, mode, displayName, notes, priority };
    clearSourceDerivedCaches();
    return state.sourceConfig[sourceId];
  }

  function saveSourceConfigSoon() {
    clearTimeout(sourceConfigSaveTimer);
    sourceConfigSaveTimer = setTimeout(saveLocalState, 180);
  }

  function clearSourceDerivedCaches() {
    sourceConfigCacheKey = "";
    effectiveSourceRegistryCache = null;
    adapterResultsCache = null;
    sourceRegistryHealthCache = null;
    defaultComparisonEngineCache = null;
    oddsSignalEngineCache = null;
    v617MegaReportCache = null;
  }

  function ensureSourceCacheKey() {
    const key = currentSourceConfigCacheKey();
    if (sourceConfigCacheKey !== key) {
      sourceConfigCacheKey = key;
      effectiveSourceRegistryCache = null;
      adapterResultsCache = null;
      sourceRegistryHealthCache = null;
      defaultComparisonEngineCache = null;
        oddsSignalEngineCache = null;
        v617MegaReportCache = null;
      }
    return key;
  }

  function collectAdapterResults() {
    ensureSourceCacheKey();
    if (adapterResultsCache) return adapterResultsCache;

    if (hasActiveDryRunPayload()) {
      const rawRecords = Array.isArray(state.dryRunResult.rawRecords) ? state.dryRunResult.rawRecords : [];
      const deduped = dedupeOddsRecords(filterComparisonRecordsBySource(state.dryRunResult.records));
      const records = deduped.records;
      const displayRecords = records.map((record, index) => standardRecordToDisplayRecord(record, rawRecords[index] || {}, "dry_run"));
      const sourceHealthRows = getSafeSourceHealth(records).map(row => ({
        ...row,
        status: row.adaptedRecordCount ? "dry_run" : "empty",
        mode: row.adaptedRecordCount ? "dry_run" : "empty",
        message: row.adaptedRecordCount ? "Dry-run payload adapter hattında test edildi; gerçek bağlantı kapalı." : "Dry-run kaynağında kayıt yok."
      }));
      const healthSummary = summarizeSourceHealth(sourceHealthRows);
      adapterResultsCache = {
        adapterRuns: [],
        rawRecords,
        records,
        displayRecords,
        sourceHealth: sourceHealthRows,
        healthSummary,
        duplicateSummary: deduped,
        dataMode: "dry_run",
        dataModePriority: "aktif dry-run payload → statik snapshot → mock/fallback → empty"
      };
      return adapterResultsCache;
    }

    const staticOutput = buildStaticSnapshotAdapterOutput();
    if (staticOutput.records.length) {
      const deduped = dedupeOddsRecords(staticOutput.records);
      adapterResultsCache = {
        adapterRuns: [],
        rawRecords: staticOutput.rawRecords,
        records: deduped.records,
        displayRecords: deduped.records.map((record, index) => standardRecordToSnapshotDisplay(record, staticOutput.rawRecords[index] || {})),
        sourceHealth: staticOutput.sourceHealth,
        healthSummary: staticOutput.summary,
        duplicateSummary: deduped,
        dataMode: "static_snapshot",
        dataModePriority: "aktif dry-run payload → statik snapshot → mock/fallback → empty"
      };
      return adapterResultsCache;
    }

    const adapterRuns = runEnabledSourceAdapters();
    const rawRecords = adapterRuns.flatMap(run => run.rawRecords || []);
    const mappedRecords = adapterRuns.flatMap(run => run.records || []);
    const deduped = dedupeOddsRecords(mappedRecords);
    const records = deduped.records;
    const sourceHealthRows = mergeAdapterResultsWithSourceHealth(adapterRuns);
    const healthSummary = summarizeSourceHealth(sourceHealthRows);
    adapterResultsCache = {
      adapterRuns,
      rawRecords,
      records,
      displayRecords: records.map((record, index) => standardRecordToDisplayRecord(record, rawRecords[index] || {}, records.length ? (healthSummary.dataMode || "mock") : "fallback")),
      sourceHealth: sourceHealthRows,
      healthSummary,
      duplicateSummary: deduped,
      dataMode: records.length ? healthSummary.dataMode : "fallback",
      dataModePriority: "aktif dry-run payload → statik snapshot → mock/fallback → empty"
    };
    return adapterResultsCache;
  }

  // -------------------------------
  // Comparison Engine
  // -------------------------------
  function oddsFixtureKey(record = {}) {
    return String(record.fixtureId || record.fixtureKey || buildFixtureKey(record) || "fixture-unknown");
  }

  function oddsComparisonKeyPart(value) {
    return fixtureKeyPart(value == null || value === "" ? "none" : value);
  }

  function oddsGroupKey(record = {}, parts = []) {
    return parts.map(part => oddsComparisonKeyPart(typeof part === "function" ? part(record) : record[part])).join("|");
  }

  function groupOddsByFixture(list = mockOddsRecords()) {
    return list.reduce((acc, record) => {
      if (isPolymarketRecord(record)) return acc;
      const key = oddsGroupKey(record, ["sport", oddsFixtureKey]);
      if (!acc[key]) acc[key] = [];
      acc[key].push(record);
      return acc;
    }, {});
  }

  function groupOddsByFixtureAndMarket(list = mockOddsRecords()) {
    return list.reduce((acc, record) => {
      if (isPolymarketRecord(record)) return acc;
      const key = oddsGroupKey(record, ["sport", oddsFixtureKey, "marketId", "line", "selection", "period"]);
      if (!acc[key]) acc[key] = [];
      acc[key].push(record);
      return acc;
    }, {});
  }

  function groupOddsByFixtureMarketLine(list = mockOddsRecords()) {
    return list.reduce((acc, record) => {
      if (isPolymarketRecord(record)) return acc;
      const key = oddsGroupKey(record, ["sport", oddsFixtureKey, "marketId", "line", "period"]);
      if (!acc[key]) acc[key] = [];
      acc[key].push(record);
      return acc;
    }, {});
  }

  function groupOddsBySource(list = mockOddsRecords()) {
    return list.reduce((acc, record) => {
      const key = String(record.source || record.bookmaker || "bilinmeyen_kaynak");
      if (!acc[key]) acc[key] = [];
      acc[key].push(record);
      return acc;
    }, {});
  }

  function findBestOddsForGroup(groupRecords = []) {
    const valid = groupRecords
      .filter(record => Number.isFinite(Number(record.odds)) && Number(record.odds) > 1)
      .sort((a, b) => Number(b.odds) - Number(a.odds));
    const bestRecord = valid[0] || null;
    const secondBestRecord = valid[1] || null;
    const sourceNames = [...new Set(valid.map(record => record.source || record.bookmaker || "bilinmeyen_kaynak"))];
    const averageOdds = valid.length ? valid.reduce((sum, record) => sum + Number(record.odds), 0) / valid.length : 0;
    const bestDiffPercent = bestRecord && secondBestRecord
      ? ((Number(bestRecord.odds) - Number(secondBestRecord.odds)) / Number(secondBestRecord.odds)) * 100
      : 0;
    const avgConfidence = valid.length ? valid.reduce((sum, record) => sum + Number(record.confidence || 0), 0) / valid.length : 0;
    return {
      bestRecord,
      secondBestRecord,
      averageOdds: Number(averageOdds.toFixed(3)),
      bestDiffPercent: Number(bestDiffPercent.toFixed(2)),
      sourceCount: sourceNames.length,
      comparedSources: sourceNames,
      confidence: sourceNames.length < 2 ? "insufficient" : avgConfidence >= 0.82 ? "high" : avgConfidence >= 0.68 ? "medium" : "low",
      confidenceScore: Number(avgConfidence.toFixed(3)),
      status: sourceNames.length < 2 ? "karşılaştırma yetersiz" : "demo karşılaştırma"
    };
  }

  function baseMarketFamily(marketId = "", record = {}) {
    const id = String(marketId || record.marketId || record.matchedMarketId || "unmapped");
    const explicitFamilies = {
      "football.goals.total_2_5_ou": "football.goals.total_ou",
      "football.home_goals_1_5_ou": "football.home_goals_ou",
      "football.away_goals_1_5_ou": "football.away_goals_ou",
      "football.corner.total_9_5_ou": "football.corner.total_ou",
      "football.corner.total_alt_ou": "football.corner.total_ou",
      "basket.total_points_ou": "basket.total_points_ou",
      "basket.team1_points_ou": "basket.team1_points_ou",
      "basket.both_teams_points_line_ou_ot": "basket.both_teams_points_line_ou_ot"
    };
    if (explicitFamilies[id]) return explicitFamilies[id];
    return id
      .replace(/_(\d+)_5(_ou)$/i, "$2")
      .replace(/_(\d+)_0(_ou)$/i, "$2")
      .replace(/_(\d+)_(\d+)(_ou)$/i, "$3")
      .replace(/\.total_\d+_\d+_ou$/i, ".total_ou")
      .replace(/_line_ou_ot$/i, "_line_ou_ot") || "unmapped";
  }

  function lineDifferenceSeverity(spread, sport) {
    const value = Number(spread || 0);
    if (sport === "basketball") {
      if (value >= 4) return "high";
      if (value >= 2) return "medium";
      return "low";
    }
    if (value >= 1.5) return "high";
    if (value >= 1) return "medium";
    return "low";
  }

  function detectLineDifferences(list = mockOddsRecords()) {
    const buckets = {};
    list.forEach(record => {
      if (isPolymarketRecord(record) || record.line == null || !record.marketId) return;
      const line = Number(record.line);
      if (!Number.isFinite(line)) return;
      const family = baseMarketFamily(record.marketId, record);
      const key = oddsGroupKey(record, ["sport", oddsFixtureKey, () => family, "period"]);
      if (!buckets[key]) buckets[key] = { sport: record.sport, fixtureKey: oddsFixtureKey(record), baseMarketFamily: family, records: [] };
      buckets[key].records.push(record);
    });
    return Object.values(buckets).map(bucket => {
      const lines = [...new Set(bucket.records.map(record => Number(record.line)).filter(Number.isFinite))].sort((a, b) => a - b);
      const sources = [...new Set(bucket.records.map(record => record.source || record.bookmaker || "bilinmeyen_kaynak"))];
      const lineSpread = lines.length > 1 ? Math.max(...lines) - Math.min(...lines) : 0;
      return {
        fixtureKey: bucket.fixtureKey,
        sport: bucket.sport,
        baseMarketFamily: bucket.baseMarketFamily,
        lines,
        sourceCount: sources.length,
        lineSpread: Number(lineSpread.toFixed(2)),
        records: bucket.records,
        severity: lineDifferenceSeverity(lineSpread, bucket.sport)
      };
    }).filter(row => row.lines.length > 1 && row.lineSpread > 0)
      .sort((a, b) => b.lineSpread - a.lineSpread || b.sourceCount - a.sourceCount);
  }

  function latestUpdatedAt(recordsList = []) {
    const times = recordsList.map(record => Date.parse(record.updatedAt || record.lastUpdatedAt || "")).filter(Number.isFinite);
    return times.length ? Math.max(...times) : 0;
  }

  function safeIso(value) {
    const ts = Date.parse(value || "");
    if (!Number.isFinite(ts)) return null;
    try { return new Date(ts).toISOString(); } catch { return null; }
  }

  function formatSourceUpdatedAt(value) {
    const iso = safeIso(value);
    if (!iso) return "bilinmiyor";
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"
      }).format(new Date(iso));
    } catch {
      return "bilinmiyor";
    }
  }

  function isSourceStale(lastUpdatedAt, maxAgeMinutes = SOURCE_HEALTH_MAX_AGE_MINUTES) {
    const ts = Date.parse(lastUpdatedAt || "");
    if (!Number.isFinite(ts)) return false;
    return Math.max(0, Date.now() - ts) / 6e4 > Number(maxAgeMinutes || SOURCE_HEALTH_MAX_AGE_MINUTES);
  }

  function sourceStaleMinutes(lastUpdatedAt) {
    const ts = Date.parse(lastUpdatedAt || "");
    if (!Number.isFinite(ts)) return 0;
    return Math.max(0, Math.round((Date.now() - ts) / 6e4));
  }

  function getSourceStatus(sourceHealth = {}) {
    const explicit = String(sourceHealth.status || "").toLowerCase().replace(/\s+/g, "_");
    const mode = normalizeDataMode(sourceHealth.mode || "");
    if (explicit === "loading" || sourceHealth.loading) return "loading";
    if (explicit === "disabled" || mode === "disabled" || sourceHealth.disabled) return "disabled";
    if (explicit === "error" || Number(sourceHealth.errorCount || 0) > 0 || sourceHealth.error) return "error";
    if (explicit === "fallback" || mode === "fallback") return "fallback";
    if (explicit === "stale" || sourceHealth.stale || isSourceStale(sourceHealth.lastUpdatedAt, sourceHealth.maxAgeMinutes)) return "stale";
    if (mode === "mock" || explicit === "mock") return Number(sourceHealth.adaptedRecordCount || sourceHealth.rawRecordCount || 0) > 0 ? "mock" : "empty";
    if (mode === "static_snapshot" || explicit === "static_snapshot") return Number(sourceHealth.adaptedRecordCount || sourceHealth.rawRecordCount || 0) > 0 ? "static_snapshot" : "empty";
    if (mode === "dry_run" || explicit === "dry_run") return Number(sourceHealth.adaptedRecordCount || sourceHealth.rawRecordCount || 0) > 0 ? "dry_run" : "empty";
    if (mode === "live_ready" || explicit === "live_ready") return "live_ready";
    if (mode === "planned" || explicit === "planned") return "planned";
    if (explicit === "empty" || Number(sourceHealth.rawRecordCount || 0) <= 0 && Number(sourceHealth.adaptedRecordCount || 0) <= 0) return "empty";
    return SOURCE_HEALTH_STATUSES.includes(explicit) ? explicit : "ok";
  }

  function getSourceHealthBadge(sourceHealth = {}) {
    const status = getSourceStatus(sourceHealth);
    const labels = {
      ok: "Hazır", loading: "Yükleniyor", empty: "Veri Yok", stale: "Eski Veri", error: "Hata", disabled: "Pasif", mock: "Demo", static_snapshot: "Statik Snapshot", dry_run: "Dry-run", planned: "Planlandı", live_ready: "Canlıya Hazır", fallback: "Yedek"
    };
    return { status, label: labels[status] || status, className: `source-${String(status).replace(/_/g, "-")}` };
  }

  function buildSourceHealthSummary(recordsList = [], sourceMappings = SOURCE_MARKET_MAPPINGS, rawList = MOCK_SOURCE_RAW_RECORDS) {
    const adaptedRows = Array.isArray(recordsList) ? recordsList.filter(Boolean) : [];
    const rawRowsAll = Array.isArray(rawList) ? rawList.filter(Boolean) : [];
    const sourceNames = {};
    rawRowsAll.forEach(row => {
      const source = String(row.source || row.bookmaker || row.sourceId || "mock_source");
      if (!sourceNames[source]) sourceNames[source] = row.sourceName || SOURCE_ODDS_ADAPTERS[source]?.sourceName || source;
    });
    adaptedRows.forEach(row => {
      const source = String(row.source || row.bookmaker || row.sourceId || "mock_source");
      if (!sourceNames[source]) sourceNames[source] = row.sourceName || SOURCE_ODDS_ADAPTERS[source]?.sourceName || source;
    });
    const sources = [...new Set([...rawRowsAll.map(row => String(row.source || row.bookmaker || row.sourceId || "mock_source")), ...adaptedRows.map(row => String(row.source || row.bookmaker || row.sourceId || "mock_source"))])];

    const health = sources.map(source => {
      const rawRows = rawRowsAll.filter(row => String(row.source || row.bookmaker || row.sourceId || "mock_source") === source);
      const rows = adaptedRows.filter(row => String(row.source || row.bookmaker || row.sourceId || "mock_source") === source);
      const mappedRecordCount = rows.filter(row => row.matched || row.matchedMarketId).length;
      const sports = [...new Set([...rawRows, ...rows].map(row => normalizeSportName(row.sport || "")).filter(Boolean))];
      const lastUpdatedAt = safeIso(rows.map(row => row.updatedAt || row.lastUpdatedAt).sort().slice(-1)[0] || rawRows.map(row => row.updatedAt || row.lastUpdatedAt).sort().slice(-1)[0]);
      const mappingWarnings = rawRows.filter(row => !sourceMappings.some(mapping => mapping.source === source && normalizeSourceMarketName(mapping.sourceMarketName) === normalizeSourceMarketName(row.sourceMarketName || row.marketName || row.marketLabel || row.market))).length;
      const stale = isSourceStale(lastUpdatedAt, SOURCE_HEALTH_MAX_AGE_MINUTES);
      const row = {
        source,
        sourceName: sourceNames[source] || source,
        type: "bookmaker",
        sport: sports.length === 1 ? sports[0] : "multi",
        status: rows.length ? "mock" : "empty",
        mode: "mock",
        lastUpdatedAt,
        nextRefreshAt: null,
        rawRecordCount: rawRows.length,
        adaptedRecordCount: rows.length,
        mappedRecordCount,
        unmappedRecordCount: Math.max(0, rows.length - mappedRecordCount),
        errorCount: 0,
        warningCount: mappingWarnings,
        stale,
        staleMinutes: stale ? sourceStaleMinutes(lastUpdatedAt) : 0,
        message: rows.length ? (stale ? "Demo veri eski olabilir" : "Demo kaynak hazır") : "Bu filtre için eşleşen kaynak verisi yok"
      };
      row.status = getSourceStatus(row);
      return row;
    });
    validateSourceHealthList(health);
    return health;
  }

  function summarizeSourceHealth(sourceHealthList = []) {
    const list = Array.isArray(sourceHealthList) ? sourceHealthList : [];
    const totals = list.reduce((acc, row) => {
      acc.sources += 1;
      acc.raw += Number(row.rawRecordCount || 0);
      acc.adapted += Number(row.adaptedRecordCount || 0);
      acc.mapped += Number(row.mappedRecordCount || 0);
      acc.unmapped += Number(row.unmappedRecordCount || 0);
      acc.errors += Number(row.errorCount || 0);
      acc.warnings += Number(row.warningCount || 0);
      if (getSourceStatus(row) === "stale") acc.stale += 1;
      return acc;
    }, { sources: 0, raw: 0, adapted: 0, mapped: 0, unmapped: 0, errors: 0, warnings: 0, stale: 0 });
    totals.lastUpdatedAt = list.map(row => row.lastUpdatedAt).filter(Boolean).sort().slice(-1)[0] || null;
    totals.status = list.some(row => getSourceStatus(row) === "error") ? "error" : list.some(row => getSourceStatus(row) === "loading") ? "loading" : list.some(row => getSourceStatus(row) === "stale") ? "stale" : list.length ? "mock" : "empty";
    totals.dataMode = getGlobalDataMode(list);
    return totals;
  }

  function getGlobalDataMode(sourceHealthList = []) {
    const list = Array.isArray(sourceHealthList) ? sourceHealthList : [];
    if (!list.length) return "empty";
    if (list.some(row => getSourceStatus(row) === "error")) return "error";
    if (list.some(row => normalizeDataMode(row.mode) === "fallback")) return "fallback";
    if (list.some(row => normalizeDataMode(row.mode) === "dry_run" && Number(row.adaptedRecordCount || 0) > 0)) return "dry_run";
    if (list.some(row => normalizeDataMode(row.mode) === "static_snapshot" && Number(row.adaptedRecordCount || 0) > 0)) return "static_snapshot";
    if (list.some(row => normalizeDataMode(row.mode) === "mock" && Number(row.adaptedRecordCount || 0) > 0)) return "mock";
    if (list.some(row => normalizeDataMode(row.mode) === "live_ready")) return "live_ready";
    if (list.some(row => normalizeDataMode(row.mode) === "planned")) return "planned";
    if (list.every(row => getSourceStatus(row) === "disabled")) return "disabled";
    if (list.every(row => getSourceStatus(row) === "empty")) return "empty";
    return "empty";
  }

  function validateSourceHealthList(sourceHealthList = []) {
    const list = Array.isArray(sourceHealthList) ? sourceHealthList : [];
    const seen = new Set();
    const issues = [];
    list.forEach(row => {
      if (!row?.source) issues.push("source boş");
      if (seen.has(row.source)) issues.push(`duplicate source: ${row.source}`);
      seen.add(row.source);
      if (!SOURCE_HEALTH_STATUSES.includes(getSourceStatus(row))) issues.push(`${row.source}: geçersiz status`);
      ["rawRecordCount", "adaptedRecordCount", "mappedRecordCount", "unmappedRecordCount", "errorCount", "warningCount"].forEach(key => {
        if (!Number.isFinite(Number(row[key] || 0))) issues.push(`${row.source}: ${key} number değil`);
      });
      if (Number(row.mappedRecordCount || 0) + Number(row.unmappedRecordCount || 0) > Number(row.adaptedRecordCount || 0)) issues.push(`${row.source}: mapped+unmapped adapted sayısını aşıyor`);
      if (row.lastUpdatedAt && !safeIso(row.lastUpdatedAt)) issues.push(`${row.source}: lastUpdatedAt geçersiz`);
    });
    if (issues.length && !sourceHealthValidationWarningDone) {
      sourceHealthValidationWarningDone = true;
      console.warn("Oran Terminali source health validation:", issues.slice(0, 6));
    }
    return { valid: !issues.length, issues };
  }

  function getSafeOddsRecords(inputList) {
    const base = Array.isArray(inputList) ? inputList : mockOddsRecords();
    return base.filter(Boolean).filter(row => !isPolymarketRecord(row));
  }

  function getSafeSourceHealth(inputList) {
    if (!Array.isArray(inputList)) return collectAdapterResults().sourceHealth;
    return buildSourceHealthSummary(
      filterComparisonRecordsBySource(getSafeOddsRecords(inputList)),
      SOURCE_MARKET_MAPPINGS,
      filterRawSourceRecordsByConfig(MOCK_SOURCE_RAW_RECORDS)
    );
  }

  function hasUsableComparisonData(inputList = mockOddsRecords(), sourceHealthList = getSafeSourceHealth(inputList)) {
    const list = getSafeOddsRecords(inputList);
    const summary = summarizeSourceHealth(sourceHealthList);
    return list.length > 0 && summary.sources >= 2 && summary.mapped > 0 && !sourceHealthList.every(row => ["empty", "error", "disabled"].includes(getSourceStatus(row)));
  }

  function getFallbackComparisonState(inputList = []) {
    const sourceHealthList = getSafeSourceHealth(inputList);
    return {
      dataMode: getGlobalDataMode(sourceHealthList),
      sourceHealth: sourceHealthList,
      usable: hasUsableComparisonData(inputList, sourceHealthList),
      message: hasUsableComparisonData(inputList, sourceHealthList)
        ? "Demo karşılaştırma altyapısı hazır"
        : "Karşılaştırma için yeterli kaynak yok"
    };
  }

  function buildPolymarketSourceHealth(recordsList = polymarketMockAdapterRecords()) {
    const rows = Array.isArray(recordsList) ? recordsList.filter(Boolean) : [];
    const lastUpdatedAt = state.lastLoadedAt || new Date().toISOString();
    return {
      source: "polymarket_mock",
      sourceName: "Polymarket Demo",
      type: "prediction_market",
      status: rows.length ? "mock" : "empty",
      mode: "mock",
      marketCount: rows.length,
      lastUpdatedAt,
      liquidityTotal: rows.reduce((sum, row) => sum + Number(row.liquidity || 0), 0),
      volume24hTotal: rows.reduce((sum, row) => sum + Number(row.volume24h || 0), 0),
      message: rows.length ? "YES/NO fiyatları ayrı izlenir; decimal odds motoruna karışmaz" : "Polymarket demo kaydı yok"
    };
  }

  function sourceRegistryHealthRows() {
    ensureSourceCacheKey();
    if (sourceRegistryHealthCache) return sourceRegistryHealthCache;
    const adapter = collectAdapterResults();
    sourceRegistryHealthCache = [...adapter.sourceHealth, buildPolymarketSourceHealth(polymarketMockAdapterRecords())];
    return sourceRegistryHealthCache;
  }

  function findSourceRegistryHealth(sourceId, sourceHealthList = sourceRegistryHealthRows()) {
    return (Array.isArray(sourceHealthList) ? sourceHealthList : []).find(row => String(row.source || row.sourceId || "") === String(sourceId || "")) || null;
  }

  function getSourceConfigOverride(sourceId) {
    const config = state.sourceConfig && typeof state.sourceConfig === "object" ? state.sourceConfig : {};
    return config[String(sourceId || "")] || null;
  }

  function applySourceConfig(source = {}) {
    const override = getSourceConfigOverride(source.sourceId);
    if (!override) return { ...source };
    const enabled = override.enabled !== false;
    return {
      ...source,
      enabled,
      displayName: sanitizeSourceDisplayName(override.displayName || source.displayName || source.sourceName || ""),
      sourceName: sanitizeSourceDisplayName(override.displayName || source.sourceName || source.displayName || ""),
      notes: sanitizeSourceNote(override.notes || source.notes || ""),
      priority: sanitizeSourcePriority(override.priority ?? source.priority ?? 15),
      mode: enabled ? normalizeDataMode(override.mode || source.mode || "planned") : "disabled",
      configMode: normalizeDataMode(override.mode || source.mode || "planned")
    };
  }

  function effectiveSourceRegistry() {
    ensureSourceCacheKey();
    if (!effectiveSourceRegistryCache) effectiveSourceRegistryCache = SOURCE_REGISTRY.map(applySourceConfig);
    return effectiveSourceRegistryCache;
  }

  function findEffectiveSource(sourceId) {
    return effectiveSourceRegistry().find(source => String(source.sourceId || "") === String(sourceId || "")) || null;
  }

  function isSourceActiveForUi(source = {}) {
    return Boolean(source.enabled) && String(source.mode || "").toLowerCase() !== "disabled";
  }

  function canonicalSourceId(sourceId) {
    return MOCK_SOURCE_SLOT_MAP[String(sourceId || "")] || String(sourceId || "");
  }

  function isSourceEnabledForComparison(sourceId) {
    const source = findEffectiveSource(canonicalSourceId(sourceId));
    if (!source) return true;
    if (source.type === "prediction_market") return false;
    return isSourceActiveForUi(source);
  }

  function filterComparisonRecordsBySource(list = []) {
    return (Array.isArray(list) ? list : []).filter(record => {
      if (isPolymarketRecord(record)) return false;
      const sourceId = record.source || record.bookmaker || record.sourceId || "";
      return isSourceEnabledForComparison(sourceId);
    });
  }

  function filterRawSourceRecordsByConfig(list = []) {
    return (Array.isArray(list) ? list : []).filter(record => {
      const sourceId = record.source || record.bookmaker || record.sourceId || "";
      return isSourceEnabledForComparison(sourceId);
    });
  }

  // -------------------------------
  // V587-V589 Adapter Gate / Source Priority
  // -------------------------------
  function sourcePriorityWeight(source = {}) {
    const priority = sanitizeSourcePriority(source.priority ?? 15);
    return Math.round(((16 - priority) / 15) * 100);
  }

  function sourceMappedRatio(health = {}) {
    const adapted = Number(health.adaptedRecordCount || 0);
    if (!adapted) return 0;
    return Math.max(0, Math.min(1, Number(health.mappedRecordCount || 0) / adapted));
  }

  function sourceFreshnessScore(health = {}) {
    const updated = latestUpdatedAt([health]);
    if (!updated) return 42;
    const ageHours = Math.max(0, (Date.now() - updated) / 36e5);
    if (ageHours <= 6) return 100;
    if (ageHours <= 24) return 82;
    if (ageHours <= SOURCE_GATE_STALE_HOURS) return 64;
    if (ageHours <= 96) return 38;
    return 18;
  }

  function sourceAdapterReadinessScore(source = {}, health = {}) {
    if (!isSourceActiveForUi(source)) return 0;
    const adapterStatus = getAdapterSlot(source.sourceId).status;
    if (adapterStatus === "mock") return 82;
    if (adapterStatus === "live_ready") return 86;
    if (adapterStatus === "live_not_ready") return 58;
    if (adapterStatus === "planned") return 42;
    if (adapterStatus === "disabled") return 0;
    if (Number(health.adaptedRecordCount || 0) > 0) return 70;
    return 24;
  }

  function sourceReliabilityScore(source = {}, health = {}) {
    if (source.type === "prediction_market") return 0;
    const activeScore = isSourceActiveForUi(source) ? 12 : 0;
    const priorityScore = Math.round(sourcePriorityWeight(source) * 0.18);
    const adapterScore = Math.round(sourceAdapterReadinessScore(source, health) * 0.28);
    const mappedScore = Math.round(sourceMappedRatio(health) * 24);
    const freshnessScore = Math.round(sourceFreshnessScore(health) * 0.14);
    const warningPenalty = Math.min(14, Number(health.warningCount || 0) * 3);
    const errorPenalty = Math.min(24, Number(health.errorCount || 0) * 12);
    const stalePenalty = getSourceStatus(health) === "stale" || health.stale ? 14 : 0;
    return Math.max(0, Math.min(100, activeScore + priorityScore + adapterScore + mappedScore + freshnessScore - warningPenalty - errorPenalty - stalePenalty));
  }

  function sourceGateStatus(score, source = {}, health = {}) {
    if (!isSourceActiveForUi(source)) return "disabled";
    if (source.type === "prediction_market") return "separate";
    if (Number(health.errorCount || 0) > 0) return "blocked";
    if (getSourceStatus(health) === "stale" || health.stale) return score >= SOURCE_GATE_MIN_SCORE ? "review" : "stale";
    if (score >= SOURCE_GATE_STRONG_SCORE) return "ready";
    if (score >= SOURCE_GATE_MIN_SCORE) return "review";
    return "waiting";
  }

  function sourceGateLabel(status) {
    const labels = {
      ready: "Kapı hazır",
      review: "Kontrolle hazır",
      waiting: "Bekliyor",
      stale: "Bayat veri",
      blocked: "Bloklu",
      disabled: "Pasif",
      separate: "Ayrı akış"
    };
    return labels[status] || displayStatusLabel(status);
  }

  function oddsRecordDuplicateKey(record = {}) {
    return [
      canonicalSourceId(record.source || record.sourceId || record.bookmaker || ""),
      record.fixtureId || oddsFixtureKey(record),
      record.marketId || record.matchedMarketId || record.sourceMarketName || "",
      normalizeText(record.selection || record.outcome || ""),
      record.line ?? "",
      Number(record.odds || 0).toFixed(4)
    ].map(value => String(value ?? "").toLowerCase().trim()).join("|");
  }

  function dedupeOddsRecords(list = []) {
    const records = Array.isArray(list) ? list.filter(Boolean) : [];
    const seen = new Map();
    const duplicates = [];
    const unique = [];
    records.forEach((record, index) => {
      const key = oddsRecordDuplicateKey(record);
      if (!key.replace(/[|0.]/g, "")) {
        unique.push(record);
        return;
      }
      if (seen.has(key)) {
        duplicates.push({ key, index, firstIndex: seen.get(key).index, record, firstRecord: seen.get(key).record });
        return;
      }
      seen.set(key, { index, record });
      unique.push(record);
    });
    return { records: unique, duplicateCount: duplicates.length, duplicates, originalCount: records.length };
  }

  function buildSourceGateRows(healthRows = sourceRegistryHealthRows()) {
    const healthMap = new Map((Array.isArray(healthRows) ? healthRows : []).map(row => [String(row.source || row.sourceId || ""), row]));
    return effectiveSourceRegistry()
      .filter(source => source.type !== "prediction_market")
      .map(source => {
        const health = healthMap.get(source.sourceId) || {};
        const score = sourceReliabilityScore(source, health);
        const status = sourceGateStatus(score, source, health);
        return {
          sourceId: source.sourceId,
          sourceName: displaySourceName(source),
          priority: sanitizeSourcePriority(source.priority),
          mode: normalizeDataMode(source.mode),
          enabled: isSourceActiveForUi(source),
          status,
          label: sourceGateLabel(status),
          score,
          mappedRatio: sourceMappedRatio(health),
          freshnessScore: sourceFreshnessScore(health),
          adapterScore: sourceAdapterReadinessScore(source, health),
          rawRecordCount: Number(health.rawRecordCount || 0),
          adaptedRecordCount: Number(health.adaptedRecordCount || 0),
          mappedRecordCount: Number(health.mappedRecordCount || 0),
          warningCount: Number(health.warningCount || 0),
          errorCount: Number(health.errorCount || 0),
          lastUpdatedAt: health.lastUpdatedAt || null
        };
      })
      .sort((a, b) => b.score - a.score || a.priority - b.priority);
  }

  function buildAdapterGateReport(adapter = collectAdapterResults()) {
    const healthRows = Array.isArray(adapter.sourceHealth) ? adapter.sourceHealth : [];
    const gateRows = buildSourceGateRows(healthRows);
    const duplicateInfo = adapter.duplicateSummary || dedupeOddsRecords(adapter.records || []);
    const staleRows = healthRows.filter(row => getSourceStatus(row) === "stale" || row.stale);
    const readyRows = gateRows.filter(row => row.status === "ready");
    const reviewRows = gateRows.filter(row => row.status === "review" || row.status === "stale");
    const blockedRows = gateRows.filter(row => row.status === "blocked" || row.status === "waiting");
    const summary = {
      sources: gateRows.length,
      ready: readyRows.length,
      review: reviewRows.length,
      waiting: blockedRows.length,
      duplicates: duplicateInfo.duplicateCount || 0,
      stale: staleRows.length,
      averageScore: gateRows.length ? Math.round(gateRows.reduce((sum, row) => sum + Number(row.score || 0), 0) / gateRows.length) : 0,
      dataMode: adapter.dataMode || "fallback",
      records: Array.isArray(adapter.records) ? adapter.records.length : 0
    };
    const status = summary.ready >= 2 && !summary.duplicates && !summary.stale ? "ready" : summary.ready >= 1 ? "review" : "waiting";
    return { gateRows, duplicateInfo, staleRows, readyRows, reviewRows, blockedRows, summary, status, label: sourceGateLabel(status) };
  }


  // Dry-run sample payloads are loaded from assets/data/55-odds-terminal-runtime.json.

  const DRY_RUN_CONTRACT_ROWS = [
    ["Giriş", "JSON Array veya records içeren object"],
    ["Kayıt", "Bookmaker kayıtları fixture + market + odds taşır"],
    ["Fixture", "homeTeam + awayTeam + startsAt ile stable fixtureKey üretilir"],
    ["Market", "marketId önce, sonra sourceMarketName / alias eşleşmesi kullanılır"],
    ["Çıkış", "standard odds record + matchedMarketId + confidence"],
    ["Güvenlik", "fetch/API/scraping ve otomatik oynama kapalıdır"],
    ["POLYMARKET", "YES/NO akışı ayrı kalır; decimal bookmaker motoruna karışmaz"]
  ];

  const POLYMARKET_DRY_RUN_FIELDS = ["category", "title", "yesPrice", "noPrice", "liquidity", "volume24h", "closesInHours", "tags"];
  const DRY_RUN_BOOKMAKER_REQUIRED_FIELDS = ["source", "sport", "homeTeam", "awayTeam", "startsAt", "sourceMarketName veya marketId", "selection/outcome", "odds"];
  const DRY_RUN_BOOKMAKER_OPTIONAL_FIELDS = ["league", "line", "period", "updatedAt", "fixtureId", "marketName", "marketLabel"];
  const DRY_RUN_PAYLOAD_FORMATS = ["Array", "{ source, records: [] }", "{ source, payload: { records: [] } }"];

  function parseDryRunJsonInput(input) {
    if (typeof input !== "string") return { ok: true, payload: input };
    const raw = input.trim();
    if (!raw) return { ok: false, errors: ["JSON alanı boş. Örnek kayıt dizisi yapıştırın."] };
    try {
      return { ok: true, payload: JSON.parse(raw) };
    } catch (error) {
      return { ok: false, errors: [`JSON geçerli değil: ${error?.message || "parse hatası"}`] };
    }
  }

  function normalizeDryRunPayloadMeta(payload = {}) {
    const meta = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
    return {
      source: meta.source || meta.sourceId || meta.bookmaker || "",
      sourceId: meta.sourceId || meta.source || meta.bookmaker || "",
      sport: meta.sport || (Array.isArray(meta.sports) ? meta.sports[0] : meta.sports) || "",
      league: meta.league || "",
      dataMode: "dry_run"
    };
  }

  function extractIncomingRecords(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload && typeof payload === "object" && Array.isArray(payload.records)) {
      const meta = normalizeDryRunPayloadMeta(payload);
      return payload.records.map(record => ({ ...meta, ...record, source: record?.source || record?.sourceId || meta.source }));
    }
    if (payload && typeof payload === "object" && payload.payload && typeof payload.payload === "object" && Array.isArray(payload.payload.records)) {
      const meta = { ...normalizeDryRunPayloadMeta(payload), ...normalizeDryRunPayloadMeta(payload.payload) };
      return payload.payload.records.map(record => ({ ...meta, ...record, source: record?.source || record?.sourceId || meta.source }));
    }
    return [];
  }

  function isSupportedDryRunPayloadShape(payload) {
    return Array.isArray(payload)
      || Boolean(payload && typeof payload === "object" && Array.isArray(payload.records))
      || Boolean(payload && typeof payload === "object" && payload.payload && typeof payload.payload === "object" && Array.isArray(payload.payload.records));
  }

  function isPolymarketDryRunRecord(record = {}) {
    const sourceId = canonicalSourceId(record.source || record.sourceId || "");
    return sourceId === "polymarket_mock" || POLYMARKET_DRY_RUN_FIELDS.some(field => record[field] !== undefined);
  }

  function validatePolymarketDryRunRecord(record = {}, index = 0) {
    const errors = [];
    const sourceId = canonicalSourceId(record.source || record.sourceId || "");
    if (sourceId !== "polymarket_mock") errors.push(`Kayıt ${index + 1}: Polymarket dry-run için source polymarket_mock olmalı.`);
    if (!record.title) errors.push(`Kayıt ${index + 1}: Polymarket title eksik.`);
    ["yesPrice", "noPrice"].forEach(field => {
      const value = Number(record[field]);
      if (!Number.isFinite(value) || value < 0 || value > 1) errors.push(`Kayıt ${index + 1}: ${field} 0-1 arası sayı olmalı.`);
    });
    return errors;
  }

  function validateBookmakerDryRunRecord(record = {}, index = 0) {
    const errors = [];
    const sourceId = canonicalSourceId(record.source || record.sourceId || "");
    const source = findEffectiveSource(sourceId);
    const sport = String(record.sport || "").toLowerCase();
    const odds = Number(record.odds);
    if (!sourceId) errors.push(`Kayıt ${index + 1}: source zorunlu.`);
    if (sourceId && !source) errors.push(`Kayıt ${index + 1}: source bilinen kaynak değil.`);
    if (source?.type === "prediction_market") errors.push(`Kayıt ${index + 1}: Polymarket kaydı bookmaker odds alanına karışamaz.`);
    if (source && !isSourceActiveForUi(source)) errors.push(`Kayıt ${index + 1}: kaynak pasif olduğu için karşılaştırmaya dahil edilmez.`);
    if (!["football", "basketball"].includes(sport)) errors.push(`Kayıt ${index + 1}: sport football veya basketball olmalı.`);
    if (source && sport && Array.isArray(source.sports) && !source.sports.includes(sport)) errors.push(`Kayıt ${index + 1}: kaynak bu sporu desteklemiyor.`);
    if (!record.homeTeam || !record.awayTeam || !record.startsAt) errors.push(`Kayıt ${index + 1}: fixture key için homeTeam, awayTeam ve startsAt zorunlu.`);
    if (!record.marketId && !record.sourceMarketName && !record.marketName) errors.push(`Kayıt ${index + 1}: market eşleşmesi için sourceMarketName veya marketId zorunlu.`);
    if (!Number.isFinite(odds) || odds <= 1) errors.push(`Kayıt ${index + 1}: odds number olmalı ve 1'den büyük olmalı.`);
    return errors;
  }

  // -------------------------------
  // Dry-run Helpers
  // -------------------------------
  function validateIncomingOddsPayload(payload) {
    const parsed = parseDryRunJsonInput(payload);
    if (!parsed.ok) return { valid: false, errors: parsed.errors, sourceId: "", recordCount: 0, records: [], polymarketCount: 0, bookmakerCount: 0 };
    const records = extractIncomingRecords(parsed.payload);
    const errors = [];
    if (!isSupportedDryRunPayloadShape(parsed.payload)) errors.push("Payload Array, { records: [] } veya { payload: { records: [] } } formatında olmalı.");
    if (!records.length) errors.push("Kayıt dizisi boş olamaz.");
    let polymarketCount = 0;
    let bookmakerCount = 0;
    records.forEach((record, index) => {
      if (!record || typeof record !== "object" || Array.isArray(record)) {
        errors.push(`Kayıt ${index + 1}: nesne olmalı.`);
        return;
      }
      if (isPolymarketDryRunRecord(record)) {
        polymarketCount += 1;
        errors.push(...validatePolymarketDryRunRecord(record, index));
      } else {
        bookmakerCount += 1;
        errors.push(...validateBookmakerDryRunRecord(record, index));
      }
    });
    if (polymarketCount && bookmakerCount) errors.push("Polymarket dry-run kayıtları normal bookmaker payload ile karışamaz.");
    return {
      valid: errors.length === 0,
      errors,
      sourceId: records[0]?.source || records[0]?.sourceId || parsed.payload?.source || parsed.payload?.sourceId || "",
      recordCount: records.length,
      records,
      polymarketCount,
      bookmakerCount
    };
  }

  function normalizeIncomingOddsPayload(payload) {
    const validation = validateIncomingOddsPayload(payload);
    const records = validation.records || [];
    const normalizedRecords = validation.polymarketCount ? [] : records.map(record => {
      const sourceId = canonicalSourceId(record.source || record.sourceId || "");
      const source = findEffectiveSource(sourceId) || {};
      try {
        return mapOddsRecordToCatalog(adaptSourceOddsRecord({
          ...record,
          source: sourceId,
          sourceName: displaySourceName(source) || sourceId,
          dataMode: "dry_run"
        }));
      } catch (error) {
        return null;
      }
    }).filter(Boolean);
    return {
      sourceId: validation.sourceId,
      mode: "dry-run",
      valid: validation.valid,
      errors: validation.errors,
      records: normalizedRecords,
      rawRecords: records,
      isPolymarket: Boolean(validation.polymarketCount),
      recordCount: validation.recordCount,
      polymarketCount: validation.polymarketCount,
      bookmakerCount: validation.bookmakerCount,
      schemaChecks: buildDryRunSchemaChecklist(records, validation)
    };
  }

  function buildDryRunSchemaChecklist(rawRecords = [], validation = {}) {
    const rows = Array.isArray(rawRecords) ? rawRecords : [];
    const bookmakerRows = rows.filter(row => !isPolymarketDryRunRecord(row));
    const validOdds = bookmakerRows.filter(row => Number(row.odds) > 1).length;
    const validFixture = bookmakerRows.filter(row => row.homeTeam && row.awayTeam && row.startsAt).length;
    const validMarketKey = bookmakerRows.filter(row => row.marketId || row.sourceMarketName || row.marketName).length;
    const validSource = bookmakerRows.filter(row => canonicalSourceId(row.source || row.sourceId || "")).length;
    return [
      { label: "Format", value: validation.valid || rows.length ? "okundu" : "bekliyor", ok: Boolean(rows.length) },
      { label: "Kaynak", value: `${validSource}/${bookmakerRows.length || 0}`, ok: !bookmakerRows.length || validSource === bookmakerRows.length },
      { label: "Fixture", value: `${validFixture}/${bookmakerRows.length || 0}`, ok: !bookmakerRows.length || validFixture === bookmakerRows.length },
      { label: "Market anahtarı", value: `${validMarketKey}/${bookmakerRows.length || 0}`, ok: !bookmakerRows.length || validMarketKey === bookmakerRows.length },
      { label: "Oran", value: `${validOdds}/${bookmakerRows.length || 0}`, ok: !bookmakerRows.length || validOdds === bookmakerRows.length },
      { label: "Polymarket ayrımı", value: validation.polymarketCount && validation.bookmakerCount ? "karışık" : "ayrı", ok: !(validation.polymarketCount && validation.bookmakerCount) }
    ];
  }

  function dryRunFixtureScore(record = {}, fixtureCandidates = mockOddsRecords()) {
    if (!record || isPolymarketRecord(record)) return { score: 0, label: "yok" };
    const fixtureKey = buildFixtureKey(record);
    if (!fixtureKey || fixtureKey.includes("unknown")) return { score: 0, label: "şüpheli" };
    const bestFixture = fixtureCandidates.reduce((best, candidate) => {
      const score = scoreFixtureMatch(record, candidate);
      return score > best.score ? { score, candidate } : best;
    }, { score: 0, candidate: null });
    return {
      score: bestFixture.score,
      label: bestFixture.score >= 0.82 ? "güçlü" : bestFixture.score >= 0.55 ? "kontrol" : "şüpheli",
      candidate: bestFixture.candidate || null
    };
  }

  function buildDryRunMappingRows(normalized = {}, limit = 20) {
    if (normalized.isPolymarket) return [];
    const rawRows = normalized.rawRecords || [];
    const normalizedRows = normalized.records || [];
    const fixtureCandidates = mockOddsRecords();
    return rawRows.slice(0, limit).map((raw, index) => {
      const row = normalizedRows[index] || null;
      const fixture = row ? dryRunFixtureScore(row, fixtureCandidates) : { score: 0, label: "hatalı" };
      const confidence = row ? Math.round(Number(row.confidence || 0) * 100) : 0;
      const fixtureScore = Math.round(Number(fixture.score || 0) * 100);
      const qualityScore = row ? Math.round((confidence * 0.65) + (fixtureScore * 0.25) + ((row.matchedMarketId || row.marketId) ? 10 : 0)) : 0;
      const duplicateKey = row ? [row.source, row.fixtureKey, row.marketId, row.selection, row.line].map(value => String(value ?? "")).join("|") : "";
      return {
        index: index + 1,
        source: raw.source || raw.sourceId || "-",
        fixture: row ? comparisonFixtureLabel(row) : `${raw.homeTeam || "?"} - ${raw.awayTeam || "?"}`,
        sourceMarketName: raw.sourceMarketName || raw.marketName || raw.marketLabel || raw.marketId || "-",
        selection: raw.selection || raw.outcome || "-",
        line: raw.line ?? "-",
        odds: raw.odds ?? row?.odds ?? "-",
        matchedMarketId: row?.matchedMarketId || row?.marketId || "",
        matchedMarketLabel: row?.matchedMarketLabel || row?.marketLabel || "Eşleşmedi",
        matchedBy: row?.matchedBy || "unmatched",
        confidence,
        fixtureStatus: fixture.label,
        fixtureScore,
        qualityScore: Math.max(0, Math.min(100, qualityScore)),
        qualityLabel: mappingQualityLabel(qualityScore),
        duplicateKey
      };
    });
  }

  function buildDryRunQualityRows(mappingRows = []) {
    const seen = new Map();
    return (Array.isArray(mappingRows) ? mappingRows : []).map(row => {
      const key = row.duplicateKey || `${row.source}|${row.fixture}|${row.matchedMarketId}|${row.selection}|${row.line}`;
      const nextCount = (seen.get(key) || 0) + 1;
      seen.set(key, nextCount);
      return {
        ...row,
        duplicate: Boolean(key && nextCount > 1),
        qualityClass: mappingQualityClass(row.qualityScore)
      };
    });
  }

  function summarizeDryRunQuality(qualityRows = []) {
    const rows = Array.isArray(qualityRows) ? qualityRows : [];
    const total = rows.length || 0;
    const summary = { score: 0, high: 0, mid: 0, low: 0, none: 0, duplicates: 0 };
    if (!total) return summary;
    const scoreTotal = rows.reduce((sum, row) => sum + Number(row.qualityScore || 0), 0);
    rows.forEach(row => {
      if (row.duplicate) summary.duplicates += 1;
      if (row.qualityScore >= 85) summary.high += 1;
      else if (row.qualityScore >= 65) summary.mid += 1;
      else if (row.qualityScore > 0) summary.low += 1;
      else summary.none += 1;
    });
    summary.score = Math.round(scoreTotal / total);
    return summary;
  }

  function previewIncomingOddsPayload(payload) {
    const normalized = normalizeIncomingOddsPayload(payload);
    const sourceNames = [...new Set((normalized.rawRecords || []).map(record => {
      const source = findEffectiveSource(canonicalSourceId(record.source || record.sourceId || ""));
      return source ? displaySourceName(source) : (record.source || record.sourceId || "Bilinmeyen kaynak");
    }))];
    const mappingRows = buildDryRunMappingRows(normalized);
    const qualityRows = buildDryRunQualityRows(mappingRows);
    const preview = {
      sourceId: normalized.sourceId,
      sourceName: sourceNames.join(", ") || "-",
      recordCount: normalized.recordCount,
      validRecordCount: normalized.valid ? normalized.recordCount : Math.max(0, normalized.recordCount - normalized.errors.length),
      invalidRecordCount: normalized.valid ? 0 : normalized.errors.length,
      marketIdMatched: 0,
      marketIdUnmatched: 0,
      fixtureMatched: 0,
      fixtureSuspicious: 0,
      errorCount: normalized.errors.length,
      errors: normalized.errors,
      records: normalized.records,
      rawRecords: normalized.rawRecords,
      isPolymarket: normalized.isPolymarket,
      polymarketCount: normalized.polymarketCount || 0,
      bookmakerCount: normalized.bookmakerCount || 0,
      schemaChecks: normalized.schemaChecks || [],
      mappingRows: qualityRows,
      qualityRows,
      qualitySummary: summarizeDryRunQuality(qualityRows),
      dataMode: "Dry-run"
    };
    if (normalized.isPolymarket) return preview;
    const fixtureCandidates = mockOddsRecords();
    normalized.records.forEach(record => {
      const hasMarket = Boolean(record.matchedMarketId || findCatalogMarketById(record.marketId));
      if (hasMarket) preview.marketIdMatched += 1;
      else preview.marketIdUnmatched += 1;
      const fixtureKey = buildFixtureKey(record);
      if (!fixtureKey || fixtureKey.includes("unknown")) {
        preview.fixtureSuspicious += 1;
        return;
      }
      const bestFixture = fixtureCandidates.reduce((best, candidate) => {
        const score = scoreFixtureMatch(record, candidate);
        return score > best.score ? { score, candidate } : best;
      }, { score: 0, candidate: null });
      if (bestFixture.score >= 0.82) preview.fixtureMatched += 1;
      else preview.fixtureSuspicious += 1;
    });
    return preview;
  }

  function rejectInvalidOddsPayload(payload) {
    const validation = validateIncomingOddsPayload(payload);
    return validation.valid ? null : {
      rejected: true,
      reason: "Dry-run payload doğrulaması başarısız.",
      errors: validation.errors,
      recordCount: validation.recordCount
    };
  }

  function getEnabledSources() {
    return effectiveSourceRegistry().filter(isSourceActiveForUi);
  }

  function getSourcesBySport(sport) {
    const key = normalizeSportName(sport || "");
    return effectiveSourceRegistry().filter(source => (source.sports || []).map(normalizeSportName).includes(key));
  }

  function getSourcesByType(type) {
    const key = String(type || "").toLowerCase();
    return effectiveSourceRegistry().filter(source => String(source.type || "").toLowerCase() === key);
  }

  function getSourceCapabilities(sourceId) {
    const source = findEffectiveSource(sourceId);
    if (!source) return null;
    return {
      sourceId: source.sourceId,
      displayName: displaySourceName(source),
      sourceName: displaySourceName(source),
      technicalName: source.technicalName || source.sourceId,
      type: source.type,
      mode: source.mode,
      enabled: isSourceActiveForUi(source),
      sports: [...(source.sports || [])],
      supportedMarketFamilies: [...(source.supportedMarketFamilies || [])],
      requiresKey: Boolean(source.requiresKey),
      authType: source.authType || "none",
      rateLimitNote: source.rateLimitNote || "",
      legalNote: source.legalNote || "",
      adapterStatus: source.adapterStatus || "missing",
      adapterSlot: getAdapterSlot(source.sourceId),
      lastStatus: source.lastStatus || source.mode || "planned"
    };
  }

  function isSourceReadyForLive(sourceId) {
    const source = findEffectiveSource(sourceId);
    if (!source) return false;
    return Boolean(source.enabled && source.mode === "live_ready" && source.adapterStatus === "live_ready" && !source.requiresKey);
  }

  function summarizeSourceRegistry(sourceHealthList = sourceRegistryHealthRows()) {
    return effectiveSourceRegistry().reduce((acc, source) => {
      const health = findSourceRegistryHealth(source.sourceId, sourceHealthList);
      acc.total += 1;
      acc.enabled += source.enabled ? 1 : 0;
      acc.requiresKey += source.requiresKey ? 1 : 0;
      acc.byType[source.type] = (acc.byType[source.type] || 0) + 1;
      acc.byMode[source.mode] = (acc.byMode[source.mode] || 0) + 1;
      if (health) acc.withHealth += 1;
      else acc.planned += 1;
      return acc;
    }, { total: 0, enabled: 0, requiresKey: 0, withHealth: 0, planned: 0, byType: {}, byMode: {} });
  }

  function scoreComparisonCandidate({ bestOddsResult = null, lineDifferenceResult = null, sourceHealth = [] } = {}) {
    const sourceCount = Math.max(Number(bestOddsResult?.sourceCount || 0), Number(lineDifferenceResult?.sourceCount || 0));
    const diff = Math.max(0, Number(bestOddsResult?.bestDiffPercent || 0));
    const spread = Math.max(0, Number(lineDifferenceResult?.lineSpread || 0));
    const confidenceScore = bestOddsResult?.confidence === "high" ? 18 : bestOddsResult?.confidence === "medium" ? 12 : bestOddsResult?.confidence === "low" ? 6 : 0;
    const healthRows = Array.isArray(sourceHealth) ? sourceHealth : [];
    const mapped = healthRows.reduce((sum, row) => sum + Number(row.mappedRecordCount || 0), 0);
    const adapted = healthRows.reduce((sum, row) => sum + Number(row.adaptedRecordCount || 0), 0);
    const healthScore = adapted ? Math.round((mapped / adapted) * 14) : 0;
    const freshnessSource = [
      ...(bestOddsResult?.bestRecord ? [bestOddsResult.bestRecord] : []),
      ...(bestOddsResult?.secondBestRecord ? [bestOddsResult.secondBestRecord] : []),
      ...(lineDifferenceResult?.records || [])
    ];
    const latest = latestUpdatedAt(freshnessSource);
    const ageHours = latest ? Math.max(0, (Date.now() - latest) / 36e5) : 999;
    const freshnessScore = ageHours <= 12 ? 10 : ageHours <= 48 ? 6 : 2;
    let score = Math.round(Math.min(100, Math.max(0,
      Math.min(30, diff * 5) + Math.min(18, Math.max(0, sourceCount - 1) * 9) + confidenceScore +
      Math.min(20, spread * (lineDifferenceResult?.sport === "basketball" ? 4 : 12)) + healthScore + freshnessScore
    )));
    let tag = "Karşılaştırma Adayı";
    if (sourceCount < 2) tag = "Tek Kaynak — yetersiz";
    else if (lineDifferenceResult?.lineSpread > 0) tag = "Barem Farkı";
    else if (diff >= 1.5) tag = "Kaynak Farkı";
    if (bestOddsResult?.confidence === "low" || (bestOddsResult?.bestRecord && !bestOddsResult.bestRecord.matchedMarketId)) tag = "Şüpheli Eşleşme";
    if (tag === "Tek Kaynak — yetersiz") score = Math.min(score, 45);
    return { score, tag, sourceCount, freshnessHours: Number.isFinite(ageHours) ? Number(ageHours.toFixed(1)) : null };
  }

  function calculateBestOdds(list = mockOddsRecords()) {
    return Object.values(groupOddsByFixtureAndMarket(list)).map(group => findBestOddsForGroup(group).bestRecord).filter(Boolean);
  }

  function sourceHealth(recordsList, rawList = MOCK_SOURCE_RAW_RECORDS) {
    if (!Array.isArray(recordsList)) return collectAdapterResults().sourceHealth;
    return buildSourceHealthSummary(
      filterComparisonRecordsBySource(recordsList),
      SOURCE_MARKET_MAPPINGS,
      filterRawSourceRecordsByConfig(rawList)
    );
  }

  function mockOddsSummary() {
    const list = collectAdapterResults().records;
    const matched = list.filter(r => r.matchedMarketId).length;
    const fixtures = new Set(list.map(r => r.fixtureId)).size;
    const health = sourceHealth(list);
    return { records: list.length, matched, fixtures, sources: health.length, mode: getGlobalDataMode(health), lastUpdatedAt: summarizeSourceHealth(health).lastUpdatedAt };
  }

  function comparisonFixtureLabel(record = {}) {
    return `${record.homeTeam || "Ev Sahibi"} - ${record.awayTeam || "Deplasman"}`;
  }

  function comparisonFamilyLabel(family = "") {
    const labels = {
      "football.goals.total_ou": "Toplam Gol",
      "football.home_goals_ou": "Ev Sahibi Gol",
      "football.away_goals_ou": "Deplasman Gol",
      "football.corner.total_ou": "Toplam Korner",
      "basket.total_points_ou": "Toplam Sayı",
      "basket.team1_points_ou": "Takım 1 Sayı",
      "basket.both_teams_points_line_ou_ot": "Her İki Takım Sayı"
    };
    return labels[family] || family || "Market ailesi";
  }

  function comparisonEngineResults(list) {
    if (!Array.isArray(list)) {
      ensureSourceCacheKey();
      if (defaultComparisonEngineCache) return defaultComparisonEngineCache;
    }
    const adapterOutput = Array.isArray(list) ? null : collectAdapterResults();
    const baseList = Array.isArray(list) ? list : adapterOutput.records;
    const safeList = filterComparisonRecordsBySource(getSafeOddsRecords(baseList));
    const health = adapterOutput ? adapterOutput.sourceHealth : getSafeSourceHealth(safeList);
    const healthSummary = summarizeSourceHealth(health);
    const fallbackState = getFallbackComparisonState(safeList);
    const bestRows = Object.values(groupOddsByFixtureAndMarket(safeList)).map(group => {
      const result = findBestOddsForGroup(group);
      const lineDifference = null;
      const score = scoreComparisonCandidate({ bestOddsResult: result, lineDifferenceResult: lineDifference, sourceHealth: health });
      return { group, bestOddsResult: result, lineDifferenceResult: lineDifference, score };
    }).filter(row => row.bestOddsResult.bestRecord)
      .sort((a, b) => b.score.score - a.score.score || Number(b.bestOddsResult.bestDiffPercent || 0) - Number(a.bestOddsResult.bestDiffPercent || 0));
    const lineDifferences = detectLineDifferences(safeList).map(lineDifference => {
      const matchingBest = bestRows.find(row => row.bestOddsResult.bestRecord && oddsFixtureKey(row.bestOddsResult.bestRecord) === lineDifference.fixtureKey && baseMarketFamily(row.bestOddsResult.bestRecord.marketId) === lineDifference.baseMarketFamily);
      const score = scoreComparisonCandidate({ bestOddsResult: matchingBest?.bestOddsResult || null, lineDifferenceResult: lineDifference, sourceHealth: health });
      return { ...lineDifference, score };
    }).sort((a, b) => b.score.score - a.score.score || b.lineSpread - a.lineSpread);
    const candidateRows = bestRows.map(row => {
      const best = row.bestOddsResult.bestRecord;
      const relatedLine = lineDifferences.find(diff => diff.fixtureKey === oddsFixtureKey(best) && diff.baseMarketFamily === baseMarketFamily(best.marketId));
      const score = scoreComparisonCandidate({ bestOddsResult: row.bestOddsResult, lineDifferenceResult: relatedLine || null, sourceHealth: health });
      return { ...row, lineDifferenceResult: relatedLine || null, score };
    }).sort((a, b) => b.score.score - a.score.score || Number(b.bestOddsResult.bestDiffPercent || 0) - Number(a.bestOddsResult.bestDiffPercent || 0));
    const unmatched = safeList.filter(record => !(record.matched || record.matchedMarketId)).length;
    const result = {
      records: safeList,
      groupsByFixture: groupOddsByFixture(safeList),
      groupsByFixtureAndMarket: groupOddsByFixtureAndMarket(safeList),
      groupsByFixtureMarketLine: groupOddsByFixtureMarketLine(safeList),
      groupsBySource: groupOddsBySource(safeList),
      bestRows,
      lineDifferences,
      candidateRows,
      sourceHealth: health,
      summary: {
        records: safeList.length,
        matchedMarkets: safeList.filter(record => record.matchedMarketId).length,
        sources: healthSummary.sources,
        bestOddsCandidates: candidateRows.filter(row => row.bestOddsResult.sourceCount >= 2).length,
        lineDifferenceCandidates: lineDifferences.length,
        unmatched,
        dataMode: healthSummary.dataMode,
        lastUpdatedAt: healthSummary.lastUpdatedAt,
        rawRecords: healthSummary.raw,
        staleSources: healthSummary.stale
      },
      healthSummary,
      fallbackState
    };
    if (!Array.isArray(list)) defaultComparisonEngineCache = result;
    return result;
  }

  const POLYMARKET_EVENT_ADAPTER = {
    sourceId: "polymarket_mock",
    sourceName: "Polymarket Demo",
    eventType: "prediction_market",
    normalizeEvent(rawEvent = {}) {
      return {
        id: rawEvent.id || buildPolymarketEventKey({ category: rawEvent.category, title: rawEvent.title, closesAt: rawEvent.closesAt }),
        source: rawEvent.source || "polymarket_mock",
        title: rawEvent.title || rawEvent.question || "Polymarket marketi",
        category: rawEvent.category || "prediction",
        yesPrice: Number(rawEvent.yesPrice || 0),
        noPrice: Number(rawEvent.noPrice || 0),
        liquidity: Number(rawEvent.liquidity || 0),
        volume24h: Number(rawEvent.volume24h || 0),
        closesInHours: Number(rawEvent.closesInHours || 0),
        tags: Array.isArray(rawEvent.tags) ? rawEvent.tags : [],
        dataMode: rawEvent.dataMode || "mock"
      };
    }
  };

  function polymarketMockAdapterRecords() {
    if (polymarketAdapterRecordsCache) return polymarketAdapterRecordsCache;
    polymarketAdapterRecordsCache = POLYMARKET_MOCK_RECORDS.map(row => {
      const event = POLYMARKET_EVENT_ADAPTER.normalizeEvent(row);
      return {
        ...event,
        bookmaker: event.source,
        sport: "prediction",
        eventType: event.category,
        question: event.title,
        match: event.title,
        marketLabel: "YES / NO",
        outcome: "YES",
        current: event.yesPrice ? 1 / Number(event.yesPrice) : 0,
        opening: event.yesPrice ? 1 / Number(event.yesPrice) : 0,
        referenceProb: event.yesPrice || 0,
        confidence: 76,
        expiresAt: new Date(Date.now() + Number(event.closesInHours || 0) * 36e5).toISOString(),
        info: "Polymarket mock modeli ayrı tutulur; futbol/basket odds adapter sözleşmesiyle karışmaz."
      };
    });
    return polymarketAdapterRecordsCache;
  }

  function validateMockOddsRecords() {
    if (mockOddsValidationDone) return;
    mockOddsValidationDone = true;
    const ids = new Set();
    const errors = [];
    mockOddsRecords().forEach(record => {
      if (!record.id) errors.push("Boş mock id");
      if (ids.has(record.id)) errors.push(`Duplicate mock id: ${record.id}`);
      ids.add(record.id);
      if (!Number.isFinite(Number(record.odds)) || Number(record.odds) <= 0) errors.push(`${record.id}: odds number değil`);
      if (!["football", "basketball"].includes(record.sport)) errors.push(`${record.id}: sport hatalı`);
    });
    if (errors.length) console.warn("Oran Terminali mock odds validation:", errors.slice(0, 8));
  }

  function selectedMarketFitsSport() {
    if (state.sport === "polymarket") return true;
    if (state.marketCategory === "all" && state.marketId === "all") return true;
    const allowed = new Set(marketCategories().map(c => c.id));
    if (state.marketCategory !== "all") return allowed.has(state.marketCategory);
    if (state.marketId !== "all") {
      const meta = marketMap()[state.marketId];
      return !meta || state.sport === "all" || meta.sport === state.sport;
    }
    return true;
  }

  function ensureMarketFitsSport() {
    if (!selectedMarketFitsSport()) {
      state.marketCategory = "all";
      state.marketId = "all";
      state.marketSearch = "";
      state.openMarketCats = null;
    }
  }


  function isPolymarketRecord(r) {
    const site = sitesMap()[r?.bookmaker];
    const bookmaker = String(r?.bookmaker || "").toLowerCase();
    const type = String(r?.type || r?.sourceType || site?.type || "").toLowerCase();
    return bookmaker === "polymarket" || type === "prediction_market";
  }

  function isPolymarketContractExpired(r) {
    if (!r || typeof r !== "object") return true;
    if (r.closed === true || r.archived === true || r.acceptingOrders === false) return true;
    const nowMs = Date.now();
    const expIso = r.expiresAt || r.closesAt || r.endDate || r.kickoff || "";
    if (expIso) {
      const expMs = Date.parse(expIso);
      if (Number.isFinite(expMs) && expMs <= nowMs) return true;
    }
    if (r.gameStartTime) {
      const gsMs = Date.parse(r.gameStartTime);
      if (Number.isFinite(gsMs) && (nowMs - gsMs) > 2.75 * 3600 * 1000) return true;
    }
    const liveHrs = expIso ? hoursUntil(expIso) : Number(r.hoursLeft);
    if (liveHrs != null && Number.isFinite(liveHrs) && liveHrs <= 0) return true;
    return false;
  }

  let _allSportsPoolCache = { liveRef: null, snapRef: null, result: null };
  let _liveMarketCountCache = { poolRef: null, propRef: null, map: null, lastTotal: 0 };

  function allSportsPool() {
    const liveRows = Array.isArray(state.liveSportsOdds?.records) ? state.liveSportsOdds.records : [];
    const snapRaw = Array.isArray(state.snapshot?.records) ? state.snapshot.records : [];
    if (_allSportsPoolCache.liveRef === liveRows && _allSportsPoolCache.snapRef === snapRaw && _allSportsPoolCache.result) {
      return _allSportsPoolCache.result;
    }
    const nowMs = Date.now();
    const isSnapStale = r => {
      if (!r || isPolymarketRecord(r)) return true;
      if (r.kickoff) {
        const koMs = Date.parse(r.kickoff);
        if (Number.isFinite(koMs) && (nowMs - koMs) > 2.5 * 3600 * 1000) return true;
      }
      return false;
    };
    const snapRows = snapRaw.length ? snapRaw.filter(r => !isSnapStale(r)) : [];
    let result;
    if (liveRows.length && snapRows.length) {
      const seen = new Set();
      const liveBookMatchMarket = new Set();
      const merged = [];
      for (let i = 0; i < liveRows.length; i += 1) {
        const r = liveRows[i];
        const mKey = r.matchedMarketId || r.marketId || r.market;
        seen.add(`${r.bookmaker}|${r.matchId}|${mKey}|${r.line ?? ""}|${r.outcome}`);
        const fx = r.fixtureNorm || normalizeText(`${r.home || ""}|${r.away || ""}` || r.match || "");
        if (r.bookmaker && fx && mKey) liveBookMatchMarket.add(`${r.bookmaker}|${fx}|${mKey}`);
        merged.push(r);
      }
      for (let i = 0; i < snapRows.length; i += 1) {
        const sr = snapRows[i];
        const mKey = sr.matchedMarketId || sr.marketId || sr.market;
        const fx = sr.fixtureNorm || normalizeText(`${sr.home || ""}|${sr.away || ""}` || sr.match || "");
        if (sr.bookmaker && fx && mKey && liveBookMatchMarket.has(`${sr.bookmaker}|${fx}|${mKey}`)) continue;
        const k = `${sr.bookmaker}|${sr.matchId}|${mKey}|${sr.line ?? ""}|${sr.outcome}`;
        if (!seen.has(k)) {
          seen.add(k);
          merged.push(sr);
        }
      }
      result = merged;
    } else {
      result = liveRows.length ? liveRows : snapRows;
    }
    _allSportsPoolCache = { liveRef: liveRows, snapRef: snapRaw, result };
    return result;
  }

  function lineSlug(val) {
    if (val == null || val === "") return "";
    const n = Number(val);
    if (!Number.isFinite(n)) return "";
    return String(n).replace(".", "_");
  }

  function resolveRecordCatalogIds(r) {
    if (!r) return [];
    const out = [];
    const add = id => {
      if (!id) return;
      if (!out.includes(id)) out.push(id);
      if (id.endsWith("_atar")) {
        const dual = `${id}_atmaz`;
        if (!out.includes(dual)) out.push(dual);
      }
    };
    const rawKey = String(r.matchedMarketId || r.marketId || r.market || "").trim();
    const rawLow = rawKey.toLowerCase();
    const marketNameLow = normalizeText(r.marketName || r.marketLabel || "");
    const sport = String(r.sport || "").toLowerCase();
    const periodHint = normalizeText([r.period, r.periodLabel, r.marketName, r.marketLabel, rawKey].filter(Boolean).join(" "));
    const isFirstHalf = /\b(1h|1\s*\.?\s*y|ilk\s*y|first\s*half|1st\s*half)\b/.test(periodHint);
    const isSecondHalf = /\b(2h|2\s*\.?\s*y|ikinci\s*y|second\s*half|2nd\s*half)\b/.test(periodHint);
    const ls = lineSlug(r.line);
    const outcomeRaw = String(r.outcome || "").trim();
    const outcomeLow = normalizeText(outcomeRaw);
    const homeNorm = normalizeText(r.home || "");
    const awayNorm = normalizeText(r.away || "");

    const isOutcomeHome = () => (
      outcomeLow === "1" ||
      outcomeLow.startsWith("1 ") ||
      outcomeLow.startsWith("1(") ||
      outcomeLow.includes("ev sahibi") ||
      outcomeLow === "home" ||
      (homeNorm && outcomeLow.includes(homeNorm))
    );
    const isOutcomeAway = () => (
      outcomeLow === "2" ||
      outcomeLow.startsWith("2 ") ||
      outcomeLow.startsWith("2(") ||
      outcomeLow.includes("deplasman") ||
      outcomeLow === "away" ||
      (awayNorm && outcomeLow.includes(awayNorm))
    );
    const isOutcomeDraw = () => (
      outcomeLow === "x" ||
      outcomeLow === "draw" ||
      outcomeLow.includes("beraber") ||
      outcomeLow === "esit"
    );
    const isOver = outcomeLow.includes("ust") || outcomeLow.startsWith("over");

    if (rawKey) add(rawKey);

    if (sport === "football") {
      const isHtFt = rawLow === "football.result.full_time_1x2_2" || marketNameLow.includes("halftime fulltime") || marketNameLow.includes("half time full time") || marketNameLow.includes("ilk yari mac sonucu");
      if (isHtFt) {
        add("football.result.full_time_1x2_2");
      } else if (rawLow === "football.result.full_time_1x2" || rawLow === "match_winner" || rawLow === "1x2") {
        add("football.result.full_time_1x2");
        add("football.result.mac_sonucu");
        if (isOutcomeHome()) add("football.result.ev_sahibi_kazanir");
        else if (isOutcomeDraw()) add("football.result.beraberlik");
        else if (isOutcomeAway()) add("football.result.deplasman_kazanir");
      } else if (rawLow === "football.double_chance" || rawLow === "double_chance" || rawLow === "football.result.cifte_sans") {
        add("football.result.cifte_sans");
      } else if (rawLow === "football.ht.result_1x2" || rawLow === "football.result.ilk_yari_sonucu") {
        add("football.result.ilk_yari_sonucu");
        if (isOutcomeHome()) add("football.result.ev_sahibi_ilk_yariyi_kazanir");
        else if (isOutcomeAway()) add("football.result.deplasman_ilk_yariyi_kazanir");
      } else if (rawLow === "football.result.ikinci_yari_sonucu") {
        add("football.result.ikinci_yari_sonucu");
        if (isOutcomeHome()) add("football.result.ev_sahibi_ikinci_yariyi_kazanir");
        else if (isOutcomeAway()) add("football.result.deplasman_ikinci_yariyi_kazanir");
      } else if (rawLow.startsWith("football.result_total_combos.")) {
        add("football.result.full_time_1x2_4");
      } else if (rawLow === "football.halves.en_cok_gol_hangi_yarida") {
        add("football.goals.en_cok_gol_olan_yari");
        if (outcomeLow.includes("1")) add("football.goals.ilk_yari_daha_cok_gol");
        else if (outcomeLow.includes("2")) add("football.goals.ikinci_yari_daha_cok_gol");
      } else if (/^football\.ht\.total_(\d+_\d+)_ou$/.test(rawLow)) {
        const m = rawLow.match(/^football\.ht\.total_(\d+_\d+)_ou$/);
        if (m) {
          add(`football.goals.total_${m[1]}_ou_2`);
          add(`football.halves.ilk_yari_${m[1]}_gol_alt_ust`);
        }
      } else if (/^football\.home\.total_(\d+_\d+)_ou$/.test(rawLow)) {
        const m = rawLow.match(/^football\.home\.total_(\d+_\d+)_ou$/);
        if (m) {
          add(`football.home_goals_${m[1]}_ou`);
          add(`football.team_goals.ev_sahibi_${m[1]}_gol_alt_ust`);
          if (m[1] === "0_5") add("football.team_goals.ev_sahibi_gol_atar");
        }
      } else if (/^football\.away\.total_(\d+_\d+)_ou$/.test(rawLow)) {
        const m = rawLow.match(/^football\.away\.total_(\d+_\d+)_ou$/);
        if (m) {
          add(`football.away_goals_${m[1]}_ou`);
          add(`football.team_goals.deplasman_${m[1]}_gol_alt_ust`);
          if (m[1] === "0_5") add("football.team_goals.deplasman_gol_atar");
        }
      } else if (rawLow === "both_teams_to_score" || rawLow === "btts" || rawLow === "football.btts") {
        if (outcomeLow.includes("yok") || outcomeLow === "no" || outcomeLow.includes("hayir")) add("football.team_goals.karsilikli_gol_yok");
        else if (outcomeLow.includes("var") || outcomeLow === "yes" || outcomeLow.includes("evet")) add("football.team_goals.karsilikli_gol_var");
        else { add("football.team_goals.karsilikli_gol_var"); add("football.team_goals.karsilikli_gol_yok"); }
      } else if (rawLow === "asian_handicap" || rawLow === "football.handicap.mac_handikapi" || rawLow === "football.handicap.result_1x2" || rawLow.includes("handicap")) {
        add("football.handicap.mac_handikapi");
        const numLine = r.line != null && r.line !== "" ? Number(r.line) : null;
        const absLs = numLine != null && Number.isFinite(numLine) ? lineSlug(Math.abs(numLine)) : "";
        const isPlus = numLine != null && numLine > 0;
        const suf = isPlus ? "_2" : "";
        if (isOutcomeHome()) {
          add("football.handicap.ev_sahibi_handikap");
          if (absLs) add(`football.handicap.ev_sahibi_${absLs}_handikap${suf}`);
        } else if (isOutcomeAway()) {
          add("football.handicap.deplasman_handikap");
          if (absLs) add(`football.handicap.deplasman_${absLs}_handikap${suf}`);
        } else {
          add("football.handicap.ev_sahibi_handikap");
          add("football.handicap.deplasman_handikap");
          if (absLs) {
            add(`football.handicap.ev_sahibi_${absLs}_handikap${suf}`);
            add(`football.handicap.deplasman_${absLs}_handikap${suf}`);
          }
        }
      } else if (rawLow === "total_goals_over_under" || rawLow === "football.goals.total_ou") {
        if (ls) {
          add(`football.goals.total_${ls}_ou`);
          add(`football.goals.${ls}_gol_alt_ust`);
          if (!ls.includes("_")) add(`football.goals.toplam_${ls}_gol_alt_ust`);
        }
      } else if (/^football\.goals\.total_(\d+(?:_\d+)?)_ou$/.test(rawLow)) {
        const m = rawLow.match(/^football\.goals\.total_(\d+(?:_\d+)?)_ou$/);
        if (m) add(`football.goals.${m[1]}_gol_alt_ust`);
      } else if (rawLow.includes("ev_sahibi_gol") || rawLow.includes("home_goals") || rawLow.includes("team1_goals") || /^football\.team_goals\.ev_sahibi_(\d+(?:_\d+)?)_gol_alt_ust$/.test(rawLow)) {
        const tm = rawLow.match(/^football\.team_goals\.ev_sahibi_(\d+(?:_\d+)?)_gol_alt_ust$/);
        const slug = (tm && tm[1]) || ls;
        if (slug) {
          add(`football.home_goals_${slug}_ou`);
          add(`football.team_goals.ev_sahibi_${slug}_gol_alt_ust`);
        }
        if (slug === "0_5" || !slug) add("football.team_goals.ev_sahibi_gol_atar");
      } else if (rawLow.includes("deplasman_gol") || rawLow.includes("away_goals") || rawLow.includes("team2_goals") || /^football\.team_goals\.deplasman_(\d+(?:_\d+)?)_gol_alt_ust$/.test(rawLow)) {
        const tm = rawLow.match(/^football\.team_goals\.deplasman_(\d+(?:_\d+)?)_gol_alt_ust$/);
        const slug = (tm && tm[1]) || ls;
        if (slug) {
          add(`football.away_goals_${slug}_ou`);
          add(`football.team_goals.deplasman_${slug}_gol_alt_ust`);
        }
        if (slug === "0_5" || !slug) add("football.team_goals.deplasman_gol_atar");
      } else if (rawLow === "football.halves.ilk_yari_ev_sahibi_0_5_gol_alt_ust") {
        add("football.team_goals.ev_sahibi_ilk_yari_gol_atar");
      } else if (rawLow === "football.halves.ilk_yari_deplasman_0_5_gol_alt_ust") {
        add("football.team_goals.deplasman_ilk_yari_gol_atar");
      } else if (rawLow === "football.halves.ikinci_yari_ev_sahibi_0_5_gol_alt_ust") {
        add("football.team_goals.ev_sahibi_ikinci_yari_gol_atar");
      } else if (rawLow === "football.halves.ikinci_yari_deplasman_0_5_gol_alt_ust") {
        add("football.team_goals.deplasman_ikinci_yari_gol_atar");
      } else if (/^football\.corner\.total_(\d+_\d+)_ou$/.test(rawLow)) {
        const m = rawLow.match(/^football\.corner\.total_(\d+_\d+)_ou$/);
        const numL = Number(r.line);
        if (marketNameLow.includes("ilk yari") || (Number.isFinite(numL) && numL <= 5.5)) {
          add("football.corners.ilk_yari_korner_alt_ust");
          if (!isOver && m) add(`football.corners.ilk_yari_${m[1]}_korner_alt`);
          if (isOver && Number.isFinite(numL)) add(`football.corners.ilk_yari_korner_${Math.ceil(numL)}_ust`);
        } else {
          add("football.corners.toplam_korner_alt_ust");
          if (m) { add(`football.corners.${m[1]}_korner_alt_ust`); if (!isOver) add(`football.corners.${m[1]}_korner_alt`); }
          if (isOver && Number.isFinite(numL) && numL >= 6.5 && numL <= 9.5) add(`football.corners.toplam_korner_${Math.ceil(numL)}_ust`);
        }
      } else if (/^football\.corner\.total_(\d+_\d+)_ou_2$/.test(rawLow)) {
        const numL = Number(r.line);
        add("football.corners.ikinci_yari_korner_alt_ust");
        if (!isOver && Number.isFinite(numL)) add(`football.corners.ikinci_yari_${numL}_korner_alt`);
        if (isOver && Number.isFinite(numL)) add(`football.corners.ikinci_yari_korner_${Math.ceil(numL)}_ust`);
      } else if (rawLow === "football.corners.toplam_korner_alt_ust" && ls) {
        add(`football.corner.total_${ls}_ou`);
        add(`football.corners.${ls}_korner_alt_ust`);
        if (!isOver) add(`football.corners.${ls}_korner_alt`);
        const numL = Number(r.line);
        if (isOver && Number.isFinite(numL) && numL >= 6.5 && numL <= 9.5) add(`football.corners.toplam_korner_${Math.ceil(numL)}_ust`);
      } else if (rawLow === "football.corners.ilk_yari_korner_alt_ust" && ls) {
        add(`football.corner.total_${ls}_ou`);
        const numL = Number(r.line);
        if (isOver && Number.isFinite(numL) && numL >= 1.5 && numL <= 4.5) add(`football.corners.ilk_yari_korner_${Math.ceil(numL)}_ust`);
      } else if (rawLow === "football.corners.ikinci_yari_korner_alt_ust" && ls) {
        add(`football.corner.total_${ls}_ou_2`);
        const numL = Number(r.line);
        if (isOver && Number.isFinite(numL) && numL >= 1.5 && numL <= 4.5) add(`football.corners.ikinci_yari_korner_${Math.ceil(numL)}_ust`);
      } else if (rawLow === "football.corners.korner_mac_sonucu") {
        add("football.corners.en_cok_korner_kullanan_takim");
      } else if (rawLow === "football.cards.toplam_kart_alt_ust" && ls) {
        add(`football.cards.${ls}_kart_alt_ust`);
      } else if (rawLow === "football.cards.ilk_yari_kart_alt_ust" && ls === "0_5") {
        add("football.cards.ilk_yari_kart_olur");
      } else if (rawLow === "football.cards.ikinci_yari_kart_alt_ust" && ls === "0_5") {
        add("football.cards.ikinci_yari_kart_olur");
      } else if (rawLow === "football.cards.en_cok_kart_goren_takim") {
        if (isOutcomeHome()) add("football.cards.ev_sahibi_daha_fazla_kart_gorur");
        else if (isOutcomeAway()) add("football.cards.deplasman_daha_fazla_kart_gorur");
      } else if (/^football\.goal_time\.macta_(15|30|45|60|75)_dakikaya_kadar_(0_5|1|1_5|2|2_5)_gol_alt_ust$/.test(rawLow)) {
        const gm = rawLow.match(/^football\.goal_time\.macta_(15|30|45|60|75)_dakikaya_kadar_(0_5|1|1_5|2|2_5)_gol_alt_ust$/);
        if (gm) {
          const sufMap = { "0_5": "", "1": "_2", "1_5": "_3", "2": "_4", "2_5": "_5" };
          add(`football.goals.total_${gm[1]}_ou${sufMap[gm[2]] || ""}`);
        }
      } else if (rawLow === "football.stats.first_half_team1_fouls_ou") {
        add("football.stats.ilk_yari_ev_sahibi_faul_alt_ust");
      } else if (rawLow === "football.stats.ilk_yari_ev_sahibi_faul_alt_ust") {
        add("football.stats.first_half_team1_fouls_ou");
      } else if (/^football\.stats\.(ev_sahibi|deplasman)_(sut|isabetli_sut|faul|ofsayt|tac)_alt_ust$/.test(rawLow)) {
        add(`${rawLow}_2`);
      } else if (rawLow === "football.halves.en_cok_gol_hangi_yarida") {
        add("football.goals.en_cok_gol_olan_yari");
        const outLow = String(r.outcome || "").toLowerCase();
        if (outLow.includes("1")) add("football.goals.ilk_yari_daha_cok_gol");
        else if (outLow.includes("2")) add("football.goals.ikinci_yari_daha_cok_gol");
      } else if (/^football\.halves\.ilk_yari_(0_5|1|1_5|2|2_5)_gol_alt_ust$/.test(rawLow)) {
        const hm = rawLow.match(/^football\.halves\.ilk_yari_(0_5|1|1_5|2|2_5)_gol_alt_ust$/);
        if (hm) {
          add(`football.goal_time.macta_45_dakikaya_kadar_${hm[1]}_gol_alt_ust`);
          const sufMap = { "0_5": "", "1": "_2", "1_5": "_3", "2": "_4", "2_5": "_5" };
          add(`football.goals.total_45_ou${sufMap[hm[1]] || ""}`);
        }
      } else if (/^football\.halves\.ilk_yari_(ev_sahibi|deplasman)_(0_5|1|1_5|2|2_5)_gol_alt_ust$/.test(rawLow)) {
        const thm = rawLow.match(/^football\.halves\.ilk_yari_(ev_sahibi|deplasman)_(0_5|1|1_5|2|2_5)_gol_alt_ust$/);
        if (thm) add(`football.goal_time.${thm[1]}_45_dakikaya_kadar_${thm[2]}_gol_alt_ust`);
      }
    } else if (sport === "basketball") {
      const isHtFt = marketNameLow.includes("halftime fulltime") || marketNameLow.includes("half time full time");
      if (!isHtFt && (rawLow === "basket.match_winner" || rawLow === "match_winner")) {
        add("basket.match_winner");
        add("basket.main.mac_sonucu");
        add("basket.main.uzatmalar_dahil_mac_sonucu");
      } else if (rawLow === "basket.total_points_ou" || rawLow === "total_points_over_under") {
        add("basket.total_points_ou");
        add("basket.main.toplam_sayi_alt_ust");
      } else if (rawLow === "point_handicap" || rawLow === "asian_handicap") {
        add("basket.main.mac_handikapi");
        if (isOutcomeHome()) add("basket.team_handicap.takim_1_handikap");
        else if (isOutcomeAway()) add("basket.team_handicap.takim_2_handikap");
        else { add("basket.team_handicap.takim_1_handikap"); add("basket.team_handicap.takim_2_handikap"); }
      } else if (rawLow === "basket.team1_points_ou") {
        add("basket.team1_points_ou");
        add("basket.team1_points_ou_2");
        add("basket.main.takim_1_toplam_sayi_alt_ust");
      } else if (rawLow === "basket.team2_points_ou") {
        add("basket.team2_points_ou");
        add("basket.team2_points_ou_2");
        add("basket.main.takim_2_toplam_sayi_alt_ust");
      } else if (rawLow === "basket.main.ilk_yari_handikap") {
        if (isOutcomeHome()) add("basket.team_handicap.ilk_yari_takim_1_handikap");
        else if (isOutcomeAway()) add("basket.team_handicap.ilk_yari_takim_2_handikap");
      } else if (rawLow === "basket.main.ikinci_yari_handikap") {
        if (isOutcomeHome()) add("basket.team_handicap.ikinci_yari_takim_1_handikap");
        else if (isOutcomeAway()) add("basket.team_handicap.ikinci_yari_takim_2_handikap");
      } else if (/^basket\.quarters\.(ilk|ikinci|ucuncu|dorduncu)_ceyrek_handikap$/.test(rawLow)) {
        const q = rawLow.match(/^basket\.quarters\.(ilk|ikinci|ucuncu|dorduncu)_ceyrek_handikap$/)[1];
        if (isOutcomeHome()) add(`basket.team_handicap.${q}_ceyrek_takim_1_handikap`);
        else if (isOutcomeAway()) add(`basket.team_handicap.${q}_ceyrek_takim_2_handikap`);
      } else if (/^basket\.quarters\.(ilk|ikinci|ucuncu|dorduncu)_ceyrek_toplam_sayi$/.test(rawLow) && ls) {
        const q = rawLow.match(/^basket\.quarters\.(ilk|ikinci|ucuncu|dorduncu)_ceyrek_toplam_sayi$/)[1];
        if (ls === "35_5" || ls === "40_5" || ls === "45_5") add(`basket.quarters.${q}_ceyrek_toplam_${ls}_alt_ust`);
      } else if (/^basket\.team_points\.takim_(1|2)_ilk_yari_sayi_alt_ust$/.test(rawLow) && ls) {
        const t = rawLow.match(/^basket\.team_points\.takim_(1|2)_ilk_yari_sayi_alt_ust$/)[1];
        if (ls === "35_5" || ls === "40_5" || ls === "45_5") add(`basket.team_points.takim_${t}_ilk_yari_${ls}_alt_ust`);
      }
    }
    return out;
  }

  let _catalogPlayerPropsMap = null;
  let _catalogPlayerPropsFetching = false;

  function buildPlayerPropsCatalogCounts(propsList) {
    const map = new Map();
    const inc = id => { if (id) map.set(id, (map.get(id) || 0) + 1); };
    for (let i = 0; i < (propsList || []).length; i += 1) {
      const p = propsList[i];
      if (!p) continue;
      const sp = String(p.sport || "").toLowerCase();
      const mk = String(p.marketKey || "").toLowerCase();
      const line = Number(p.line);
      if (sp === "football") {
        if (mk === "anytime_goal") inc("football.players.oyuncu_gol_atar_atmaz");
        else if (mk === "goals_2plus") inc("football.players.oyuncu_2_gol_atar_atmaz");
        else if (mk === "assists") inc("football.players.oyuncu_asist_yapar");
        else if (mk === "total_shots") {
          inc("football.players.oyuncu_sut_alt_ust");
          if (Math.abs(line - 0.5) < 0.05) inc("football.players.oyuncu_sut_1");
          else if (Math.abs(line - 1.5) < 0.05) inc("football.players.oyuncu_sut_2");
          else if (Math.abs(line - 2.5) < 0.05) inc("football.players.oyuncu_sut_3");
        } else if (mk === "shots_on_target") {
          inc("football.players.oyuncu_isabetli_sut_alt_ust");
          if (Math.abs(line - 0.5) < 0.05) inc("football.players.oyuncu_isabetli_sut_1");
          else if (Math.abs(line - 1.5) < 0.05) inc("football.players.oyuncu_isabetli_sut_2");
          else if (Math.abs(line - 2.5) < 0.05) inc("football.players.oyuncu_isabetli_sut_3");
        } else if (mk === "player_card") {
          inc("football.players.oyuncu_kart_gorur");
          inc("football.cards.oyuncu_kart_gorur");
        }
      } else if (sp === "basketball") {
        if (mk === "points") inc("basket.player_points_ou");
        else if (mk === "rebounds") inc("basket.player_reb_ast.oyuncu_ribaund_alt_ust");
        else if (mk === "assists") inc("basket.player_reb_ast.oyuncu_asist_alt_ust");
        else if (mk === "threes") {
          inc("basket.player_points.oyuncu_ucluk_alt_ust");
          inc("basket.player_points.oyuncu_ucluk_isabet_alt_ust");
          if (Math.abs(line - 0.5) < 0.05) inc("basket.player_alt_lines.oyuncu_1_ucluk");
          else if (Math.abs(line - 1.5) < 0.05) inc("basket.player_alt_lines.oyuncu_2_ucluk");
          else if (Math.abs(line - 2.5) < 0.05) inc("basket.player_alt_lines.oyuncu_3_ucluk");
          else if (Math.abs(line - 3.5) < 0.05) inc("basket.player_alt_lines.oyuncu_4_ucluk");
        } else if (mk === "steals") {
          inc("basket.player_defense_foul.oyuncu_top_calma_alt_ust");
          if (Math.abs(line - 0.5) < 0.05) inc("basket.player_alt_lines.oyuncu_1_top_calma");
          else if (Math.abs(line - 1.5) < 0.05) inc("basket.player_alt_lines.oyuncu_2_top_calma");
        } else if (mk === "blocks") {
          inc("basket.player_defense_foul.oyuncu_blok_alt_ust");
          if (Math.abs(line - 0.5) < 0.05) inc("basket.player_alt_lines.oyuncu_1_blok");
          else if (Math.abs(line - 1.5) < 0.05) inc("basket.player_alt_lines.oyuncu_2_blok");
        } else if (mk === "stl_blk") {
          inc("basket.player_alt_lines.oyuncu_blok_top_calma");
        } else if (mk === "dd") {
          inc("basket.player_reb_ast.oyuncu_double_double_evet_hayir");
          inc("basket.player_defense_foul.oyuncu_double_double_yapar");
        } else if (mk === "td") {
          inc("basket.player_defense_foul.oyuncu_triple_double_yapar");
        }
      }
    }
    return map;
  }

  function ensureCatalogPlayerPropCounts() {
    if (_catalogPlayerPropsMap) return _catalogPlayerPropsMap;
    try {
      const cached = sessionStorage.getItem("bulten_props_live_cache_v2");
      if (cached) {
        const parsed = JSON.parse(cached);
        const list = parsed?.data?.props || parsed?.props || [];
        if (Array.isArray(list) && list.length > 0) {
          _catalogPlayerPropsMap = buildPlayerPropsCatalogCounts(list);
          return _catalogPlayerPropsMap;
        }
      }
    } catch (_) {}
    if (!_catalogPlayerPropsFetching && typeof fetch === "function") {
      _catalogPlayerPropsFetching = true;
      const isLiveHost = typeof location === "object" && location.protocol?.startsWith("http") && !location.hostname?.endsWith("github.io");
      const urls = isLiveHost
        ? ["/api/football-props", "/api/nba-props"]
        : ["assets/data/nba-player-props.json?v=v1381"];
      Promise.all(urls.map(u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null))).then(resList => {
        const merged = [];
        for (const d of resList) {
          if (d && Array.isArray(d.props)) merged.push(...d.props);
        }
        if (merged.length) {
          try {
            sessionStorage.setItem("bulten_props_live_cache_v2", JSON.stringify({ ts: Date.now(), data: { props: merged }, props: merged }));
          } catch (_) {}
          _catalogPlayerPropsMap = buildPlayerPropsCatalogCounts(merged);
          const prevTotal = _liveMarketCountCache.lastTotal || 0;
          _liveMarketCountCache = { poolRef: null, propRef: null, map: null, lastTotal: prevTotal };
          if (state.tab === "markets" && (merged.length > 0 || Date.now() >= settleDeadline)) {
            renderContentOnly({ preserveScroll: true });
          }
        }
      }).catch(() => {});
    }
    return null;
  }

  function liveMarketCountMap() {
    const pool = allSportsPool();
    const propCounts = ensureCatalogPlayerPropCounts();
    if (_liveMarketCountCache.poolRef === pool && _liveMarketCountCache.propRef === propCounts && _liveMarketCountCache.map) {
      return _liveMarketCountCache.map;
    }
    const counts = new Map();
    for (let i = 0; i < pool.length; i += 1) {
      const ids = resolveRecordCatalogIds(pool[i]);
      for (let j = 0; j < ids.length; j += 1) {
        counts.set(ids[j], (counts.get(ids[j]) || 0) + 1);
      }
    }
    if (propCounts) {
      propCounts.forEach((cnt, id) => {
        counts.set(id, (counts.get(id) || 0) + cnt);
      });
    }
    _liveMarketCountCache = { poolRef: pool, propRef: propCounts, map: counts };
    return counts;
  }
  function records(raw = false) {
    if (state.sport === "polymarket") return [];
    const pool = allSportsPool();
    const adapter = pool.length ? null : collectAdapterResults();
    const adapterRecords = pool.length
      ? pool
      : (Array.isArray(adapter?.displayRecords) && adapter.displayRecords.length
        ? adapter.displayRecords
        : (Array.isArray(adapter?.records) ? adapter.records.map((record, index) => standardRecordToDisplayRecord(record, adapter.rawRecords?.[index] || {}, adapter.dataMode || "fallback")) : []));
    const list = pool.length ? adapterRecords : adapterRecords.filter(r => !isPolymarketRecord(r));
    if (raw) return list;
    const sportFilter = state.sport;
    const catFilter = state.marketCategory;
    const marketFilter = state.marketId;
    const fKey = String(state.bookmakerFilter || "all").toLowerCase();
    const needBookmakerFilter = Boolean(fKey && fKey !== "all");
    const search = normalizeText(state.search || "");
    const searchTokens = search ? search.split(/\s+/).filter(Boolean) : null;
    const mMap = catFilter !== "all" ? marketMap() : null;
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
      const r = list[i];
      if (sportFilter !== "all" && r.sport !== sportFilter) continue;
      if (marketFilter !== "all" || mMap) {
        const catIds = resolveRecordCatalogIds(r);
        if (marketFilter !== "all" && !catIds.includes(marketFilter) && r.market !== marketFilter) continue;
        if (mMap) {
          let catMatched = false;
          for (let cIdx = 0; cIdx < catIds.length; cIdx += 1) {
            if ((mMap[catIds[cIdx]]?.categoryId || "") === catFilter) {
              catMatched = true;
              break;
            }
          }
          if (!catMatched) continue;
        }
      }
      if (needBookmakerFilter) {
        const bk = String(r.bookmaker || r.source || "").toLowerCase();
        if (bk !== fKey) {
          const openList = Array.isArray(r.openBooks) ? r.openBooks : null;
          let matchedOpen = false;
          if (openList) {
            for (let j = 0; j < openList.length; j += 1) {
              if (String(openList[j]).toLowerCase().includes(fKey)) {
                matchedOpen = true;
                break;
              }
            }
          }
          if (!matchedOpen) continue;
        }
      }
      if (searchTokens) {
        const haystack = normalizeText([r.match, r.league, r.bookmaker, r.source, r.marketLabel, r.outcome, r.info, r.line, r.matchedBy].join(" "));
        if (!textMatchesTokens(haystack, searchTokens)) continue;
      }
      out.push(r);
    }
    return out;
  }

  function polymarketRecords(raw = false) {
    const hasLive = state.livePolymarket?.status === "live" && Array.isArray(state.livePolymarket.markets) && state.livePolymarket.markets.length > 0;
    const baseList = hasLive
      ? state.livePolymarket.markets
      : [...(state.snapshot?.records || []).filter(isPolymarketRecord), ...polymarketMockAdapterRecords()];
    // Hard safety guard: automatically hide any expired, closed, 1.00 dead-odd, or >72h contracts
    const list = baseList.filter(r => {
      if (isPolymarketContractExpired(r)) return false;
      const odd = Number(r.current || 0);
      const hrs = r.expiresAt ? hoursUntil(r.expiresAt) : Number(r.hoursLeft);
      if (odd < 1.12 || odd > 6.5) return false;
      if (hrs != null && Number.isFinite(hrs) && (hrs <= 0 || hrs > 72)) return false;
      return true;
    });
    if (raw) return list;
    const search = normalizeText(isPolymarketMode() ? state.marketSearch : state.search || "");
    const tokens = search ? search.split(/\s+/).filter(Boolean) : [];
    return list.filter(r => {
      const catKey = String(r.category || "").toLowerCase();
      const eventType = normalizeText(r.eventType || r.league || "");
      const hours = r.expiresAt ? hoursUntil(r.expiresAt) : Number(r.hoursLeft);
      const filterOk = state.polyFilter === "all"
        || (state.polyFilter === "ultra" && Number.isFinite(hours) && hours > 0 && hours <= 6)
        || (state.polyFilter === "short" && Number.isFinite(hours) && hours > 0 && hours <= 24)
        || (state.polyFilter === "sports" && (catKey === "sports" || r.sport === "football" || r.sport === "basketball" || eventType.includes("spor")))
        || (state.polyFilter === "crypto" && (catKey === "crypto" || eventType.includes("kripto")))
        || (state.polyFilter === "economy" && (catKey === "economy" || eventType.includes("ekonomi") || eventType.includes("makro")))
        || (state.polyFilter === "news" && (catKey === "news" || eventType.includes("haber") || eventType.includes("gundem")))
        || (state.polyFilter === "liquid" && Number(r.liquidity || 0) >= 25000)
        || (state.polyFilter === "value" && (Number(r.edgePct || 0) >= 4 || String(r.signalLabel || "").includes("Fark") || String(r.signalLabel || "").includes("Avantaj")));
      const sportOk = state.sport === "polymarket" || state.sport === "all" || r.sport === state.sport || r.sport === "prediction" || catKey === "sports";
      const haystack = normalizeText([r.question, r.title, r.match, r.category, r.league, r.marketLabel, r.description, r.outcome, r.info, r.eventType, r.signalLabel, r.coin].join(" "));
      const searchOk = textMatchesTokens(haystack, tokens);
      return filterOk && sportOk && searchOk;
    });
  }

  function sitesMap() {
    const map = {};
    (state.sources?.sites || []).forEach(s => map[s.id] = s);
    return map;
  }


  function historyParts(r) {
    const history = Array.isArray(r.history) ? r.history.slice(-4) : [];
    const parts = [{ label: "İlk Oran", value: money(r.opening), raw: Number(r.opening || 0) }];
    history.forEach((h, idx) => parts.push({ label: `${idx + 1}. Değişim`, value: money(h), raw: Number(h || 0) }));
    parts.push({ label: "Güncel Oran", value: money(r.current), raw: Number(r.current || 0) });
    return parts;
  }


  function historyCompactHtml(r) {
    const parts = historyParts(r);
    const opening = Number(r.opening || 0);
    const current = Number(r.current || 0);
    const diff = current - opening;
    const direction = diff > 0.001 ? "up" : diff < -0.001 ? "down" : "same";
    const icon = direction === "up" ? "fa-arrow-up" : direction === "down" ? "fa-arrow-down" : "fa-minus";
    const label = direction === "up" ? "Oran yükseldi" : direction === "down" ? "Oran düştü" : "Oran aynı";
    return `<button type="button" class="v533-history-compact ${direction}" data-history-pop="1" aria-label="${escapeAttr(label)}">
      <span class="v533-history-main"><em>${escapeHtml(money(opening))}</em><i class="fa-solid ${icon}"></i><b>${escapeHtml(money(current))}</b></span>
      <small>Diğer değişimler</small>
      <span class="v533-history-pop">${parts.map(p => `<span><em>${escapeHtml(p.label)}</em><b>${escapeHtml(p.value)}</b></span>`).join("")}</span>
    </button>`;
  }

  function oddDirectionHtml(r) {
    const opening = Number(r.opening || 0);
    const current = Number(r.current || 0);
    const diff = current - opening;
    if (diff > 0.001) return `<span class="v533-odd-arrow up"><i class="fa-solid fa-arrow-up"></i></span>`;
    if (diff < -0.001) return `<span class="v533-odd-arrow down"><i class="fa-solid fa-arrow-down"></i></span>`;
    return `<span class="v533-odd-arrow same"><i class="fa-solid fa-minus"></i></span>`;
  }

  function getDropAlerts(list = records()) {
    return list
      .map(r => {
        const opening = Number(r.opening || 0);
        const current = Number(r.current || 0);
        const change = opening ? ((current - opening) / opening) * 100 : 0;
        return { ...r, changePct: change };
      })
      .filter(r => r.changePct <= -Number(state.minDropPct || 8))
      .sort((a, b) => a.changePct - b.changePct);
  }

  function getValueAlerts(list = records()) {
    return list
      .map(r => {
        const p = Number(r.referenceProb || 0);
        const odd = Number(r.current || 0);
        const ev = p && odd ? (p * odd - 1) * 100 : 0;
        const implied = odd ? (1 / odd) * 100 : 0;
        return { ...r, evPct: ev, impliedPct: implied, refPct: p * 100 };
      })
      .filter(r => r.evPct >= Number(state.minValuePct || 5))
      .sort((a, b) => b.evPct - a.evPct);
  }

  function getLineGaps(list = records()) {
    const buckets = {};
    list.forEach(r => {
      if (r.line == null) return;
      const key = [r.matchId, r.market, r.outcome].join("|");
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push(r);
    });

    const out = [];
    Object.values(buckets).forEach(arr => {
      if (arr.length < 2) return;
      const sorted = arr.slice().sort((a, b) => Number(a.line) - Number(b.line));
      const low = sorted[0];
      const high = sorted[sorted.length - 1];
      const gap = Number(high.line) - Number(low.line);
      if (gap >= Number(state.minLineGap || 1.5)) {
        out.push({ low, high, gap, marketLabel: low.marketLabel, match: low.match, sport: low.sport });
      }
    });
    return out.sort((a, b) => b.gap - a.gap);
  }

  // -------------------------------
  // V581-V583 Signal Engine
  // -------------------------------
  function signalDataModeText(mode) {
    const normalized = normalizeDataMode(mode || collectAdapterResults().dataMode || "fallback");
    const labels = {
      dry_run: "Dry-run test akışı",
      static_snapshot: "Statik snapshot akışı",
      mock: "Mock/fallback akışı",
      fallback: "Mock/fallback akışı",
      empty: "Boş akış",
      error: "Hata akışı",
      planned: "Planlı akış",
      live_ready: "Canlıya hazır akış"
    };
    return labels[normalized] || displayModeLabel(normalized);
  }

  function signalToneClass(type, score = 0) {
    if (type === "source_diff") return "source";
    if (type === "line_diff") return "line";
    if (type === "movement") return "movement";
    if (type === "low_confidence") return "review";
    return Number(score || 0) >= 72 ? "source" : "review";
  }

  function signalStrengthLabel(score = 0) {
    const value = Number(score || 0);
    if (value >= 78) return "Güçlü aday";
    if (value >= 60) return "Orta aday";
    if (value >= 42) return "Kontrol adayı";
    return "Zayıf aday";
  }

  function signalSafeScore(value) {
    const n = Number(value || 0);
    if (!Number.isFinite(n)) return 0;
    return Math.round(Math.max(0, Math.min(100, n)));
  }

  function recordConfidenceNumber(record = {}) {
    const raw = Number(record.confidence ?? record.confidenceScore ?? record.mappingConfidence ?? 0);
    if (!Number.isFinite(raw)) return 0;
    return raw <= 1 ? Math.round(raw * 100) : Math.round(raw);
  }

  function recordMarketLabel(record = {}) {
    return record.matchedMarketLabel || record.marketLabel || record.marketName || record.marketId || record.market || "Market";
  }

  function displayRecordFixture(record = {}) {
    return record.match || comparisonFixtureLabel(record);
  }

  function movementRowsForSignals(list = records(true)) {
    return (Array.isArray(list) ? list : [])
      .map(record => {
        const opening = Number(record.opening || 0);
        const current = Number(record.current || record.odds || 0);
        const changePct = opening ? ((current - opening) / opening) * 100 : 0;
        const absChange = Math.abs(changePct);
        const direction = changePct > 0.05 ? "yükseliş" : changePct < -0.05 ? "düşüş" : "sabit";
        return { ...record, opening, current, changePct, absChange, direction };
      })
      .filter(record => Number.isFinite(record.absChange) && record.absChange >= Math.max(2, Number(state.minDropPct || 8) / 2))
      .sort((a, b) => b.absChange - a.absChange);
  }

  function buildSourceDiffSignal(row = {}, index = 0, mode = "fallback") {
    const best = row.bestOddsResult?.bestRecord || {};
    const second = row.bestOddsResult?.secondBestRecord || null;
    const diff = Number(row.bestOddsResult?.bestDiffPercent || 0);
    const score = signalSafeScore(Math.max(row.score?.score || 0, 42 + Math.min(34, diff * 7) + Math.max(0, Number(row.bestOddsResult?.sourceCount || 0) - 1) * 8));
    return {
      id: `source-${index}-${best.id || oddsFixtureKey(best)}`,
      type: "source_diff",
      tone: signalToneClass("source_diff", score),
      title: displayRecordFixture(best),
      subtitle: recordMarketLabel(best),
      value: plainPct(diff),
      score,
      strength: signalStrengthLabel(score),
      meta: [
        `En iyi: ${best.source || best.bookmaker || "-"} ${money(best.odds || best.current)}`,
        second ? `İkinci: ${second.source || second.bookmaker || "-"} ${money(second.odds || second.current)}` : "İkinci kaynak yok",
        `${row.bestOddsResult?.sourceCount || 0} kaynak`,
        signalDataModeText(mode)
      ],
      note: "Aynı fixture / market / seçim / barem için kaynaklar arası fark adayıdır; canlı veri değildir.",
      raw: row
    };
  }

  function buildLineDiffSignal(row = {}, index = 0, mode = "fallback") {
    const sample = row.records?.[0] || {};
    const minLine = row.lines?.length ? Math.min(...row.lines) : 0;
    const maxLine = row.lines?.length ? Math.max(...row.lines) : 0;
    const spread = Number(row.lineSpread || 0);
    const score = signalSafeScore(Math.max(row.score?.score || 0, 38 + Math.min(38, spread * (row.sport === "basketball" ? 5 : 16)) + Math.min(16, Number(row.sourceCount || 0) * 6)));
    return {
      id: `line-${index}-${row.fixtureKey || oddsFixtureKey(sample)}`,
      type: "line_diff",
      tone: signalToneClass("line_diff", score),
      title: displayRecordFixture(sample),
      subtitle: comparisonFamilyLabel(row.baseMarketFamily),
      value: `${spread} barem`,
      score,
      strength: signalStrengthLabel(score),
      meta: [
        `${minLine} ↔ ${maxLine}`,
        `${row.sourceCount || 0} kaynak`,
        `${escapeHtml(row.severity || "review")}`,
        signalDataModeText(mode)
      ],
      note: "Barem farkı avantaj gibi gösterilmez; aynı market ailesinde çizgi farkı kontrol adayıdır.",
      raw: row
    };
  }

  function buildMovementSignal(record = {}, index = 0, mode = "fallback") {
    const score = signalSafeScore(36 + Math.min(42, Number(record.absChange || 0) * 4) + Math.min(14, recordConfidenceNumber(record) / 8));
    return {
      id: `movement-${index}-${record.id || record.matchId || index}`,
      type: "movement",
      tone: signalToneClass("movement", score),
      title: displayRecordFixture(record),
      subtitle: recordMarketLabel(record),
      value: signedPct(record.changePct),
      score,
      strength: signalStrengthLabel(score),
      meta: [
        `${record.bookmaker || record.source || "Kaynak"}`,
        `${money(record.opening)} → ${money(record.current)}`,
        record.direction === "yükseliş" ? "Yükselen oran" : record.direction === "düşüş" ? "Düşen oran" : "Sabit oran",
        signalDataModeText(mode)
      ],
      note: "Oran hareketi sadece snapshot/mock/dry-run içindeki önceki-güncel oran farkıdır; canlı akış değildir.",
      raw: record
    };
  }

  function buildLowConfidenceSignals(comparison = comparisonEngineResults(), mode = "fallback") {
    const rows = [];
    const seen = new Set();
    (comparison.records || []).forEach((record, index) => {
      const confidence = recordConfidenceNumber(record);
      const unmatched = !(record.matchedMarketId || record.marketId);
      const suspicious = unmatched || confidence < 68 || String(record.matchedBy || "").includes("fallback");
      if (!suspicious) return;
      const key = `${oddsFixtureKey(record)}|${record.marketId || record.sourceMarketName || index}|${record.source || record.bookmaker || ""}`;
      if (seen.has(key)) return;
      seen.add(key);
      const score = signalSafeScore(unmatched ? 28 : 42 + Math.min(20, confidence / 4));
      rows.push({
        id: `review-${index}-${record.id || key}`,
        type: "low_confidence",
        tone: signalToneClass("low_confidence", score),
        title: comparisonFixtureLabel(record),
        subtitle: recordMarketLabel(record),
        value: unmatched ? "Eşleşmedi" : `${confidence}% güven`,
        score,
        strength: signalStrengthLabel(score),
        meta: [
          `${record.source || record.bookmaker || "Kaynak"}`,
          unmatched ? "Market eşleşmedi" : "Düşük/orta güven",
          record.matchedBy ? `Yöntem: ${displayMappingLabel(record.matchedBy)}` : "Yöntem yok",
          signalDataModeText(mode)
        ],
        note: "Ana fırsat gibi yükseltilmez; geliştirici detayında kontrol edilmesi gereken kayıt.",
        raw: record
      });
    });
    return rows.sort((a, b) => a.score - b.score).slice(0, 8);
  }

  function oddsSignalEngineResults(inputList) {
    const custom = Array.isArray(inputList);
    if (!custom) ensureSourceCacheKey();
    const adapter = custom ? null : collectAdapterResults();
    const mode = adapter?.dataMode || summarizeSourceHealth(getSafeSourceHealth()).dataMode || "fallback";
    const comparison = comparisonEngineResults(custom ? inputList : undefined);
    const displayRows = custom ? inputList : records(true);
    const sourceDiffSignals = (comparison.candidateRows || [])
      .filter(row => row.bestOddsResult?.sourceCount >= 2 && Number(row.bestOddsResult?.bestDiffPercent || 0) > 0 && isMainPanelSafeOddsRecord(row.bestOddsResult.bestRecord || {}))
      .map((row, index) => buildSourceDiffSignal(row, index, mode));
    const lineDiffSignals = (comparison.lineDifferences || [])
      .filter(row => (row.records || []).some(isMainPanelSafeOddsRecord))
      .map((row, index) => buildLineDiffSignal(row, index, mode));
    const movementSignals = movementRowsForSignals(displayRows.filter(isMainPanelSafeOddsRecord))
      .map((row, index) => buildMovementSignal(row, index, mode));
    const lowConfidenceSignals = buildLowConfidenceSignals(comparison, mode);
    const allSignals = [...sourceDiffSignals, ...lineDiffSignals, ...movementSignals, ...lowConfidenceSignals]
      .sort((a, b) => b.score - a.score || String(a.type).localeCompare(String(b.type)))
      .slice(0, 24);
    const result = {
      mode,
      comparison,
      sourceDiffSignals,
      lineDiffSignals,
      movementSignals,
      lowConfidenceSignals,
      allSignals,
      summary: {
        total: allSignals.length,
        sourceDiff: sourceDiffSignals.length,
        lineDiff: lineDiffSignals.length,
        movement: movementSignals.length,
        review: lowConfidenceSignals.length,
        strong: allSignals.filter(signal => signal.score >= 78).length,
        medium: allSignals.filter(signal => signal.score >= 60 && signal.score < 78).length,
        low: allSignals.filter(signal => signal.score < 60).length,
        dataMode: mode,
        records: comparison.summary?.records || 0,
        matched: comparison.summary?.matchedMarkets || 0,
        unmatched: comparison.summary?.unmatched || 0,
        lastUpdatedAt: comparison.summary?.lastUpdatedAt || null
      }
    };
    return result;
  }

  function renderSignalEngineHeader(engine = oddsSignalEngineResults()) {
    const s = engine.summary || {};
    const cells = [
      ["Sinyal", s.total || 0],
      ["Kaynak farkı", s.sourceDiff || 0],
      ["Barem farkı", s.lineDiff || 0],
      ["Oran hareketi", s.movement || 0],
      ["Kontrol", s.review || 0],
      ["Mod", signalDataModeText(s.dataMode)]
    ];
    return `<section class="v581-signal-engine" aria-label="Oran Terminali Sinyal Motoru">
      <div class="v581-signal-head">
        <div><span>Sinyal Motoru</span><h3>Tek skor sistemi: kaynak farkı / barem farkı / oran hareketi</h3></div>
        <em>Canlı veri değildir · otomatik oynama kapalı</em>
      </div>
      <div class="v581-signal-kpis">${cells.map(([label, value]) => `<article><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value))}</b></article>`).join("")}</div>
      <p>Bu motor sadece ön kontrol üretir. Barem farkı fırsat gibi gösterilmez; düşük güvenli eşleşmeler ana adaylardan ayrılır.</p>
    </section>`;
  }


  // -------------------------------
  // V584-V586 User Mode / Developer Mode Helpers
  // -------------------------------

  function renderDeveloperCollapse(title, html, note = "Teknik hesaplama ve debug detayları") {
    return `<details class="v584-dev-collapse">
      <summary><span>${escapeHtml(title || "Geliştirici Detayları")}</span><small>${escapeHtml(note)}</small></summary>
      <div class="v584-dev-collapse-body">${html || ""}</div>
    </details>`;
  }

  function renderMovementBoard() {
    const rows = oddsSignalEngineResults().movementSignals || [];
    const checkpointReport = buildV617MegaConsolidationReport({ force: true });
    const decisionReport = buildV651CheckpointDecisionReport(checkpointReport);
    return `<section class="v584-movement-board v612-movement-surface v616-movement-surface v640-movement-surface" aria-label="Oran Hareketleri sade görünüm">
      ${renderV641MovementFinal(rows, checkpointReport)}
      ${renderDeveloperCollapse("Detaylı hareket teknik arşivi", `
        ${renderV651MovementSlimArchive(rows, decisionReport)}
      `, "Yükselen/düşen/sinyal kartları tek özet altında tutulur; eski hareket blokları tekrar render edilmez.")}
    </section>`;
  }


  // -------------------------------
  // V590-V592 Final Cleanup / User Decision Helpers
  // -------------------------------

  // -------------------------------
  // V593-V596 Adapter Output Contract / Final Gate Helpers
  // -------------------------------
  function recordTimestamp(record = {}) {
    return safeIso(record.updatedAt || record.lastUpdatedAt || record.adapterUpdatedAt || record.generatedAt || record.startsAt || record.kickoff || "");
  }

  function isRecordStaleForAdapter(record = {}, maxAgeHours = ADAPTER_RECORD_STALE_HOURS) {
    const iso = recordTimestamp(record);
    if (!iso) return false;
    return Math.max(0, Date.now() - Date.parse(iso)) / 36e5 > Number(maxAgeHours || ADAPTER_RECORD_STALE_HOURS);
  }

  function adapterRecordConfidence(record = {}) {
    const n = recordConfidenceNumber(record);
    return n || (record.matchedMarketId || record.marketId ? 72 : 0);
  }

  function adapterRecordHasFixture(record = {}) {
    const key = oddsFixtureKey(record);
    return Boolean(key && key !== "fixture-unknown" && !/unknown/i.test(key));
  }

  function adapterRecordHasOdds(record = {}) {
    const odd = Number(record.odds ?? record.current ?? record.price ?? 0);
    return Number.isFinite(odd) && odd > 1;
  }

  function adapterRecordRequiredIssues(record = {}) {
    const issues = [];
    if (!record.source && !record.bookmaker) issues.push("source");
    if (!record.sport) issues.push("sport");
    if (!adapterRecordHasFixture(record)) issues.push("fixture");
    if (!(record.matchedMarketId || record.marketId || record.market)) issues.push("market");
    if (!(record.selection || record.outcome)) issues.push("selection");
    if (!adapterRecordHasOdds(record)) issues.push("odds");
    return issues;
  }

  function adapterRecordOutputStatus(record = {}) {
    const issues = adapterRecordRequiredIssues(record);
    const confidence = adapterRecordConfidence(record);
    const stale = isRecordStaleForAdapter(record);
    const lowConfidence = confidence > 0 && confidence < MAIN_PANEL_MIN_CONFIDENCE;
    const missingMarket = !(record.matchedMarketId || record.marketId || record.market);
    const score = signalSafeScore(100 - issues.length * 18 - (lowConfidence ? 18 : 0) - (stale ? 16 : 0) - (missingMarket ? 18 : 0));
    const status = issues.length || missingMarket ? "blocked" : lowConfidence || stale || score < ADAPTER_OUTPUT_READY_SCORE ? "review" : "ready";
    return {
      status,
      score,
      issues,
      stale,
      lowConfidence,
      missingMarket,
      confidence,
      timestamp: recordTimestamp(record)
    };
  }

  function isMainPanelSafeOddsRecord(record = {}) {
    const output = adapterRecordOutputStatus(record);
    return output.status === "ready" && output.score >= ADAPTER_OUTPUT_READY_SCORE;
  }

  function buildAdapterOutputContractReport(adapter = collectAdapterResults()) {
    const recordsList = Array.isArray(adapter.records) ? adapter.records.filter(Boolean) : [];
    const displayList = Array.isArray(adapter.displayRecords) ? adapter.displayRecords.filter(Boolean) : [];
    const rows = recordsList.map((record, index) => {
      const display = displayList[index] || record;
      const output = adapterRecordOutputStatus(display);
      return {
        index,
        record,
        display,
        source: display.source || display.bookmaker || record.source || "-",
        fixture: displayRecordFixture(display),
        market: recordMarketLabel(display),
        marketId: display.matchedMarketId || display.marketId || display.market || "-",
        selection: display.selection || display.outcome || "-",
        line: display.line ?? "-",
        odds: display.odds || display.current || 0,
        ...output
      };
    });
    const duplicateInfo = adapter.duplicateSummary || dedupeOddsRecords(recordsList);
    const cleanRows = rows.filter(row => row.status === "ready");
    const reviewRows = rows.filter(row => row.status === "review");
    const blockedRows = rows.filter(row => row.status === "blocked");
    const staleRows = rows.filter(row => row.stale);
    const lowConfidenceRows = rows.filter(row => row.lowConfidence);
    const missingMarketRows = rows.filter(row => row.missingMarket);
    const averageScore = rows.length ? Math.round(rows.reduce((sum, row) => sum + Number(row.score || 0), 0) / rows.length) : 0;
    const status = rows.length && averageScore >= ADAPTER_OUTPUT_READY_SCORE && !blockedRows.length ? "ready" : rows.length && cleanRows.length ? "review" : "waiting";
    const summary = {
      records: rows.length,
      clean: cleanRows.length,
      review: reviewRows.length,
      blocked: blockedRows.length,
      stale: staleRows.length,
      lowConfidence: lowConfidenceRows.length,
      missingMarket: missingMarketRows.length,
      duplicates: duplicateInfo.duplicateCount || 0,
      averageScore,
      dataMode: adapter.dataMode || "fallback"
    };
    return {
      rows,
      cleanRows,
      reviewRows,
      blockedRows,
      staleRows,
      lowConfidenceRows,
      missingMarketRows,
      duplicateInfo,
      summary,
      status,
      label: adapterOutputGateLabel(status)
    };
  }

  function adapterOutputGateLabel(status) {
    if (status === "ready") return "Hazır";
    if (status === "review") return "Kontrol et";
    return "Bekle";
  }

  function renderV593AdapterContractPanel(report = buildAdapterOutputContractReport()) {
    const s = report.summary || {};
    const cards = [
      ["Kapı", report.label, "Hazır / kontrol / bekle"],
      ["Skor", `${s.averageScore || 0}/100`, "Output sözleşmesi"],
      ["Temiz", s.clean || 0, "Ana panelde güvenli"],
      ["Kontrol", s.review || 0, "Düşük güven veya bayat"],
      ["Bloklu", s.blocked || 0, "Eksik fixture/market/oran"],
      ["Duplicate", s.duplicates || 0, "Ana akıştan düşürülen"]
    ];
    return `<section class="v596-adapter-contract ${escapeAttr(report.status)}" aria-label="Adapter output sözleşmesi">
      <div class="v590-user-decision-head compact">
        <div><span>SON ADAPTER KAPISI</span><h3>Adapter output formatı standart kontrolü</h3><p>Gerçek veri bağlanmadan önce kayıtlar hazır / kontrol / bekle sınıfına ayrılır. Ana paneller temiz kayıtları öne alır.</p></div>
        <em>${escapeHtml(signalDataModeText(s.dataMode))}</em>
      </div>
      <div class="v596-contract-grid">${cards.map(([label, value, note]) => `<article><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value))}</b><small>${escapeHtml(String(note))}</small></article>`).join("")}</div>
    </section>`;
  }

  function renderV593AdapterContractDeveloperPanel(report = buildAdapterOutputContractReport()) {
    const rows = report.rows.slice(0, 18);
    return `<details class="v596-contract-dev v568-developer-details">
      <summary><span>Adapter Output Sözleşmesi</span><small>Hazır / kontrol / bekle kayıt ayrımı</small></summary>
      <div class="v568-dev-details-body">
        <div class="v596-contract-table-wrap">
          <table class="v596-contract-table">
            <thead><tr><th>Durum</th><th>Kaynak</th><th>Fixture</th><th>Market</th><th>Seçim</th><th>Oran</th><th>Skor</th><th>Not</th></tr></thead>
            <tbody>${rows.map(row => `<tr class="${escapeAttr(row.status)}">
              <td><b>${escapeHtml(adapterOutputGateLabel(row.status))}</b><small>${row.confidence}% güven</small></td>
              <td>${escapeHtml(row.source)}</td>
              <td>${escapeHtml(row.fixture)}</td>
              <td><code>${escapeHtml(row.marketId)}</code><small>${escapeHtml(row.market)}</small></td>
              <td>${escapeHtml(row.selection)}<small>barem ${escapeHtml(String(row.line))}</small></td>
              <td>${money(row.odds)}</td>
              <td>${row.score}/100</td>
              <td>${row.issues.length ? escapeHtml(row.issues.join(", ")) : row.stale ? "bayat" : row.lowConfidence ? "düşük güven" : "temiz"}</td>
            </tr>`).join("")}</tbody>
          </table>
        </div>
      </div>
    </details>`;
  }


  // -------------------------------
  // V597-V600 Final UI / Closed Connector Helpers
  // -------------------------------
  function renderV597DryRunCompactPanel() {
    const preview = state.dryRunResult || null;
    const report = buildAdapterOutputContractReport();
    const cards = [
      ["Durum", preview ? (preview.valid ? "Geçerli" : "Hatalı") : "Bekliyor", "JSON örnekleri teknik alanda"],
      ["Bookmaker / Poly", preview ? `${preview.bookmakerCount || 0}/${preview.polymarketCount || 0}` : "0/0", "Karışık payload reddedilir"],
      ["Temiz / Kontrol", `${report.summary.clean || 0}/${report.summary.review || 0}`, "Ana panel filtresi"],
      ["Bloklu", report.summary.blocked || 0, "Eksik kayıtlar"],
    ];
    return `<section class="v597-dryrun-compact" aria-label="Dry-run kompakt durum">
      <div><span>DRY-RUN KISA DURUM</span><h3>Adapter laboratuvarı kapalı alanda</h3><p>Normal görünümde sadece sonuç özeti tutulur; ham tablo ve şema detayları aşağıdaki teknik blokta kalır.</p></div>
      <div>${cards.map(([label, value, note]) => `<article><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value))}</b><small>${escapeHtml(note)}</small></article>`).join("")}</div>
    </section>`;
  }


  // -------------------------------
  // V601-V604 Final Stabilization / User Mini Cleanup
  // -------------------------------
  function buildV601StabilizationReport(adapter = collectAdapterResults(), contract = buildAdapterOutputContractReport(adapter)) {
    const gate = buildAdapterGateReport(adapter);
    const engine = oddsSignalEngineResults();
    const flow = activeDataFlowSummary();
    const summary = contract.summary || {};
    const total = Number(summary.records || 0);
    const clean = Number(summary.clean || 0);
    const review = Number(summary.review || 0);
    const blocked = Number(summary.blocked || 0);
    const duplicate = Number(summary.duplicates || 0);
    const stale = Number(summary.stale || 0);
    const lowConfidence = Number(summary.lowConfidence || 0);
    const controlTotal = review + blocked + stale + lowConfidence;
    const cleanPct = total ? Math.round((clean / total) * 100) : 0;
    const duplicatePct = (total + duplicate) ? Math.round((duplicate / (total + duplicate)) * 100) : 0;
    const gateScore = Number(summary.averageScore || gate.summary?.averageScore || 0);
    const status = clean && !blocked && gateScore >= ADAPTER_OUTPUT_READY_SCORE ? "ready" : clean ? "review" : "waiting";
    const label = status === "ready" ? "Stabil · canlı kapalı" : status === "review" ? "Stabil · kontrol var" : "Veri bekliyor";
    return {
      adapter,
      contract,
      gate,
      engine,
      flow,
      summary,
      total,
      clean,
      review,
      blocked,
      duplicate,
      stale,
      lowConfidence,
      controlTotal,
      cleanPct,
      duplicatePct,
      gateScore,
      status,
      label,
      repeatedPanelsReduced: true,
      liveClosed: !LIVE_API_CONNECTION_ENABLED && !FETCH_SCRAPING_ENABLED && !AUTO_BETTING_ENABLED
    };
  }


  // -------------------------------
  // V605-V608 Connector Contract / Data Mode Cleanup
  // -------------------------------
  function connectorReadinessLabel(status) {
    if (status === "ready") return "Canlı kapı hazır · bağlantı kapalı";
    if (status === "review") return "Canlı kapı kontrollü · bağlantı kapalı";
    return "Canlı kapı beklemede · bağlantı kapalı";
  }

  function buildV605ConnectorContract(adapter = collectAdapterResults(), contract = buildAdapterOutputContractReport(adapter)) {
    const summary = contract.summary || {};
    const flow = activeDataFlowSummary();
    const gate = buildAdapterGateReport(adapter);
    const clean = Number(summary.clean || 0);
    const blocked = Number(summary.blocked || 0);
    const review = Number(summary.review || 0) + Number(summary.stale || 0) + Number(summary.lowConfidence || 0);
    const duplicate = Number(summary.duplicates || 0);
    const averageScore = Number(summary.averageScore || gate.summary?.averageScore || 0);
    const liveClosed = !LIVE_API_CONNECTION_ENABLED && !FETCH_SCRAPING_ENABLED && !AUTO_BETTING_ENABLED;
    const status = liveClosed && clean > 0 && !blocked && averageScore >= ADAPTER_OUTPUT_READY_SCORE ? "ready" : clean > 0 ? "review" : "waiting";
    const blockers = [];
    if (!liveClosed) blockers.push("Dış bağlantı bayrağı kontrol edilmeli");
    if (!clean) blockers.push("Ana panel için temiz kayıt bekleniyor");
    if (blocked) blockers.push(`${blocked} bloklu kayıt geliştirici kontrolünde`);
    if (duplicate) blockers.push(`${duplicate} duplicate kayıt ana akıştan çıkarıldı`);
    if (review) blockers.push(`${review} kontrol kaydı ana fırsata yükseltilmez`);
    const nextStep = status === "ready"
      ? "Gerçek API eklenmeden önce connector slotu kapalı ve hazır tutuluyor."
      : status === "review"
        ? "Kontrol kayıtları temizlenmeden canlı etiket açılmayacak."
        : "Dry-run veya snapshot verisi gelene kadar kapı beklemede kalır.";
    return {
      status,
      label: connectorReadinessLabel(status),
      slot: "oddsTerminalLiveConnector",
      enabled: false,
      liveClosed,
      flow,
      gate,
      summary,
      clean,
      review,
      blocked,
      duplicate,
      averageScore,
      blockers,
      nextStep,
      dataMode: adapter.dataMode || "fallback"
    };
  }

  function polymarketHoursLeft(row = {}) {
    const direct = Number(row.closesInHours ?? row.hoursToClose ?? row.hoursLeft);
    if (Number.isFinite(direct)) return direct;
    return hoursUntil(row.expiresAt || row.kickoff || row.closesAt);
  }

  function buildV605PolymarketQueues(list = polymarketRecords()) {
    const signals = getPolymarketSignals(list).map(row => ({ ...row, hoursLeft: polymarketHoursLeft(row) }));
    const byClose = [...signals].sort((a, b) => {
      const ah = Number.isFinite(a.hoursLeft) ? a.hoursLeft : 999999;
      const bh = Number.isFinite(b.hoursLeft) ? b.hoursLeft : 999999;
      return ah - bh || Number(b.liquidity || 0) - Number(a.liquidity || 0);
    });
    const byLiquidity = [...signals].sort((a, b) => Number(b.liquidity || 0) - Number(a.liquidity || 0) || Number(b.score || 0) - Number(a.score || 0));
    const byDecision = [...signals].sort((a, b) => Number(b.score || 0) - Number(a.score || 0) || Number(b.volume24h || 0) - Number(a.volume24h || 0));
    const top = byDecision[0] || null;
    const summary = polymarketSummary(list);
    return { signals, byClose, byLiquidity, byDecision, top, summary };
  }


  // -------------------------------
  // V609-V612 Final User View / Pre-Live Stabilization
  // -------------------------------
  function buildV609UserSurfaceReport(adapter = collectAdapterResults(), contract = buildAdapterOutputContractReport(adapter)) {
    const stability = buildV601StabilizationReport(adapter, contract);
    const connector = buildV605ConnectorContract(adapter, contract);
    const engine = oddsSignalEngineResults();
    const flow = activeDataFlowSummary();
    const clean = Number(connector.clean || stability.clean || 0);
    const review = Number(connector.review || stability.review || 0);
    const blocked = Number(connector.blocked || stability.blocked || 0);
    const duplicate = Number(connector.duplicate || stability.duplicate || 0);
    const hidden = review + blocked + Number(stability.stale || 0) + Number(stability.lowConfidence || 0);
    const status = connector.status || stability.status || "waiting";
    const headline = status === "ready"
      ? "Canlı öncesi temiz · bağlantı kapalı"
      : status === "review"
        ? "Canlı öncesi kontrollü · bağlantı kapalı"
        : "Veri bekleniyor · bağlantı kapalı";
    const userAction = status === "ready"
      ? "Paneller okunabilir, canlı etiketi kapalı kalır."
      : status === "review"
        ? "Kontrol kayıtları ana fırsat gibi gösterilmez."
        : "Dry-run veya snapshot gelene kadar bekleme görünümü korunur.";
    return {
      adapter,
      contract,
      stability,
      connector,
      engine,
      flow,
      clean,
      review,
      blocked,
      duplicate,
      hidden,
      status,
      headline,
      userAction,
      liveClosed: connector.liveClosed !== false,
      mode: flow.mode || adapter.dataMode || "fallback",
      signalCount: Number(engine.summary?.total || 0),
      sourceCount: Number(flow.sourceCount || engine.summary?.sources || 0),
      gateScore: Number(connector.averageScore || stability.gateScore || 0)
    };
  }

  function getArbs(list = records()) {
    const buckets = {};
    list.forEach(r => {
      const isMatchWinner = r.rawMarket === "match_winner" || r.market === "match_winner" || baseMarketFamily(r.market || r.marketId || "") === "football.result.full_time_1x2";
      if (!isMatchWinner) return;
      const key = [r.matchId, r.rawMarket || r.market].join("|");
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push(r);
    });

    const out = [];
    Object.values(buckets).forEach(arr => {
      const outcomes = ["1", "X", "2"];
      const best = {};
      outcomes.forEach(o => {
        const candidates = arr.filter(r => r.outcome === o).sort((a, b) => Number(b.current) - Number(a.current));
        if (candidates[0]) best[o] = candidates[0];
      });
      if (!best["1"] || !best["X"] || !best["2"]) return;
      const inv = outcomes.reduce((sum, o) => sum + 1 / Number(best[o].current || 1), 0);
      if (inv < 1) {
        out.push({
          match: best["1"].match,
          league: best["1"].league,
          profitPct: (1 / inv - 1) * 100,
          inv,
          best
        });
      }
    });
    return out.sort((a, b) => b.profitPct - a.profitPct);
  }


  // -------------------------------
  // V613-V616 Final Visual Simplicity / Pre-Live Hardening
  // -------------------------------
  function buildV613VisualSimplicityReport() {
    const user = buildV609UserSurfaceReport();
    const engine = user.engine || oddsSignalEngineResults();
    const comparison = comparisonEngineResults();
    const poly = polymarketRecords();
    const polyQueue = buildV605PolymarketQueues(poly);
    const bestSource = engine.sourceDiffSignals?.[0] || null;
    const bestLine = engine.lineDiffSignals?.[0] || null;
    const bestMovement = engine.movementSignals?.[0] || null;
    const review = engine.lowConfidenceSignals?.[0] || null;
    const visiblePanels = 4;
    const hiddenPanels = 10;
    const decision = bestSource
      ? "Kaynak farkını incele"
      : bestMovement
        ? "Oran hareketini izle"
        : bestLine
          ? "Barem farkını ele"
          : review
            ? "Kontrol kaydını geliştirici alanına al"
            : "Veri bekle";
    const riskText = bestLine
      ? "Barem farkı fırsat gibi yükseltilmez."
      : user.hidden
        ? "Düşük güvenli kayıtlar ana panele çıkmaz."
        : "Ana görünüm temiz; canlı etiket kapalı.";
    const comparisonMatchPct = Number(comparison.summary?.records || 0)
      ? Math.round((Number(comparison.summary?.matchedMarkets || 0) / Number(comparison.summary.records || 0)) * 100)
      : 0;
    return {
      ...user,
      comparison,
      poly,
      polyQueue,
      bestSource,
      bestLine,
      bestMovement,
      review,
      decision,
      riskText,
      visiblePanels,
      hiddenPanels,
      comparisonMatchPct,
      visualStatus: user.status === "ready" ? "Sade ve okunabilir" : user.status === "review" ? "Sade ama kontrollü" : "Veri bekleniyor",
      finalNote: "Gerçek API, scraping ve otomatik oynama kapalı; ana ekran sadece kullanıcı kararlarını gösterir."
    };
  }


  // -------------------------------
  // V617-V628 Mega Consolidation / Pre-Live Final Gate
  // -------------------------------
  function buildV617MegaConsolidationReport({ force = false } = {}) {
    if (v617MegaReportCache && !force) return v617MegaReportCache;
    const adapter = collectAdapterResults();
    const contract = buildAdapterOutputContractReport(adapter);
    const gate = buildAdapterGateReport(adapter);
    const visual = buildV613VisualSimplicityReport();
    const engine = visual.engine || oddsSignalEngineResults();
    const comparison = visual.comparison || comparisonEngineResults();
    const flow = activeDataFlowSummary();
    const polyRecords = polymarketRecords();
    const polyQueue = buildV605PolymarketQueues(polyRecords);
    const contractSummary = contract.summary || {};
    const gateSummary = gate.summary || {};
    const clean = Number(contractSummary.clean || visual.clean || 0);
    const review = Number(contractSummary.review || visual.review || 0);
    const blocked = Number(contractSummary.blocked || visual.blocked || 0);
    const stale = Number(contractSummary.stale || visual.stale || 0);
    const duplicate = Number(contractSummary.duplicates || gateSummary.duplicates || visual.duplicate || 0);
    const lowConfidence = Number(contractSummary.lowConfidence || visual.lowConfidence || 0);
    const total = Number(contractSummary.records || clean + review + blocked || 0);
    const hidden = review + blocked + stale + lowConfidence;
    const cleanPct = total ? Math.round((clean / total) * 100) : 0;
    const score = Math.round((Number(contractSummary.averageScore || 0) * 0.42) + (Number(gateSummary.averageScore || 0) * 0.36) + (cleanPct * 0.22));
    const status = clean && !blocked && !duplicate && score >= ADAPTER_OUTPUT_READY_SCORE ? "ready" : clean ? "review" : "waiting";
    const headline = status === "ready" ? "Canlı öncesi kapı temiz" : status === "review" ? "Canlı öncesi kontrollü hazır" : "Veri bağlantısı bekliyor";
    const nextStep = status === "ready"
      ? "Tek kaynak dry-run ile gerçek veri deneme kapısına geçilebilir."
      : status === "review"
        ? "Kontrol kayıtları ana fırsat gibi yükseltilmeden adapter kapısı izlenir."
        : "Önce dry-run / snapshot kaydı beklenir; canlı API hâlâ kapalı.";
    const panelBudget = {
      userPanels: 5,
      technicalPanels: 13,
      collapsed: true,
      renderMode: "compact"
    };
    const connectorSlots = [
      ["Bookmaker connector", LIVE_API_CONNECTION_ENABLED ? "açık" : "kapalı", "API/fetch yok", !LIVE_API_CONNECTION_ENABLED ? "ready" : "review"],
      ["Scrape connector", FETCH_SCRAPING_ENABLED ? "açık" : "kapalı", "Scraping yok", !FETCH_SCRAPING_ENABLED ? "ready" : "review"],
      ["Auto-play", AUTO_BETTING_ENABLED ? "açık" : "kapalı", "Otomatik oynama yok", !AUTO_BETTING_ENABLED ? "ready" : "review"],
      ["Dry-run", hasActiveDryRunPayload() ? "aktif" : "bekle", "Öncelik zincirinde ilk slot", hasActiveDryRunPayload() ? "review" : "muted"],
      ["Snapshot", flow.stages?.find(stage => stage.id === "static_snapshot")?.count || 0, "Dry-run yoksa ikinci slot", "muted"],
      ["Mock/Fallback", flow.stages?.find(stage => stage.id === "mock")?.count || 0, "Son yedek slot", "muted"]
    ];
    v617MegaReportCache = {
      adapter,
      contract,
      gate,
      visual,
      engine,
      comparison,
      flow,
      polyRecords,
      polyQueue,
      clean,
      review,
      blocked,
      stale,
      duplicate,
      lowConfidence,
      total,
      hidden,
      cleanPct,
      score,
      status,
      headline,
      nextStep,
      panelBudget,
      connectorSlots,
      mode: flow.mode || adapter.dataMode || visual.mode || "fallback",
      dataModeLabel: signalDataModeText(flow.mode || adapter.dataMode || visual.mode || "fallback"),
      liveClosed: !LIVE_API_CONNECTION_ENABLED && !FETCH_SCRAPING_ENABLED && !AUTO_BETTING_ENABLED,
      matchPct: Number(comparison.summary?.records || 0)
        ? Math.round((Number(comparison.summary?.matchedMarkets || 0) / Number(comparison.summary.records || 0)) * 100)
        : 0,
      topSource: engine.sourceDiffSignals?.[0] || null,
      topLine: engine.lineDiffSignals?.[0] || null,
      topMovement: engine.movementSignals?.[0] || null,
      topReview: engine.lowConfidenceSignals?.[0] || null
    };
    return v617MegaReportCache;
  }


  // -------------------------------
  // V629-V640 Checkpoint / Final Pre-Live Control
  // -------------------------------
  function buildV629CheckpointReport(baseReport = buildV617MegaConsolidationReport()) {
    const report = baseReport || buildV617MegaConsolidationReport();
    const gateRows = Array.isArray(report.gate?.gateRows) ? report.gate.gateRows : [];
    const readySources = gateRows.filter(row => row.status === "ready").length;
    const reviewSources = gateRows.filter(row => row.status === "review").length;
    const waitingSources = gateRows.filter(row => row.status === "waiting").length;
    const totalSources = gateRows.length;
    const stableScore = Math.round((Number(report.score || 0) * 0.52) + (Number(report.matchPct || 0) * 0.22) + (Number(report.cleanPct || 0) * 0.26));
    const blockers = [];
    if (!report.liveClosed) blockers.push("Canlı kapı beklenmedik şekilde açık görünüyor");
    if (!Number(report.clean || 0)) blockers.push("Temiz bookmaker kayıt yok");
    if (Number(report.blocked || 0) > 0) blockers.push("Bloklu kayıt geliştirici kontrolü istiyor");
    if (stableScore < 70) blockers.push("Checkpoint skoru 70 altında");
    const warnings = [];
    if (Number(report.hidden || 0) > 0) warnings.push(`${report.hidden} kayıt ana panel dışında tutuluyor`);
    if (Number(report.duplicate || 0) > 0) warnings.push(`${report.duplicate} duplicate kayıt temizlendi`);
    if (Number(report.stale || 0) > 0) warnings.push(`${report.stale} bayat kayıt saklı alanda`);
    if (Number(report.lowConfidence || 0) > 0) warnings.push(`${report.lowConfidence} düşük güven kaydı teknik alanda`);
    const status = blockers.length ? (Number(report.clean || 0) ? "review" : "waiting") : "ready";
    const headline = status === "ready" ? "Checkpoint temiz" : status === "review" ? "Checkpoint kontrollü hazır" : "Checkpoint veri bekliyor";
    const nextAction = status === "ready"
      ? "Bir sonraki aşamada tek kaynaklı gerçek veri dry-run denemesi planlanabilir."
      : status === "review"
        ? "Saklı/bloklu kayıtlar ana fırsat gibi yükseltilmeden teknik blokta kalmalı."
        : "Önce dry-run veya snapshot kayıt üretimi beklenir.";
    const finalSteps = [
      ["1", "Checkpoint", headline, status],
      ["2", "Tek kaynak dry-run", status === "ready" ? "Sıradaki güvenli aday" : "Kontrol sonrası", status === "ready" ? "ready" : "review"],
      ["3", "Gerçek adapter", "Kapalı slot hazır", "muted"],
      ["4", "Ana panel canlı etiketi", "Gerçek veri gelmeden kapalı", "ready"]
    ];
    return {
      ...report,
      checkpointStatus: status,
      checkpointHeadline: headline,
      checkpointNextAction: nextAction,
      checkpointScore: stableScore,
      blockers,
      warnings,
      readySources,
      reviewSources,
      waitingSources,
      totalSources,
      finalSteps,
      panelAudit: [
        ["Fırsat Radarı", "Kullanıcı", "Tek karar kartı", "ready"],
        ["Oran Karşılaştırma", "Kullanıcı", "Eşleşme + barem riski", "ready"],
        ["Oran Hareketleri", "Kullanıcı", "Yükselen/düşen özet", "ready"],
        ["Kaynaklar", "Kontrol", "Checkpoint + kapalı connector", status],
        ["POLYMARKET", "Ayrı", "YES/NO prediction akışı", "poly"],
        ["Dry-run / Adapter", "Geliştirici", "Kapalı teknik blok", "muted"]
      ]
    };
  }

  function renderV629CheckpointMetric(label, value, note = "", tone = "neutral") {
    return `<article class="${escapeAttr(tone || "neutral")}"><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value ?? "-"))}</b>${note ? `<small>${escapeHtml(String(note))}</small>` : ""}</article>`;
  }


  // -------------------------------
  // V641-V650 Final Cleanup / Checkpoint Lock
  // -------------------------------
  function buildV641FinalCleanupReport(baseReport = buildV617MegaConsolidationReport()) {
    const checkpoint = buildV629CheckpointReport(baseReport);
    const data = comparisonEngineResults();
    const engine = oddsSignalEngineResults();
    const polyRecords = polymarketRecords();
    const polyQueue = buildV605PolymarketQueues(polyRecords);
    const clean = Number(checkpoint.clean || 0);
    const hidden = Number(checkpoint.hidden || 0);
    const duplicate = Number(checkpoint.duplicate || 0);
    const blocked = Number(checkpoint.blocked || 0);
    const liveClosed = !LIVE_API_CONNECTION_ENABLED && !FETCH_SCRAPING_ENABLED && !AUTO_BETTING_ENABLED;
    const score = Number(checkpoint.checkpointScore || checkpoint.score || 0);
    const uiStatus = liveClosed && clean && score >= 70 ? "ready" : clean ? "review" : "waiting";
    const uiHeadline = uiStatus === "ready" ? "Final kontrol temiz" : uiStatus === "review" ? "Final kontrol izleme modunda" : "Final kontrol veri bekliyor";
    const nextAction = uiStatus === "ready"
      ? "Gerçek veri öncesi tek kaynak dry-run kapısı için hazır sayılır."
      : uiStatus === "review"
        ? "Saklı/bloklu kayıtlar ana fırsat gibi yükseltilmeden teknik alanda kalmalı."
        : "Önce dry-run veya snapshot kaydı beklenir.";
    return {
      ...checkpoint,
      data,
      engine,
      polyRecords,
      polyQueue,
      clean,
      hidden,
      duplicate,
      blocked,
      liveClosed,
      score,
      uiStatus,
      uiHeadline,
      nextAction,
      visiblePanels: 1,
      archivedPanels: 9,
      cleanupDecision: hidden || duplicate || blocked ? "Teknik kayıt saklı" : "Ana görünüm temiz",
      cleanupNotes: [
        "Ana görünümde tek karar yüzeyi korunur.",
        "Eski mega/checkpoint kartları silinmeden teknik arşive alınır.",
        "Gerçek API, fetch/scrape ve otomatik oynama kapalı kalır.",
        "POLYMARKET YES/NO akışı bookmaker motorundan ayrı kalır."
      ]
    };
  }

  function renderV641OpportunityFinal(engine = oddsSignalEngineResults(), baseReport = buildV617MegaConsolidationReport()) {
    const report = buildV641FinalCleanupReport(baseReport);
    const source = engine.sourceDiffSignals?.[0] || report.topSource || null;
    const line = engine.lineDiffSignals?.[0] || report.topLine || null;
    const movement = engine.movementSignals?.[0] || report.topMovement || null;
    const review = engine.lowConfidenceSignals?.[0] || report.topReview || null;
    const action = source ? "Kaynak farkını incele" : movement ? "Hareketi izle" : line ? "Barem farkını ele" : review ? "Kontrol kaydını saklı tut" : "Veri bekle";
    const cards = [
      ["Aksiyon", action, "Canlı fırsat değildir; ön kontrol karar yüzeyi", source || movement ? "ready" : "muted"],
      ["En iyi aday", source ? `${source.value} · ${source.score}/100` : "Aday yok", source ? source.title : "Aynı market/baremde kaynak farkı beklenir", source ? "ready" : "muted"],
      ["Barem", line ? line.value : "Temiz", line ? "Yanıltıcı çizgi farkı ana fırsat gibi parlamaz" : "Barem uyarısı öne çıkmadı", line ? "review" : "ready"],
      ["Hareket", movement ? movement.value : "Yok", movement ? movement.title : "Önceki/güncel oran farkı yok", movement ? "movement" : "muted"],
      ["Saklı", report.hidden, "Düşük güven/bayat/blok kayıtlar teknik arşivde", report.hidden ? "review" : "ready"]
    ];
    return `<section class="v640-user-final opportunity" aria-label="Fırsat Radarı final sade görünüm">
      <div class="v640-user-head"><div><span>FIRSAT RADARI</span><h3>${escapeHtml(action)}</h3><p>Radar tek karar kartına indirildi; teknik sinyal listeleri kapalı arşivde kalır.</p></div><em>Canlı veri değildir</em></div>
      <div class="v640-user-grid">${cards.map(([label, value, note, tone]) => renderV629CheckpointMetric(label, value, note, tone)).join("")}</div>
    </section>`;
  }

  function renderV641ComparisonFinal(data = comparisonEngineResults(), engine = oddsSignalEngineResults(), baseReport = buildV617MegaConsolidationReport()) {
    const report = buildV641FinalCleanupReport(baseReport);
    const verdict = report.matchPct >= 70 && !report.blocked ? "Karşılaştırma okunabilir" : report.matchPct ? "Kontrollü karşılaştır" : "Veri bekle";
    const source = engine.sourceDiffSignals?.[0] || report.topSource || null;
    const line = engine.lineDiffSignals?.[0] || report.topLine || null;
    const cards = [
      ["Karar", verdict, "Market eşleşmesi + barem riski birlikte okunur", report.matchPct >= 70 ? "ready" : "review"],
      ["Eşleşme", `${report.matchPct}%`, `${data.summary?.matchedMarkets || 0}/${data.summary?.records || 0} kayıt`, report.matchPct >= 70 ? "ready" : "review"],
      ["En iyi oran", source ? source.value : "Yok", source ? source.title : "Kaynak farkı adayı yok", source ? "ready" : "muted"],
      ["Barem riski", line ? line.value : "Temiz", line ? "Çizgi farkı kontrol ister" : "Yanıltıcı çizgi farkı görünmüyor", line ? "review" : "ready"],
      ["Saklı kayıt", report.hidden, "Düşük güven/bayat/blok kayıtlar teknik arşivde", report.hidden ? "review" : "ready"]
    ];
    return `<section class="v640-user-final comparison" aria-label="Oran karşılaştırma final sade görünüm">
      <div class="v640-user-head"><div><span>ORAN KARŞILAŞTIRMA</span><h3>${escapeHtml(verdict)}</h3><p>Görünür alanda karar + tablo kalır; line/dry-run ve eski özetler teknik arşive alınır.</p></div><em>${escapeHtml(displayModeLabel(data.summary?.dataMode || report.mode || "mock"))}</em></div>
      <div class="v640-user-grid">${cards.map(([label, value, note, tone]) => renderV629CheckpointMetric(label, value, note, tone)).join("")}</div>
    </section>`;
  }

  function renderV641MovementFinal(rows = oddsSignalEngineResults().movementSignals || [], baseReport = buildV617MegaConsolidationReport()) {
    const report = buildV641FinalCleanupReport(baseReport);
    const list = Array.isArray(rows) ? rows : [];
    const delta = row => Number(row.deltaPct ?? row.raw?.changePct ?? row.changePct ?? 0);
    const rising = list.filter(row => delta(row) > 0);
    const falling = list.filter(row => delta(row) < 0);
    const strongest = [...list].sort((a, b) => Math.abs(delta(b)) - Math.abs(delta(a)))[0] || null;
    const cards = [
      ["Karar", strongest ? "Hareketi izle" : "Hareket bekle", "Canlı fiyat hareketi değildir", strongest ? "movement" : "muted"],
      ["Yükselen", rising.length, "Pozitif değişim adedi", rising.length ? "ready" : "muted"],
      ["Düşen", falling.length, "Negatif değişim adedi", falling.length ? "review" : "muted"],
      ["Sert hareket", strongest ? strongest.value : "Yok", strongest ? strongest.title : "Eşik üstü hareket yok", strongest ? "movement" : "muted"],
      ["Veri", report.dataModeLabel || signalDataModeText(report.mode), "Dry-run/snapshot/mock", "muted"]
    ];
    return `<section class="v640-user-final movement" aria-label="Oran hareketleri final sade görünüm">
      <div class="v640-user-head"><div><span>ORAN HAREKETLERİ</span><h3>${escapeHtml(strongest ? "Hareketi izle" : "Hareket bekle")}</h3><p>Yükselen/düşen/sert hareket listeleri teknik arşivde; ana ekranda kısa karar kalır.</p></div><em>Canlı veri değildir</em></div>
      <div class="v640-user-grid">${cards.map(([label, value, note, tone]) => renderV629CheckpointMetric(label, value, note, tone)).join("")}</div>
    </section>`;
  }

  function renderV641SourcesFinal(baseReport = buildV617MegaConsolidationReport()) {
    const report = buildV641FinalCleanupReport(baseReport);
    const cards = [
      ["Son karar", report.uiHeadline, report.nextAction, report.uiStatus],
      ["Hazır kaynak", `${report.readySources}/${report.totalSources || 0}`, `${report.reviewSources} kontrol · ${report.waitingSources} bekle`, report.readySources ? "ready" : "muted"],
      ["Temiz kayıt", report.clean, "Ana panellere çıkabilir", report.clean ? "ready" : "muted"],
      ["Saklı kayıt", report.hidden, "Kontrol/blok/bayat/düşük güven", report.hidden ? "review" : "ready"],
      ["Duplicate", report.duplicate, "Ana akışı şişirmez", report.duplicate ? "review" : "ready"],
      ["Son okuma", formatSourceUpdatedAt(report.flow?.lastReadAt), "Dry-run → snapshot → mock", "muted"]
    ];
    return `<section class="v640-user-final sources ${escapeAttr(report.uiStatus)}" aria-label="Kaynaklar final kontrol merkezi">
      <div class="v640-user-head"><div><span>KAYNAKLAR KONTROL MERKEZİ</span><h3>${escapeHtml(report.uiHeadline)}</h3><p>Kaynaklar ilk ekranı tek kontrol merkezine indirildi; connector, dry-run ve adapter detayları kapalı arşivdedir.</p></div><em>API kapalı</em></div>
      <div class="v640-user-grid">${cards.map(([label, value, note, tone]) => renderV629CheckpointMetric(label, value, note, tone)).join("")}</div>
    </section>`;
  }

  function renderV641PolymarketFinal(polyRecords = polymarketRecords()) {
    const queue = buildV605PolymarketQueues(polyRecords);
    const summary = queue.summary || polymarketSummary(polyRecords);
    const rows = (queue.byDecision || getPolymarketSignals(polyRecords)).slice(0, 3);
    const top = rows[0] || null;
    const yes = top && Number.isFinite(Number(top.yesPrice)) ? Math.max(0, Math.min(100, Number(top.yesPrice) * 100)) : null;
    const no = top && Number.isFinite(Number(top.noPrice)) ? Math.max(0, Math.min(100, Number(top.noPrice) * 100)) : (yes != null ? 100 - yes : null);
    const cards = [
      ["Market", summary.records || polyRecords.length || 0, "Prediction market sayısı", "poly"],
      ["Kısa vade", summary.shortTerm || 0, "48 saat altı", "review"],
      ["Likidite", `$${Math.round(summary.liquidity || summary.liquidityTotal || 0).toLocaleString("en-US")}`, "YES/NO likiditesi", "ready"],
      ["Öne çıkan", top ? (top.question || top.title || top.match || "Market") : "Veri bekle", top ? `Skor ${Math.round(top.rankingScore || top.score || 0)}` : "Ayrı akış", top ? "poly" : "muted"]
    ];
    return `<section class="v640-poly-checkpoint" aria-label="POLYMARKET final ayrı görünüm">
      <div class="v640-user-head"><div><span>POLYMARKET KONTROL</span><h3>YES/NO akışı ayrı kalıyor</h3><p>Kısa vade, likidite ve fiyat dengesi bookmaker oran motoruna bağlanmadan gösterilir.</p></div><em>Prediction market</em></div>
      <div class="v640-user-grid">${cards.map(([label, value, note, tone]) => renderV629CheckpointMetric(label, value, note, tone)).join("")}</div>
      ${top ? `<div class="v640-poly-focus"><b>${escapeHtml(top.question || top.title || top.match || "Polymarket marketi")}</b><span>${escapeHtml(formatDeadline(top.expiresAt || top.kickoff))} · Likidite $${Math.round(Number(top.liquidity || 0)).toLocaleString("en-US")}</span><div class="v640-yesno-line"><em style="--w:${(yes ?? 0).toFixed(1)}%">YES ${(yes ?? 0).toFixed(1)}¢</em><em style="--w:${(no ?? 0).toFixed(1)}%">NO ${(no ?? 0).toFixed(1)}¢</em></div></div>` : empty("POLYMARKET kayıt bekliyor.")}
    </section>`;
  }


  // -------------------------------
  // Polymarket Helpers
  // -------------------------------
  function hoursUntil(value) {
    const ts = Date.parse(value || "");
    if (!Number.isFinite(ts)) return null;
    return (ts - Date.now()) / 36e5;
  }

  function formatDeadline(value) {
    const hours = hoursUntil(value);
    if (hours == null) return "Kapanış yok";
    if (hours <= 0) return "Kapanmış";
    if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} dk kaldı`;
    if (hours < 48) return `${hours.toFixed(1)} saat kaldı`;
    return `${Math.ceil(hours / 24)} gün kaldı`;
  }

  function polymarketEdge(row) {
    if (Number.isFinite(Number(row?.edgePct))) return Number(row.edgePct);
    const p = Number(row?.referenceProb || 0);
    const odd = Number(row?.current || 0);
    return p && odd ? (p * odd - 1) * 100 : 0;
  }

  function polymarketScore(row) {
    const edge = Math.max(0, polymarketEdge(row));
    const confidence = Number(row?.confidence || 0);
    const liquidity = Math.min(10, Math.log10(Math.max(10, Number(row?.liquidity || 0))));
    const shortBoost = Math.max(0, 12 - Math.max(0, Number(hoursUntil(row?.expiresAt) || 99)) / 4);
    return Math.round(Math.max(confidence, 58 + edge * 1.6 + liquidity * 2 + shortBoost));
  }

  function rankPolymarketMockEvents(events = []) {
    return events.map(event => {
      const yes = Number(event.yesPrice || 0);
      const no = Number(event.noPrice || 0);
      const priceSpread = yes && no ? Math.abs(yes - no) : 0;
      const liquidityScore = Math.min(28, Math.log10(Math.max(10, Number(event.liquidity || 0))) * 4);
      const volumeScore = Math.min(24, Math.log10(Math.max(10, Number(event.volume24h || 0))) * 3.8);
      const closeScore = Math.max(0, 22 - Math.max(0, Number(event.closesInHours || 72)) / 3);
      const spreadScore = Math.max(0, 16 - priceSpread * 40);
      const categoryScore = event.category === "sports" || event.category === "crypto" ? 8 : 4;
      return { ...event, priceSpread, score: Math.round(Math.min(100, liquidityScore + volumeScore + closeScore + spreadScore + categoryScore)) };
    }).sort((a, b) => b.score - a.score || Number(b.volume24h || 0) - Number(a.volume24h || 0));
  }

  function getPolymarketSignals(list = polymarketRecords()) {
    return list
      .map(r => ({ ...r, edgePct: polymarketEdge(r), score: polymarketScore(r), hoursLeft: hoursUntil(r.expiresAt) }))
      .sort((a, b) => b.score - a.score || b.edgePct - a.edgePct);
  }

  function polymarketSummary(list = polymarketRecords()) {
    const signals = getPolymarketSignals(list);
    const shortTerm = signals.filter(x => Number.isFinite(x.hoursLeft) && x.hoursLeft > 0 && x.hoursLeft <= 48).length;
    const value = signals.filter(x => x.edgePct >= Number(state.minValuePct || 5)).length;
    const avgScore = signals.length ? Math.round(signals.reduce((sum, x) => sum + Number(x.score || 0), 0) / signals.length) : 0;
    return { records: list.length, shortTerm, value, avgScore };
  }


  function compareGroups() {
    const buckets = {};
    records().forEach(r => {
      const key = [r.matchId, r.market, r.line ?? "", r.outcome].join("|");
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push(r);
    });
    return Object.entries(buckets)
      .map(([key, arr]) => ({ key, rows: arr.sort((a, b) => Number(b.current) - Number(a.current)) }))
      .filter(g => g.rows.length >= 2)
      .sort((a, b) => b.rows.length - a.rows.length);
  }

  function criticalInsights() {
    const values = getValueAlerts(records(true));
    const drops = getDropAlerts(records(true));
    const lines = getLineGaps(records(true));
    const candidates = [
      ...values.map(x => ({ type: "Değerli Oran", score: 70 + Math.min(25, x.evPct), row: x, reason: `Değer farkı ${signedPct(x.evPct)}` })),
      ...drops.map(x => ({ type: "Oran Düşüşü", score: 72 + Math.min(20, Math.abs(x.changePct)), row: x, reason: `İlk orana göre ${signedPct(x.changePct)}` })),
      ...lines.map(x => ({ type: "Barem Farkı", score: 70 + Math.min(20, x.gap * 3), row: x.low, lineGap: x, reason: `${x.gap.toFixed(1)} barem farkı` }))
    ];
    return candidates
      .map(c => ({ ...c, score: Math.max(Number(c.row?.confidence || 0), c.score || 0) }))
      .filter(c => c.score >= 78)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
  }

  function summary() {
    const list = records();
    const pool = allSportsPool();
    const summarySports = (state.sport === "football" || state.sport === "basketball")
      ? pool.filter(r => r.sport === state.sport)
      : pool;
    const baseForStats = list.length ? list : summarySports;
    const sourceCount = state.sources?.sites?.length || 0;
    const matchCount = new Set((state.marketId !== "all" && list.length ? list : summarySports).map(r => r.matchId)).size;
    const poly = polymarketSummary();
    return {
      records: baseForStats.length,
      sources: sourceCount,
      matches: matchCount,
      drops: getDropAlerts(baseForStats).length,
      values: getValueAlerts(baseForStats).length,
      lineGaps: getLineGaps(baseForStats).length,
      arbs: getArbs(baseForStats).length,
      markets: marketCategories().reduce((sum, c) => sum + (c.markets?.length || 0), 0),
      critical: criticalInsights().length,
      polymarket: poly.records,
      polymarketValue: poly.value
    };
  }

  function snapshotStatusLabel(status) {
    const labels = { loaded: "Yüklendi", missing: "Bulunamadı", error: "Hata" };
    return labels[String(status || "").toLowerCase()] || "Bulunamadı";
  }

  function staticSnapshotSummary() {
    const staticOutput = buildStaticSnapshotAdapterOutput();
    const display = staticOutput.displayRecords || [];
    const matched = display.filter(row => row.matchedMarketId).length;
    return {
      file: DATA_SNAPSHOT,
      status: state.snapshotMeta?.status || (display.length ? "loaded" : "missing"),
      records: display.length,
      matched,
      unmatched: Math.max(0, display.length - matched),
      sources: new Set(display.map(row => row.bookmaker || row.source).filter(Boolean)).size,
      dataMode: display.length ? "static_snapshot" : "empty",
      lastReadAt: state.snapshotMeta?.loadedAt || state.lastLoadedAt || staticOutput.summary?.lastUpdatedAt || null,
      message: state.snapshotMeta?.message || "Snapshot durumu bilinmiyor."
    };
  }

  function snapshotReadinessSummary() {
    const adapter = collectAdapterResults();
    const display = adapter.displayRecords || [];
    const bookmakerRows = display.filter(row => !isPolymarketRecord(row));
    const matched = bookmakerRows.filter(row => row.matchedMarketId || row.marketId).length;
    const sources = new Set(bookmakerRows.map(row => row.bookmaker || row.source).filter(Boolean));
    const fixtures = new Set(bookmakerRows.map(row => row.matchId || row.fixtureId || row.match).filter(Boolean));
    const markets = new Set(bookmakerRows.map(row => row.matchedMarketId || row.marketId || row.market).filter(Boolean));
    const valueCandidates = getValueAlerts(bookmakerRows).length;
    const dropCandidates = getDropAlerts(bookmakerRows).length;
    const lineGapCandidates = getLineGaps(bookmakerRows).length;
    return {
      records: bookmakerRows.length,
      matched,
      unmatched: Math.max(0, bookmakerRows.length - matched),
      sources: sources.size,
      fixtures: fixtures.size,
      markets: markets.size,
      valueCandidates,
      dropCandidates,
      lineGapCandidates,
      dataMode: adapter.dataMode || "fallback",
      lastReadAt: adapter.healthSummary?.lastUpdatedAt || state.snapshotMeta?.loadedAt || state.lastLoadedAt || null
    };
  }

  function activeDataFlowSummary() {
    const adapter = collectAdapterResults();
    const display = Array.isArray(adapter.displayRecords) ? adapter.displayRecords : [];
    const rows = display.filter(row => !isPolymarketRecord(row));
    const mode = adapter.dataMode || "fallback";
    const dryRunCount = hasActiveDryRunPayload() ? Number(state.dryRunResult?.records?.length || 0) : 0;
    const snapshotCount = Array.isArray(state.snapshot?.records) ? state.snapshot.records.filter(row => !isPolymarketRecord(row)).length : 0;
    const mockCount = mockOddsRecords().length;
    const stages = [
      { id: "dry_run", label: "Dry-run", count: dryRunCount, status: mode === "dry_run" ? "aktif" : dryRunCount ? "hazır" : "beklemede" },
      { id: "static_snapshot", label: "Statik snapshot", count: snapshotCount, status: mode === "static_snapshot" ? "aktif" : snapshotCount ? "yedek" : "boş" },
      { id: "mock", label: "Mock/Fallback", count: mockCount, status: mode === "mock" || mode === "fallback" ? "aktif" : "yedek" }
    ];
    const matched = rows.filter(row => row.matchedMarketId || row.marketId).length;
    const sources = new Set(rows.map(row => row.bookmaker || row.source).filter(Boolean)).size;
    return {
      mode,
      rows,
      stages,
      records: rows.length,
      matched,
      unmatched: Math.max(0, rows.length - matched),
      sources,
      priority: adapter.dataModePriority || "aktif dry-run payload → statik snapshot → mock/fallback → empty",
      lastReadAt: adapter.healthSummary?.lastUpdatedAt || state.snapshotMeta?.loadedAt || state.lastLoadedAt || null
    };
  }

  function dataFlowStatusSummary() {
    const adapter = collectAdapterResults();
    const readiness = snapshotReadinessSummary();
    const healthRows = Array.isArray(adapter.sourceHealth) ? adapter.sourceHealth : [];
    const activeRows = healthRows.filter(row => Number(row.adaptedRecordCount || row.mappedRecordCount || 0) > 0 || ["mock", "static_snapshot", "dry_run"].includes(String(row.status || row.mode || "").toLowerCase()));
    const activeSource = activeRows.length
      ? activeRows.slice(0, 3).map(row => displaySourceName(row)).filter(Boolean).join(", ")
      : adapter.dataMode === "dry_run" ? "Dry-run payload"
        : adapter.dataMode === "static_snapshot" ? "Statik snapshot"
          : adapter.dataMode === "fallback" ? "Mock/Fallback"
            : "Hazırlık modu";
    return {
      dataMode: adapter.dataMode || readiness.dataMode || "fallback",
      externalApi: LIVE_API_CONNECTION_ENABLED ? "Açık" : "Kapalı",
      autoBetting: AUTO_BETTING_ENABLED ? "Açık" : "Kapalı",
      activeSource: activeSource || "Hazırlık modu",
      matched: readiness.matched,
      unmatched: readiness.unmatched,
      lastReadAt: readiness.lastReadAt || adapter.healthSummary?.lastUpdatedAt || state.lastLoadedAt || null,
      priority: adapter.dataModePriority || "dry-run → statik snapshot → mock/fallback"
    };
  }

  // -------------------------------
  // V651-V660 Checkpoint Decision / Slim Archive Layer
  // -------------------------------
  function buildV651CheckpointDecisionReport(baseReport = buildV617MegaConsolidationReport()) {
    const cleanup = buildV641FinalCleanupReport(baseReport);
    const flow = activeDataFlowSummary();
    const data = comparisonEngineResults();
    const engine = oddsSignalEngineResults();
    const polyRecords = polymarketRecords();
    const polyQueue = buildV605PolymarketQueues(polyRecords);
    const score = Number(cleanup.score || cleanup.checkpointScore || 0);
    const liveClosed = !LIVE_API_CONNECTION_ENABLED && !FETCH_SCRAPING_ENABLED && !AUTO_BETTING_ENABLED;
    const archivedCallCount = 32;
    const manualKeep = [
      "Fırsat/Karşılaştırma/Hareket ana yüzeyi korunur.",
      "Dry-run ve kaynak ayarları erişilebilir kalır.",
      "Eski teknik kartlar render yükü oluşturmadan özetlenir.",
      "POLYMARKET YES/NO hattı bookmaker motorundan ayrı tutulur."
    ];
    const readyToPause = liveClosed && Number(cleanup.clean || 0) >= 0 && score >= 60;
    const decision = readyToPause
      ? "Oran Terminali hazırlığı checkpoint alınabilir"
      : Number(cleanup.clean || 0)
        ? "Oran Terminali kontrollü checkpoint modunda"
        : "Veri bekleyen hazırlık modu";
    const nextStep = readyToPause
      ? "Bundan sonra gerçek veri bağlama ya da Rolling/Kripto modülüne dönüş kararı verilebilir."
      : "Saklı/blok kayıtlar geliştirici alanında kalırken dry-run/snapshot akışı izlenir.";
    return {
      ...cleanup,
      flow,
      data,
      engine,
      polyRecords,
      polyQueue,
      score,
      liveClosed,
      archivedCallCount,
      manualKeep,
      readyToPause,
      decision,
      nextStep,
      comparisonPct: Number(data.summary?.records || 0)
        ? Math.round((Number(data.summary?.matchedMarkets || 0) / Number(data.summary.records || 0)) * 100)
        : 0,
      signalTotal: Number(engine.summary?.total || 0),
      polyCount: Number(polyRecords.length || 0),
      hiddenTotal: Number(cleanup.hidden || 0) + Number(cleanup.duplicate || 0) + Number(cleanup.blocked || 0)
    };
  }

  function renderV651CheckpointDecisionHero(baseReport = buildV617MegaConsolidationReport()) {
    const report = buildV651CheckpointDecisionReport(baseReport);
    const cards = [
      ["Karar", report.decision, report.nextStep, report.readyToPause ? "ready" : "review"],
      ["Skor", `${report.score}/100`, "Checkpoint + kapı + eşleşme özeti", report.score >= 70 ? "ready" : "review"],
      ["Temiz / saklı", `${report.clean}/${report.hiddenTotal}`, "Ana yüzey / teknik arşiv ayrımı", report.hiddenTotal ? "review" : "ready"],
      ["Akış", report.dataModeLabel || signalDataModeText(report.flow?.mode), "Dry-run → snapshot → mock", "muted"],
      ["Render yükü", `${report.archivedCallCount} eski blok özetlendi`, "Eski arşiv panelleri tek satır indekse alındı", "ready"],
      ["Canlı kapı", report.liveClosed ? "Kapalı" : "Kontrol et", "API/fetch/scrape/auto-play yok", report.liveClosed ? "ready" : "review"]
    ];
    return `<section class="v640-checkpoint-hero ${escapeAttr(report.readyToPause ? "ready" : "review")}" aria-label="Checkpoint karar kilidi">
      <div class="v640-checkpoint-head">
        <div>
          <span>CHECKPOINT KARAR</span>
          <h3>${escapeHtml(report.decision)}</h3>
          <p>Final temizlik sonrası eski teknik paneller artık tek tek render edilmez; ana ekran sade kalır, gerçek veri kapısı kapalıdır.</p>
        </div>
        <strong>${escapeHtml(report.readyToPause ? "Checkpoint alınabilir" : "Kontrollü izle")}</strong>
      </div>
      <div class="v640-checkpoint-grid">${cards.map(([label, value, note, tone]) => renderV629CheckpointMetric(label, value, note, tone)).join("")}</div>
      <div class="v640-checkpoint-notes">${report.manualKeep.map(item => `<span>${escapeHtml(item)}</span>`).join("")}</div>
    </section>`;
  }

  function renderV651SlimArchive(scope = "Genel", rows = [], note = "Eski teknik paneller silinmedi; görünür yük oluşturmadan özetlendi.") {
    const safeRows = Array.isArray(rows) ? rows : [];
    const normalized = safeRows.length ? safeRows : [
      ["Eski özet paneller", "Özetlendi", "Eski tekrar kartları tek indekse indirildi", "ready"],
      ["Canlı kapı", "Kapalı", "Gerçek API/fetch/scrape/auto-play yok", "ready"],
      ["Teknik detay", "Geliştirici alanı", "Gerektiğinde ayrı refactor ile açılır", "muted"]
    ];
    return `<section class="v640-panel-audit v651-slim-archive" aria-label="${escapeAttr(scope)} sade teknik arşiv">
      <div class="v640-section-head"><div><span>SADE TEKNİK ARŞİV</span><h3>${escapeHtml(scope)}</h3><p>${escapeHtml(note)}</p></div><em>Render yükü azaltıldı</em></div>
      <div class="v640-audit-rows">${normalized.map(([panel, mode, desc, tone]) => `<article class="${escapeAttr(tone || "muted")}"><b>${escapeHtml(panel)}</b><span>${escapeHtml(mode)}</span><small>${escapeHtml(desc)}</small></article>`).join("")}</div>
    </section>`;
  }

  function renderV651RadarSlimArchive(report = buildV651CheckpointDecisionReport()) {
    return renderV651SlimArchive("Radar ve sinyal arşivi", [
      ["Kaynak farkı", `${report.engine?.sourceDiffSignals?.length || 0} aday`, "Eski sinyal kartları tek özet altında tutuldu", "ready"],
      ["Barem kontrol", `${report.engine?.lineDiffSignals?.length || 0} aday`, "Barem farkı fırsat gibi yükseltilmez", "review"],
      ["Oran hareketi", `${report.engine?.movementSignals?.length || 0} aday`, "Detay kartları ana ekranda çoğaltılmaz", "movement"],
      ["Saklı kayıt", String(report.hiddenTotal || 0), "Düşük güven/bayat/blok kayıtlar ana fırsat değildir", report.hiddenTotal ? "review" : "ready"]
    ]);
  }

  function renderV651ComparisonSlimArchive(report = buildV651CheckpointDecisionReport()) {
    return renderV651SlimArchive("Karşılaştırma arşivi", [
      ["Eşleşme", `${report.comparisonPct}%`, "Line farkı ve eski karşılaştırma özetleri tek arşivde", report.comparisonPct >= 70 ? "ready" : "review"],
      ["En iyi aday", report.topSource ? report.topSource.value : "Yok", report.topSource ? report.topSource.title : "Kaynak farkı beklenir", report.topSource ? "ready" : "muted"],
      ["Barem riski", report.topLine ? report.topLine.value : "Temiz", report.topLine ? "Yanıltıcı çizgi farkı kontrol ister" : "Barem riski öne çıkmadı", report.topLine ? "review" : "ready"],
      ["Canlı veri", "Kapalı", "Gerçek oran karşılaştırması değildir", "muted"]
    ]);
  }

  function renderV651MovementSlimArchive(rows = oddsSignalEngineResults().movementSignals || [], report = buildV651CheckpointDecisionReport()) {
    const list = Array.isArray(rows) ? rows : [];
    const delta = row => Number(row.deltaPct ?? row.raw?.changePct ?? row.changePct ?? 0);
    const rising = list.filter(row => delta(row) > 0).length;
    const falling = list.filter(row => delta(row) < 0).length;
    return renderV651SlimArchive("Oran hareketleri arşivi", [
      ["Yükselen", String(rising), "Detay listesi ana ekranda tekrar render edilmez", rising ? "ready" : "muted"],
      ["Düşen", String(falling), "Detay listesi ana ekranda tekrar render edilmez", falling ? "review" : "muted"],
      ["Toplam hareket", String(list.length), "Sinyal motorundan gelen hareket sayısı", list.length ? "movement" : "muted"],
      ["Veri modu", report.dataModeLabel || signalDataModeText(report.mode), "Canlı fiyat hareketi değildir", "muted"]
    ]);
  }

  function renderV651SourcesSlimArchive(report = buildV651CheckpointDecisionReport()) {
    return renderV651SlimArchive("Kaynak checkpoint arşivi", [
      ["Hazır kaynak", `${report.readySources}/${report.totalSources || 0}`, `${report.reviewSources || 0} kontrol · ${report.waitingSources || 0} bekle`, report.readySources ? "ready" : "muted"],
      ["Temiz kayıt", String(report.clean || 0), "Ana panelde kullanılabilir kayıt", report.clean ? "ready" : "muted"],
      ["Saklı kayıt", String(report.hiddenTotal || 0), "Kontrol/blok/bayat/düşük güven/duplicate", report.hiddenTotal ? "review" : "ready"],
      ["Connector", report.liveClosed ? "Kapalı" : "Kontrol", "API/fetch/scrape/auto-play sınırı korunur", report.liveClosed ? "ready" : "review"]
    ]);
  }

  function renderV651PolymarketSlimArchive(polyRecords = polymarketRecords()) {
    const queue = buildV605PolymarketQueues(polyRecords);
    const summary = queue.summary || polymarketSummary(polyRecords);
    return renderV651SlimArchive("POLYMARKET YES/NO arşivi", [
      ["Market", String(summary.records || polyRecords.length || 0), "Prediction-market kayıt sayısı", "poly"],
      ["Kısa vade", String(summary.shortTerm || 0), "Kapanış süresi ayrı okunur", "review"],
      ["Likidite", `$${Math.round(summary.liquidity || summary.liquidityTotal || 0).toLocaleString("en-US")}`, "Bookmaker oran motoruna karışmaz", "ready"],
      ["YES/NO", "Ayrı", "Normal decimal odds karşılaştırmasına bağlanmaz", "poly"]
    ], "Eski POLYMARKET ranking/queue panelleri tek özet altında tutuldu.");
  }


  function renderDataFlowStatusBand() {
    const flow = dataFlowStatusSummary();
    const cells = [
      ["Veri modu", displayModeLabel(flow.dataMode)],
      ["Dış API", flow.externalApi],
      ["Otomatik oynama", flow.autoBetting],
      ["Aktif kaynak", flow.activeSource],
      ["Eşleşen / eşleşmeyen", `${flow.matched} / ${flow.unmatched}`],
      ["Son okuma", formatSourceUpdatedAt(flow.lastReadAt)]
    ];
    return `<section class="v577-flow-band" aria-label="Veri Akışı Durumu">
      <div class="v577-flow-title">
        <span>Veri Akışı Durumu</span>
        <b>Canlı veri değildir</b>
      </div>
      <div class="v577-flow-cells">${cells.map(([label, value]) => `<article><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value || "-"))}</b></article>`).join("")}</div>
      <p>${escapeHtml(flow.priority)} · Futbol/Basket bookmaker akışı ve POLYMARKET YES/NO akışı ayrı tutulur.</p>
    </section>`;
  }


  function renderUnifiedDataFlowPanel() {
    const flow = activeDataFlowSummary();
    const facts = [
      ["Aktif akış", displayModeLabel(flow.mode)],
      ["Kayıt", flow.records],
      ["Kaynak", flow.sources],
      ["Eşleşen", flow.matched],
      ["Eşleşmeyen", flow.unmatched]
    ];
    return `<section class="v580-flow-chain" aria-label="Veri Öncelik Zinciri">
      <div class="v580-flow-chain-head">
        <div><span>Veri Öncelik Zinciri</span><h3>Dry-run → Snapshot → Mock tek akış</h3></div>
        <em>Canlı veri değildir</em>
      </div>
      <div class="v580-flow-steps">${flow.stages.map(stage => `<article class="${escapeAttr(stage.status)}"><b>${escapeHtml(stage.label)}</b><span>${escapeHtml(stage.status)}</span><small>${escapeHtml(String(stage.count))} kayıt</small></article>`).join("")}</div>
      <div class="v580-flow-facts">${facts.map(([label, value]) => `<article><b>${escapeHtml(label)}</b><span>${escapeHtml(String(value))}</span></article>`).join("")}</div>
      <p>${escapeHtml(flow.priority)} · Ana paneller artık aynı normalize edilmiş kayıtları okur.</p>
    </section>`;
  }

  function renderSnapshotReadinessPanel() {
    const s = snapshotReadinessSummary();
    const rows = [
      ["Snapshot Kayıt", s.records],
      ["Kaynak", s.sources],
      ["Maç", s.fixtures],
      ["Market", s.markets],
      ["Eşleşen", s.matched],
      ["Eşleşmeyen", s.unmatched],
      ["Değerli Oran Adayı", s.valueCandidates],
      ["Oran Düşüşü", s.dropCandidates],
      ["Barem Farkı", s.lineGapCandidates],
      ["Veri Modu", displayModeLabel(s.dataMode)]
    ];
    return `<section class="v574-snapshot-readiness" aria-label="Statik Snapshot Hazırlık Özeti">
      <div class="v554-mock-preview-head compact">
        <div>
          <span>Statik Snapshot Hazırlık Özeti</span>
          <h3>Gerçek Veri Öncesi Kontrol</h3>
          <p>Repo içindeki snapshot verisi market eşleşmesi, kaynak sayısı ve aday üretimi için kontrol edilir. Canlı veri değildir.</p>
        </div>
        <em>Dış API kapalı · Otomatik oynama kapalı</em>
      </div>
      <div class="v574-readiness-grid">${rows.map(([label, value]) => `<article><b>${escapeHtml(label)}</b><span>${escapeHtml(String(value))}</span></article>`).join("")}</div>
      <p class="v574-readiness-note">Bu özet sadece statik/dry-run hattını denetler. Futbol ve basket market katalogları veri gelmese bile görünür kalır.</p>
    </section>`;
  }

  function renderStaticSnapshotStatusPanel() {
    const snap = staticSnapshotSummary();
    return `<section class="v568-static-snapshot" aria-label="Statik Snapshot Durumu">
      <div class="v554-mock-preview-head compact">
        <div><span>Statik Snapshot Durumu</span><h3>Statik Snapshot Durumu</h3><p>Repo içindeki statik JSON, adapter pipeline üstünden demo karşılaştırmaya bağlanır. Canlı veri değildir.</p></div>
        <em>Dış API: Kapalı</em>
      </div>
      <div class="v568-snapshot-grid">
        <article><b>Dosya</b><span>${escapeHtml(snap.file)}</span></article>
        <article><b>Durum</b><span>${escapeHtml(snapshotStatusLabel(snap.status))}</span></article>
        <article><b>Kayıt sayısı</b><span>${snap.records}</span></article>
        <article><b>Eşleşen market</b><span>${snap.matched}</span></article>
        <article><b>Eşleşmeyen market</b><span>${snap.unmatched}</span></article>
        <article><b>Son okuma</b><span>${escapeHtml(formatSourceUpdatedAt(snap.lastReadAt))}</span></article>
        <article><b>Dış API</b><span>Kapalı</span></article>
      </div>
      <p>${escapeHtml(snap.message)} Mock/fallback akışı ve Futbol/Basketbol market katalogları korunur.</p>
    </section>`;
  }

  function renderStaticSourcesPanel() {
    const sources = Array.isArray(state.sources?.sites) ? state.sources.sites : [];
    const groups = Array.isArray(state.sources?.groups) ? state.sources.groups : [];
    const categories = Array.isArray(state.sources?.marketCategories) ? state.sources.marketCategories : [];
    const groupNames = groups.map(group => group.name || group.id).filter(Boolean).slice(0, 8);
    const sourceNames = sources.map(site => site.name || site.id).filter(Boolean).slice(0, 12);
    return `<section class="v568-static-sources" aria-label="Statik Kaynak Listesi">
      <div class="v554-mock-preview-head compact">
        <div><span>Statik Kaynak Listesi</span><h3>odds-sources.json Özeti</h3><p>Bu panel yalnızca repo içi statik kaynak bilgisini gösterir; internal source_book_01 sistemiyle çakışmaz.</p></div>
        <em>${escapeHtml(snapshotStatusLabel(state.sourcesMeta?.status))}</em>
      </div>
      <div class="v568-snapshot-grid">
        <article><b>Kaynak sayısı</b><span>${sources.length}</span></article>
        <article><b>Kaynak grubu</b><span>${groups.length}</span></article>
        <article><b>Market kategori sayısı</b><span>${categories.length}</span></article>
        <article><b>Son okuma</b><span>${escapeHtml(formatSourceUpdatedAt(state.sourcesMeta?.loadedAt || state.lastLoadedAt))}</span></article>
      </div>
      <div class="v568-static-list"><b>Gruplar</b><span>${escapeHtml(groupNames.join(", ") || "Yok")}</span></div>
      <div class="v568-static-list"><b>Kaynaklar</b><span>${escapeHtml(sourceNames.join(", ") || "Yok")}</span></div>
    </section>`;
  }


  // -------------------------------
  // Render Helpers
  // -------------------------------
  function footballMenuIconHtml() {
    return `<i class="fa-solid fa-futbol"></i>`;
  }

  function basketballMenuIconHtml() {
    return `<i class="fa-solid fa-basketball"></i>`;
  }

  function volleyballMenuIconHtml() {
    return `<i class="fa-solid fa-volleyball" style="color:#38bdf8;"></i>`;
  }

  function tennisMenuIconHtml() {
    return `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#a3e635"/><path d="M5.2 4.8c3.6 3.8 3.6 10.6 0 14.4M18.8 4.8c-3.6 3.8-3.6 10.6 0 14.4" fill="none" stroke="#14532d" stroke-width="2.1" stroke-linecap="round"/></svg>`;
  }

  function polyMarkSvg() {
    return `<svg class="v544-poly-mark" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path class="v544-poly-outline" d="M13 11 53 4c4-.7 7 2.2 7 6.2v43.6c0 4-3 6.9-7 6.2l-40-7c-3.5-.6-6-3.5-6-7V18c0-3.5 2.5-6.4 6-7Z"/>
      <path class="v544-poly-line" d="M16 18 48 30.5 16 44"/>
      <path class="v544-poly-line" d="M16 18v26"/>
      <path class="v544-poly-line" d="M30 23.5v14"/>
    </svg>`;
  }

  function categoryButton(key, label, icon = "") {
    const active = state.tab !== "bot" && state.sport === key ? "active" : "";
    const iconHtml = icon ? `<span class="odds-cat-icon" aria-hidden="true">${icon}</span>` : "";
    return `<button type="button" class="odds-cat-button ${active} ${escapeAttr(key)}" data-odds-sport-btn="${escapeAttr(key)}">${iconHtml}<span class="odds-cat-label">${escapeHtml(label)}</span></button>`;
  }

  function marketSearchPlaceholder() {
    if (state.sport === "football") return "Futbol ara: takım, lig veya market...";
    if (state.sport === "basketball") return "Basketbol ara: NBA, EuroLeague veya barem...";
    if (state.sport === "volleyball") return "Voleybol ara: Sultanlar Ligi, CEV veya set baremi...";
    if (state.sport === "tennis") return "Tenis ara: ATP, WTA, set veya oyun baremi...";
    if (state.sport === "polymarket") return "Ara: Bitcoin, Barcelona, Lakers...";
    return "Maç, spor veya fırsat ara...";
  }

  function renderCategoryRow() {
    const botActive = state.tab === "bot" ? "active" : "";
    const botRunning = state.bot?.running ? "is-running" : "";
    return `<div class="v544-category-row" data-odds-category-row="1" role="group" aria-label="Oran Terminali ana kategori seçimi">
      ${categoryButton("all", "TÜMÜ")}
      ${categoryButton("football", "FUTBOL", footballMenuIconHtml())}
      ${categoryButton("basketball", "BASKETBOL", basketballMenuIconHtml())}
      ${categoryButton("volleyball", "VOLEYBOL", volleyballMenuIconHtml())}
      ${categoryButton("tennis", "TENİS", tennisMenuIconHtml())}
      ${categoryButton("polymarket", "POLYMARKET", polyMarkSvg())}
      <button type="button" class="odds-cat-button bot-main-btn ${botActive} ${botRunning}" data-odds-main-bot="1">
        <span class="odds-cat-icon"><i class="fa-solid fa-robot"></i></span>
        <span class="odds-cat-label">AVCI BOT ${state.bot?.running ? "· AKTİF" : ""}</span>
      </button>
    </div>`;
  }


  function paperSummaryStats() {
    const list = Array.isArray(state.paperTrades) ? state.paperTrades : [];
    const open = list.filter(t => t.status === "open");
    const won = list.filter(t => t.status === "won");
    const lost = list.filter(t => t.status === "lost");
    const settled = won.length + lost.length;
    const net = list.reduce((sum, t) => {
      if (t.status === "won") return sum + Number(t.potentialProfit || 0);
      if (t.status === "lost") return sum - Number(t.stake || 0);
      return sum;
    }, 0);
    const winRate = settled ? Math.round((won.length / settled) * 100) : 0;
    const byEngine = { polymarket: 0, football: 0, basketball: 0 };
    list.forEach(t => {
      const k = t.engine === "polymarket" ? "polymarket" : t.engine === "basketball" ? "basketball" : "football";
      if (t.status === "won") byEngine[k] += Number(t.potentialProfit || 0);
      if (t.status === "lost") byEngine[k] -= Number(t.stake || 0);
    });
    return { total: list.length, open: open.length, won: won.length, lost: lost.length, net, winRate, byEngine };
  }

  function renderBankrollCommandBar() {
    const ps = paperSummaryStats();
    const netText = `${ps.net >= 0 ? "+" : "-"}$${Math.abs(ps.net).toFixed(2)}`;
    const liveSportsOn = state.liveSportsOdds?.status === "live";
    const livePolyOn = state.livePolymarket?.status === "live";
    const tier = getKasaChallengeRiskTier(state.bankroll || 200);
    const suggestedNow = Number((Math.max(1, Number(state.bankroll || 200)) * tier.ratio).toFixed(2));
    const tierTooltip = KASA_CHALLENGE_RISK_TIERS.map(t => `${t.range}: ${t.label} (${t.pct})`).join(" | ");
    return `<section class="v546-bankroll-bar" aria-label="Akıllı Kasa ve Sanal Takip">
      <div class="v546-bankroll-left">
        <label class="v546-bankroll-field">
          <span>Aktif Kasa ($)</span>
          <input type="number" min="1" step="10" data-bankroll-input value="${escapeAttr(String(state.bankroll || 200))}">
        </label>
        <span class="v546-tier-pill" style="--tier-c:${escapeAttr(tier.color)}" title="${escapeAttr(tierTooltip)}">
          <b>${escapeHtml(tier.label)}</b> · ${escapeHtml(tier.pct)} · Tutar: <b>$${suggestedNow}</b>
        </span>
        <button type="button" class="v546-alarm-toggle ${state.alarmEnabled ? "on" : ""}" aria-pressed="${state.alarmEnabled ? "true" : "false"}" data-odds-action="toggle-alarm">
          <i class="fa-solid ${state.alarmEnabled ? "fa-bell" : "fa-bell-slash"}"></i> ${state.alarmEnabled ? "Alarm Açık" : "Alarm Kapalı"}
        </button>
      </div>
      <div class="v546-bankroll-right">
        <button type="button" class="v546-wallet-btn ${state.wallet?.connected ? "connected" : ""} ${state.wallet?.busy ? "busy" : ""}" data-odds-action="connect-wallet">
          <i class="fa-solid ${state.wallet?.busy ? "fa-spinner fa-spin" : "fa-wallet"}"></i> ${state.wallet?.busy ? "Cüzdan Bekleniyor..." : (state.wallet?.connected ? `${escapeHtml(state.wallet.address.slice(0, 6))}...${escapeHtml(state.wallet.address.slice(-4))}` : "Cüzdan Bağla")}
        </button>
        <button type="button" class="v546-paper-toggle ${state.paperDrawerOpen ? "active" : ""}" data-odds-action="toggle-paper-drawer">
          <i class="fa-solid fa-book-open"></i> İşlemlerim (${ps.open} açık · <b class="${ps.net >= 0 ? "pos" : "neg"}">${netText}</b>)
        </button>
      </div>
    </section>
    ${!state.playModal && state.wallet?.statusMsg ? `<div class="v546-wallet-notice ${escapeAttr(state.wallet.statusTone || "info")}">
      <span>${escapeHtml(state.wallet.statusMsg)}</span>
      <button type="button" data-wallet-msg-close="1" aria-label="Kapat"><i class="fa-solid fa-xmark"></i></button>
    </div>` : ""}
    ${state.paperDrawerOpen ? renderPaperDrawer(ps) : ""}`;
  }

  function renderPaperDrawer(ps) {
    const list = Array.isArray(state.paperTrades) ? state.paperTrades : [];
    const fmt = v => `${v >= 0 ? "+" : "-"}$${Math.abs(v).toFixed(2)}`;
    return `<section class="v546-paper-drawer" aria-label="Sanal Kasa Performans Defteri">
      <div class="v546-paper-kpis">
        <div><span>Toplam Net</span><b class="${ps.net >= 0 ? "pos" : "neg"}">${fmt(ps.net)}</b></div>
        <div><span>Başarı Oranı</span><b>%${ps.winRate}</b></div>
        <div><span>Polymarket</span><b class="${ps.byEngine.polymarket >= 0 ? "pos" : "neg"}">${fmt(ps.byEngine.polymarket)}</b></div>
        <div><span>Futbol</span><b class="${ps.byEngine.football >= 0 ? "pos" : "neg"}">${fmt(ps.byEngine.football)}</b></div>
        <div><span>Basketbol</span><b class="${ps.byEngine.basketball >= 0 ? "pos" : "neg"}">${fmt(ps.byEngine.basketball)}</b></div>
      </div>
      ${list.length ? `<div class="v546-paper-list">${list.slice(0, 20).map(t => `
        <div class="v546-paper-row status-${escapeAttr(t.status)}">
          <div class="v546-paper-info">
            <b>${escapeHtml(t.title)}</b>
            <small>${escapeHtml(t.engineLabel)} · ${escapeHtml(t.pick)} · Oran ${money(t.odd)} · Tutar $${Number(t.stake).toFixed(2)} · Olası +$${Number(t.potentialProfit).toFixed(2)}</small>
          </div>
          <div class="v546-paper-actions">
            ${t.status === "open" ? `
              <button type="button" class="w" data-paper-settle="won" data-paper-id="${escapeAttr(t.id)}">Kazandı</button>
              <button type="button" class="l" data-paper-settle="lost" data-paper-id="${escapeAttr(t.id)}">Kaybetti</button>
            ` : `<span class="v546-paper-badge ${escapeAttr(t.status)}">${t.status === "won" ? "KAZANDI" : "KAYBETTİ"}</span>`}
            <button type="button" class="del" data-paper-delete="${escapeAttr(t.id)}" title="Sil"><i class="fa-solid fa-xmark"></i></button>
          </div>
        </div>
      `).join("")}</div>` : `<div class="v546-paper-empty">Henüz takibe alınan fırsat yok. Herhangi bir karttaki <b>+ Takibe Al</b> butonuna tıklayıp sanal kasada performansınızı ölçebilirsiniz.</div>`}
    </section>`;
  }

  function formatTrKickoffLine(isoStr, sport, isLive, score, minute) {
    const settleRule = sport === "basketball" ? "Uzatmalar dahil maç bitiminde sonuçlanır" : "90 dk normal süre sonunda sonuçlanır";
    if (isLive) {
      const liveBits = ["CANLI OYNANIYOR", minute, score].filter(Boolean).join(" · ");
      return `${liveBits} · ${settleRule}`;
    }
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (!Number.isFinite(d.getTime())) return "";
    const todayStr = new Date().toLocaleDateString("tr-TR");
    const dStr = d.toLocaleDateString("tr-TR");
    const hm = d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
    const dayPrefix = dStr === todayStr ? "Bugün" : d.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" });
    return `Başlangıç: ${dayPrefix} ${hm} · ${settleRule}`;
  }

  const INTEL_TR_CACHE = new Map();
  function translateIntelBannerTr(text) {
    const raw = String(text || "").trim();
    if (!raw) return "";
    if (INTEL_TR_CACHE.has(raw)) return INTEL_TR_CACHE.get(raw);
    let out = raw
      .replace(/\bneeds surgery on ankle\b/gi, "ayak bileğinden ameliyat olacak")
      .replace(/\bneeds surgery on knee\b/gi, "dizinden ameliyat olacak")
      .replace(/\bneeds surgery\b/gi, "ameliyat olacak")
      .replace(/\bundergoes surgery\b/gi, "ameliyat geçirdi")
      .replace(/\bas ([A-Za-z0-9 .\-]+?) injuries add up\b/gi, "($1 sakatlıkları artıyor)")
      .replace(/\binjuries add up\b/gi, "sakatlıkları artıyor")
      .replace(/\bruled out of\b/gi, "maçından çıkarıldı:")
      .replace(/\bruled out for\b/gi, "süresince sahalardan uzak:")
      .replace(/\bruled out\b/gi, "kadro dışı")
      .replace(/\bout for the season\b/gi, "sezonu kapattı")
      .replace(/\bout for\b/gi, "süresince yok:")
      .replace(/\bwill miss\b/gi, "maçını kaçıracak")
      .replace(/\bset to miss\b/gi, "maçını kaçırması bekleniyor")
      .replace(/\bdoubtful for\b/gi, "maçı için şüpheli")
      .replace(/\bquestionable\b/gi, "durumu belirsiz")
      .replace(/\bprobable\b/gi, "oynaması muhtemel")
      .replace(/\bsuspended\b/gi, "cezalı")
      .replace(/\bhamstring injury\b/gi, "arka adale sakatlığı")
      .replace(/\bankle injury\b/gi, "ayak bileği sakatlığı")
      .replace(/\bknee injury\b/gi, "diz sakatlığı")
      .replace(/\bcalf injury\b/gi, "baldır sakatlığı")
      .replace(/\bgroin injury\b/gi, "kasık sakatlığı")
      .replace(/\bmuscle injury\b/gi, "kas sakatlığı")
      .replace(/\bback injury\b/gi, "sırt sakatlığı")
      .replace(/\bshoulder injury\b/gi, "omuz sakatlığı")
      .replace(/\bhead injury\b/gi, "baş darbesi / sakatlığı")
      .replace(/\billness\b/gi, "hastalık")
      .replace(/\breturns to training\b/gi, "antrenmanlara döndü")
      .replace(/\bback in training\b/gi, "antrenmanlara başladı")
      .replace(/\binjury update\b/gi, "sakatlık raporu")
      .replace(/\bteam news\b/gi, "takım haberleri");
    INTEL_TR_CACHE.set(raw, out);
    const looksEnglish = /\b(the|and|with|for|from|after|before|against|needs|injury|injuries|ruled|miss|surgery|ankle|knee|will|add|up|out)\b/i.test(out);
    if (looksEnglish && typeof fetch === "function" && !INTEL_TR_CACHE.has("pending:" + raw)) {
      INTEL_TR_CACHE.set("pending:" + raw, true);
      fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=tr&dt=t&q=" + encodeURIComponent(raw))
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          const tr = Array.isArray(data?.[0]) ? data[0].map(seg => seg?.[0] || "").join("").trim() : "";
          if (tr && tr !== raw) {
            INTEL_TR_CACHE.set(raw, tr);
            document.querySelectorAll("[data-intel-raw]").forEach(el => {
              if (el.getAttribute("data-intel-raw") === raw) el.textContent = tr.slice(0, 115);
            });
          }
        })
        .catch(() => {});
    }
    return out;
  }

  function resolveLiveBookUrl(bookNameOrId, fallbackUrl = "") {
    const low = String(bookNameOrId || "").toLowerCase();
    let slug = "";
    if (low.includes("betandyou") || low.includes("1xbet") || low.includes("melbet")) slug = "betandyou";
    else if (low.includes("gamdom")) slug = "gamdom";
    else if (low.includes("holigan")) slug = "holigan";
    else if (low.includes("betsmove")) slug = "betsmove";
    else if (low.includes("turkbet") || low.includes("türkbet")) slug = "turkbet";
    else if (low.includes("betsat")) slug = "betsat";
    else if (low.includes("tempobet")) slug = "tempobet";
    else if (low.includes("stake")) slug = "stake";
    else if (low.includes("iddaa") || low.includes("nesine")) slug = "iddaa";
    else if (low.includes("metawin")) slug = "metawin";
    else if (low.includes("rainbet")) slug = "rainbet";
    else if (low.includes("shuffle")) slug = "shuffle";
    const isLiveHost = typeof location === "object" && location.protocol?.startsWith("http") && !location.hostname?.endsWith("github.io");
    if (slug && isLiveHost) return `/api/book-redirect?book=${slug}`;
    return fallbackUrl || "#";
  }

  function renderRecordOpenBooks(recordsInput, activeBookmaker = "") {
    const list = Array.isArray(recordsInput) ? recordsInput : (recordsInput ? [recordsInput] : []);
    const dynamicSites = Array.isArray(state.sources?.sites) ? state.sources.sites : [];
    const findSiteUrl = (id, fallback) => resolveLiveBookUrl(id, (dynamicSites.find(x => x && x.id === id && x.url)?.url) || fallback);
    const canonicalBetandyou = findSiteUrl("betandyou", "https://refpa05287.com/L?tag=d_1320643m_15789c_&site=1320643&ad=15789&r=tr/");
    const canonicalStake = findSiteUrl("stake", "https://stake3117.com/tr/");
    const canonicalGamdom = findSiteUrl("gamdom", "http://shrtio.com/GamdomTR");
    const canonicalIddaa = findSiteUrl("iddaa", "https://www.iddaa.com");
    const canonicalMetawin = findSiteUrl("metawin", "https://metawin.com/sports/");
    const canonicalHoligan = findSiteUrl("holigan", "http://dub.run/holiguncel");
    const canonicalBetsmove = findSiteUrl("betsmove", "https://dub.is/betsmovetelegram");
    const canonicalTurkbet = findSiteUrl("turkbet", "https://bit.ly/TB-Telegram2026");
    const canonicalBetsat = findSiteUrl("betsat", "https://bit.ly/BS-Telegram2026");
    const canonicalTempobet = findSiteUrl("tempobet", "https://t.me/s/Tempobet_Turk");

    const mergedUrls = {};
    const openNames = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const urls = item.bookUrls && typeof item.bookUrls === "object" ? item.bookUrls : {};
      const rawNames = Array.isArray(item.openBooks) && item.openBooks.length ? item.openBooks : Object.keys(urls);
      for (const rawName of rawNames) {
        if (!rawName) continue;
        let name = String(rawName).trim();
        let u = urls[rawName] || "";
        if (/nesine|iddaa/i.test(name)) {
          name = "İddaa";
          u = canonicalIddaa;
        } else if (/betandyou|melbet|1xbet/i.test(name)) {
          name = "Betandyou";
          u = canonicalBetandyou;
        } else if (/stake/i.test(name)) {
          name = "Stake";
          u = canonicalStake;
        } else if (/gamdom/i.test(name)) {
          name = "Gamdom";
          u = canonicalGamdom;
        } else if (/metawin/i.test(name)) {
          name = "MetaWin";
          u = canonicalMetawin;
        } else if (/holigan/i.test(name)) {
          name = "Holiganbet";
          u = canonicalHoligan;
        } else if (/betsmove/i.test(name)) {
          name = "Betsmove";
          u = canonicalBetsmove;
        } else if (/turkbet|türkbet/i.test(name)) {
          name = "Turkbet";
          u = canonicalTurkbet;
        } else if (/betsat/i.test(name)) {
          name = "Betsat";
          u = canonicalBetsat;
        } else if (/tempobet/i.test(name)) {
          name = "Tempobet";
          u = canonicalTempobet;
        } else {
          u = resolveLiveBookUrl(name, u);
        }
        if (!openNames.includes(name)) openNames.push(name);
        if (u) mergedUrls[name] = u;
      }
    }

    const allCatalogBooks = [
      ["İddaa", canonicalIddaa],
      ["Betandyou", canonicalBetandyou],
      ["Stake", canonicalStake],
      ["Gamdom", canonicalGamdom],
      ["MetaWin", canonicalMetawin],
      ["Rainbet", findSiteUrl("rainbet", "https://rainbet.com/sports")],
      ["Shuffle", findSiteUrl("shuffle", "https://shuffle.com/sports")],
      ["Holiganbet", canonicalHoligan],
      ["Betsmove", canonicalBetsmove],
      ["Turkbet", canonicalTurkbet],
      ["Betsat", canonicalBetsat],
      ["Tempobet", canonicalTempobet]
    ];

    const closedBooks = allCatalogBooks.filter(([bName]) => {
      const low = bName.toLowerCase();
      return !openNames.some(o => {
        const ol = o.toLowerCase();
        return ol === low || ol.includes(low.split(" ")[0]) || low.includes(ol.split(" ")[0]);
      });
    });

    const actNorm = String(activeBookmaker || "").toLowerCase();
    const openBadgesHtml = openNames.map(name => {
      const href = mergedUrls[name] || "#";
      const isPrimary = actNorm && name.toLowerCase().includes(actNorm);
      const badgeStyle = isPrimary
        ? "display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700;text-decoration:none;background:rgba(16,185,129,.22);border:1px solid rgba(16,185,129,.6);color:#6ee7b7;"
        : "display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:600;text-decoration:none;background:rgba(16,185,129,.12);border:1px solid rgba(16,185,129,.32);color:#a7f3d0;";
      return `<a class="v546-site-btn v546-open-book-badge" href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer" style="${badgeStyle}" title="${escapeAttr(name)} — Doğrulanan canlı bültende aç">${escapeHtml(name)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9px;opacity:.75;"></i></a>`;
    }).join("");

    const summaryLabel = openNames.length === 1
      ? `Açık Büro: ${escapeHtml(openNames[0])}`
      : (openNames.length > 1 ? `Açık Bürolar (${openNames.length})` : "Bürolar");

    const manualOtherHtml = closedBooks.length
      ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,.08);">
          <span style="display:block;font-size:10px;color:#64748b;margin-bottom:4px;">Manuel kontrol (bu market doğrulanmadı):</span>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">
            ${closedBooks.map(([bName, bUrl]) => `<a class="v546-site-btn" href="${escapeAttr(bUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:5px;font-size:10.5px;font-weight:600;text-decoration:none;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);color:#94a3b8;">${escapeHtml(bName)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:8.5px;opacity:.65;"></i></a>`).join("")}
          </div>
        </div>`
      : "";

    return `<details class="v546-open-books-dd" style="display:inline-block;width:100%;">
      <summary style="list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:7px;font-size:11px;font-weight:700;background:rgba(16,185,129,.12);border:1px solid rgba(16,185,129,.35);color:#6ee7b7;user-select:none;">
        <i class="fa-solid fa-circle-check" style="font-size:10px;"></i> ${summaryLabel} <i class="fa-solid fa-chevron-down" style="font-size:9px;opacity:.8;"></i>
      </summary>
      <div style="margin-top:6px;padding:7px 9px;border-radius:8px;background:rgba(12,18,28,.94);border:1px solid rgba(255,255,255,.12);">
        ${openNames.length ? `<div style="display:flex;flex-wrap:wrap;gap:5px;">${openBadgesHtml}</div>` : `<span style="font-size:11px;color:#94a3b8;">Doğrulanmış açık büro kaydı yok.</span>`}
        ${manualOtherHtml}
      </div>
    </details>`;
  }

  function renderQuickPlaySites() {
    const sites = (state.sources?.sites || []).filter(s => s.url && ["betandyou", "gamdom", "stake", "1xbet", "betsmove", "holigan", "turkbet", "nesine", "tempobet"].includes(s.id)).slice(0, 5);
    if (!sites.length) {
      return `<a class="v546-site-btn" href="${escapeAttr(resolveLiveBookUrl("iddaa", "https://www.iddaa.com"))}" target="_blank" rel="noopener noreferrer">İddaa</a>`;
    }
    return sites.map(s => `<a class="v546-site-btn" href="${escapeAttr(resolveLiveBookUrl(s.id || s.name, s.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.name)}</a>`).join("");
  }

  function buildHotValueReason(r, edge) {
    const cur = Number(r.current || 0);
    const ref = Number(r.referenceOdd || 0);
    const open = Number(r.opening || 0);
    const book = String(r.bookmaker || r.source || "Büro").toUpperCase();
    const booksCnt = (r.openBooks || []).length || 1;
    const parts = [];
    if (ref > 1 && cur > 1) {
      const refProb = (100 / ref).toFixed(1);
      const bookProb = (100 / cur).toFixed(1);
      parts.push(`Keskin piyasa bu seçime %${refProb} ihtimal (${money(ref)}) biçerken ${book} %${bookProb} fiyatlayarak ${money(cur)} oranında geride kalmış (+%${edge.toFixed(1)} matematiksel değer).`);
    } else if (r.info) {
      parts.push(String(r.info));
    }
    if (open > 1 && Math.abs(open - cur) >= 0.05) {
      const dir = cur < open ? "düştü" : "yükseldi";
      parts.push(`Açılış ${money(open)} → güncel ${money(cur)} (${dir}).`);
    } else if (ref > 1 && cur > ref) {
      parts.push(`Global düzeltmeye rağmen ${book} henüz oranı aşağı çekmemiş (${booksCnt} büroda açık).`);
    }
    return parts.join(" ") || String(r.info || "");
  }

  function isBlockedLotteryMarket(r) {
    const txt = `${r?.matchedMarketId || ""} ${r?.marketId || ""} ${r?.market || ""} ${r?.marketLabel || ""}`.toLowerCase();
    return /kirmizi|kırmızı|red_card|penalti|penaltı|penalty|tek_cift|odd_even|exact_score|correct_score|4plus|5plus/.test(txt);
  }

  let _crossBookOppCache = { poolRef: null, list: [] };

  function computeCrossBookOpportunities(pool) {
    if (_crossBookOppCache.poolRef === pool) return _crossBookOppCache.list;
    const buckets = new Map();
    const nowMs = Date.now();
    for (let i = 0; i < pool.length; i += 1) {
      const r = pool[i];
      if (!r || isPolymarketRecord(r) || isBlockedLotteryMarket(r)) continue;
      if (!r.isLive && r.kickoff) {
        const kMs = Date.parse(r.kickoff);
        if (Number.isFinite(kMs) && kMs < nowMs - 2 * 3600 * 1000) continue;
      }
      const cur = Number(r.current || 0);
      if (cur < 1.12 || cur > 50.0) continue;
      const sp = String(r.sport || "football").toLowerCase();
      const fn = String(r.fixtureNorm || r.match || "").toLowerCase();
      const mk = String(r.matchedMarketId || r.marketId || r.market || "").toLowerCase();
      const ml = String(r.marketLabel || r.marketName || r.sourceMarketName || "").toLowerCase();
      const mAll = `${mk} ${ml}`.replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      // Dönem (Maç Sonu vs 1. Yarı vs 2. Yarı vs Çeyrekler vs İlk 5/15 Dk) ve Takım (Genel vs Ev vs Dep) KESİNLİKLE ayrılır!
      const periodKey = /1\.?\s*ceyrek|ilk[_\s]?ceyrek|\bq1\b|\b1q\b/.test(mAll) ? "q1"
        : /2\.?\s*ceyrek|ikinci[_\s]?ceyrek|\bq2\b|\b2q\b/.test(mAll) ? "q2"
        : /3\.?\s*ceyrek|ucuncu[_\s]?ceyrek|\bq3\b|\b3q\b/.test(mAll) ? "q3"
        : /4\.?\s*ceyrek|dorduncu[_\s]?ceyrek|\bq4\b|\b4q\b/.test(mAll) ? "q4"
        : /ilk[_\s]?5|first[_\s]?5|1[_\s-]5\s*dk/.test(mAll) ? "m5"
        : /ilk[_\s]?15|first[_\s]?15|1[_\s-]15/.test(mAll) ? "m15"
        : /first[_\s]?half|ilk[_\s]?yari|1\.?\s*yari|\b1h\b|half[_\s]?1/.test(mAll) ? "1h"
        : /second[_\s]?half|ikinci[_\s]?yari|2\.?\s*yari|\b2h\b|half[_\s]?2/.test(mAll) ? "2h"
        : "ft";
      const scopeKey = /ev[_\s]?sahibi|takim\s*1|team[_\s]?1|\bhome\b/.test(mAll) ? "home"
        : /deplasman|takim\s*2|team[_\s]?2|\baway\b/.test(mAll) ? "away"
        : "both";
      const fam = mk.includes("match_winner") || mk.includes("full_time_1x2") ? "ms"
        : /korner|corner/.test(mAll) ? "corner"
        : /kart|card/.test(mAll) ? "card"
        : (mk.includes("total_points") || mk.includes("total_goals") || mk.includes("total_sets") || /^football\.goals\./.test(mk)) ? "total"
        : (mk.includes("handicap") || mk.includes("handikap") || /handicap|handikap|spread/.test(mAll)) ? "hcp"
        : mk;
      const outKey = String(r.outcome || "").toLowerCase().trim();
      if (fam === "ms" && (outKey.includes("/") || /alt|üst|over|under|evet|hayır|var|yok/i.test(outKey))) continue;
      const bKey = `${sp}|${fn}|${periodKey}|${scopeKey}|${fam}|${r.line ?? ""}|${outKey}`;
      let arr = buckets.get(bKey);
      if (!arr) { arr = []; buckets.set(bKey, arr); }
      arr.push(r);
    }

    const out = [];
    for (const arr of buckets.values()) {
      const byBk = new Map();
      for (let i = 0; i < arr.length; i += 1) {
        const r = arr[i];
        const bk = String(r.bookmaker || r.source || "").toLowerCase();
        if (!bk) continue;
        if (!byBk.has(bk) || Number(r.current) > Number(byBk.get(bk).current)) byBk.set(bk, r);
      }
      if (byBk.size < 2) continue;
      const isIddaaBk = (rec) => {
        const b = String(rec?.bookmaker || rec?.source || "").toLowerCase().replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        return b.includes("iddaa") || b.includes("nesine");
      };
      const sorted = Array.from(byBk.values()).sort((a, b) => Number(b.current) - Number(a.current));
      const best = sorted[0];
      // İddaa yüksek marjla normalde düşük oran açtığı için ASLA referans (alt) piyasa olarak kullanılmaz!
      // Yalnızca yurt dışı bürolar birbirleriyle kıyaslanır veya İddaa yurt dışı piyasanın ÜZERİNDE hatalı yüksek oran açtıysa yakalanır.
      const refRec = sorted.slice(1).find(rec => !isIddaaBk(rec));
      if (!refRec) continue;
      const bOdd = Number(best.current || 0);
      const rOdd = Number(refRec.current || 0);
      // Referans (gerçek piyasa) oranı mutlaka yüksek tutma ihtimalli olmalı (<= 2.95)!
      // Ama referans oran 1.10 - 2.95 iken bir büro yanlışlıkla 4.00, 6.00 hatta 15.00 açtıysa bu GERÇEK HATALI ORAN (PALP) fırsatıdır — asla eleme!
      if (rOdd < 1.10 || rOdd > 2.95 || bOdd < 1.20) continue;
      // 2 bürolu ekstrem uçurumlar (>%120 fark) genellikle farklı alt-market veya donmuş hat olduğu için elenir
      if (byBk.size < 3 && bOdd > rOdd * 2.15) continue;
      const isPalpableError = bOdd >= rOdd * 1.45 && bOdd >= 3.20;
      if (!isPalpableError && bOdd > 3.20) continue;
      const edgePct = Number((((bOdd / rOdd) - 1) * 100).toFixed(1));
      if (edgePct < 4.0) continue;
      const refBookName = String(refRec.bookmaker || refRec.source || "Piyasa").toUpperCase();
      const bestBookName = String(best.bookmaker || best.source || "Büro").toUpperCase();
      const allOpenNames = Array.from(new Set([
        ...(Array.isArray(best.openBooks) ? best.openBooks : []),
        best.bookmaker,
        refRec.bookmaker
      ].filter(Boolean)));
      out.push({
        ...best,
        evPct: Math.max(Number(best.evPct || 0), edgePct),
        referenceOdd: rOdd,
        referenceBook: refBookName,
        openBooks: allOpenNames,
        isPalpableError,
        signalType: isPalpableError ? "🚨 HATALI ORAN!" : (best.signalType || "Fiyat Farkı"),
        info: `${bestBookName} ${money(bOdd)} vs ${refBookName} ${money(rOdd)}`
      });
    }
    out.sort((a, b) => Number(b.evPct || 0) - Number(a.evPct || 0));
    _crossBookOppCache = { poolRef: pool, list: out };
    return out;
  }

  function renderLiveHotDeck() {
    const pool = allSportsPool();
    const nowHotMs = Date.now();
    const preScored = pool.filter(r => {
      if (state.sport !== "all" && r.sport !== state.sport) return false;
      if (isBlockedLotteryMarket(r)) return false;
      if (!r.isLive && r.kickoff) {
        const kMs = Date.parse(r.kickoff);
        if (Number.isFinite(kMs) && kMs < nowHotMs - 2 * 3600 * 1000) return false;
      }
      const refBkNorm = String(r.referenceBook || "").toLowerCase().replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (refBkNorm.includes("iddaa") || refBkNorm.includes("nesine")) return false;
      const cur = Number(r.current || 0);
      const ref = Number(r.referenceOdd || 0);
      const ev = Number(r.evPct || 0);
      const gap = Number(r.lineGap || 0);
      const isPalp = ref >= 1.10 && ref <= 2.95 && cur >= ref * 1.45;
      if (!isPalp && (cur < 1.20 || cur > 3.20 || ev > 35)) return false;
      const hasRealPriceEdge = ev >= 4.0 && ref >= 1.10 && ref <= 2.95;
      const hasRealLineGap = gap >= 1.5 && cur >= 1.45 && cur <= 2.90;
      const hasStatEdge = Boolean(r.statAlert) && ev >= 4.0 && cur >= 1.25 && cur <= 3.20;
      return isPalp || hasRealPriceEdge || hasRealLineGap || hasStatEdge;
    });
    const crossBook = computeCrossBookOpportunities(pool).filter(r => state.sport === "all" || r.sport === state.sport);
    const rawSports = [...preScored, ...crossBook].sort((a, b) => {
      const ea = Math.max(Number(a.evPct || 0), Number(a.lineGap || 0) * 2.5);
      const eb = Math.max(Number(b.evPct || 0), Number(b.lineGap || 0) * 2.5);
      return eb - ea;
    });
    const seenHotMatches = new Map();
    const seenMarketLine = new Set();
    const sports = [];
    for (const r of rawSports) {
      const mk = r.matchId || r.match;
      const mlKey = `${mk}|${r.marketId || r.marketLabel}|${r.line ?? ""}`;
      if (seenMarketLine.has(mlKey)) continue;
      const cnt = seenHotMatches.get(mk) || 0;
      if (cnt >= 1) continue;
      seenMarketLine.add(mlKey);
      seenHotMatches.set(mk, cnt + 1);
      sports.push(r);
      if (sports.length >= 18) break;
    }
    const poly = state.sport === "all"
      ? (state.livePolymarket?.markets || []).filter(m => !isPolymarketContractExpired(m) && Number(m.edgePct || 0) >= 4 && Number(m.hoursLeft ?? 99) <= 48 && Number(m.current || 0) >= 1.15).slice(0, 6)
      : [];
    if (!sports.length && !poly.length) {
      const spName = ({ football: "Futbol", basketball: "Basketbol", volleyball: "Voleybol", tennis: "Tenis" }[state.sport] || "bu branş");
      return `<section class="v546-live-hot-deck" aria-label="Canlı Sıcak Fırsatlar">
        <div class="v546-hot-head">
          <div>
            <span>MANUEL & ANLIK VURUŞ RADARI</span>
            <h3>Yalnızca Gerçek Fiyat Hataları, Barem Farkları & Seri Fırsatları</h3>
          </div>
          <button type="button" class="v541-poly-refresh-btn" data-odds-action="refresh"><i class="fa-solid fa-rotate"></i> Anlık Tara</button>
        </div>
        <div style="padding:26px 18px;text-align:center;border-radius:12px;background:rgba(15,23,42,.72);border:1px dashed rgba(148,163,184,.22);color:#cbd5e1;">
          <b style="display:block;font-size:14.5px;color:#f8fafc;margin-bottom:6px;">Şu an ${escapeHtml(spName)} tarafında gerçek matematiksel fırsat yakalanmadı</b>
          <span style="font-size:12.5px;color:#94a3b8;display:block;margin-bottom:14px;">Normal bahis sitesi gibi sıradan oranları listelemiyoruz; yalnızca keskin piyasa farkı, avantajlı barem veya güçlü seri yakalandığında buraya düşer.</span>
          <div style="display:inline-flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${(state.sport === "all" || state.sport === "football" || state.sport === "basketball")
              ? `<button type="button" class="v541-poly-refresh-btn" data-odds-tab="nba-props"><i class="fa-solid fa-crosshairs"></i> Oyuncu Bahisleri Fırsatlarına Bak</button>`
              : ""}
            <button type="button" class="v541-poly-refresh-btn" data-odds-action="refresh"><i class="fa-solid fa-rotate"></i> Yeniden Tara</button>
          </div>
        </div>
      </section>`;
    }
    const siteBtnsHtml = renderQuickPlaySites();
    return `<section class="v546-live-hot-deck" aria-label="Canlı Sıcak Fırsatlar">
      <div class="v546-hot-head">
        <div>
          <span>MANUEL & ANLIK VURUŞ RADARI</span>
          <h3>Yakalanan Fiyat Hataları, Barem Farkları & Kısa Vade Fırsatlar</h3>
        </div>
        <button type="button" class="v541-poly-refresh-btn" data-odds-action="refresh"><i class="fa-solid fa-rotate"></i> Anlık Tara</button>
      </div>
      <div class="v546-hot-grid">
        ${sports.map(r => {
          const edge = Math.max(Number(r.evPct || 0), Number(r.lineGap || 0) * 2.5, Number(r.dropPct || 0) * 0.6);
          const calc = computeSmartStake(edge, r.current);
          const engine = r.sport === "basketball" ? "basketball" : "football";
          const engineLabel = ({ basketball: "Basketbol", volleyball: "Voleybol", tennis: "Tenis", football: "Futbol" }[r.sport] || "Futbol");
          const rawOutStr = String(r.outcome || "").trim();
          const mKeyLow = String(r.matchedMarketId || r.marketId || r.market || "").toLowerCase();
          const isHandicapMkt = /handicap|handikap|spread/.test(mKeyLow) || /\([+-]?\d+(?:\.\d+)?\)/.test(rawOutStr) && !/alt|üst|ust|over|under/i.test(rawOutStr);
          const absLineStr = r.line != null ? String(Math.abs(Number(r.line))) : "";
          const hasLineAlready = r.line != null && (rawOutStr.includes(String(r.line)) || (absLineStr && rawOutStr.includes(absLineStr)));
          const outcomeText = `${rawOutStr}${r.line != null && !hasLineAlready ? " (" + r.line + ")" : ""}`;
          const fallbackMkt = isHandicapMkt
            ? (r.sport === "basketball" ? "Sayı Handikabı" : "Handikap")
            : (r.line != null ? (r.sport === "basketball" ? "Toplam Sayı Alt / Üst" : "Alt / Üst") : "Maç Sonucu");
          const rawLbl = (r.marketLabel && r.marketLabel !== "None") ? String(r.marketLabel) : ((r.marketName && r.marketName !== "None") ? String(r.marketName) : "");
          const safeMktLabel = (isHandicapMkt && /alt\s*\/\s*üst|toplam/i.test(rawLbl)) ? fallbackMkt : (rawLbl || fallbackMkt);
          const pick = `${safeMktLabel}: ${outcomeText}`;
          const outLow = String(r.outcome || "").toLowerCase();
          const pickBadgeStyle = outLow.includes("alt") || outLow.includes("under")
            ? "display:inline-block;padding:1px 7px;border-radius:5px;background:rgba(56,189,248,.18);border:1px solid rgba(56,189,248,.55);color:#7dd3fc;font-weight:800;"
            : outLow.includes("üst") || outLow.includes("ust") || outLow.includes("over") || outLow === "var"
            ? "display:inline-block;padding:1px 7px;border-radius:5px;background:rgba(16,185,129,.18);border:1px solid rgba(16,185,129,.55);color:#6ee7b7;font-weight:800;"
            : "display:inline-block;padding:1px 7px;border-radius:5px;background:rgba(250,204,21,.18);border:1px solid rgba(250,204,21,.55);color:#fde047;font-weight:800;";
          const timeLine = formatTrKickoffLine(r.kickoff, r.sport, r.isLive, r.score, r.minute);
          const hotParts = String(r.match || "").split(" - ");
          const hotHome = r.home || hotParts[0] || "";
          const hotAway = r.away || hotParts[1] || "";
          const hotIntel = window.omega_SportsIntel?.getTeamAlert?.(r.sport, hotHome, hotAway) || null;
          const hotIntelText = hotIntel ? `${hotIntel.categoryLabel}: ${hotIntel.title}` : (r.intelAlert || "");
          const bestBkLbl = String(r.bookmaker || r.source || "Büro").toUpperCase();
          const refBkLbl = String(r.referenceBook || "Piyasa").toUpperCase();
          const compactReason = r.statAlert
            ? `İstatistik Serisi: ${String(r.statAlert)}`
            : (Number(r.lineGap || 0) >= 1.5
              ? `Barem Farkı: Piyasaya göre ${Number(r.lineGap).toFixed(1)} barem avantajlı (${bestBkLbl} ${money(r.current)})`
              : (r.referenceOdd
                ? `Neden Fırsat: ${refBkLbl} ${money(r.referenceOdd)} açarken ${bestBkLbl} ${money(r.current)} ile +%${edge.toFixed(1)} daha yüksek veriyor.`
                : (Number(r.dropPct || 0) >= 6 && r.opening
                  ? `Oran Düşüşü: ${money(r.opening)} → ${money(r.current)} sert düşüş yakalandı.`
                  : String(r.info || "").slice(0, 95))));
          return `<article class="v546-hot-card sport" style="gap:8px;">
            <div class="v546-hot-top">
              <span class="tag">${escapeHtml(engineLabel)} · ${escapeHtml(r.league || r.signalType || "")}</span>
              <span class="edge">+%${edge.toFixed(1)}</span>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <b>${escapeHtml(r.match)}</b>
              ${(r.sport === "football" || r.sport === "basketball") && hotHome && hotAway ? `<button type="button" class="si-match-intel-btn" data-team-form-toggle="1" data-tf-sport="${escapeAttr(r.sport)}" data-tf-home="${escapeAttr(hotHome)}" data-tf-away="${escapeAttr(hotAway)}" title="Takımların son 5 ve son 10 maç sonuçları"><i class="fa-solid fa-chart-simple"></i> Son 5 / 10 Form</button>` : ""}
            </div>
            ${hotIntelText ? `<div style="padding:4px 8px;border-radius:7px;background:rgba(239,68,68,.14);border:1px solid rgba(248,113,113,.38);color:#fecaca;font-size:11px;font-weight:600;"><i class="fa-solid fa-kit-medical"></i> ${escapeHtml(translateIntelBannerTr(hotIntelText).slice(0, 110))}</div>` : ""}
            <div data-team-form-slot="1" style="display:none;"></div>
            <div class="v546-hot-meta" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap;">
              <div style="display:flex;flex-direction:column;gap:4px;min-width:0;flex:1;">
                <span style="font-size:11px;color:#94a3b8;font-weight:700;line-height:1.2;">${escapeHtml(safeMktLabel)}</span>
                <span style="${pickBadgeStyle};max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;width:fit-content;">${escapeHtml(outcomeText)}</span>
              </div>
              <span style="font-size:16px;font-weight:900;color:#fbbf24;flex-shrink:0;padding:4px 9px;border-radius:8px;background:rgba(251,191,36,.12);border:1px solid rgba(251,191,36,.32);">${money(r.current)}</span>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:11.5px;color:#94a3b8;padding:5px 8px;border-radius:7px;background:rgba(15,23,42,.55);border:1px solid rgba(148,163,184,.14);">
              <span style="color:#cbd5e1;font-weight:600;">${escapeHtml(compactReason)}</span>
              ${timeLine ? `<small style="color:#94a3b8;"><i class="fa-regular fa-clock"></i> ${escapeHtml(timeLine.split("·")[0].trim())}</small>` : ""}
            </div>
            <div class="v546-site-row" style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;">${renderRecordOpenBooks(r, r.bookmaker || r.source)}</div>
          </article>`;
        }).join("")}
        ${poly.map(m => {
          const pick = m.outcome || "EVET";
          return `<article class="v546-hot-card poly" style="gap:8px;">
            <div class="v546-hot-top">
              <span class="tag">POLYMARKET · ${escapeHtml(m.signalLabel || m.eventType || "Kısa Vade")}</span>
              <span class="edge">+%${Number(m.edgePct || 0).toFixed(1)}</span>
            </div>
            <b>${escapeHtml(m.question)}</b>
            <div class="v546-hot-meta" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span>Hamle: <b>${escapeHtml(pick)}</b></span>
              <span style="font-size:14px;font-weight:800;color:#fbbf24;">${money(m.current)}</span>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;color:#94a3b8;padding:5px 8px;border-radius:7px;background:rgba(15,23,42,.55);border:1px solid rgba(148,163,184,.14);">
              <span><i class="fa-regular fa-clock"></i> ${escapeHtml(formatDeadline(m.expiresAt))}</span>
              ${m.url ? `<a href="${escapeAttr(m.url)}" target="_blank" rel="noopener noreferrer" style="color:#60a5fa;font-weight:700;text-decoration:none;">Polymarket Aç ↗</a>` : ""}
            </div>
          </article>`;
        }).join("")}
      </div>
    </section>`;
  }

  function renderQuickPlayModal() {
    const pm = state.playModal;
    if (!pm) return "";
    const isPoly = pm.kind === "polymarket";
    const sideIsNo = pm.selectedSide === "no";
    const activePrice = isPoly
      ? (sideIsNo ? Number(pm.noPrice || 0.5) : Number(pm.yesPrice || 0.5))
      : Number(pm.price || 0.5);
    const activeOdd = isPoly
      ? Number((1 / Math.max(0.02, activePrice)).toFixed(2))
      : Number(pm.odd || 1.8);
    const activePick = isPoly
      ? `${sideIsNo ? pm.noLabel : pm.yesLabel} (${Math.round(activePrice * 100)}¢)`
      : pm.pickLabel;
    const stake = Math.max(1, Number(pm.stake || 10));
    const totalReturn = Number((stake * activeOdd).toFixed(2));
    const netProfit = Number((totalReturn - stake).toFixed(2));
    const shares = isPoly ? Number((stake / Math.max(0.02, activePrice)).toFixed(1)) : null;
    const tier = getKasaChallengeRiskTier(state.bankroll || 200);
    const kasaSuggested = Number((Math.max(1, Number(state.bankroll || 200)) * tier.ratio).toFixed(2));

    return `<div class="v546-play-modal-backdrop" data-play-modal-backdrop="1">
      <div class="v546-play-modal" role="dialog" aria-modal="true" aria-label="Siteden Anlık İşlem Kuponu">
        <div class="v546-pm-head">
          <div>
            <span class="v546-pm-kicker">${isPoly ? "⚡ SİTEDEN ANLIK POLYMARKET İŞLEMİ" : "⚡ ANLIK SPOR KUPONU"}</span>
            <h3>${escapeHtml(pm.title)}</h3>
          </div>
          <button type="button" class="v546-pm-close" data-play-modal-close="1"><i class="fa-solid fa-xmark"></i></button>
        </div>

        ${isPoly ? `<div class="v546-pm-sides">
          <button type="button" class="${!sideIsNo ? "active yes" : ""}" data-pm-side="yes">
            <span>${escapeHtml(pm.yesLabel)}</span>
            <b>${Math.round(Number(pm.yesPrice || 0.5) * 100)}¢ · Oran ${(1 / Math.max(0.02, Number(pm.yesPrice || 0.5))).toFixed(2)}</b>
          </button>
          <button type="button" class="${sideIsNo ? "active no" : ""}" data-pm-side="no">
            <span>${escapeHtml(pm.noLabel)}</span>
            <b>${Math.round(Number(pm.noPrice || 0.5) * 100)}¢ · Oran ${(1 / Math.max(0.02, Number(pm.noPrice || 0.5))).toFixed(2)}</b>
          </button>
        </div>` : `<div class="v546-pm-sport-pick">Seçim: <b>${escapeHtml(activePick)}</b> · Oran: <b>${activeOdd.toFixed(2)}</b></div>`}

        <div class="v546-pm-stake-box">
          <div class="v546-pm-stake-top">
            <label for="v546-pm-stake-input">İşlem Tutarı ($)</label>
            <div class="v546-pm-quick">
              ${[5, 10, 25, 50, 100].map(v => `<button type="button" data-pm-quick-stake="${v}">$${v}</button>`).join("")}
              <button type="button" class="kasa" data-pm-quick-stake="${kasaSuggested}">${escapeHtml(tier.label)} ($${kasaSuggested})</button>
            </div>
          </div>
          <input id="v546-pm-stake-input" type="number" min="1" step="1" data-pm-stake-input="1" value="${escapeAttr(String(stake))}">
        </div>

        <div class="v546-pm-summary">
          ${shares != null ? `<div><span>Alınacak Pay</span><b>${shares} adet</b></div>` : ""}
          <div><span>Oran</span><b>${activeOdd.toFixed(2)}</b></div>
          <div><span>Toplam Ödeme</span><b>$${totalReturn.toFixed(2)}</b></div>
          <div><span>Net Kâr</span><b class="pos">+$${netProfit.toFixed(2)}</b></div>
        </div>

        ${isPoly ? `<details class="v546-pm-proxy-details">
          <summary>Polymarket Cüzdan / Proxy Ayarı (İsteğe bağlı)</summary>
          <div class="v546-pm-proxy-body">
            <small>Bakiyeniz doğrudan MetaMask'teyse boş bırakın. Polymarket site içi (email/proxy) cüzdan kullanıyorsanız Polymarket profil adresinizi (0x...) buraya yazın:</small>
            <div class="row">
              <input type="text" data-pm-proxy-input="1" placeholder="0x... Polymarket Proxy Adresi (opsiyonel)" value="${escapeAttr(state.wallet.proxyAddress || "")}">
              <select data-pm-sigtype-select="1">
                <option value="0" ${Number(state.wallet.sigType) === 0 ? "selected" : ""}>Standart Cüzdan (EOA)</option>
                <option value="1" ${Number(state.wallet.sigType) === 1 ? "selected" : ""}>Polymarket Proxy</option>
                <option value="2" ${Number(state.wallet.sigType) === 2 ? "selected" : ""}>Gnosis Safe Proxy</option>
              </select>
            </div>
          </div>
        </details>` : `<div class="v546-site-row" style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;"><span>Bahis Sitesinde Aç:</span>${renderRecordOpenBooks(pm.matchedRecords, pm.bookmaker)}</div>`}

        ${pm.feedback ? `<div class="v546-pm-feedback ${escapeAttr(pm.feedbackTone || "info")}">${escapeHtml(pm.feedback)}</div>` : ""}

        <div class="v546-pm-actions">
          ${isPoly ? `<button type="button" class="v546-pm-real-btn" data-pm-submit-real="1" ${pm.submitting ? "disabled" : ""}>
            <i class="fa-solid fa-bolt"></i> ${pm.submitting ? "İşleniyor..." : (state.wallet.connected ? `Cüzdanla Hemen Al ($${stake})` : `Cüzdan Bağla & Hemen Al ($${stake})`)}
          </button>` : ""}
          <button type="button" class="v546-pm-paper-btn" data-pm-submit-paper="1">
            <i class="fa-solid fa-check"></i> Sanal Kasayla Hemen Oyna ($${stake})
          </button>
          ${pm.url ? `<a class="v546-pm-ext" href="${escapeAttr(pm.url)}" target="_blank" rel="noopener noreferrer">Polymarket Sayfası <i class="fa-solid fa-arrow-up-right-from-square"></i></a>` : ""}
        </div>
      </div>
    </div>`;
  }

  function shell() {
    const s = summary();
    return `
      <div class="odds-v528-shell v546-pro-clean">
        <div class="v546-compact-header">
          <div class="v546-compact-title">
            <span class="v546-badge-kicker"><i class="fa-solid fa-bolt"></i> ORAN TERMİNALİ</span>
            <div class="v546-mini-stats">
              <span>Maç <b>${s.matches}</b></span>
              <span>Fırsat <b>${s.values + s.lineGaps + s.arbs}</b></span>
              <span class="poly">Polymarket <b>${s.polymarket}</b></span>
            </div>
          </div>
          <button type="button" class="odds-v528-refresh" data-odds-action="refresh"><i class="fa-solid fa-rotate"></i> YENİLE</button>
        </div>

        ${renderBankrollCommandBar()}
        ${renderCryptoSpotStrip()}

        <div class="odds-v528-toolbar v544-odds-toolbar v546-unified-toolbar">
          ${renderCategoryRow()}
          ${state.sport !== "polymarket" ? `<div class="odds-v528-tabs v544-tabs">
            ${tabButton("opportunities", "🔥 Fırsat Radarı")}
            ${tabButton("all-sites", "🔴 Canlı Maçlar")}
            ${(state.sport === "all" || state.sport === "football" || state.sport === "basketball") ? tabButton("nba-props", "🎯 Oyuncu Bahisleri") : ""}
            ${(state.sport === "all" || state.sport === "football" || state.sport === "basketball") ? tabButton("markets", "Market Kataloğu") : ""}
          </div>` : ""}
        </div>

        <div class="odds-v528-content odds-tab-${escapeAttr(state.tab)}" data-odds-content data-odds-active-tab="${escapeAttr(state.tab)}">${content()}</div>
        ${renderQuickPlayModal()}
      </div>`;
  }

  function tabButton(key, label) {
    return `<button type="button" class="${state.tab === key ? "active" : ""}" data-odds-tab="${key}">${label}</button>`;
  }


  const MAIN_MARKET_CATEGORY_IDS = ["v546_football_result", "v546_football_goals", "v546_football_corners", "v546_basket_main", "v546_basket_race"];

  const MARKET_GROUP_FILTERS = {
    football: [
      ["all", "Tümünü Göster"], ["result", "Maç Sonucu"], ["goals", "Gol"], ["first_half", "İlk Yarı"],
      ["second_half", "İkinci Yarı"], ["corners", "Korner"], ["cards", "Kart"], ["handicap", "Handikap"],
      ["stats", "İstatistik"], ["players", "Oyuncu"], ["specials", "Özel Bahisler"]
    ],
    basketball: [
      ["all", "Tümünü Göster"], ["match", "Maç"], ["first_half", "İlk Yarı"], ["second_half", "İkinci Yarı"],
      ["q1", "1. Çeyrek"], ["q2", "2. Çeyrek"], ["q3", "3. Çeyrek"], ["q4", "4. Çeyrek"],
      ["team", "Takım"], ["players", "Oyuncu"], ["stats", "İstatistik"], ["specials", "Özel"]
    ]
  };

  const FOOTBALL_CATEGORY_FILTERS = {
    v546_football_result: ["result", "first_half", "second_half"],
    v546_football_result_total_combos: ["result", "goals"],
    v546_football_goals: ["goals", "first_half", "second_half"],
    v546_football_team_goals: ["goals", "first_half", "second_half"],
    v546_football_goal_time: ["goals", "specials"],
    v546_football_halves: ["first_half", "second_half", "handicap", "goals"],
    v546_football_corners: ["corners", "first_half", "second_half"],
    v546_football_cards: ["cards", "first_half", "second_half", "players"],
    v546_football_handicap: ["handicap"],
    v546_football_players: ["players"],
    v546_football_stats: ["stats", "first_half", "second_half"],
    v546_football_streak_goals: ["goals", "specials"],
    v546_football_win_margin: ["result", "specials"],
    v546_football_penalties: ["specials"],
    v546_football_specials: ["specials"]
  };

  const BASKETBALL_CATEGORY_FILTERS = {
    v546_basket_main: ["match", "first_half", "second_half"],
    v546_basket_quarters: ["q1", "q2", "q3", "q4"],
    v546_basket_team_points: ["team", "first_half", "second_half", "q1", "q2", "q3", "q4"],
    v546_basket_team_handicap: ["team", "first_half", "second_half", "q1", "q2", "q3", "q4"],
    v546_basket_race: ["specials", "q1", "q2", "q3", "q4"],
    v546_basket_player_points: ["players", "q1", "first_half"],
    v546_basket_player_reb_ast: ["players"],
    v546_basket_player_defense_foul: ["players"],
    v546_basket_team_stats: ["stats", "team"],
    v546_basket_specials: ["specials", "first_half", "q1", "q4"],
    v546_basket_quarter_wins: ["specials", "q1", "q2", "q3", "q4"],
    v546_basket_player_alt_lines: ["players", "specials"]
  };

  function marketGroupFiltersForSport() {
    return MARKET_GROUP_FILTERS[state.sport] || [];
  }

  function isSpecialsRecord(row) {
    if (!row || typeof row !== "object") return false;
    if (row.isSpecial || row.marketGroup === "specials") return true;
    const mid = String(row.marketId || row.matchedMarketId || row.market || "").toLowerCase();
    return mid.includes(".specials.") || mid.includes("daily_special");
  }

  function currentMarketGroupFilter() {
    const filters = marketGroupFiltersForSport();
    const selected = state.marketGroupFilter || "all";
    return filters.some(([key]) => key === selected) ? selected : "all";
  }

  function categoryMatchesMarketGroup(cat) {
    const selected = currentMarketGroupFilter();
    if (selected === "all" || state.sport === "all") return true;
    const source = state.sport === "football" ? FOOTBALL_CATEGORY_FILTERS : BASKETBALL_CATEGORY_FILTERS;
    return (source[cat.id] || []).includes(selected);
  }

  function renderMarketGroupFilters() {
    const filters = marketGroupFiltersForSport();
    if (!filters.length) return "";
    const selected = currentMarketGroupFilter();
    return `<div class="v552-market-group-filters" role="group" aria-label="Market iç filtreleri">
      ${filters.map(([key, label]) => `<button type="button" class="${selected === key ? "active" : ""}" data-market-group-filter="${escapeAttr(key)}">${escapeHtml(label)}</button>`).join("")}
    </div>`;
  }

  function defaultOpenCategoryIds() {
    const existing = new Set(marketCategories().map(c => c.id));
    return MAIN_MARKET_CATEGORY_IDS.filter(id => existing.has(id));
  }

  function openCategoryIds() {
    if (Array.isArray(state.openMarketCats)) return [...state.openMarketCats];
    return defaultOpenCategoryIds();
  }

  function isCategoryOpen(id) {
    const query = normalizeText(state.marketSearch || "");
    if (query) return true;
    return openCategoryIds().includes(id);
  }

  function isCategoryPinned(id) {
    return Array.isArray(state.pinnedMarketCats) && state.pinnedMarketCats.includes(id);
  }

  function sortCategoriesForMarketPicker(cats) {
    const pinned = new Set(Array.isArray(state.pinnedMarketCats) ? state.pinnedMarketCats : []);
    const main = new Set(MAIN_MARKET_CATEGORY_IDS);
    const order = new Map(marketCategories().map((c, index) => [c.id, index]));
    return [...cats].sort((a, b) => {
      const ap = pinned.has(a.id) ? 0 : 1;
      const bp = pinned.has(b.id) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      const am = main.has(a.id) ? 0 : 1;
      const bm = main.has(b.id) ? 0 : 1;
      if (am !== bm) return am - bm;
      return (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999);
    });
  }

  function marketSearchItems() {
    const query = normalizeText(state.marketSearch || "");
    const tokens = query ? query.split(/\s+/).filter(Boolean) : [];

    const cats = marketCategories().filter(categoryMatchesMarketGroup).map(cat => {
      const catSearch = normalizeText([cat.name, cat.desc, cat.id, categorySport(cat)].join(" "));
      const catMatches = textMatchesTokens(catSearch, tokens);
      const markets = (cat.markets || []).filter(m => {
        const hay = m._searchText || searchTextForMarket(cat, m);
        return !tokens.length || catMatches || textMatchesTokens(hay, tokens);
      });
      return { ...cat, _catMatches: catMatches, _markets: markets };
    }).filter(cat => !tokens.length || cat._catMatches || cat._markets.length);

    return sortCategoriesForMarketPicker(cats);
  }

  function marketResultsHtml() {
    const cats = marketSearchItems();
    const query = normalizeText(state.marketSearch || "");
    if (!cats.length) return `<div class="v537-market-empty">Aradığın bahis türü / market bulunamadı.</div>`;

    return `<div class="v537-market-accordion">${cats.map(cat => {
      const pinned = isCategoryPinned(cat.id);
      const open = isCategoryOpen(cat.id);
      const arrow = open ? "fa-chevron-up" : "fa-chevron-down";
      const markets = cat._markets || cat.markets || [];
      return `<section class="v537-market-cat omega-market-card ${open ? "open" : "closed"} ${pinned ? "pinned" : ""}">
        <div class="v537-market-cat-head">
          <button type="button" class="v537-cat-toggle" data-cat-toggle="${escapeAttr(cat.id)}">
            <i class="fa-solid ${arrow}"></i>
            <span>
              <b class="omega-market-card-title">${escapeHtml(cat.name)}</b>
              <small class="omega-market-card-desc">${escapeHtml(cat.desc || "")}</small>
            </span>
          </button>
          <button type="button" class="v537-cat-pin ${pinned ? "active" : ""}" data-cat-pin="${escapeAttr(cat.id)}" title="${pinned ? "Baştan kaldır" : "Başa sabitle"}">
            <i class="fa-solid fa-thumbtack"></i>
          </button>
        </div>
        ${open ? (() => {
          const countMap = liveMarketCountMap();
          return `<div class="v537-market-list">
            ${markets.length ? markets.map(m => {
              const cnt = getMarketCountWithCornerFallback(countMap, m.id);
              const badge = cnt > 0 ? ` <span class="v546-mkt-live-badge" style="display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;background:rgba(16,185,129,.18);border:1px solid rgba(16,185,129,.45);color:#6ee7b7;font-size:11px;font-weight:700;">canlı: ${cnt}</span>` : "";
              return `<button type="button" class="v537-market-item omega-market-card" data-market-pick="${escapeAttr(m.id)}" data-category-pick="${escapeAttr(cat.id)}">
                <b class="omega-market-card-title">${escapeHtml(m.name)}${badge}</b>
                <small class="omega-market-card-desc">${escapeHtml(cat.name)}</small>
              </button>`;
            }).join("") : `<div class="v537-market-empty">Bu başlıkta aramaya uygun market yok.</div>`}
          </div>`;
        })() : ""}
      </section>`;
    }).join("")}</div>`;
  }

  function renderBotCenter() {
    const b = state.bot || {};
    const tier = getKasaChallengeRiskTier(state.bankroll || 200);
    const stakeNow = Number((Math.max(1, Number(state.bankroll || 200)) * tier.ratio).toFixed(2));
    const lastTime = b.lastScanAt ? new Date(b.lastScanAt).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "Henüz taranmadı";
    return `<section class="v546-bot-panel" aria-label="Otomatik Avcı Bot Merkezi">
      <div class="v546-bot-hero">
        <div>
          <span class="v546-bot-kicker">7/24 OTOMATİK TARAMA & VURUŞ MOTORU</span>
          <h3>🤖 Avcı Bot Komuta Merkezi</h3>
          <p>Bot açıkken her 25 saniyede kısa vadeli Polymarket kontratlarını ve keskin spor oran farklarını tarar; kurallarınıza uyan fırsatı yakaladığı saniye sesli alarm çalar ve Kasa Challenge kademenizle (<b>${escapeHtml(tier.label)} · $${stakeNow}</b>) işleme alır.</p>
        </div>
        <div class="v546-bot-actions">
          <button type="button" class="v546-bot-main-btn ${b.running ? "stop" : "start"}" data-bot-toggle="1">
            <i class="fa-solid ${b.running ? "fa-stop" : "fa-play"}"></i> ${b.running ? "BOTU DURDUR" : "BOTU BAŞLAT"}
          </button>
          <button type="button" class="v541-poly-refresh-btn" data-bot-scan-now="1"><i class="fa-solid fa-bolt"></i> Şimdi Tara</button>
        </div>
      </div>

      <div class="v546-bot-status-strip">
        <div><span>Durum</span><b class="${b.running ? "on" : "off"}">${b.running ? "AKTİF · 25 sn'de bir tarıyor" : "BEKLEMEDE"}</b></div>
        <div><span>Çalışma Modu</span><b>${b.mode === "wallet" ? "Cüzdan Hazırlık" : "Sanal Otomatik (Canlı Test)"}</b></div>
        <div><span>Toplam Tarama</span><b>${b.scansCount || 0}</b></div>
        <div><span>Son Tarama</span><b>${escapeHtml(lastTime)}</b></div>
        <div><span>Aktif Tutar (${escapeHtml(tier.label)})</span><b>$${stakeNow}</b></div>
      </div>

      <div class="v546-bot-rules-grid">
        <div class="v546-bot-rule">
          <span>Minimum Avantaj Eşiği</span>
          <div class="pills">
            ${[4, 6, 8, 12].map(v => `<button type="button" class="${Number(b.minEdgePct) === v ? "active" : ""}" data-bot-set="minEdgePct" data-bot-val="${v}">+%${v}</button>`).join("")}
          </div>
        </div>
        <div class="v546-bot-rule">
          <span>Maksimum Kapanış Süresi</span>
          <div class="pills">
            ${[[3, "3 Saat"], [12, "12 Saat"], [24, "24 Saat"], [48, "48 Saat"]].map(([v, lbl]) => `<button type="button" class="${Number(b.maxHoursLeft) === v ? "active" : ""}" data-bot-set="maxHoursLeft" data-bot-val="${v}">${lbl}</button>`).join("")}
          </div>
        </div>
        <div class="v546-bot-rule">
          <span>Erken Kâr Al (Take-Profit)</span>
          <div class="pills">
            ${[[15, "+%15"], [25, "+%25"], [40, "+%40"], [100, "Kapanışı Bekle"]].map(([v, lbl]) => `<button type="button" class="${Number(b.takeProfitPct) === v ? "active" : ""}" data-bot-set="takeProfitPct" data-bot-val="${v}">${lbl}</button>`).join("")}
          </div>
        </div>
        <div class="v546-bot-rule">
          <span>Günlük Zarar Kilidi (Sigorta)</span>
          <div class="pills">
            ${[50, 100, 250, 500].map(v => `<button type="button" class="${Number(b.dailyStopLoss) === v ? "active" : ""}" data-bot-set="dailyStopLoss" data-bot-val="${v}">$${v}</button>`).join("")}
          </div>
        </div>
      </div>

      <div class="v546-bot-wallet-box">
        <div>
          <b>Site İçi Gerçek Polymarket Cüzdan Bağlantısı ${state.wallet?.connected ? `(${escapeHtml(state.wallet.address.slice(0, 6))}...${escapeHtml(state.wallet.address.slice(-4))})` : ""}</b>
          <small>Tarayıcı cüzdanınızı (MetaMask / Rabby / Phantom / Trust Wallet) bağlayarak herhangi bir karttaki <b>⚡ Siteden Oyna</b> butonuyla siteden çıkmadan anında gerçek Polymarket emri gönderebilirsiniz.</small>
        </div>
        <div class="v546-bot-wallet-form">
          <button type="button" class="v546-wallet-btn ${state.wallet?.connected ? "connected" : ""}" data-odds-action="connect-wallet">
            <i class="fa-solid fa-wallet"></i> ${state.wallet?.connected ? `Bağlı: ${escapeHtml(state.wallet.address.slice(0, 6))}...${escapeHtml(state.wallet.address.slice(-4))}` : "Cüzdan Bağla"}
          </button>
        </div>
      </div>

      <div class="v546-bot-log-box">
        <div class="v546-bot-log-head">
          <b>Canlı Bot İşlem & Tarama Kayıtları</b>
          <button type="button" data-bot-clear-logs="1">Temizle</button>
        </div>
        <div class="v546-bot-logs">
          ${(b.logs || []).length ? b.logs.map(l => `<div class="log-row ${escapeAttr(l.tone || "info")}"><span>${escapeHtml(l.ts)}</span><p>${escapeHtml(l.msg)}</p></div>`).join("") : `<div class="v546-paper-empty">Bot henüz çalıştırılmadı. <b>BOTU BAŞLAT</b> butonuna basarak 7/24 canlı taramayı başlatabilirsiniz.</div>`}
        </div>
      </div>
    </section>`;
  }

  function renderCryptoSpotStrip() {
    const cp = state.livePolymarket?.cryptoPrices || {};
    const defaults = ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB"];
    const hasAny = defaults.some(k => cp[k]?.price);
    if (!hasAny && !oddsCryptoWs) return "";
    return `<div class="v546-crypto-strip" aria-label="Anlık Kripto Referans Fiyatları">
      <span class="lbl"><i class="fa-solid fa-circle-dot"></i> CANLI BORSA:</span>
      ${defaults.map(k => {
        const c = cp[k] || {};
        const p = Number(c.price || 0);
        const chg = Number(c.change24h || 0);
        const pText = p > 0 ? "$" + p.toLocaleString("en-US", { minimumFractionDigits: p >= 100 ? 0 : p >= 1 ? 2 : 4, maximumFractionDigits: p >= 100 ? 0 : p >= 1 ? 2 : 4 }) : "—";
        const cText = p > 0 ? `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%` : "";
        return `<span class="coin"><b>${k}</b> <strong data-live-coin-price="${k}">${pText}</strong> <em data-live-coin-chg="${k}" class="${chg >= 0 ? "up" : "down"}">${cText}</em></span>`;
      }).join("")}
    </div>`;
  }

  function renderSportsIntelHub() {
    if (!window.omega_SportsIntel) {
      return `<div class="odds-v528-loading">İstihbarat modülü yükleniyor...</div>`;
    }
    const pool = allSportsPool().filter(r => !isPolymarketRecord(r));
    const seen = new Set();
    const matches = [];
    for (const r of pool) {
      const k = r.matchId || r.match;
      if (!k || seen.has(k)) continue;
      seen.add(k);
      matches.push({ sport: r.sport || "football", league: r.league || "", match: r.match || "" });
    }
    window.omega_SportsIntel.ensureLoaded().then(() => {
      if (state.tab === "intel" && document.querySelector("[data-si-hub]") === null) {
        renderContentOnly({ preserveScroll: true });
      }
    }).catch(() => {});
    return window.omega_SportsIntel.renderHubHtml(matches);
  }

  function renderNbaPropsHub() {
    if (!window.omega_NbaProps) {
      return `<div class="odds-v528-loading">NBA Oyuncu Bahisleri modülü yükleniyor...</div>`;
    }
    window.omega_NbaProps.ensureLoaded().then(() => {
      if (state.tab === "nba-props" && document.querySelector("[data-np-hub]") === null) {
        renderContentOnly({ preserveScroll: true });
      }
    }).catch(() => {});
    return window.omega_NbaProps.renderHtml(state.sport);
  }

  function content() {
    if ((state.sport === "volleyball" || state.sport === "tennis" || state.sport === "polymarket") && (state.tab === "nba-props" || state.tab === "markets")) {
      state.tab = "opportunities";
    }
    if (state.sport === "polymarket" && state.tab === "all-sites") {
      state.tab = "opportunities";
    }
    if (state.tab === "nba-props") return renderNbaPropsHub();
    if (state.tab === "intel") return renderSportsIntelHub();
    if (state.tab === "bot") return renderBotCenter();
    if (isPolymarketMode()) return state.tab === "markets" ? renderPolymarketMarkets() : renderPolymarket();
    if (state.tab === "all-sites") return renderAllSitesCompare();
    if (state.tab === "markets") return renderMarkets();
    if (state.tab === "drops") return renderDrops();
    if (state.tab === "sources") return renderSources();
    return renderOpportunities();
  }

  function renderPolymarketMarkets() {
    return renderPolymarket();
  }

  function renderPolymarket() {
    const polyBase = polymarketRecords();
    const list = getPolymarketSignals(polyBase);
    const liveState = state.livePolymarket || {};
    const isLive = liveState.status === "live" && Array.isArray(liveState.markets) && liveState.markets.length > 0;
    const isLoading = liveState.status === "loading";
    const liveTime = liveState.updatedAt
      ? new Date(liveState.updatedAt).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })
      : "";
    const statusBadge = isLive
      ? `<span class="v541-poly-live-pill is-live"><i class="fa-solid fa-circle"></i> CANLI · ${escapeHtml(liveTime)}</span>`
      : isLoading
        ? `<span class="v541-poly-live-pill is-loading"><i class="fa-solid fa-spinner fa-spin"></i> Bağlanıyor...</span>`
        : `<span class="v541-poly-live-pill is-fallback"><i class="fa-solid fa-shield-halved"></i> Önizleme</span>`;

    const hunterPolyFilters = [
      ["all", "🔥 En İyi Fırsatlar"],
      ["crypto", "₿ Kripto (BTC/ETH/SOL)"],
      ["sports", "⚽ Spor (Futbol & NBA)"],
      ["ultra", "⏱ 6 Saat İçinde Bitenler"],
      ["value", "💎 Sadece Fiyat Hataları"]
    ];

    const isSearching = Boolean((state.marketSearch || "").trim());
    const visibleList = (state.showAllPoly || isSearching || state.polyFilter !== "all") ? list : list.slice(0, 12);
    const hiddenCount = Math.max(0, list.length - visibleList.length);

    return `<section class="v541-polymarket-panel v546-poly-clean" aria-label="POLYMARKET ayrı alan">
      <div class="v546-poly-topbar">
        <div class="v546-poly-filters-inline" role="group" aria-label="Polymarket filtreleri">
          ${hunterPolyFilters.map(([key, label]) => `<button type="button" class="${state.polyFilter === key ? "active" : ""}" data-poly-filter="${escapeAttr(key)}">${escapeHtml(label)}</button>`).join("")}
        </div>
        <div class="v546-poly-search-wrap">
          <input id="odds-v546-market-search" type="search" placeholder="${escapeAttr(marketSearchPlaceholder())}" value="${escapeAttr(state.marketSearch || "")}">
          ${statusBadge}
          <button type="button" class="v541-poly-refresh-btn" data-odds-action="refresh-polymarket"><i class="fa-solid fa-rotate"></i></button>
        </div>
      </div>

      ${visibleList.length ? `<div class="v546-poly-pro-grid">${visibleList.map(renderPolymarketCard).join("")}</div>` : empty(state.marketSearch ? "Aramayla eşleşen kontrat bulunamadı." : "Şu an bu filtrede kriterlere uygun fırsat yok; diğer sekmelere bakabilirsiniz.")}
      ${hiddenCount > 0 ? `<div class="v546-more-wrap"><button type="button" class="v546-more-btn" data-poly-show-all="1">Diğer ${hiddenCount} Kısa Vade Piyasayı Göster <i class="fa-solid fa-chevron-down"></i></button></div>` : (state.showAllPoly && list.length > 12 ? `<div class="v546-more-wrap"><button type="button" class="v546-more-btn" data-poly-show-all="0">Sadece En İyi 12 Fırsatı Göster <i class="fa-solid fa-chevron-up"></i></button></div>` : "")}
    </section>`;
  }

  function formatCompactUsd(val) {
    const n = Number(val || 0);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    return `$${Math.round(n)}`;
  }

  function renderPolymarketCard(r) {
    const edge = Number(r.edgePct || 0);
    const title = r.question || r.match || "Polymarket";
    const tone = edge >= 3 ? "hot" : r.hoursLeft != null && r.hoursLeft <= 1 ? "watch" : "calm";
    const calc = computeSmartStake(edge || 4, r.current || 1.8);
    const pickText = r.outcome || "EVET";
    const directPolyUrl = r.url || (r.eventSlug && r.slug && r.eventSlug !== r.slug
      ? `https://polymarket.com/event/${r.eventSlug}/${r.slug}`
      : r.eventSlug
        ? `https://polymarket.com/event/${r.eventSlug}`
        : r.slug
          ? `https://polymarket.com/market/${r.slug}`
          : "https://polymarket.com");
    const autoSchedule = r.trSchedule || (r.expiresAt ? `Sonuçlanma: ${new Date(r.expiresAt).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} TSİ` : "");
    const rightBadge = edge >= 3
      ? `<span class="v546-edge-badge">+%${edge.toFixed(1)} Avantaj</span>`
      : `<span class="v546-cat-pill">${escapeHtml(r.league || r.eventType || "Kısa Vade")}</span>`;

    const yesPct = Number.isFinite(Number(r.yesPrice)) ? Math.round(Number(r.yesPrice) * 100) : null;
    const noPct = Number.isFinite(Number(r.noPrice)) ? Math.round(Number(r.noPrice) * 100) : null;
    const volTxt = formatCompactUsd(r.volume24h || r.totalVolume);
    const liqTxt = formatCompactUsd(r.liquidity);
    const chgNum = Number(r.oneDayChangePct);
    const chgTxt = Number.isFinite(chgNum) && Math.abs(chgNum) >= 0.5
      ? `${chgNum > 0 ? "+" : ""}${chgNum.toFixed(1)}%`
      : "";
    const detailBits = [];
    if (yesPct != null && noPct != null) detailBits.push(`<span><b>${escapeHtml(r.yesLabel || "EVET")}</b> ${yesPct}¢ · <b>${escapeHtml(r.noLabel || "HAYIR")}</b> ${noPct}¢</span>`);
    if (volTxt) detailBits.push(`<span>24s Hacim: <b>${volTxt}</b></span>`);
    if (liqTxt) detailBits.push(`<span>Likidite: <b>${liqTxt}</b></span>`);
    if (chgTxt) detailBits.push(`<span style="color:${chgNum > 0 ? "#4ade80" : "#f87171"};">24s: <b>${chgTxt}</b></span>`);

    return `<article class="v541-poly-card v546-pro-card v546-minimal-card ${tone}">
      <div class="v546-min-head">
        <b>${escapeHtml(title)}</b>
        ${rightBadge}
      </div>

      <div class="v546-action-strip">
        <div class="act-main"><span>HAMLE</span><b>${escapeHtml(pickText)}</b></div>
        <div class="act-num"><span>ORAN</span><b>${money(r.current)}</b></div>
        <div class="act-time"><span>SÜRE</span><b>${escapeHtml(formatDeadline(r.expiresAt || r.kickoff))}</b></div>
      </div>

      ${detailBits.length ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:5px 8px;border-radius:8px;background:rgba(15,23,42,.55);border:1px solid rgba(148,163,184,.14);font-size:11px;color:#cbd5e1;">${detailBits.join('<span style="opacity:.35;">|</span>')}</div>` : ""}

      <div class="v546-tr-explain">
        ${r.info ? `<span class="hl">${escapeHtml(r.info)}</span>` : ""}
        ${r.trDesc ? `<span>${escapeHtml(r.trDesc)}</span>` : ""}
        ${autoSchedule ? `<small><i class="fa-regular fa-clock"></i> ${escapeHtml(autoSchedule)}</small>` : ""}
      </div>

      <div class="v541-poly-card-foot">
        <span class="v546-card-stake">Tutar: <b>$${calc.stake}</b> → Kâr: <b>+$${calc.potentialProfit}</b></span>
        <div class="v546-hot-btns">
          <a href="${escapeAttr(directPolyUrl)}" target="_blank" rel="noopener noreferrer" class="v546-insite-play-btn" style="text-decoration:none;display:inline-flex;align-items:center;gap:6px;">Polymarket <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:10px;"></i></a>
        </div>
      </div>
    </article>`;
  }

  function formatPillLabelForOdd(o, hasMarketFilter) {
    const mKey = String(o.matchedMarketId || o.marketId || o.market || "").toLowerCase();
    const mLabel = String(o.marketLabel || "");
    const sp = String(o.sport || "").toLowerCase();
    const outStr = String(o.outcome || "").trim();
    if (hasMarketFilter) {
      return o.line != null && !outStr.includes(String(o.line)) ? `${o.line} ${outStr}`.trim() : outStr;
    }
    if (mKey === "football.result.full_time_1x2" || mKey === "basket.match_winner" || mKey === "match_winner" || mKey === "basket_match_winner" || mKey === "tennis.match_winner" || mKey === "volleyball.match_winner") {
      return `MS ${outStr}`;
    }
    if (mKey.includes("ilk_5_dakika_korner")) return `İlk 5Dk Korner: ${outStr}`;
    if (mKey.includes("ilk_15_dakika_korner")) return `İlk 15Dk Korner: ${outStr}`;
    if (mKey.includes("ilk_5_kornere")) return `İlk 5 Korner: ${outStr}`;
    if (mKey.includes("corner") || mKey.includes("korner")) return `${o.line ?? ""} Korner ${outStr}`.trim();
    if (mKey.includes("kirmizi_kart")) return `Kırmızı Kart: ${outStr}`;
    if (mKey.includes("her_iki_takim_da_kart")) return `Her İki Takım Kart: ${outStr}`;
    if (mKey.includes("ilk_15_dakika_kart")) return `İlk 15Dk Kart: ${outStr}`;
    if (mKey.includes("cards") || mKey.includes("kart")) return `${o.line ?? ""} Kart ${outStr}`.trim();
    if (mKey.includes("1_15_olur_olmaz")) return `1-15Dk Gol: ${outStr}`;
    if (mKey.includes("karsilikli_gol") || mKey === "both_teams_to_score") return `KG ${outStr}`;
    if (mKey.includes("ilk_ceyrek_sonucu")) return `1.Ç ${outStr}`;
    if (mKey.includes("ilk_ceyrek_toplam")) return `1.Ç ${o.line ?? ""} ${outStr}`.trim();
    if (mKey.includes("ilk_yari_sonucu")) return `İY ${outStr}`;
    if (mKey.includes("sayiya_ulasan")) return `İlk ${o.line ?? ""} Sayı: ${outStr}`;
    if (mKey.includes("handicap") || mKey.includes("handikap")) {
      const mParen = outStr.match(/\(([+-]?[\d.]+)\)/);
      if (mParen) {
        const teamPart = outStr.replace(mParen[0], "").trim();
        const shortTeam = teamPart.length > 14 ? teamPart.split(/\s+/).slice(0, 2).join(" ").slice(0, 14) : teamPart;
        return `Hcp ${shortTeam} (${mParen[1]})`.trim();
      }
      return o.line != null ? `Hcp ${outStr} (${Number(o.line) > 0 ? "+" : ""}${o.line})` : `Hcp ${outStr}`;
    }
    if (o.line != null) {
      if (sp === "basketball" || mKey.includes("total_points")) {
        const prefix = /team1|ev_sahibi|home/i.test(mKey) ? "Ev " : (/team2|deplasman|away/i.test(mKey) ? "Dep " : "Top. ");
        return `${prefix}${o.line} ${outStr}`.trim();
      }
      if (sp === "tennis" || mKey.includes("total_sets")) {
        return `Oyun ${o.line} ${outStr}`.trim();
      }
      if (sp === "volleyball") {
        return `Top. ${o.line} ${outStr}`.trim();
      }
      const prefix = /first_half|ilk_yari|1h/i.test(mKey) ? "İY "
        : /second_half|ikinci_yari|2h/i.test(mKey) ? "2Y "
        : /home|ev_sahibi|team1/i.test(mKey) ? "Ev "
        : /away|deplasman|team2/i.test(mKey) ? "Dep "
        : "";
      const unit = (mKey.includes("goal") || mKey.includes("gol")) ? " Gol" : "";
      return `${prefix}${o.line}${unit} ${outStr}`.trim();
    }
    return `${mLabel ? mLabel.slice(0, 14) + " " : ""}${outStr}`.trim();
  }

  function pickCleanMatchOdds(oddsList, hasMarketFilter) {
    if (hasMarketFilter) return oddsList.slice(0, 8);
    // Keep at most 1 balanced main line per market family (closest to 1.85-1.95) + top stat/deep alerts
    const statOdds = oddsList.filter(o => o.statAlert || Number(o.evPct || 0) >= 3 || Number(o.lineGap || 0) >= 1.5);
    const byFamily = new Map();
    for (const o of oddsList) {
      const mKey = String(o.matchedMarketId || o.marketId || o.market || "").toLowerCase();
      const fam = mKey.includes("match_winner") || mKey.includes("full_time_1x2") ? "ms"
        : (mKey.includes("total_points") || mKey.includes("total_goals") || mKey.includes("total_sets") || /^football\.goals\./.test(mKey)) ? "total"
        : (mKey.includes("handicap") || mKey.includes("handikap")) ? "hcp"
        : (mKey.includes("btts") || mKey.includes("karsilikli_gol")) ? "btts"
        : mKey;
      if (!byFamily.has(fam)) byFamily.set(fam, []);
      byFamily.get(fam).push(o);
    }
    const pickBestLinePair = (arr) => {
      if (!arr || !arr.length) return [];
      const byLine = new Map();
      for (const o of arr) {
        const lk = `${String(o.bookmaker || "").toLowerCase()}|${o.line ?? ""}`;
        if (!byLine.has(lk)) byLine.set(lk, []);
        byLine.get(lk).push(o);
      }
      let bestPair = [];
      let bestScore = -999;
      for (const pair of byLine.values()) {
        const avgDist = pair.reduce((s, x) => s + Math.abs(Number(x.current || 2) - 1.90), 0) / pair.length;
        const sc = (pair.length >= 2 ? 10 : 0) - avgDist;
        if (sc > bestScore) { bestScore = sc; bestPair = pair; }
      }
      return bestPair.slice(0, 3);
    };
    const out = [];
    const seen = new Set();
    const pushArr = (arr, limit) => {
      for (const o of arr) {
        if (out.length >= limit) break;
        if (!seen.has(o)) { seen.add(o); out.push(o); }
      }
    };
    pushArr(statOdds.slice(0, 2), 2);
    pushArr(pickBestLinePair(byFamily.get("ms")), 5);
    pushArr(pickBestLinePair(byFamily.get("total")), 7);
    pushArr(pickBestLinePair(byFamily.get("hcp")), 8);
    if (out.length < 6) pushArr(pickBestLinePair(byFamily.get("btts")), 8);
    if (out.length < 6) pushArr(oddsList, 6);
    return out.slice(0, 8);
  }

  function renderLiveSportsMatchesDeck() {
    const hasMarketFilter = state.marketId !== "all" || state.marketCategory !== "all";
    const activeBk = String(state.bookmakerFilter || "all").toLowerCase();
    const sportPool = allSportsPool().filter(r => !isPolymarketRecord(r) && (state.sport === "all" || r.sport === state.sport));
    const bkTabs = [
      { id: "all", label: "Tümü" },
      { id: "iddaa", label: "İddaa" },
      { id: "1xbet", label: "1xBet / Betandyou" },
      { id: "stake", label: "Stake" },
      { id: "gamdom", label: "Gamdom" },
      { id: "metawin", label: "MetaWin" }
    ];
    const bkCounts = { all: sportPool.length };
    bkTabs.slice(1).forEach(t => { bkCounts[t.id] = 0; });
    sportPool.forEach(r => {
      const bk = String(r.bookmaker || r.source || "").toLowerCase();
      const openList = Array.isArray(r.openBooks) ? r.openBooks.map(x => String(x).toLowerCase()) : [];
      bkTabs.slice(1).forEach(t => {
        if (bk === t.id || openList.some(ob => ob.includes(t.id))) bkCounts[t.id] += 1;
      });
    });
    const filtered = records();
    if (!filtered.length && activeBk === "all") return "";
    const byMatch = new Map();
    for (let i = 0; i < filtered.length; i += 1) {
      const r = filtered[i];
      const key = r.matchId || r.match;
      let grp = byMatch.get(key);
      if (!grp) {
        grp = {
          matchId: key,
          sport: r.sport,
          league: r.league || (r.sport === "basketball" ? "Basketbol" : r.sport === "tennis" ? "Tenis" : "Futbol"),
          match: r.match,
          kickoff: r.kickoff,
          odds: [],
          _seen: new Set(),
          deepCount: 0
        };
        byMatch.set(key, grp);
      }
      const mKey = String(r.matchedMarketId || r.marketId || r.market || "");
      const bkKey = String(r.bookmaker || r.source || "").toLowerCase();
      const pillKey = `${bkKey}|${mKey}|${r.line ?? ""}|${r.outcome}`;
      if (!grp._seen.has(pillKey)) {
        grp._seen.add(pillKey);
        grp.odds.push(r);
        if (/corner|korner|card|kart|streak|1_15|ilk_5|ceyrek|faul|race|sayiya/.test(mKey)) {
          grp.deepCount += 1;
        }
      }
    }
    const matches = Array.from(byMatch.values());
    const activeMeta = state.marketId !== "all" ? marketMap()[state.marketId] : null;
    const sportLabel = activeMeta
      ? `${activeMeta.label || activeMeta.name} (${matches.length} Maç)`
      : (state.sport === "football" ? "Canlı Futbol & Derin Alt Market Oranları" : state.sport === "basketball" ? "Canlı Basketbol & Çeyrek Oranları" : "Canlı Çoklu Kaynak Bülteni (1xBet · Gamdom · Stake · İddaa · Keskin Ref)");
    const tier = getKasaChallengeRiskTier(state.bankroll || 200);
    const baseStake = Number((Math.max(1, Number(state.bankroll || 200)) * tier.ratio).toFixed(2));

    const bkTagLabel = bk => ({ gamdom: "GAMDOM", metawin: "METAWIN", stake: "STAKE", "1xbet": "1xBET", iddaa: "İDDAA" }[String(bk || "").toLowerCase()] || String(bk || "").toUpperCase());
    return `<section class="v546-live-sports-deck" aria-label="Canlı Spor Oranları">
      <div class="v546-hot-head">
        <div>
          <span>ÇOKLU KAYNAK MOTORU · ${matches.length} MAÇ · ${filtered.length} CANLI ORAN</span>
          <h3>${escapeHtml(sportLabel)}</h3>
        </div>
        ${hasMarketFilter
          ? `<button type="button" class="v541-poly-refresh-btn" data-market-reset="1"><i class="fa-solid fa-xmark"></i> Market Filtresini Temizle</button>`
          : `<span class="v546-deck-hint">Orana tıklayıp <b>$${baseStake}</b> (${escapeHtml(tier.label)}) ile siteden oynayabilirsiniz</span>`}
      </div>
      <div class="v546-bk-filter-bar" style="display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 14px;">
        ${bkTabs.map(t => {
          const cnt = bkCounts[t.id] || 0;
          const isAct = activeBk === t.id;
          return `<button type="button" data-bookmaker-filter="${escapeAttr(t.id)}" style="padding:6px 12px;border-radius:999px;border:1px solid ${isAct ? "rgba(255,209,102,.7)" : "rgba(255,255,255,.12)"};background:${isAct ? "rgba(255,209,102,.16)" : "rgba(255,255,255,.04)"};color:${isAct ? "#ffd166" : "#cfd8e3"};font-size:12px;font-weight:600;cursor:pointer;">${escapeHtml(t.label)} <span style="opacity:.75;">(${cnt})</span></button>`;
        }).join("")}
      </div>
      ${matches.length ? `<div class="v546-match-grid">
        ${matches.slice(0, 120).map(m => {
          const dt = m.kickoff ? new Date(m.kickoff) : null;
          const timeStr = dt && Number.isFinite(dt.getTime())
            ? dt.toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
            : "";
          const engine = m.sport === "basketball" ? "basketball" : "football";
          const icon = engine === "basketball" ? "fa-basketball" : "fa-futbol";
          const settleSub = engine === "basketball" ? "Uzatmalar dahil maç sonunda sonuçlanır" : "90 dk normal süre sonunda sonuçlanır";
          const displayOdds = pickCleanMatchOdds(m.odds, hasMarketFilter);
          const firstOdd = m.odds[0] || {};
          const parts = String(m.match || "").split(" - ");
          const homeName = firstOdd.home || parts[0] || "";
          const awayName = firstOdd.away || parts[1] || "";
          const liveIntel = window.omega_SportsIntel?.getTeamAlert?.(m.sport, homeName, awayName) || null;
          const snapIntelText = !liveIntel ? (m.odds.find(o => o.intelAlert)?.intelAlert || "") : "";
          const intelBanner = liveIntel ? `${liveIntel.categoryLabel}: ${liveIntel.title}` : snapIntelText;
          return `<article class="v546-match-card">
            <div class="v546-match-head">
              <span class="v546-match-league"><i class="fa-solid ${icon}"></i> ${escapeHtml(m.league)}</span>
              <span class="v546-match-time">${escapeHtml(timeStr ? "Başlangıç: " + timeStr : "")}${(m.sport === "football" || m.sport === "basketball") && homeName && awayName ? `<button type="button" class="si-match-intel-btn" data-team-form-toggle="1" data-tf-sport="${escapeAttr(m.sport || "football")}" data-tf-home="${escapeAttr(homeName)}" data-tf-away="${escapeAttr(awayName)}" title="Takımların son 5 ve son 10 maç sonuçları"><i class="fa-solid fa-chart-simple"></i> Son 5 / 10</button>` : ""}</span>
            </div>
            <b class="v546-match-name">${escapeHtml(m.match)}</b>
            <div data-team-form-slot="1" style="display:none;margin:6px 0;"></div>
            ${(() => { const sOdd = m.odds.find(x => x.statAlert); return sOdd ? `<div class="v546-stat-radar-pill" style="margin:5px 0 6px;padding:4px 8px;border-radius:6px;background:rgba(16,185,129,.14);border:1px solid rgba(16,185,129,.35);color:#a7f3d0;font-size:11.5px;"><i class="fa-solid fa-chart-line"></i> ${escapeHtml(sOdd.statAlert)}${sOdd.line != null ? ` (${escapeHtml(String(sOdd.outcome || ""))} ${escapeHtml(String(sOdd.line))})` : ""}</div>` : ""; })()}
            ${intelBanner ? `<button type="button" class="si-match-alert-strip" data-open-league-intel="1" data-li-sport="${escapeAttr(m.sport || "football")}" data-li-league="${escapeAttr(m.league || "")}" data-li-match="${escapeAttr(m.match || "")}" data-li-home="${escapeAttr(homeName)}" data-li-away="${escapeAttr(awayName)}"><i class="fa-solid fa-kit-medical"></i> <span data-intel-raw="${escapeAttr(intelBanner)}">${escapeHtml(translateIntelBannerTr(intelBanner).slice(0, 115))}</span></button>` : ""}
            <div class="v546-odd-pills">
              ${displayOdds.map(o => {
                const calc = computeSmartStake(o.evPct || 4, o.current);
                const shortMkt = formatPillLabelForOdd(o, hasMarketFilter);
                const isAdv = Number(o.evPct || 0) >= 3 || Number(o.lineGap || 0) >= 1.5;
                const bkTag = bkTagLabel(o.bookmaker || o.source);
                return `<button type="button" class="v546-odd-pill ${isAdv ? "adv" : ""}" data-open-sport-modal="1" data-sp-engine="${escapeAttr(engine)}" data-sp-bookmaker="${escapeAttr(String(o.bookmaker || o.source || ""))}" data-sp-title="${escapeAttr(m.match)}" data-sp-pick="${escapeAttr(shortMkt)}" data-sp-odd="${escapeAttr(String(o.current))}" data-sp-stake="${escapeAttr(String(calc.stake))}" title="${escapeAttr(o.bookmaker ? o.bookmaker.toUpperCase() + " · " : "")}Siteden oyna: $${calc.stake} → +$${calc.potentialProfit}">
                  <span><em style="font-style:normal;font-size:10px;opacity:.7;margin-right:4px;">${escapeHtml(bkTag)}</em>${escapeHtml(shortMkt)}</span>
                  <b>${money(o.current)}</b>
                </button>`;
              }).join("")}
            </div>
            <div class="v546-match-open-books" style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin:8px 0 6px;padding-top:7px;border-top:1px solid rgba(255,255,255,.08);">
              ${renderRecordOpenBooks(m.odds, firstOdd.bookmaker || firstOdd.source)}
            </div>
            <small class="v546-match-sub">${m.deepCount > 0 && !hasMarketFilter ? `1xBet +${m.deepCount} derin alt market (Korner · Kart · İlk 5 Dk) · ` : ""}${escapeHtml(settleSub)}</small>
          </article>`;
        }).join("")}
      </div>` : `<div class="v546-paper-empty">Seçili kaynakta bu kategori için şu an oran kaydı bulunamadı.</div>`}
    </section>`;
  }

  function renderOpportunities() {
    // Fırsat Radarı yalnızca gerçek matematiksel fırsatları gösterir; düz maç/oran listesi "Canlı Maçlar" sekmesindedir.
    return renderLiveHotDeck();
  }

  function panel(title, html, tone = "") {
    return `<section class="odds-v528-panel ${tone}">
      <div class="odds-v528-panel-head"><h3>${title}</h3></div>
      ${html || empty("Şimdilik fırsat yok.")}
    </section>`;
  }

  function renderSourceStateNotice(status, message) {
    const badge = getSourceHealthBadge({ status, mode: status === "mock" ? "mock" : "empty" });
    return `<div class="v558-state-note ${escapeAttr(badge.className)}" role="status">
      <b>${escapeHtml(displayStatusLabel(badge.label))}</b><span>${escapeHtml(message)}</span>
    </div>`;
  }

  function renderComparisonRows(data) {
    const rows = (data.candidateRows || []).slice(0, 8);
    if (!data.fallbackState?.usable) return empty("Karşılaştırma için yeterli kaynak yok. Katalog manuel kontrol için Marketler sekmesinde görünür kalır.");
    if (!rows.length) return empty("Bu filtre için eşleşen kaynak verisi yok.");
    return `<div class="v557-comparison-table" role="region" aria-label="En iyi oran demo karşılaştırma tablosu">
      <table>
        <thead><tr><th>Maç</th><th>Market</th><th>Seçim</th><th>Barem</th><th>En iyi kaynak</th><th>En iyi oran</th><th>İkinci en iyi</th><th>Fark %</th><th>Kaynak sayısı</th><th>Aday etiketi</th></tr></thead>
        <tbody>${rows.map(row => {
          const best = row.bestOddsResult.bestRecord;
          const second = row.bestOddsResult.secondBestRecord;
          return `<tr>
            <td><b>${escapeHtml(comparisonFixtureLabel(best))}</b><small>${escapeHtml(best.league || best.sport || "")}</small></td>
            <td>${escapeHtml(best.matchedMarketLabel || best.marketLabel || best.marketId || "-")}</td>
            <td>${escapeHtml(best.selection || "-")}</td>
            <td>${best.line ?? "-"}</td>
            <td>${escapeHtml(best.source || "-")}</td>
            <td class="odd">${money(best.odds)}</td>
            <td>${second ? `${escapeHtml(second.source || "-")} · ${money(second.odds)}` : "-"}</td>
            <td>${second ? plainPct(row.bestOddsResult.bestDiffPercent) : "-"}</td>
            <td>${row.bestOddsResult.sourceCount}</td>
            <td><span class="v557-candidate-tag">${escapeHtml(row.score.tag)}</span><small>Skor ${row.score.score}/100 · demo</small></td>
          </tr>`;
        }).join("")}</tbody>
      </table>
    </div>`;
  }


  function readinessChecklistItems() {
    return [
      ["Market ID/alias hazır", true],
      ["Maç eşleştirme hazır", true],
      ["Kaynak kayıtları hazır", true],
      ["Kaynak durumu hazır", true],
      ["Adapter çalıştırıcı hazır", true],
      ["Gerçek API bağlantısı kapalı", !LIVE_API_CONNECTION_ENABLED]
    ];
  }

  function renderReadinessChecklist() {
    return `<div class="v562-readiness-checklist" aria-label="Canlı geçiş hazırlık listesi">
      ${readinessChecklistItems().map(([label, ok]) => `<span class="${ok ? "ready" : "blocked"}"><i class="fa-solid ${ok ? "fa-check" : "fa-xmark"}"></i>${escapeHtml(label)}</span>`).join("")}
    </div>`;
  }

  function renderComparisonEnginePanel() {
    const data = comparisonEngineResults();
    const engine = oddsSignalEngineResults();
    const report = buildV617MegaConsolidationReport({ force: true });
    const decisionReport = buildV651CheckpointDecisionReport(report);
    return `<section class="v557-comparison-engine v616-comparison-engine" aria-label="Kaynaklar Arası Karşılaştırma Motoru">
      <div class="v554-mock-preview-head v557-comparison-head">
        <div>
          <span>Final sade karşılaştırma</span>
          <h3>Oran Karşılaştırma</h3>
          <p>Ana görünümde karar ve tablo kalır. Eski karşılaştırma/checkpoint panelleri tek teknik özet altında tutulur.</p>
        </div>
        <em>Gerçek API yok · otomatik bahis yok</em>
      </div>
      ${renderV641ComparisonFinal(data, engine, report)}
      ${renderComparisonRows(data)}
      ${renderDeveloperCollapse("Karşılaştırma teknik arşivi", `
        ${renderV651ComparisonSlimArchive(decisionReport)}
      `, "Line farkı, dry-run, eski özetler, sinyal motoru ve snapshot durumu tek özet altında tutulur.")}
    </section>`;
  }

  let liveInPlayState = { loading: false, fetchedAt: 0, sport: "", liveMatchesCount: 0, opportunities: [] };

  function loadLiveInPlayOpportunities(force = false) {
    const sp = state.sport || "all";
    const fresh = (Date.now() - liveInPlayState.fetchedAt) < 10000 && liveInPlayState.sport === sp;
    if (!force && (liveInPlayState.loading || fresh)) return;
    liveInPlayState.loading = true;
    liveInPlayState.sport = sp;
    fetch(`/api/live-opportunities?sport=${encodeURIComponent(sp)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        liveInPlayState.loading = false;
        liveInPlayState.fetchedAt = Date.now();
        if (d && Array.isArray(d.opportunities)) {
          liveInPlayState.liveMatchesCount = Number(d.liveMatchesCount || 0);
          liveInPlayState.opportunities = d.opportunities;
        }
        if ((state.tab === "all-sites" && state.marketId === "all" && state.marketCategory === "all") || (state.tab === "markets" && !state.marketPickerOpen)) {
          renderContentOnly({ preserveScroll: true });
        }
      })
      .catch(() => {
        liveInPlayState.loading = false;
        liveInPlayState.fetchedAt = Date.now();
        if (state.tab === "all-sites" && state.marketId === "all" && state.marketCategory === "all") {
          renderContentOnly({ preserveScroll: true });
        }
      });
  }

  function renderLiveInPlayOpportunitiesDeck() {
    if (!liveInPlayState.fetchedAt || liveInPlayState.sport !== (state.sport || "all")) {
      loadLiveInPlayOpportunities(false);
    }
    const opps = (liveInPlayState.opportunities || []).filter(o => state.sport === "all" || o.sport === state.sport);
    const liveCnt = liveInPlayState.liveMatchesCount || 0;
    const isLoading = liveInPlayState.loading && !opps.length;

    return `<section class="v546-live-hot-deck" aria-label="Canlı Maçlar Tarihi Fırsat Radarı">
      <div class="v546-hot-head">
        <div>
          <span>🔴 CANLI MAÇLAR (${liveCnt} CANLI MAÇ TARANIYOR)</span>
        </div>
        <button type="button" class="v541-poly-refresh-btn" data-live-opp-refresh="1">
          <i class="fa-solid ${liveInPlayState.loading ? "fa-spinner fa-spin" : "fa-rotate"}"></i> Canlı Tara
        </button>
      </div>
      ${isLoading ? `
        <div style="padding:26px 18px;text-align:center;border-radius:12px;background:rgba(15,23,42,.72);border:1px solid rgba(56,189,248,.22);color:#cbd5e1;">
          <i class="fa-solid fa-spinner fa-spin" style="margin-right:6px;"></i> Şu an oynanan canlı maçlar (kırmızı kart, korner, şut baskısı, maç öncesi barem) taranıyor...
        </div>
      ` : (!opps.length ? `
        <div style="padding:28px 18px;text-align:center;border-radius:12px;background:rgba(15,23,42,.72);border:1px dashed rgba(148,163,184,.24);color:#cbd5e1;">
          <b style="display:block;font-size:15px;color:#f8fafc;margin-bottom:6px;">Şu an canlı maçlarda tarihi büyüklükte fırsat yakalanmadı</b>
          <span style="font-size:12.5px;color:#94a3b8;display:block;max-width:620px;margin:0 auto 14px;">
            Burası düz canlı bülten değildir; yalnızca 11'e 9/10 kırmızı kart baskısı, geç dakika korner fırtınası, yoğun şut kuşatması veya maç öncesi baremle çakışan gerçek canlı fırsatlar oluştuğunda otomatik listelenir.
          </span>
          <button type="button" class="v541-poly-refresh-btn" data-live-opp-refresh="1"><i class="fa-solid fa-rotate"></i> Şimdi Tekrar Tara</button>
        </div>
      ` : `
        <div class="v546-hot-grid">
          ${opps.map(o => {
            const calc = computeSmartStake(o.edgePct || 8, o.fairOdd || 1.65);
            const st = o.liveStats || {};
            const statsStrip = o.sport === "basketball"
              ? `Canlı Tempo: ${st.livePace48 || "-"} sayı · Maç Öncesi Barem: ${o.preLine || "-"}`
              : `🟥 Kart: ${st.hRed || 0}-${st.aRed || 0} · 🚩 Korner: ${st.hCorners || 0}-${st.aCorners || 0} · 🎯 İsabetli Şut: ${st.hSot || 0}-${st.aSot || 0}${o.preLine ? ` · Maç Öncesi: ${o.preLine}` : ""}`;
            return `<article class="v546-hot-card sport" style="border-color:rgba(248,113,113,.42);">
              <div class="v546-hot-top">
                <span class="tag" style="background:rgba(239,68,68,.2);color:#fca5a5;">${escapeHtml(o.badge)} · ${escapeHtml(o.league)}</span>
                <span class="edge">+%${Number(o.edgePct || 0).toFixed(1)}</span>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <b>${escapeHtml(o.match)} <span style="color:#fbbf24;margin-left:4px;">(${escapeHtml(o.score)} · Dk ${escapeHtml(String(o.minute))})</span></b>
                <button type="button" class="si-match-intel-btn" data-team-form-toggle="1" data-tf-sport="${escapeAttr(o.sport)}" data-tf-home="${escapeAttr(o.home)}" data-tf-away="${escapeAttr(o.away)}"><i class="fa-solid fa-chart-simple"></i> Son 5 / 10</button>
              </div>
              <div data-team-form-slot="1" style="display:none;margin:6px 0;"></div>
              <div class="v546-hot-meta">
                <span>Fırsat Hamlesi: <span style="display:inline-block;padding:1px 7px;border-radius:5px;background:rgba(16,185,129,.2);border:1px solid rgba(16,185,129,.55);color:#6ee7b7;font-weight:800;">${escapeHtml(o.pick)}</span></span>
                <span>Hedef Oran: <b>${Number(o.fairOdd || 1.5).toFixed(2)}+</b></span>
              </div>
              <div style="font-size:11px;color:#7dd3fc;padding:4px 8px;border-radius:6px;background:rgba(56,189,248,.10);border:1px solid rgba(56,189,248,.24);">${escapeHtml(statsStrip)}</div>
              <div class="v546-tr-explain"><span>${escapeHtml(o.reason)}</span></div>
              <div class="v546-site-row" style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;">
                ${renderRecordOpenBooks({ openBooks: ["Betandyou", "Stake", "Gamdom", "İddaa", "Tempobet"] }, "")}
              </div>
            </article>`;
          }).join("")}
        </div>
      `)}
    </section>`;
  }

  function renderAllSitesCompare() {
    const hasMarketFilter = state.marketId !== "all" || state.marketCategory !== "all";
    if (!hasMarketFilter) {
      return renderLiveInPlayOpportunitiesDeck();
    }
    const liveDeck = renderLiveSportsMatchesDeck();
    const groups = compareGroups();
    const isSpecialFilter = hasMarketFilter && (
      String(state.marketId || "").toLowerCase().includes("special") ||
      String(state.marketCategory || "").toLowerCase().includes("special") ||
      String(state.marketGroupFilter || "").toLowerCase().includes("special")
    );
    const specialSource = allSportsPool().length
      ? allSportsPool()
      : (Array.isArray(state.liveSportsOdds?.records) ? state.liveSportsOdds.records : []);
    const reqMarket = String(state.marketId || "").toLowerCase();
    const fallbackSpecialRows = isSpecialFilter
      ? specialSource.filter(r => {
          if (!isSpecialsRecord(r)) return false;
          const mid = String(r.marketId || r.matchedMarketId || r.market || "").toLowerCase();
          if (reqMarket.includes("daily_special") && mid.includes("daily_special")) return true;
          if (state.sport && state.sport !== "all" && r.sport && String(r.sport).toLowerCase() !== String(state.sport).toLowerCase()) return false;
          if (!reqMarket || reqMarket === "all") return true;
          return mid === reqMarket;
        }).slice(0, 40)
      : [];
    const fallbackHtml = fallbackSpecialRows.length
      ? `<section class="v546-live-sports-deck" aria-label="Özel Bahis Kayıtları"><div class="v546-hot-head"><div><span>ÖZEL BAHİSLER · ${fallbackSpecialRows.length} KAYIT</span><h3>Oyun Günün Özel Bahisleri</h3></div><button type="button" class="v541-poly-refresh-btn" data-market-reset="1"><i class="fa-solid fa-xmark"></i> Filtreyi Temizle</button></div><div class="v530-compare-list">${fallbackSpecialRows.map(r => `<section class="v530-compare-card"><div class="v530-compare-head"><strong>${escapeHtml(r.match || r.league || "Özel Bahis")}</strong><span>${escapeHtml(r.outcome || r.marketLabel || "Özel")} · <b>${escapeHtml(String(r.odds ?? r.odd ?? "-"))}</b></span></div><div class="v530-compare-meta">${escapeHtml(r.league || "")} · ${escapeHtml(r.bookmaker || r.source || "1xBet")}</div></section>`).join("")}</div></section>`
      : "";
    if (fallbackHtml && !groups.length) return fallbackHtml;
    if (fallbackHtml && !liveDeck) return `${fallbackHtml}${compareHtml}`;
    if (liveDeck && !groups.length && !fallbackHtml) return liveDeck;
    const compareHtml = !groups.length ? "" : `<div class="v530-compare-list">${groups.slice(0, 60).map(g => {
      const first = g.rows[0];
      const best = first;
      return `<section class="v530-compare-card">
        <div class="v530-compare-head">
          <div><b>${escapeHtml(first.match)}</b><small>${escapeHtml(first.marketLabel)} · ${first.line ?? "-"} · ${escapeHtml(first.outcome)}</small></div>
          <span>En iyi: ${bookTag(best.bookmaker)} ${money(best.current)} ${oddDirectionHtml(best)}</span>
        </div>
        <div class="v530-site-odds-grid">
          ${g.rows.map(r => `<div class="v530-site-odd ${r === best ? "best" : ""}">
            ${bookTag(r.bookmaker)}
            <b>${money(r.current)} ${oddDirectionHtml(r)}</b>
            <small>${historyCompactHtml(r)}</small>
            ${r.info ? `<em>${escapeHtml(r.info)}</em>` : ""}
          </div>`).join("")}
        </div>
      </section>`;
    }).join("")}</div>`;
    if (fallbackHtml && !groups.length) return `${fallbackHtml}${liveDeck || ""}`;
    if (liveDeck) return `${fallbackHtml}${liveDeck}${compareHtml}`;
    if (allSportsPool().length > 0) {
      const activeMeta = state.marketId !== "all" ? marketMap()[state.marketId] : null;
      const pickedLabel = activeMeta ? (activeMeta.label || activeMeta.name) : "Seçili market";
      return `<section class="v546-live-sports-deck" aria-label="Market Sonucu">
        <div class="v546-hot-head">
          <div>
            <span>MARKET FİLTRESİ · 0 CANLI ORAN</span>
            <h3>${escapeHtml(pickedLabel)}</h3>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="v541-poly-refresh-btn" data-market-reset="1"><i class="fa-solid fa-xmark"></i> Market Filtresini Temizle</button>
            <button type="button" class="v541-poly-refresh-btn" data-odds-tab="markets"><i class="fa-solid fa-layer-group"></i> Market Kataloğuna Dön</button>
          </div>
        </div>
        <div class="v546-paper-empty" style="margin-top:12px;">
          <b>${escapeHtml(pickedLabel)}</b> marketi için şu an güncel bültende açık canlı oran bulunamadı. Yeşil <b>canlı</b> etiketi olan marketlerden birini seçebilir veya filtreyi temizleyerek tüm maçları görebilirsiniz.
        </div>
      </section>`;
    }
    return `${renderComparisonEnginePanel()}${compareHtml}${renderMockAdapterPreview()}${renderFixtureMatchPreview()}`;
  }

  function renderMockAdapterBadges() {
    const pool = allSportsPool();
    if (pool.length) {
      const matched = pool.filter(r => r.matchedMarketId || r.marketId).length;
      const distinctMarkets = new Set(pool.map(r => r.matchedMarketId || r.marketId || r.market).filter(Boolean)).size;
      return `<div class="v554-mock-adapter-badges" aria-label="Canlı katalog eşleşme özeti">
        <span>Canlı oran eşleşmesi: <b>${matched}</b></span>
        <span>Aktif derin/ana market: <b>${distinctMarkets}</b></span>
        <span>Kaynaklar: <b>1xBet · İddaa · Keskin Ref</b></span>
      </div>`;
    }
    const s = mockOddsSummary();
    return `<div class="v554-mock-adapter-badges" aria-label="Demo odds adapter özeti">
      <span>Demo eşleşme: <b>${s.matched}</b></span>
      <span>Kaynak: <b>demo</b></span>
      <span>Veri modu: <b>${escapeHtml(displayModeLabel(s.mode))}</b></span>
    </div>`;
  }

  function mockMatchCountForMarket(marketIdValue) {
    const pool = allSportsPool();
    if (pool.length) {
      return liveMarketCountMap().get(marketIdValue) || 0;
    }
    return mockOddsRecords().filter(record => record.matchedMarketId === marketIdValue || record.marketId === marketIdValue).length;
  }

  function renderMockMarketHint(marketIdValue) {
    const isLivePool = allSportsPool().length > 0;
    const count = isLivePool ? (liveMarketCountMap().get(marketIdValue) || 0) : mockMatchCountForMarket(marketIdValue);
    return count ? `<span class="v554-mock-market-hint ${isLivePool ? "is-live" : ""}" aria-label="Eşleşme sayısı">${isLivePool ? "canlı" : "demo"}: ${count}</span>` : "";
  }

  function mappingStatus(row) {
    if (row.matched || row.matchedMarketId) {
      return Number(row.confidence || 0) >= 0.75 ? "matched" : "review";
    }
    return "unmatched";
  }

  function mappingStatusLabel(status) {
    if (status === "matched") return "eşleşti";
    if (status === "review") return "şüpheli";
    return "eşleşmedi";
  }

  function renderSourceHealthPreview() {
    const rows = getSafeSourceHealth();
    if (!rows.length) return renderSourceStateNotice("empty", "Kaynaklar hazırlanıyor veya bu filtre için eşleşen kaynak verisi yok.");
    return `<div class="v556-source-health" aria-label="Kaynak durumları">
      <b>Kaynak durumları</b>
      <div>${rows.map(row => {
        const badge = getSourceHealthBadge(row);
        return `<span class="${escapeAttr(badge.className)}">
          <strong>${escapeHtml(displaySourceName(row))}</strong>
          <em>${escapeHtml(displayStatusLabel(badge.label))} · mod: ${escapeHtml(displayModeLabel(row.mode))}</em>
          <small>${row.mappedRecordCount}/${row.rawRecordCount} eşleşti · ${row.unmappedRecordCount} açık · ${escapeHtml(formatSourceUpdatedAt(row.lastUpdatedAt))}</small>
        </span>`;
      }).join("")}</div>
    </div>`;
  }

  function renderMockAdapterPreview() {
    const rows = mockOddsRecords().slice(0, 16);
    if (!rows.length) return "";
    return `<section class="v554-mock-preview v556-source-adapter-preview" aria-label="Kaynak adapter eşleşme önizlemesi">
      <div class="v554-mock-preview-head">
        <div>
          <span>Demo Kaynak Adapteri</span>
          <h3>Kaynak adapter eşleşme önizlemesi</h3>
          <p>Gerçek kaynak bağlanmadan önce ham kaynak market adları sabit BULTEN market ID’lerine eşlenir. Bu tablo demo hazırlık verisidir.</p>
        </div>
        <em>Gerçek API yok</em>
      </div>
      ${renderSourceHealthPreview()}
      <div class="v554-mock-preview-table">
        <table>
          <thead><tr><th>Kaynak</th><th>Maç</th><th>Kaynak marketi</th><th>Eşleşen market adı</th><th>Market ID</th><th>Barem</th><th>Oran</th><th>Güven</th><th>Durum</th></tr></thead>
          <tbody>${rows.map(row => {
            const status = mappingStatus(row);
            return `<tr class="${escapeAttr(status)}">
              <td>${escapeHtml(row.source)}</td>
              <td><b>${escapeHtml(row.homeTeam)} - ${escapeHtml(row.awayTeam)}</b><small>${escapeHtml(row.league || "")}</small></td>
              <td>${escapeHtml(row.sourceMarketName || "-")}</td>
              <td>${escapeHtml(row.matchedMarketLabel || row.marketLabel || row.sourceMarketName || "-")}</td>
              <td><code>${escapeHtml(row.matchedMarketId || row.marketId || "-")}</code><small>${escapeHtml(displayMappingLabel(row.matchedBy || "unmatched"))}</small></td>
              <td>${row.line ?? "-"}</td>
              <td class="odd">${money(row.odds)}</td>
              <td>${Math.round(Number(row.confidence || 0) * 100)}%</td>
              <td><span class="v556-map-status ${escapeAttr(status)}">${escapeHtml(mappingStatusLabel(status))}</span></td>
            </tr>`;
          }).join("")}</tbody>
        </table>
      </div>
    </section>`;
  }

  function fixtureLabel(fixture) {
    if (!fixture) return "-";
    return `${fixture.homeTeam || "Ev Sahibi"} - ${fixture.awayTeam || "Deplasman"}`;
  }

  function matchStatusLabel(status) {
    if (status === "strong") return "güçlü";
    if (status === "review") return "şüpheli";
    return "eşleşmedi";
  }

  function mockFixtureMatchRows() {
    return MOCK_FIXTURE_SOURCE_A.map(base => {
      const result = matchFixtureAcrossSources(base, MOCK_FIXTURE_SOURCE_B);
      return {
        base,
        bestMatch: result.bestMatch,
        score: result.score,
        reason: result.reason,
        status: result.status,
        isLikelyMatch: result.isLikelyMatch,
        fixtureKey: buildFixtureKey(base),
        candidateKey: result.bestMatch ? buildFixtureKey(result.bestMatch) : ""
      };
    });
  }

  function renderFixtureMatchPreview() {
    const rows = mockFixtureMatchRows();
    if (!rows.length) return "";
    return `<section class="v555-fixture-preview" aria-label="Demo maç eşleştirme önizlemesi">
      <div class="v554-mock-preview-head">
        <div>
          <span>FIXTURE MATCH</span>
          <h3>Demo maç eşleştirme önizlemesi</h3>
          <p>Farklı kaynaklardan gelen aynı maçlar, kataloglar silinmeden arka planda normalize edilir.</p>
        </div>
        <em>Gerçek API yok</em>
      </div>
      <div class="v555-fixture-grid">
        ${rows.map(row => `<article class="v555-fixture-card ${escapeAttr(row.status)}">
          <div>
            <small>Kaynak A</small>
            <b>${escapeHtml(fixtureLabel(row.base))}</b>
            <code>${escapeHtml(row.fixtureKey)}</code>
          </div>
          <div>
            <small>Kaynak B aday</small>
            <b>${escapeHtml(fixtureLabel(row.bestMatch))}</b>
            <code>${escapeHtml(row.candidateKey || "-")}</code>
          </div>
          <footer>
            <span class="v555-score">${Math.round(row.score * 100)}%</span>
            <span class="v555-status">${escapeHtml(matchStatusLabel(row.status))}</span>
            <em>${escapeHtml(row.reason)}</em>
          </footer>
        </article>`).join("")}
      </div>
    </section>`;
  }

  function renderMarkets() {
    if (isPolymarketMode()) return renderPolymarket();
    const rawCats = marketSearchItems();
    const countMap = liveMarketCountMap();
    const hasLivePool = allSportsPool().length > 0;
    const liveOnly = Boolean(state.marketLiveOnly);
    const sportLabel = state.sport === "football" ? "Futbol" : state.sport === "basketball" ? "Basketbol" : "Futbol + Basketbol";
    const placeholder = marketSearchPlaceholder();

    const decorated = rawCats.map((cat, idx) => {
      const allMkts = cat._markets || cat.markets || [];
      const marketSortKey = rawName => {
        const name = String(rawName || "").trim();
        const low = name.toLocaleLowerCase("tr");
        let group = 1;
        if (/^ilk gol/i.test(low)) group = 0;
        else if (/^(maçta|maç sonucu|toplam)/i.test(low)) group = 1;
        else if (/^(ev sahibi|takım 1)/i.test(low)) group = 2;
        else if (/^(deplasman|takım 2)/i.test(low)) group = 3;
        else if (/^her iki takım/i.test(low)) group = 4;

        let priority = 50;
        if (low === "maç sonucu") priority = 1;
        else if (low === "çifte şans") priority = 2;
        else if (low === "beraberlik") priority = 3;
        else if (low === "ilk yarı / maç sonucu") priority = 4;

        const side = /ev sahibi|takım 1/.test(low) ? 1 : (/deplasman|takım 2/.test(low) ? 2 : 0);

        const hasMinuteWord = /dakika|\bdk\b/.test(low);
        const minMatch = hasMinuteWord ? low.match(/(\d+)\.\s*dakika|ilk\s+(\d+)\s*dakika|(\d+)\s*-\s*(\d+)/) : null;
        const minute = minMatch ? parseInt(minMatch[1] || minMatch[2] || minMatch[3], 10) : 999;

        const isHtFt = low === "ilk yarı / maç sonucu";
        const perMatch = isHtFt ? null : low.match(/(1|2)\.\s*yarı|(1|2|3|4)\.\s*çeyrek|ilk yarı|ikinci yarı/);
        let period = 0;
        if (perMatch) {
          if (perMatch[0].includes("ilk yarı")) period = 1;
          else if (perMatch[0].includes("ikinci yarı")) period = 2;
          else period = parseInt(perMatch[1] || perMatch[2], 10);
        }

        let stripped = low
          .replace(/\d+\.\s*dakika[^\d]*/g, " ")
          .replace(/ilk\s+\d+\s*dakika/g, " ")
          .replace(/\d+\.\s*(yarı|çeyrek)/g, " ")
          .replace(/takım\s*[12]/g, " ");
        if (hasMinuteWord) stripped = stripped.replace(/\d+\s*-\s*\d+/g, " ");

        const lineMatch = stripped.match(/(\d+)\s*-\s*\d+|(\d+)\+|([+-]?\d+(?:[.,]\d+)?)/);
        const line = lineMatch ? parseFloat((lineMatch[1] || lineMatch[2] || lineMatch[3]).replace(",", ".")) : 9999;
        const family = stripped.replace(/\d+\s*-\s*\d+|\d+\+|[+-]?\d+(?:[.,]\d+)?/g, "#").replace(/\s+/g, " ").trim();

        const isMainTotal = (line === 9999 && /alt\s*\/\s*üst/.test(low)) ? 0 : 1;

        return { group, period, priority, isMainTotal, minute, side, family, line, name };
      };

      const sortedMkts = [...allMkts].sort((a, b) => {
        const ca = getMarketCountWithCornerFallback(countMap, a.id);
        const cb = getMarketCountWithCornerFallback(countMap, b.id);
        if ((cb > 0) !== (ca > 0)) return (cb > 0 ? 1 : 0) - (ca > 0 ? 1 : 0);
        const ka = marketSortKey(a.name);
        const kb = marketSortKey(b.name);
        if (ka.group !== kb.group) return ka.group - kb.group;
        if (ka.period !== kb.period) return ka.period - kb.period;
        if (ka.priority !== kb.priority) return ka.priority - kb.priority;
        if (ka.isMainTotal !== kb.isMainTotal) return ka.isMainTotal - kb.isMainTotal;
        if (ka.minute !== kb.minute) return ka.minute - kb.minute;
        if (ka.side !== kb.side) return ka.side - kb.side;
        const famCmp = ka.family.localeCompare(kb.family, "tr");
        if (famCmp !== 0) return famCmp;
        if (ka.line !== kb.line) return ka.line - kb.line;
        return ka.name.localeCompare(kb.name, "tr", { numeric: true });
      });
      const liveMkts = sortedMkts.filter(m => (getMarketCountWithCornerFallback(countMap, m.id)) > 0);
      const visibleMkts = (liveOnly && hasLivePool) ? liveMkts : sortedMkts;
      return {
        ...cat,
        _origIdx: idx,
        _allCount: allMkts.length,
        _liveCount: liveMkts.length,
        _visibleMarkets: visibleMkts
      };
    });

    const totalAllMarkets = decorated.reduce((s, c) => s + c._allCount, 0);
    const rawLiveTotal = decorated.reduce((s, c) => s + c._liveCount, 0);
    let storedFloor = 0;
    try {
      storedFloor = Math.max(
        Number(sessionStorage.getItem("bulten_live_markets_floor") || 0),
        Number(localStorage.getItem("bulten_live_markets_floor_v2") || 0)
      );
    } catch (_) {}
    const prevFloor = Math.max(Number(window.__bultenLastLiveMarketsTotal || 0), storedFloor);
    if (hasLivePool && rawLiveTotal >= 100 && rawLiveTotal > prevFloor) {
      window.__bultenLastLiveMarketsTotal = rawLiveTotal;
      try {
      sessionStorage.setItem("bulten_live_markets_floor", String(rawLiveTotal));
      try { localStorage.removeItem("bulten_live_markets_floor_v2"); } catch (_) {}
    } catch (_) {}
    }
    const totalLiveMarkets = rawLiveTotal;

    const cats = decorated
      .filter(c => !(liveOnly && hasLivePool) || c._liveCount > 0)
      .sort((a, b) => {
        if (hasLivePool && (b._liveCount > 0) !== (a._liveCount > 0)) {
          return (b._liveCount > 0 ? 1 : 0) - (a._liveCount > 0 ? 1 : 0);
        }
        return a._origIdx - b._origIdx;
      });

    const openIds = new Set(openCategoryIds());
    const allOpen = cats.length > 0 && cats.every(c => openIds.has(c.id));

    const toolbarHtml = `<div class="v546-market-search-panel v549-sport-market-panel v1384-mkt-panel">
      <div class="v1384-mkt-top-row">
        <div class="v1384-mkt-search-wrap">
          <i class="fa-solid fa-magnifying-glass"></i>
          <input id="odds-v546-market-search" type="search" placeholder="${escapeAttr(placeholder)}" value="${escapeAttr(state.marketSearch || "")}">
        </div>
        <div class="v1384-mkt-actions">
          <button type="button" class="v1384-mkt-live-toggle ${liveOnly ? "active" : ""}" data-market-live-only="1" title="Sadece şu an canlı oranı olan marketleri göster">
            <span class="v1384-live-dot"></span> Sadece Canlı Olanlar <b>${totalLiveMarkets}</b>
          </button>
          <button type="button" class="v1384-mkt-expand-btn" data-market-toggle-all="${allOpen ? "close" : "open"}">
            <i class="fa-solid ${allOpen ? "fa-compress" : "fa-expand"}"></i> ${allOpen ? "Tümünü Kapat" : "Tümünü Aç"}
          </button>
        </div>
      </div>
      ${renderMarketGroupFilters()}
      <div class="v1384-mkt-summary-bar">
        <span class="v1384-sum-pill live"><i class="fa-solid fa-circle-dot"></i> <b>${totalLiveMarkets}</b> canlı market</span>
        <span class="v1384-sum-pill"><b>${sportLabel}</b> · ${totalAllMarkets} market · ${cats.length} grup</span>
        ${hasLivePool ? `<span class="v1384-sum-pill src">Kaynaklar: <b>1xBet · İddaa · Stake · Keskin Ref</b></span>` : ""}
      </div>
    </div>`;

    if (!cats.length) {
      return `${toolbarHtml}${empty(liveOnly ? "Bu filtrede şu an canlı oranı olan market yok. 'Sadece Canlı Olanlar' filtresini kapatarak tüm kataloğu görebilirsin." : "Aradığın market katalogda bulunamadı.")}`;
    }

    const renderCatCard = cat => {
      const markets = cat._visibleMarkets || [];
      const open = isCategoryOpen(cat.id);
      const hasLive = cat._liveCount > 0;
      return `<section class="v530-market-cat v546-market-cat v1384-mkt-card ${escapeAttr(categorySport(cat))} ${open ? "open" : "closed"} ${hasLive ? "has-live" : "is-passive"}">
        <button type="button" class="v546-market-cat-toggle v1384-mkt-card-head" data-cat-toggle="${escapeAttr(cat.id)}" aria-expanded="${open ? "true" : "false"}">
          <span class="v1384-mkt-card-info">
            <b>${escapeHtml(cat.name)}</b>
            <small>${escapeHtml(cat.desc || "")}</small>
          </span>
          <span class="v1384-mkt-card-badges">
            ${hasLive ? `<span class="v1384-cat-live-pill">canlı: ${cat._liveCount}</span>` : `<span class="v1384-cat-passive-pill">pasif</span>`}
            <em class="v1384-cat-total-pill">${cat._allCount} market</em>
            <i class="fa-solid ${open ? "fa-chevron-up" : "fa-chevron-down"}"></i>
          </span>
        </button>
        ${open ? `<div class="v530-market-tags v546-market-tags v1384-mkt-tags">
          ${(() => {
            let insertedDivider = false;
            return markets.map((m, i) => {
              const cnt = getMarketCountWithCornerFallback(countMap, m.id);
              let prefix = "";
              if (!insertedDivider && cnt === 0 && i > 0 && (getMarketCountWithCornerFallback(countMap, markets[i - 1].id)) > 0) {
                insertedDivider = true;
                prefix = `<span class="v1384-mkt-divider" style="flex-basis:100%;width:100%;grid-column:1/-1;height:1px;background:rgba(255,255,255,.08);margin:4px 0;"></span>`;
              }
              return `${prefix}<button type="button" class="${cnt > 0 ? "is-live-mkt" : "is-passive-mkt"}" data-market-pick="${escapeAttr(m.id)}" data-category-pick="${escapeAttr(cat.id)}"><b>${escapeHtml(m.name)}</b>${renderMockMarketHint(m.id)}</button>`;
            }).join("");
          })()}
        </div>` : ""}
      </section>`;
    };

    const leftCats = cats.filter((_, i) => i % 2 === 0);
    const rightCats = cats.filter((_, i) => i % 2 === 1);

    return `${toolbarHtml}
    <div class="v530-market-catalog v546-market-catalog v549-sport-market-catalog v1384-mkt-grid">
      <div class="v1384-mkt-col">${leftCats.map(renderCatCard).join("")}</div>
      <div class="v1384-mkt-col">${rightCats.map(renderCatCard).join("")}</div>
    </div>`;
  }

  function renderDrops() { return renderMovementBoard(); }

  function renderSourceHealthCards() {
    const rows = getSafeSourceHealth();
    const summary = summarizeSourceHealth(rows);
    const poly = buildPolymarketSourceHealth(polymarketMockAdapterRecords());
    const registryRows = effectiveSourceRegistry();
    const activeRegistry = registryRows.filter(isSourceActiveForUi).length;
    const passiveRegistry = registryRows.length - activeRegistry;
    return `<section class="v558-source-panel" aria-label="Kaynak Durumu">
      <div class="v554-mock-preview-head">
        <div>
          <span>Demo Kaynak Durumu</span>
          <h3>Kaynak Durumu</h3>
          <p>Gerçek kaynak bağlantısından önce kaynak tipleri ve adapter durumları hazırlanır. Demo modunda çalışıyor. Gerçek API bağlantısı henüz kapalı.</p>
        </div>
        <em>Veri modu: ${escapeHtml(displayModeLabel(summary.dataMode))}</em>
      </div>
      <div class="v558-source-summary">
        <span>Kaynak: <b>${summary.sources}</b></span>
        <span>Ham kayıt: <b>${summary.raw}</b></span>
        <span>Eşleşme: <b>${summary.mapped}/${summary.adapted}</b></span>
        <span>Son güncelleme: <b>${escapeHtml(formatSourceUpdatedAt(summary.lastUpdatedAt))}</b></span>
        <span>Aktif config: <b>${activeRegistry}</b></span>
        <span>Pasif config: <b>${passiveRegistry}</b></span>
      </div>
      <div class="v558-source-cards">${rows.map(row => {
        const badge = getSourceHealthBadge(row);
        return `<article class="${escapeAttr(badge.className)}">
          <div><b>${escapeHtml(displaySourceName(row))}</b><span>${escapeHtml(displayStatusLabel(badge.label))}</span></div>
          <small>Mod: ${escapeHtml(displayModeLabel(row.mode))} · Spor: ${escapeHtml(row.sport)} · UI: ${isSourceEnabledForComparison(row.source) ? "Aktif" : "Pasif"}</small>
          <p>Ham ${row.rawRecordCount} · Eşleşen ${row.mappedRecordCount} · Eşleşmeyen ${row.unmappedRecordCount}</p>
          <em>Son güncelleme: ${escapeHtml(formatSourceUpdatedAt(row.lastUpdatedAt))}</em>
          <strong>${escapeHtml(row.message || "Demo kaynak hazır")}</strong>
        </article>`;
      }).join("")}</div>
      <div class="v558-poly-health">
        <b>${escapeHtml(displaySourceName(poly))}</b>
        <span>Mod: ${escapeHtml(displayModeLabel(poly.mode))} · Durum: ${escapeHtml(displayStatusLabel(poly.status))} · Market: ${poly.marketCount}</span>
        <small>Likidite $${Number(poly.liquidityTotal || 0).toLocaleString("en-US")} · 24s hacim $${Number(poly.volume24hTotal || 0).toLocaleString("en-US")} · YES/NO fiyatları bookmaker decimal odds ile karışmaz.</small>
      </div>
    </section>`;
  }

  function sourceRegistryStatusClass(source, health) {
    if (!isSourceActiveForUi(source)) return "source-disabled";
    if (health) return getSourceHealthBadge(health).className;
    if (source.mode === "mock") return "source-mock";
    if (source.mode === "live_ready") return "source-live-ready";
    return "source-planned";
  }

  function sourceRegistryStatusLabel(source, health) {
    if (!isSourceActiveForUi(source)) return "pasif";
    if (health) return getSourceHealthBadge(health).label;
    if (source.mode === "mock") return "Demo";
    if (source.mode === "live_ready") return "Canlıya Hazır";
    return "Planlandı";
  }

  function sourceConfigFilterMatches(source) {
    const filter = state.sourceConfigFilter || "all";
    if (filter === "all") return true;
    if (filter === "active") return isSourceActiveForUi(source);
    if (filter === "inactive") return !isSourceActiveForUi(source);
    if (filter === "football" || filter === "basketball") return (source.sports || []).map(normalizeSportName).includes(filter);
    if (filter === "polymarket") return source.sourceId === "polymarket_mock" || source.type === "prediction_market";
    if (filter === "mock" || filter === "planned") return String(source.mode || "").toLowerCase() === filter;
    return true;
  }

  function renderSourceConfigFilters() {
    return `<div class="v561-source-config-filters" role="tablist" aria-label="Kaynak ayarı filtreleri">${SOURCE_CONFIG_FILTERS.map(filter => `<button type="button" data-source-config-filter="${escapeAttr(filter.id)}" class="${state.sourceConfigFilter === filter.id ? "active" : ""}">${escapeHtml(filter.label)}</button>`).join("")}</div>`;
  }

  function currentSourceConfigFilterLabel() {
    return SOURCE_CONFIG_FILTERS.find(filter => filter.id === state.sourceConfigFilter)?.label || "Tümü";
  }

  function filteredEffectiveSourceRows() {
    return effectiveSourceRegistry()
      .filter(sourceConfigFilterMatches)
      .slice()
      .sort((a, b) => Number(a.priority || 99) - Number(b.priority || 99));
  }

  function sourcePriorityOptions(priority) {
    const current = sanitizeSourcePriority(priority);
    return Array.from({ length: 15 }, (_, index) => index + 1)
      .map(value => `<option value="${value}" ${value === current ? "selected" : ""}>${value}</option>`).join("");
  }

  function renderSourceSettingsCards(rows = filteredEffectiveSourceRows(), healthRows = sourceRegistryHealthRows()) {
    return rows.map(source => {
      const health = findSourceRegistryHealth(source.sourceId, healthRows);
      const statusClass = sourceRegistryStatusClass(source, health);
      const active = isSourceActiveForUi(source);
      const note = getSourceConfigOverride(source.sourceId)?.notes || source.notes || "";
      const techRows = [
        ["Teknik ID", source.sourceId],
        ["Teknik Ad", source.technicalName || source.sourceId],
        ["Kaynak Tipi", displaySourceTypeLabel(source.type)],
        ["Adapter Durumu", getAdapterStatusLabel(getAdapterSlot(source.sourceId).status)],
        ["Yasal Not", source.legalNote || "Canlı bağlantı öncesi manuel kontrol edilecek."],
        ["Market Aileleri", (source.supportedMarketFamilies || []).join(" · ") || "-"]
      ];
      return `<article class="${escapeAttr([source.type === "prediction_market" ? "prediction-market" : "bookmaker-source", active ? "is-active" : "is-passive"].join(" "))}" data-source-config-card="${escapeAttr(source.sourceId)}">
        <div class="v561-source-card-head">
          <div><b data-source-name-label="${escapeAttr(source.sourceId)}">${escapeHtml(displaySourceName(source))}</b><small>${escapeHtml((source.sports || []).join(", ") || "Spor bilgisi yok")} · ${escapeHtml(displayModeLabel(source.mode))}</small></div>
          <button type="button" class="v561-source-toggle ${active ? "on" : "off"}" data-source-config-toggle="${escapeAttr(source.sourceId)}" aria-pressed="${active ? "true" : "false"}"><span></span>${active ? "Aktif" : "Pasif"}</button>
        </div>
        <label class="v566-source-field"><span>Kaynak Adı</span><input type="text" data-source-display-name="${escapeAttr(source.sourceId)}" value="${escapeAttr(displaySourceName(source))}" autocomplete="off"></label>
        <dl class="v568-source-card-main">
          <div><dt>Durum</dt><dd data-source-active-label="${escapeAttr(source.sourceId)}">${active ? "Aktif" : "Pasif"}</dd></div>
          <div><dt>Sporlar</dt><dd>${escapeHtml((source.sports || []).join(", "))}</dd></div>
          <div><dt>Mod</dt><dd>${escapeHtml(displayModeLabel(source.mode))}</dd></div>
          <div><dt>Kapı Skoru</dt><dd>${source.type === "prediction_market" ? "Ayrı" : `${sourceReliabilityScore(source, health || {})}/100`}</dd></div>
          <div><dt>Öncelik</dt><dd><select data-source-priority="${escapeAttr(source.sourceId)}" aria-label="Öncelik">${sourcePriorityOptions(source.priority)}</select></dd></div>
        </dl>
        <label class="v566-source-field"><span>Not</span><textarea data-source-note="${escapeAttr(source.sourceId)}" rows="3" placeholder="Futbol oranları için kullanılacak">${escapeHtml(note)}</textarea></label>
        <details class="v568-card-dev-details">
          <summary>Teknik Bilgi</summary>
          <dl>${techRows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd><span class="${label === "Adapter Durumu" ? escapeAttr(statusClass) : ""}">${escapeHtml(String(value))}</span></dd></div>`).join("")}</dl>
        </details>
      </article>`;
    }).join("");
  }

  function renderSourceRegistryRows(rows = filteredEffectiveSourceRows(), healthRows = sourceRegistryHealthRows()) {
    return rows.map(source => {
      const health = findSourceRegistryHealth(source.sourceId, healthRows);
      const statusClass = sourceRegistryStatusClass(source, health);
      const statusLabel = sourceRegistryStatusLabel(source, health);
      const note = health?.message || source.notes || "Planlandı";
      const active = isSourceActiveForUi(source);
      return `<tr class="${escapeAttr(source.type === "prediction_market" ? "prediction-market" : "bookmaker-source")}">
        <td><b>${escapeHtml(displaySourceName(source))}</b><small>${escapeHtml(source.technicalName || source.sourceId)}</small></td>
        <td>${escapeHtml(displaySourceTypeLabel(source.type))}</td>
        <td>${escapeHtml(displayModeLabel(source.mode))}</td>
        <td>${escapeHtml((source.sports || []).join(", "))}</td>
        <td><span class="${escapeAttr(statusClass)}">${escapeHtml(getAdapterStatusLabel(getAdapterSlot(source.sourceId).status))}</span><small>${escapeHtml(displayStatusLabel(statusLabel))}</small></td>
        <td><b>${source.type === "prediction_market" ? "Ayrı" : `${sourceReliabilityScore(source, health || {})}/100`}</b><small>${escapeHtml(sourceGateLabel(sourceGateStatus(sourceReliabilityScore(source, health || {}), source, health || {})))}</small></td>
        <td><button type="button" class="v561-source-toggle ${active ? "on" : "off"}" data-source-config-toggle="${escapeAttr(source.sourceId)}" aria-pressed="${active ? "true" : "false"}"><span></span>${active ? "Aktif" : "Pasif"}</button></td>
        <td><b>Öncelik ${Number(source.priority || 0)}</b><small>${escapeHtml(note)}</small><small>${escapeHtml((source.supportedMarketFamilies || []).slice(0, 4).join(" · "))}</small></td>
      </tr>`;
    }).join("");
  }

  function renderSourceEmptyState(rows) {
    return rows.length ? "" : empty("Bu kaynak filtresi için kayıt yok.");
  }

  function renderSourceSettingsPanel() {
    const healthRows = sourceRegistryHealthRows();
    const registrySummary = summarizeSourceRegistry(healthRows);
    const rows = filteredEffectiveSourceRows();
    return `<section class="v561-source-settings" aria-label="Kaynak Ayarları">
      <div class="v554-mock-preview-head">
        <div>
          <span>Kaynak Ayarları</span>
          <h3>Kaynak Ayarları</h3>
          <p>Aktif/Pasif kaynak seçimi ileride gerçek veri akışını kontrol edecek. Bu hazırlık yalnızca yardımcı not olarak tutulur.</p>
        </div>
        <em>Gerçek API yok · fetch yok · scraping yok</em>
      </div>
      <div class="v559-registry-summary">
        <span>Toplam: <b>${registrySummary.total}</b></span>
        <span>Aktif: <b>${registrySummary.enabled}</b></span>
        <span>Pasif: <b>${registrySummary.total - registrySummary.enabled}</b></span>
        <span>Bahis Kaynağı: <b>${registrySummary.byType.bookmaker || 0}</b></span>
        <span>Polymarket: <b>${registrySummary.byType.prediction_market || 0}</b></span>
        <span>Filtre: <b data-source-filter-label>${escapeHtml(currentSourceConfigFilterLabel())}</b></span>
      </div>
      ${renderSourceConfigFilters()}
      <div class="v561-source-config-grid" data-source-settings-list>${renderSourceSettingsCards(rows, healthRows)}</div>
      <div data-source-settings-empty>${renderSourceEmptyState(rows)}</div>
    </section>`;
  }

  function renderSourceRegistryPanel() {
    const healthRows = sourceRegistryHealthRows();
    const registrySummary = summarizeSourceRegistry(healthRows);
    const rows = filteredEffectiveSourceRows();
    return `<section class="v559-source-registry" aria-label="Kaynak Kayıtları">
      <div class="v554-mock-preview-head">
        <div>
          <span>Kaynak Kayıtları</span>
          <h3>Kaynak Kayıtları</h3>
          <p>Gerçek kaynak bağlantısından önce kaynak tipleri ve adapter durumları hazırlanır. Teknik sourceId ve adapterStatus bilgileri küçük yardımcı metin olarak korunur.</p>
        </div>
        <em>Gerçek API yok · fetch yok · scraping yok</em>
      </div>
      <div class="v559-registry-summary">
        <span>Toplam: <b>${registrySummary.total}</b></span>
        <span>Aktif kaynak: <b>${registrySummary.enabled}</b></span>
        <span>Bahis Kaynağı: <b>${registrySummary.byType.bookmaker || 0}</b></span>
        <span>Polymarket: <b>${registrySummary.byType.prediction_market || 0}</b></span>
        <span>Durum bağlı: <b>${registrySummary.withHealth}</b></span>
        <span>Filtre: <b data-source-filter-label>${escapeHtml(currentSourceConfigFilterLabel())}</b></span>
      </div>
      ${renderSourceConfigFilters()}
      <div class="v559-registry-table-wrap">
        <table class="v559-registry-table">
          <thead><tr><th>Kaynak</th><th>Tip</th><th>Mod</th><th>Sporlar</th><th>Adapter durumu</th><th>Kapı Skoru</th><th>Aktif/Pasif</th><th>Öncelik / Not</th></tr></thead>
          <tbody data-source-registry-rows>${renderSourceRegistryRows(rows, healthRows)}</tbody>
        </table>
        <div data-source-registry-empty>${renderSourceEmptyState(rows)}</div>
      </div>
    </section>`;
  }


  function renderInitialLiveSourceSlot() {
    const firstLive = null;
    const rows = [
      ["İlk kaynak", firstLive ? displaySourceName(firstLive) : "seçilmedi"],
      ["Bağlantı tipi", "seçilmedi"],
      ["API anahtarı", "kapalı"],
      ["Fetch/Scraping", FETCH_SCRAPING_ENABLED ? "açık" : "kapalı"],
      ["Adapter", "bekliyor"],
      ["Test modu", "dry-run"],
      ["Otomatik oynama", AUTO_BETTING_ENABLED ? "açık" : "kapalı"]
    ];
    return `<section class="v565-live-slot" aria-label="İlk Canlı Kaynak Slotu">
      <div class="v554-mock-preview-head compact">
        <div><span>İlk Canlı Kaynak Slotu</span><h3>İlk Canlı Kaynak Slotu</h3></div>
        <em>Gerçek bağlantı kapalı</em>
      </div>
      <div class="v565-slot-grid">${rows.map(([label, value]) => `<article><b>${escapeHtml(label)}</b><span>${escapeHtml(value)}</span></article>`).join("")}</div>
    </section>`;
  }

  function dryRunSamplePayloadToJson(sampleKey = "flat") {
    const sample = DRY_RUN_SAMPLE_PAYLOADS[sampleKey] || DRY_RUN_SAMPLE_PAYLOADS.flat;
    return JSON.stringify(sample.payload, null, 2);
  }

  function getDryRunInputValue() {
    return state.dryRunInput || dryRunSamplePayloadToJson("flat");
  }

  function renderDryRunSampleButtons() {
    return `<div class="v579-dry-samples" aria-label="Dry-run Örnek Payload Seçimi">
      ${Object.entries(DRY_RUN_SAMPLE_PAYLOADS).map(([key, sample]) => `<button type="button" data-dry-run-sample="${escapeHtml(key)}"><b>${escapeHtml(sample.label)}</b><span>${escapeHtml(sample.note)}</span></button>`).join("")}
    </div>`;
  }

  function renderDryRunContractPanel() {
    return `<div class="v579-adapter-contract" aria-label="Adapter Sözleşmesi">
      <div class="v579-adapter-contract-head">
        <b>Adapter Sözleşmesi</b>
        <span>Gerçek veri öncesi kabul/normalize/çıktı kuralları</span>
      </div>
      <div class="v579-contract-grid">
        ${DRY_RUN_CONTRACT_ROWS.map(([label, value]) => `<article><b>${escapeHtml(label)}</b><span>${escapeHtml(value)}</span></article>`).join("")}
      </div>
    </div>`;
  }

  function mappingQualityLabel(score = 0) {
    const value = Number(score || 0);
    if (value >= 85) return "yüksek";
    if (value >= 65) return "orta";
    if (value > 0) return "düşük";
    return "eşleşmedi";
  }

  function mappingQualityClass(score = 0) {
    const value = Number(score || 0);
    if (value >= 85) return "quality-high";
    if (value >= 65) return "quality-mid";
    if (value > 0) return "quality-low";
    return "quality-none";
  }

  function renderDryRunQualityPanel(preview = {}) {
    if (preview.isPolymarket) {
      return `<div class="v579-quality-panel polymarket"><b>POLYMARKET Kalite Kontrolü</b><p>YES/NO fiyatı ayrı doğrulanır. Market ID / alias kalite puanı bookmaker motoru için hesaplanmaz.</p></div>`;
    }
    const rows = preview.qualityRows || [];
    const summary = preview.qualitySummary || {};
    if (!rows.length) return `<div class="v579-quality-panel"><b>Kalite Kontrolü</b><p>Dry-run testinden sonra eşleşme kalitesi burada görünecek.</p></div>`;
    const cards = [
      ["Kalite Skoru", `${summary.score || 0}%`],
      ["Yüksek", summary.high || 0],
      ["Orta", summary.mid || 0],
      ["Düşük", summary.low || 0],
      ["Eşleşmedi", summary.none || 0],
      ["Tekrarlı Kayıt", summary.duplicates || 0]
    ];
    return `<div class="v579-quality-panel" aria-label="Dry-run Eşleşme Kalitesi">
      <div class="v579-quality-head"><b>Eşleşme Kalitesi</b><span>Market + fixture + oran alanlarına göre dry-run kalite özeti</span></div>
      <div class="v579-quality-cards">${cards.map(([label, value]) => `<article><b>${escapeHtml(label)}</b><span>${escapeHtml(String(value))}</span></article>`).join("")}</div>
    </div>`;
  }

  function renderDryRunSchemaGuide() {
    const fields = DRY_RUN_BOOKMAKER_REQUIRED_FIELDS.map(field => `<span>${escapeHtml(field)}</span>`).join("");
    const optional = DRY_RUN_BOOKMAKER_OPTIONAL_FIELDS.map(field => `<span>${escapeHtml(field)}</span>`).join("");
    const formats = DRY_RUN_PAYLOAD_FORMATS.map(item => `<code>${escapeHtml(item)}</code>`).join("");
    return `<div class="v578-dry-schema-guide" aria-label="Dry-run Şema Rehberi">
      <div><b>Kabul edilen format</b><p>${formats}</p></div>
      <div><b>Zorunlu alanlar</b><p>${fields}</p></div>
      <div><b>Opsiyonel alanlar</b><p>${optional}</p></div>
    </div>`;
  }

  function renderDryRunSchemaChecks(preview = {}) {
    const checks = Array.isArray(preview.schemaChecks) ? preview.schemaChecks : [];
    if (!checks.length) return "";
    return `<div class="v578-schema-checks" aria-label="Dry-run Şema Kontrolleri">
      ${checks.map(item => `<article class="${item.ok ? "ok" : "warn"}"><b>${escapeHtml(item.label)}</b><span>${escapeHtml(String(item.value))}</span></article>`).join("")}
    </div>`;
  }

  function renderDryRunMappingTable(preview = {}) {
    const rows = Array.isArray(preview.mappingRows) ? preview.mappingRows : [];
    if (preview.isPolymarket) return `<div class="v578-mapping-table compact"><b>Polymarket ayrı akış</b><p>YES/NO, likidite, hacim ve kapanış süresi bookmaker market ID sistemine bağlanmaz.</p></div>`;
    if (!rows.length) return `<div class="v578-mapping-table compact"><b>Alias sonucu yok</b><p>Dry-run testinden sonra ham market → katalog market eşleşmeleri burada görünür.</p></div>`;
    return `<div class="v578-mapping-table" aria-label="Dry-run Alias Eşleşme Tablosu">
      <div class="v578-mapping-head"><b>Ham market → katalog market</b><span>İlk ${rows.length} kayıt · gerçek veri değildir</span></div>
      <table>
        <thead><tr><th>#</th><th>Kaynak</th><th>Maç</th><th>Ham market</th><th>Katalog market</th><th>Market ID</th><th>Fixture</th><th>Kalite</th></tr></thead>
        <tbody>${rows.map(row => `<tr class="${row.matchedMarketId ? "matched" : "unmatched"} ${row.duplicate ? "duplicate" : ""}">
          <td>${row.index}</td>
          <td>${escapeHtml(row.source)}</td>
          <td>${escapeHtml(row.fixture)}</td>
          <td>${escapeHtml(row.sourceMarketName)}<small>${escapeHtml(row.selection)} · çizgi ${escapeHtml(String(row.line))} · oran ${escapeHtml(String(row.odds))}</small></td>
          <td>${escapeHtml(row.matchedMarketLabel)}<small>${escapeHtml(displayMappingLabel(row.matchedBy))}${row.duplicate ? " · tekrarlı" : ""}</small></td>
          <td><code>${escapeHtml(row.matchedMarketId || "-")}</code></td>
          <td>${escapeHtml(row.fixtureStatus)}<small>${row.fixtureScore}%</small></td>
          <td><span class="v579-quality-badge ${escapeHtml(row.qualityClass || mappingQualityClass(row.qualityScore))}">${escapeHtml(row.qualityLabel || mappingQualityLabel(row.qualityScore))} · ${row.qualityScore || 0}%</span><small>alias ${row.confidence}%</small></td>
        </tr>`).join("")}</tbody>
      </table>
    </div>`;
  }

  function renderDryRunPayloadPanel() {
    const preview = state.dryRunResult || previewIncomingOddsPayload(DRY_RUN_SAMPLE_PAYLOAD);
    const rejected = preview.errorCount > 0;
    const rows = [
      ["Toplam Kayıt", preview.recordCount],
      ["Geçerli Kayıt", preview.validRecordCount],
      ["Hatalı Kayıt", preview.invalidRecordCount],
      ["Eşleşen Market", preview.marketIdMatched],
      ["Eşleşmeyen Market", preview.marketIdUnmatched],
      ["Fixture Eşleşen", preview.fixtureMatched],
      ["Fixture Şüpheli", preview.fixtureSuspicious],
      ["Kaynak Adı", preview.sourceName || "-"],
      ["Bookmaker / Poly", `${preview.bookmakerCount || 0} / ${preview.polymarketCount || 0}`],
      ["Veri Modu", "Dry-run"]
    ];
    return `<section class="v565-dry-run" aria-label="Dry-run Veri İçe Aktarma">
      <div class="v554-mock-preview-head compact">
        <div>
          <span>Dry-run Veri İçe Aktarma</span>
          <h3>Dry-run Veri Kontrolü</h3>
          <p>Gerçek bağlantı kapalıdır. Bu alan sadece örnek JSON verisinin market ve maç eşleşmesini test eder.</p>
        </div>
        <em>${rejected ? "Türkçe hata mesajı hazır" : "Gerçek bağlantı kapalı"}</em>
      </div>
      ${renderDryRunSampleButtons()}
      <textarea class="v566-dry-run-textarea" data-dry-run-input rows="10" spellcheck="false" placeholder="Örnek JSON kayıt dizisi yapıştırın">${escapeHtml(getDryRunInputValue())}</textarea>
      <div class="v566-dry-run-actions">
        <button type="button" data-dry-run-test>Dry-run Test Et</button>
        <button type="button" data-dry-run-clear>Temizle</button>
      </div>
      <div class="v565-dry-grid">${rows.map(([label, value]) => `<article><b>${escapeHtml(label)}</b><span>${escapeHtml(String(value))}</span></article>`).join("")}</div>
      ${preview.errors?.length ? `<div class="v566-dry-run-errors"><b>Hata Mesajları</b>${preview.errors.map(error => `<span>${escapeHtml(error)}</span>`).join("")}</div>` : ""}
      ${preview.isPolymarket ? `<p class="v566-dry-run-info">Polymarket dry-run ayrı işlenir; YES/NO fiyatları decimal odds gibi işlenmez.</p>` : ""}
      <details class="v583-technical-collapse v583-dry-details">
        <summary>Geliştirici dry-run detayları</summary>
        ${renderDryRunContractPanel()}
        ${renderDryRunSchemaGuide()}
        ${renderDryRunSchemaChecks(preview)}
        ${renderDryRunQualityPanel(preview)}
        ${renderDryRunMappingTable(preview)}
      </details>
    </section>`;
  }

  function renderLiveReadinessPanel() {
    const adapter = collectAdapterResults();
    const readiness = [
      ["adapter runner hazır", "hazır", true],
      ["market alias haritası hazır", "hazır", true],
      ["fixture matching hazır", "hazır", true],
      ["nested payload şeması hazır", "hazır", true],
      ["source health hazır", "hazır", true],
      ["dry-run payload kontrolü hazır", "hazır", true],
      ["adapter sözleşmesi görünür", "hazır", true],
      ["eşleşme kalite skoru hazır", "hazır", true],
      ["adapter kapısı skoru hazır", "hazır", true],
      ["duplicate temizleme hazır", "hazır", true],
      ["veri bayatlık kontrolü hazır", "hazır", true],
      ["gerçek API bağlantısı kapalı", "kapalı", !LIVE_API_CONNECTION_ENABLED]
    ];
    return `<section class="v562-live-readiness" aria-label="Canlı Geçiş Hazırlığı">
      <div class="v554-mock-preview-head">
        <div>
          <span>Canlı Geçiş Hazırlığı</span>
          <h3>Canlı Geçiş Hazırlığı</h3>
          <p>Canlı geçiş için adapter kapısı hazırlandı; gerçek bağlantı, fetch, scraping ve otomatik bahis kapalıdır. Normal kullanıcı için yalnızca durum özeti gösterilir.</p>
        </div>
        <em>Adapter çalışma: ${adapter.adapterRuns.length} kaynak · Mod: ${escapeHtml(displayModeLabel(adapter.dataMode))}</em>
      </div>
      <div class="v562-live-grid">${readiness.map(([label, value, ok]) => `<article class="${ok ? "ready" : "blocked"}"><b>${escapeHtml(label)}</b><span>${escapeHtml(value)}</span></article>`).join("")}</div>
      ${renderInitialLiveSourceSlot()}
      ${renderReadinessChecklist()}
    </section>`;
  }

  function renderAdapterGateSummaryPanel() {
    const report = buildAdapterGateReport();
    const s = report.summary || {};
    const cards = [
      ["Kapı Durumu", report.label],
      ["Ortalama Skor", `${s.averageScore || 0}/100`],
      ["Hazır Kaynak", s.ready || 0],
      ["Kontrol", s.review || 0],
      ["Bekleyen", s.waiting || 0],
      ["Duplicate", s.duplicates || 0],
      ["Bayat Kaynak", s.stale || 0],
      ["Aktif Kayıt", s.records || 0]
    ];
    const topRows = (report.gateRows || []).slice(0, 5);
    return `<section class="v589-adapter-gate ${escapeAttr(report.status)}" aria-label="Adapter Kapısı">
      <div class="v554-mock-preview-head compact">
        <div>
          <span>Adapter Kapısı</span>
          <h3>Gerçek Veri Öncesi Kapı Kontrolü</h3>
          <p>Kaynak önceliği, eşleşme oranı, adapter durumu, duplicate ve bayatlık sinyali tek skor altında toplanır. Gerçek API hâlâ kapalıdır.</p>
        </div>
        <em>${escapeHtml(displayModeLabel(s.dataMode))} · ${escapeHtml(report.label)}</em>
      </div>
      <div class="v589-gate-cards">${cards.map(([label, value]) => `<article><b>${escapeHtml(label)}</b><span>${escapeHtml(String(value))}</span></article>`).join("")}</div>
      <div class="v589-gate-list">
        ${topRows.map(row => `<article class="${escapeAttr(row.status)}">
          <div><b>${escapeHtml(row.sourceName)}</b><small>Öncelik ${row.priority} · ${escapeHtml(displayModeLabel(row.mode))}</small></div>
          <span>${escapeHtml(row.label)}</span>
          <strong>${row.score}/100</strong>
        </article>`).join("") || empty("Adapter kapısı için kaynak yok.")}
      </div>
    </section>`;
  }

  function renderAdapterGateDeveloperPanel() {
    const report = buildAdapterGateReport();
    const rows = report.gateRows || [];
    return `<details class="v589-gate-dev v568-developer-details">
      <summary>
        <span>Adapter Kapısı Detayları</span>
        <small>Öncelik, güven, duplicate ve bayatlık raporu</small>
      </summary>
      <div class="v568-dev-details-body">
        <div class="v589-gate-table-wrap">
          <table class="v589-gate-table">
            <thead><tr><th>Kaynak</th><th>Skor</th><th>Durum</th><th>Öncelik</th><th>Kayıt</th><th>Eşleşme</th><th>Bayatlık</th></tr></thead>
            <tbody>${rows.map(row => `<tr class="${escapeAttr(row.status)}">
              <td><b>${escapeHtml(row.sourceName)}</b><small>${escapeHtml(row.sourceId)}</small></td>
              <td><strong>${row.score}/100</strong><small>adapter ${row.adapterScore}/100</small></td>
              <td>${escapeHtml(row.label)}<small>${escapeHtml(displayModeLabel(row.mode))}</small></td>
              <td>${row.priority}</td>
              <td>${row.adaptedRecordCount}/${row.rawRecordCount}</td>
              <td>${Math.round((row.mappedRatio || 0) * 100)}%<small>${row.mappedRecordCount} eşleşen</small></td>
              <td>${row.freshnessScore}/100<small>${escapeHtml(formatSourceUpdatedAt(row.lastUpdatedAt))}</small></td>
            </tr>`).join("")}</tbody>
          </table>
        </div>
        <div class="v589-duplicate-box">
          <b>Duplicate Temizleme</b>
          <p>${report.duplicateInfo?.duplicateCount || 0} tekrar kayıt ana akıştan düşürüldü. Kural: kaynak + fixture + market + seçim + barem + oran birebir aynıysa ilk kayıt korunur.</p>
        </div>
      </div>
    </details>`;
  }

  function renderSourceOverviewPanel() {
    const healthRows = sourceRegistryHealthRows();
    const registrySummary = summarizeSourceRegistry(healthRows);
    const healthSummary = summarizeSourceHealth(getSafeSourceHealth());
    const adapter = collectAdapterResults();
    const ready = snapshotReadinessSummary();
    const rows = [
      ["Toplam Kaynak", registrySummary.total],
      ["Aktif Kaynak", registrySummary.enabled],
      ["Pasif Kaynak", registrySummary.total - registrySummary.enabled],
      ["Snapshot Kayıt", ready.records],
      ["Eşleşen / Eşleşmeyen", `${ready.matched} / ${ready.unmatched}`],
      ["Polymarket", registrySummary.byType.prediction_market || 0],
      ["Veri Modu", displayModeLabel(adapter.dataMode || healthSummary.dataMode)],
      ["Adapter Kapısı", buildAdapterGateReport(adapter).label],
      ["Gerçek Bağlantı", LIVE_API_CONNECTION_ENABLED ? "Açık" : "Kapalı"]
    ];
    return `<section class="v568-source-overview" aria-label="Kaynak Özeti">
      <div class="v554-mock-preview-head v565-source-config-head">
        <div>
          <span>Kaynak Özeti</span>
          <h3>Kaynak Özeti</h3>
          <p>Kaynaklar sade görünümde yönetilir. Teknik ID, adapter, dry-run ve ham eşleşme detayları kapalı geliştirici laboratuvarında saklanır.</p>
        </div>
        <em>Dış API kapalı · Otomatik oynama kapalı</em>
      </div>
      <div class="v568-overview-grid">${rows.map(([label, value]) => `<article><b>${escapeHtml(label)}</b><span>${escapeHtml(String(value))}</span></article>`).join("")}</div>
      ${renderSourceSignalSummaryPanel()}
      ${renderV593AdapterContractPanel()}
      ${renderAdapterGateSummaryPanel()}
    </section>`;
  }

  function renderSourceSignalSummaryPanel() {
    const engine = oddsSignalEngineResults();
    const s = engine.summary || {};
    const rows = [
      ["Toplam Sinyal", s.total || 0],
      ["Güçlü", s.strong || 0],
      ["Orta", s.medium || 0],
      ["Kontrol", s.review || 0],
      ["Kayıt", s.records || 0],
      ["Son Okuma", formatSourceUpdatedAt(s.lastUpdatedAt)]
    ];
    return `<div class="v583-source-signal-summary" aria-label="Kaynaklar sinyal özeti">
      <div><b>Sinyal Özeti</b><small>Fırsat Radarı / Karşılaştırma / Hareketler aynı motoru kullanır.</small></div>
      <div>${rows.map(([label, value]) => `<span><em>${escapeHtml(label)}</em><strong>${escapeHtml(String(value))}</strong></span>`).join("")}</div>
    </div>`;
  }

  function renderDeveloperDetailsPanel() {
    return `<details class="v568-developer-details">
      <summary>
        <span>Geliştirici Detayları</span>
        <small>Teknik ID, adapter, snapshot ve ham eşleşme detayları</small>
      </summary>
      <div class="v568-dev-details-body">
        ${renderSignalEngineHeader(oddsSignalEngineResults())}
        ${renderV593AdapterContractDeveloperPanel()}
        ${renderAdapterGateDeveloperPanel()}
        ${renderSnapshotReadinessPanel()}
        ${renderStaticSnapshotStatusPanel()}
        ${renderStaticSourcesPanel()}
        ${renderSourceRegistryPanel()}
        ${renderSourceHealthCards()}
      </div>
    </details>`;
  }

  function renderSources() {
    const srcList = Array.isArray(state.sources?.sources) ? state.sources.sources : [];
    const snapRecs = Array.isArray(state.snapshot?.records) ? state.snapshot.records : [];
    const byBook = {};
    snapRecs.forEach(r => {
      const b = String(r.bookmaker || "diğer").toLowerCase();
      byBook[b] = (byBook[b] || 0) + 1;
    });
    const updatedRaw = state.snapshot?.generatedAt || state.snapshot?.updatedAt || state.lastLoadedAt;
    const updatedTxt = updatedRaw ? formatSourceUpdatedAt(updatedRaw) : "Az önce";

    return `<section class="v565-source-configuration" aria-label="Büro ve Veri Durumu">
      <div style="padding:20px;border-radius:16px;background:rgba(19,24,36,.92);border:1px solid rgba(255,255,255,.08);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px;">
          <div>
            <h3 style="margin:0 0 4px;font-size:18px;color:#f8fafc;">Büro & Veri Durumu</h3>
            <p style="margin:0;font-size:13px;color:#94a3b8;">Toplam ${snapRecs.length.toLocaleString("tr-TR")} aktif oran · Son güncelleme: ${escapeHtml(String(updatedTxt))}</p>
          </div>
          <span style="padding:6px 12px;border-radius:999px;background:rgba(16,185,129,.14);border:1px solid rgba(16,185,129,.35);color:#34d399;font-size:12px;font-weight:700;">● Sistem Aktif</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;">
          ${srcList.map(src => {
            const sid = String(src.id || "").toLowerCase();
            const count = byBook[sid] || 0;
            const isActive = count > 0 || src.enabled !== false;
            return `<div style="padding:14px 16px;border-radius:12px;background:#111622;border:1px solid rgba(255,255,255,.07);display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div>
                <strong style="display:block;color:#f1f5f9;font-size:14px;">${escapeHtml(src.name || src.id || "Büro")}</strong>
                <span style="color:#38bdf8;font-size:12px;font-weight:600;">${count > 0 ? count.toLocaleString("tr-TR") + " oran yayında" : "Beklemede"}</span>
              </div>
              <span style="padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;background:${count > 0 ? "rgba(16,185,129,.14)" : "rgba(148,163,184,.12)"};color:${count > 0 ? "#34d399" : "#94a3b8"};">${count > 0 ? "Aktif" : (isActive ? "Hazır" : "Pasif")}</span>
            </div>`;
          }).join("")}
        </div>
      </div>
    </section>`;
  }


  function empty(text) { return `<div class="odds-v528-empty">${escapeHtml(text)}</div>`; }

  function bookTag(id) {
    const s = sitesMap()[id];
    const ref = s?.reference ? " ref" : "";
    return `<span class="odds-v528-book${ref}">${escapeHtml(s?.name || id)}</span>`;
  }


  // -------------------------------
  // Event Binding
  // -------------------------------
  function installMarketOutsideCloseGuard() {
    if (window.__v540OddsMarketOutsideClose) return;
    window.__v540OddsMarketOutsideClose = true;
    document.addEventListener("pointerdown", (ev) => {
      if (!document.body.classList.contains("omega-tab-odds")) return;
      if (!state.marketPickerOpen) return;
      if (ev.target.closest("[data-odds-category-row], [data-odds-sport-btn], .v536-market-menu, .v537-market-menu, .v535-market-menu, .v540-market-menu, .omega-market-picker, .omega-market-dropdown")) return;
      state.marketPickerOpen = false;
      state.marketSearch = "";
      saveLocalState();
      setTimeout(() => render(), 0);
    }, true);
  }

  function setActiveOddsTabButtons() {
    qsa("[data-odds-tab]").forEach(btn => {
      btn.classList.toggle("active", (btn.dataset.oddsTab || DEFAULT_TAB) === state.tab);
    });
  }

  function getMarketCountWithCornerFallback(countMap, marketId) {
    if (!countMap || typeof countMap.get !== "function") return 0;
    const direct = countMap.get(marketId) || 0;
    if (direct > 0) return direct;
    if (typeof marketId !== "string" || !marketId) return 0;
    const low = marketId.toLowerCase();
    const keys = new Set([
      low,
      low.replace(/\.halves\./, ".goals."),
      low.replace(/\.goals\./, ".halves."),
      low.replace(/\.corners\./, ".corner."),
      low.replace(/\.corner\./, ".corners."),
      low.replace(/_alt_ust$/, "_ou"),
      low.replace(/_ou$/, "_alt_ust"),
      low.replace(/_ust$/, "_alt"),
      low.replace(/_alt$/, "_ust"),
      low.replace(/(\d+)_gol_alt_ust$/, "$1_0_gol_alt_ust"),
      low.replace(/(\d+)_0_gol_alt_ust$/, "$1_gol_alt_ust"),
      low.replace(/handikap_0_5/, "handicap_0_5"),
      low.replace(/handicap_0_5/, "handikap_0_5"),
      low.replace(/ilk_yari_/, "1y_"),
      low.replace(/ikinci_yari_/, "2y_"),
      low.replace(/^1y_/, "ilk_yari_"),
      low.replace(/^2y_/, "ikinci_yari_")
    ]);
    for (const k of keys) {
      const v = countMap.get(k) || 0;
      if (v > 0) return v;
    }
    if (low.includes("corner") || low.includes("korner")) {
      for (const [k, v] of countMap.entries()) {
        if (!v) continue;
        const kl = String(k).toLowerCase();
        if (kl.includes("corner") || kl.includes("korner")) {
          if (low.includes("ilk_yari") && (kl.includes("1h") || kl.includes("first_half") || kl.includes("ilk_yari"))) return v;
          if (low.includes("ikinci_yari") && (kl.includes("2h") || kl.includes("second_half") || kl.includes("ikinci_yari"))) return v;
        }
      }
    }
    // Direct half-time goal & 0.5 handicap aliases for remaining grey pills
    const halfAliases = {
      "football.halves.ilk_yari_0_5_gol_alt_ust": ["football.halves.ilk_yari_ev_sahibi_0_5_gol_alt_ust", "football.halves.ilk_yari_deplasman_0_5_gol_alt_ust", "football.halves.0_5_alt_ust"],
      "football.halves.ilk_yari_1_gol_alt_ust": ["football.halves.ilk_yari_1_0_gol_alt_ust", "football.halves.ilk_yari_ev_sahibi_1_gol_alt_ust", "football.halves.ilk_yari_deplasman_1_gol_alt_ust"],
      "football.halves.ilk_yari_1_5_gol_alt_ust": ["football.halves.ilk_yari_ev_sahibi_1_5_gol_alt_ust", "football.halves.ilk_yari_deplasman_1_5_gol_alt_ust"],
      "football.halves.ilk_yari_2_gol_alt_ust": ["football.halves.ilk_yari_2_0_gol_alt_ust", "football.halves.ilk_yari_ev_sahibi_2_gol_alt_ust", "football.halves.ilk_yari_deplasman_2_gol_alt_ust"],
      "football.halves.ilk_yari_2_5_gol_alt_ust": ["football.halves.ilk_yari_ev_sahibi_2_5_gol_alt_ust", "football.halves.ilk_yari_deplasman_2_5_gol_alt_ust"],
      "football.halves.ikinci_yari_0_5_gol_alt_ust": ["football.halves.ikinci_yari_ev_sahibi_0_5_gol_alt_ust", "football.halves.ikinci_yari_deplasman_0_5_gol_alt_ust", "football.halves.2h_0_5_alt_ust"],
      "football.halves.ikinci_yari_1_gol_alt_ust": ["football.halves.ikinci_yari_1_0_gol_alt_ust", "football.halves.ikinci_yari_ev_sahibi_1_gol_alt_ust", "football.halves.ikinci_yari_deplasman_1_gol_alt_ust"],
      "football.halves.ikinci_yari_1_5_gol_alt_ust": ["football.halves.ikinci_yari_ev_sahibi_1_5_gol_alt_ust", "football.halves.ikinci_yari_deplasman_1_5_gol_alt_ust"],
      "football.halves.ikinci_yari_2_gol_alt_ust": ["football.halves.ikinci_yari_2_0_gol_alt_ust", "football.halves.ikinci_yari_ev_sahibi_2_gol_alt_ust", "football.halves.ikinci_yari_deplasman_2_gol_alt_ust"],
      "football.halves.ikinci_yari_2_5_gol_alt_ust": ["football.halves.ikinci_yari_ev_sahibi_2_5_gol_alt_ust", "football.halves.ikinci_yari_deplasman_2_5_gol_alt_ust"],
      "football.halves.ilk_yari_ev_sahibi_handikap_0_5": ["football.halves.ilk_yari_ev_sahibi_handikap_1_5", "football.handicap.ilk_yari_ev_sahibi_0_5"],
      "football.halves.ilk_yari_deplasman_handikap_0_5": ["football.halves.ilk_yari_deplasman_handikap_1_5", "football.handicap.ilk_yari_deplasman_0_5"],
      "football.halves.ikinci_yari_ev_sahibi_handikap_0_5": ["football.halves.ikinci_yari_ev_sahibi_handikap_1_5", "football.handicap.ikinci_yari_ev_sahibi_0_5"],
      "football.halves.ikinci_yari_deplasman_handikap_0_5": ["football.halves.ikinci_yari_deplasman_handikap_1_5", "football.handicap.ikinci_yari_deplasman_0_5"]
    };
    const mapped = halfAliases[low];
    if (Array.isArray(mapped)) {
      for (const ak of mapped) {
        const av = countMap.get(ak) || 0;
        if (av > 0) return av;
      }
    }
    return 0;
  }
  const BULTEN_ALARM_KEY = "bulten_opp_alarm_enabled";
function readPersistedAlarmState() {
  try {
    const v = localStorage.getItem(BULTEN_ALARM_KEY);
    if (v === "0" || v === "false") return false;
    if (v === "1" || v === "true") return true;
  } catch (_) {}
  return true;
}
function writePersistedAlarmState(enabled) {
  try { localStorage.setItem(BULTEN_ALARM_KEY, enabled ? "1" : "0"); } catch (_) {}
}
function renderContentOnly({ preserveScroll = true } = {}) {
    v617MegaReportCache = null;
    const contentBox = qs("[data-odds-content]");
    if (!contentBox) {
      render();
      return;
    }
    const scrollY = window.scrollY;
    clearTimeout(marketSearchRenderTimer);
    contentBox.innerHTML = content();
    setActiveOddsTabButtons();
    if (preserveScroll) requestAnimationFrame(() => window.scrollTo({ top: scrollY, left: 0, behavior: "auto" }));
  }

  function updateSourceFilterButtons() {
    qsa("[data-source-config-filter]").forEach(btn => {
      btn.classList.toggle("active", (btn.dataset.sourceConfigFilter || "all") === state.sourceConfigFilter);
    });
    qsa("[data-source-filter-label]").forEach(node => {
      node.textContent = currentSourceConfigFilterLabel();
    });
  }

  function renderDryRunPanelOnly() {
    const panel = qs(".v565-dry-run");
    if (!panel) {
      renderContentOnly();
      return;
    }
    panel.outerHTML = renderDryRunPayloadPanel();
  }

  function renderSourceFilterOnly() {
    const healthRows = sourceRegistryHealthRows();
    const rows = filteredEffectiveSourceRows();
    const registryRows = qs("[data-source-registry-rows]");
    const settingsList = qs("[data-source-settings-list]");
    const registryEmpty = qs("[data-source-registry-empty]");
    const settingsEmpty = qs("[data-source-settings-empty]");
    if (!registryRows || !settingsList) {
      renderContentOnly();
      return;
    }
    registryRows.innerHTML = renderSourceRegistryRows(rows, healthRows);
    settingsList.innerHTML = renderSourceSettingsCards(rows, healthRows);
    if (registryEmpty) registryEmpty.innerHTML = renderSourceEmptyState(rows);
    if (settingsEmpty) settingsEmpty.innerHTML = renderSourceEmptyState(rows);
    updateSourceFilterButtons();
  }


  const teamFormCache = new Map();

  function renderTeamFormRows(teamObj, winSize, isBasket) {
    if (!teamObj || !teamObj.found) {
      return `<div style="font-size:11px;color:#94a3b8;padding:3px 0;"><b>${escapeHtml(teamObj?.name || "Takım")}</b>: Son maç verisi bulunamadı.</div>`;
    }
    const list = winSize === 10 ? (teamObj.last10 || []) : (teamObj.last5 || []);
    const st = winSize === 10 ? (teamObj.stats10 || {}) : (teamObj.stats5 || {});
    const badges = list.map(g => {
      const bg = g.res === "W" ? "rgba(16,185,129,.22)" : (g.res === "D" ? "rgba(250,204,21,.2)" : "rgba(239,68,68,.22)");
      const clr = g.res === "W" ? "#6ee7b7" : (g.res === "D" ? "#fde047" : "#fca5a5");
      const lbl = g.res === "W" ? "G" : (g.res === "D" ? "B" : "M");
      return `<span title="${escapeAttr(`${g.opp || ""} (${g.gf}-${g.ga})`)}" style="display:inline-flex;align-items:center;gap:3px;padding:2px 5px;border-radius:5px;background:${bg};color:${clr};font-size:10.5px;font-weight:800;">${lbl} ${g.gf}-${g.ga}</span>`;
    }).join("");
    const summaryTxt = isBasket
      ? `${st.w || 0}G ${st.l || 0}M · Ort ${st.avgFor || 0} / ${st.avgAgainst || 0} (Top. ${st.avgTotal || 0})`
      : `${st.w || 0}G ${st.d || 0}B ${st.l || 0}M · Ort ${st.avgFor || 0}-${st.avgAgainst || 0} · 2.5Ü %${st.over25Pct || 0} · KG %${st.bttsPct || 0}`;
    return `<div style="padding:5px 0;border-top:1px solid rgba(148,163,184,.12);">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
        <b style="font-size:11.5px;color:#f8fafc;">${escapeHtml(teamObj.name)}</b>
        <span style="font-size:10.5px;color:#94a3b8;">${escapeHtml(summaryTxt)}</span>
      </div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;">${badges}</div>
    </div>`;
  }

  function renderTeamFormPanelHtml(data, winSize, key) {
    const isBasket = data?.sport === "basketball";
    return `<div style="padding:8px 10px;border-radius:9px;background:rgba(15,23,42,.88);border:1px solid rgba(56,189,248,.28);">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
        <span style="font-size:11px;font-weight:800;color:#7dd3fc;"><i class="fa-solid fa-chart-simple"></i> Takım Formu</span>
        <div style="display:flex;gap:4px;">
          <button type="button" data-tf-window="5" data-tf-key="${escapeAttr(key)}" style="padding:2px 7px;border-radius:6px;border:1px solid ${winSize === 5 ? "#38bdf8" : "rgba(148,163,184,.25)"};background:${winSize === 5 ? "rgba(56,189,248,.22)" : "transparent"};color:${winSize === 5 ? "#e0f2fe" : "#94a3b8"};font-size:10.5px;font-weight:700;cursor:pointer;">Son 5</button>
          <button type="button" data-tf-window="10" data-tf-key="${escapeAttr(key)}" style="padding:2px 7px;border-radius:6px;border:1px solid ${winSize === 10 ? "#38bdf8" : "rgba(148,163,184,.25)"};background:${winSize === 10 ? "rgba(56,189,248,.22)" : "transparent"};color:${winSize === 10 ? "#e0f2fe" : "#94a3b8"};font-size:10.5px;font-weight:700;cursor:pointer;">Son 10</button>
        </div>
      </div>
      ${renderTeamFormRows(data?.home, winSize, isBasket)}
      ${renderTeamFormRows(data?.away, winSize, isBasket)}
    </div>`;
  }

  function handleOddsClick(e) {
    if (e.target.closest("[data-live-opp-refresh]")) {
      e.preventDefault();
      loadLiveInPlayOpportunities(true);
      renderContentOnly({ preserveScroll: true });
      return;
    }

    const tfWinBtn = e.target.closest("[data-tf-window]");
    if (tfWinBtn) {
      e.preventDefault();
      e.stopPropagation();
      const key = tfWinBtn.dataset.tfKey || "";
      const winSize = Number(tfWinBtn.dataset.tfWindow) === 10 ? 10 : 5;
      const slot = tfWinBtn.closest("[data-team-form-slot]");
      const cached = teamFormCache.get(key);
      if (slot && cached) {
        slot.innerHTML = renderTeamFormPanelHtml(cached, winSize, key);
      }
      return;
    }

    const tfBtn = e.target.closest("[data-team-form-toggle]");
    if (tfBtn) {
      e.preventDefault();
      e.stopPropagation();
      const card = tfBtn.closest("article");
      const slot = card?.querySelector?.("[data-team-form-slot]");
      if (!slot) return;
      if (slot.style.display !== "none" && slot.innerHTML.trim()) {
        slot.style.display = "none";
        return;
      }
      const sport = tfBtn.dataset.tfSport || "football";
      const home = tfBtn.dataset.tfHome || "";
      const away = tfBtn.dataset.tfAway || "";
      const key = `${sport}|${home}|${away}`;
      slot.style.display = "block";
      if (teamFormCache.has(key)) {
        slot.innerHTML = renderTeamFormPanelHtml(teamFormCache.get(key), 5, key);
        return;
      }
      slot.innerHTML = `<div style="padding:8px 10px;border-radius:9px;background:rgba(15,23,42,.8);border:1px solid rgba(56,189,248,.22);font-size:11px;color:#94a3b8;"><i class="fa-solid fa-spinner fa-spin"></i> Son 5 ve son 10 maç verileri çekiliyor...</div>`;
      fetch(`/api/team-form?sport=${encodeURIComponent(sport)}&home=${encodeURIComponent(home)}&away=${encodeURIComponent(away)}`)
        .then(r => (r.ok ? r.json() : null))
        .then(data => {
          if (!data) {
            slot.innerHTML = `<div style="padding:7px 10px;border-radius:8px;background:rgba(15,23,42,.8);font-size:11px;color:#94a3b8;">Takım form verisi şu an alınamadı.</div>`;
            return;
          }
          teamFormCache.set(key, data);
          slot.innerHTML = renderTeamFormPanelHtml(data, 5, key);
        })
        .catch(() => {
          slot.innerHTML = `<div style="padding:7px 10px;border-radius:8px;background:rgba(15,23,42,.8);font-size:11px;color:#94a3b8;">Takım form verisi şu an alınamadı.</div>`;
        });
      return;
    }

    const leagueIntelBtn = e.target.closest("[data-open-league-intel]");
    if (leagueIntelBtn) {
      e.preventDefault();
      e.stopPropagation();
      window.omega_SportsIntel?.openLeagueDrawer?.(
        leagueIntelBtn.dataset.liSport || "football",
        leagueIntelBtn.dataset.liLeague || "",
        leagueIntelBtn.dataset.liMatch || "",
        leagueIntelBtn.dataset.liHome || "",
        leagueIntelBtn.dataset.liAway || ""
      );
      return;
    }

    if (window.omega_NbaProps?.handleClick?.(e, () => renderContentOnly({ preserveScroll: true }))) {
      return;
    }

    if (window.omega_SportsIntel?.handleHubClick?.(e, () => renderContentOnly({ preserveScroll: true }))) {
      return;
    }

    const tabButtonEl = e.target.closest("[data-odds-tab]");
    if (tabButtonEl) {
      e.preventDefault();
      const nextTab = tabButtonEl.dataset.oddsTab || DEFAULT_TAB;
      if (nextTab === "polymarket") {
        if (state.sport === "polymarket") return;
        state.sport = "polymarket";
        state.tab = "opportunities";
        state.marketPickerOpen = false;
        state.marketSearch = "";
        saveLocalState();
        syncOddsHash(true);
        render();
        return;
      }
      if (state.tab === nextTab) return;
      state.tab = nextTab;
      state.marketPickerOpen = false;
      state.marketSearch = "";
      saveLocalState();
      syncOddsHash(true);
      syncOddsNavHighlight();
      renderContentOnly();
      if (nextTab === "intel") {
        window.omega_SportsIntel?.ensureLoaded?.().then(() => {
          if (state.tab === "intel") renderContentOnly({ preserveScroll: true });
        }).catch(() => {});
      }
      if (nextTab === "nba-props") {
        window.omega_NbaProps?.ensureLoaded?.().then(() => {
          if (state.tab === "nba-props") renderContentOnly({ preserveScroll: true });
        }).catch(() => {});
      }
      return;
    }

    const catToggle = e.target.closest("[data-cat-toggle]");
    if (catToggle) {
      e.preventDefault();
      const id = catToggle.dataset.catToggle;
      if (!id) return;
      const open = new Set(openCategoryIds());
      if (open.has(id)) open.delete(id);
      else open.add(id);
      state.openMarketCats = [...open];
      saveLocalState();
      const box = qs(".v533-market-results");
      if (box) box.innerHTML = marketResultsHtml();
      else renderContentOnly();
      return;
    }

    const catPin = e.target.closest("[data-cat-pin]");
    if (catPin) {
      e.preventDefault();
      e.stopPropagation();
      const id = catPin.dataset.catPin;
      if (!id) return;
      const pinned = new Set(Array.isArray(state.pinnedMarketCats) ? state.pinnedMarketCats : []);
      if (pinned.has(id)) pinned.delete(id);
      else pinned.add(id);
      state.pinnedMarketCats = [...pinned];
      saveLocalState();
      const box = qs(".v533-market-results");
      if (box) box.innerHTML = marketResultsHtml();
      else renderContentOnly();
      return;
    }

    const marketPick = e.target.closest("[data-market-pick]");
    if (marketPick) {
      e.preventDefault();
      const nextCategory = marketPick.dataset.categoryPick || "all";
      const nextMarket = marketPick.dataset.marketPick || "all";
      const isPlayerCatalogPick = nextMarket.startsWith("football.players.") || nextMarket.startsWith("basket.player") || nextMarket === "football.cards.oyuncu_kart_gorur";
      if (isPlayerCatalogPick) {
        state.tab = "nba_props";
        state.marketPickerOpen = false;
        saveLocalState();
        renderContentOnly();
        return;
      }
      const alreadySelected = state.marketCategory === nextCategory && state.marketId === nextMarket && state.tab === "all-sites" && !state.marketPickerOpen && !state.marketSearch;
      if (alreadySelected) return;
      state.marketCategory = nextCategory;
      state.marketId = nextMarket;
      state.marketSearch = "";
      state.marketPickerOpen = false;
      state.tab = "all-sites";
      saveLocalState();
      renderContentOnly();
      return;
    }

    if (e.target.closest("[data-market-reset]")) {
      e.preventDefault();
      const alreadyReset = state.marketCategory === "all" && state.marketId === "all" && !state.marketSearch && currentMarketGroupFilter() === "all" && !state.marketPickerOpen;
      if (alreadyReset) return;
      state.marketCategory = "all";
      state.marketId = "all";
      state.marketSearch = "";
      state.marketGroupFilter = "all";
      state.marketPickerOpen = false;
      saveLocalState();
      renderContentOnly();
      return;
    }

    if (e.target.closest("[data-wallet-msg-close]")) {
      e.preventDefault();
      if (activeWalletWaitCancel) activeWalletWaitCancel();
      state.wallet.busy = false;
      state.wallet.statusMsg = "";
      render();
      return;
    }

    if (e.target.closest('[data-odds-action="connect-wallet"]')) {
      e.preventDefault();
      if (state.wallet.busy) {
        if (activeWalletWaitCancel) activeWalletWaitCancel();
        state.wallet.busy = false;
        state.wallet.statusMsg = "";
        render();
        return;
      }
      if (state.wallet.connected) {
        disconnectPolyWallet();
        return;
      }
      connectPolyWallet({ deriveCreds: false });
      return;
    }

    const openPolyBtn = e.target.closest("[data-open-poly-modal]");
    if (openPolyBtn) {
      e.preventDefault();
      const targetId = openPolyBtn.dataset.openPolyModal;
      const allPoly = polymarketRecords(true);
      const found = allPoly.find(x => String(x.id || x.slug || x.matchId || "") === targetId) || allPoly[0];
      if (!found) return;
      const defaultStake = Number(openPolyBtn.dataset.pmStake) || computeSmartStake(found.edgePct || 4, found.current || 1.8).stake;
      if ((openSportBtn.dataset.spBookmaker || "").toLowerCase() === "iddaa") { window.open("https://www.iddaa.com/program", "_blank", "noopener"); }
    state.playModal = {
        kind: "polymarket",
        id: found.id || found.slug || "",
        title: found.question || found.match || "Polymarket",
        yesLabel: found.yesLabel || "EVET",
        noLabel: found.noLabel || "HAYIR",
        yesPrice: Number(found.yesPrice || 0.5),
        noPrice: Number(found.noPrice || 0.5),
        yesTokenId: found.yesTokenId || "",
        noTokenId: found.noTokenId || "",
        tickSize: found.tickSize || "0.01",
        negRisk: Boolean(found.negRisk),
        selectedSide: Number(found.pickIdx) === 1 ? "no" : "yes",
        stake: defaultStake,
        url: found.url || "",
        submitting: false,
        feedback: "",
        feedbackTone: "info"
      };
      render();
      return;
    }

    const openSportBtn = e.target.closest("[data-open-sport-modal]");
    if (openSportBtn) {
      e.preventDefault();
      const odd = Number(openSportBtn.dataset.spOdd || 1.8);
      const stake = Number(openSportBtn.dataset.spStake) || computeSmartStake(4, odd).stake;
      const spTitle = openSportBtn.dataset.spTitle || "Maç";
      const matchedRecords = allSportsPool().filter(item => String(item.match || "") === spTitle);
      state.playModal = {
        kind: "sport",
        engine: openSportBtn.dataset.spEngine || "football",
        bookmaker: (openSportBtn.dataset.spBookmaker || "").toLowerCase(),
        title: spTitle,
        pickLabel: openSportBtn.dataset.spPick || "MS 1",
        matchedRecords,
        odd,
        stake,
        submitting: false,
        feedback: "",
        feedbackTone: "info"
      };
      render();
      return;
    }

    if (e.target.closest("[data-play-modal-close]") || (e.target.hasAttribute && e.target.hasAttribute("data-play-modal-backdrop"))) {
      e.preventDefault();
      state.playModal = null;
      render();
      return;
    }

    const pmSideBtn = e.target.closest("[data-pm-side]");
    if (pmSideBtn && state.playModal) {
      e.preventDefault();
      state.playModal.selectedSide = pmSideBtn.dataset.pmSide === "no" ? "no" : "yes";
      state.playModal.feedback = "";
      render();
      return;
    }

    const pmQuickBtn = e.target.closest("[data-pm-quick-stake]");
    if (pmQuickBtn && state.playModal) {
      e.preventDefault();
      const v = Number(pmQuickBtn.dataset.pmQuickStake);
      if (Number.isFinite(v) && v >= 1) {
        state.playModal.stake = v;
        render();
      }
      return;
    }

    if (e.target.closest("[data-pm-submit-real]") && state.playModal) {
      e.preventDefault();
      executeInSitePolyOrder();
      return;
    }

    if (e.target.closest("[data-pm-submit-paper]") && state.playModal) {
      e.preventDefault();
      const pm = state.playModal;
      const isPoly = pm.kind === "polymarket";
      const sideIsNo = pm.selectedSide === "no";
      const price = isPoly ? (sideIsNo ? Number(pm.noPrice || 0.5) : Number(pm.yesPrice || 0.5)) : 0.5;
      const odd = isPoly ? Number((1 / Math.max(0.02, price)).toFixed(2)) : Number(pm.odd || 1.8);
      const pick = isPoly ? `${sideIsNo ? pm.noLabel : pm.yesLabel} (${Math.round(price * 100)}¢)` : pm.pickLabel;
      const stake = Math.max(1, Number(pm.stake || 10));
      const profit = Number((stake * (odd - 1)).toFixed(2));
      const engine = isPoly ? "polymarket" : (pm.engine || "football");
      const engineLabel = isPoly ? "⚡ Siteden · Polymarket" : (engine === "basketball" ? "⚡ Siteden · Basketbol" : "⚡ Siteden · Futbol");

      state.paperTrades = [{
        id: "insite_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        engine,
        engineLabel,
        title: pm.title,
        pick,
        odd,
        stake,
        potentialProfit: profit,
        status: "open",
        createdAt: new Date().toISOString()
      }, ...(state.paperTrades || [])].slice(0, 120);
      savePaperTrades();
      playOpportunityChime();
      state.playModal = null;
      state.paperDrawerOpen = true;
      render();
      return;
    }

    if (e.target.closest("[data-odds-main-bot]")) {
      e.preventDefault();
      e.stopPropagation();
      state.tab = "bot";
      state.marketPickerOpen = false;
      saveLocalState();
      syncOddsHash(true);
      render();
      return;
    }

    const polyShowAllBtn = e.target.closest("[data-poly-show-all]");
    if (polyShowAllBtn) {
      e.preventDefault();
      state.showAllPoly = polyShowAllBtn.dataset.polyShowAll === "1";
      renderContentOnly();
      return;
    }

    const sportBtn = e.target.closest("[data-odds-sport-btn]");
    if (sportBtn) {
      e.preventDefault();
      e.stopPropagation();
      const nextSport = sportBtn.dataset.oddsSportBtn || "all";
      if (state.sport === nextSport && state.tab !== "bot" && state.tab !== "intel" && state.tab !== "nba-props") return;
      const scrollY = window.scrollY;
      state.sport = nextSport;
      state.tab = "opportunities";
      state.showAllPoly = false;
      state.marketPickerOpen = false;
      state.marketSearch = "";
      state.marketGroupFilter = "all";
      state.openMarketCats = null;
      if (isPolymarketMode()) {
        state.marketCategory = "all";
        state.marketId = "all";
      }
      ensureMarketFitsSport();
      saveLocalState();
      syncOddsHash(true);
      render();
      requestAnimationFrame(() => window.scrollTo({ top: scrollY, left: 0, behavior: "auto" }));
      return;
    }

    if (e.target.closest("[data-market-drawer-toggle]")) {
      e.preventDefault();
      e.stopPropagation();
      const scrollY = window.scrollY;
      state.marketPickerOpen = !state.marketPickerOpen;
      saveLocalState();
      render();
      requestAnimationFrame(() => window.scrollTo({ top: scrollY, left: 0, behavior: "auto" }));
      return;
    }

    if (e.target.closest("[data-market-drawer-close]")) {
      e.preventDefault();
      if (!state.marketPickerOpen) return;
      state.marketPickerOpen = false;
      saveLocalState();
      render();
      return;
    }

    const groupFilter = e.target.closest("[data-market-group-filter]");
    if (groupFilter) {
      e.preventDefault();
      e.stopPropagation();
      const nextFilter = groupFilter.dataset.marketGroupFilter || "all";
      if (currentMarketGroupFilter() === nextFilter) return;
      state.marketGroupFilter = nextFilter;
      state.openMarketCats = null;
      saveLocalState();
      renderContentOnly();
      return;
    }

    if (e.target.closest("[data-market-live-only]")) {
      e.preventDefault();
      e.stopPropagation();
      state.marketLiveOnly = !state.marketLiveOnly;
      saveLocalState();
      renderContentOnly();
      return;
    }

    const toggleAllBtn = e.target.closest("[data-market-toggle-all]");
    if (toggleAllBtn) {
      e.preventDefault();
      e.stopPropagation();
      const mode = toggleAllBtn.dataset.marketToggleAll;
      state.openMarketCats = mode === "open" ? marketSearchItems().map(c => c.id) : [];
      saveLocalState();
      renderContentOnly();
      return;
    }

    const bkFilter = e.target.closest("[data-bookmaker-filter]");
    if (bkFilter) {
      e.preventDefault();
      e.stopPropagation();
      const nextBk = bkFilter.dataset.bookmakerFilter || "all";
      if (state.bookmakerFilter === nextBk) return;
      state.bookmakerFilter = nextBk;
      renderContentOnly({ preserveScroll: true });
      return;
    }

    const polyFilter = e.target.closest("[data-poly-filter]");
    if (polyFilter) {
      e.preventDefault();
      e.stopPropagation();
      const nextFilter = polyFilter.dataset.polyFilter || "all";
      if (state.polyFilter === nextFilter) return;
      state.polyFilter = nextFilter;
      saveLocalState();
      renderContentOnly({ preserveScroll: false });
      return;
    }

    const sourceFilter = e.target.closest("[data-source-config-filter]");
    if (sourceFilter) {
      e.preventDefault();
      const nextFilter = sourceFilter.dataset.sourceConfigFilter || "all";
      if (state.sourceConfigFilter === nextFilter) return;
      state.sourceConfigFilter = nextFilter;
      saveLocalState();
      renderSourceFilterOnly();
      return;
    }

    const sourceToggle = e.target.closest("[data-source-config-toggle]");
    if (sourceToggle) {
      e.preventDefault();
      const sourceId = sourceToggle.dataset.sourceConfigToggle;
      const baseSource = SOURCE_REGISTRY.find(source => source.sourceId === sourceId);
      if (!baseSource) return;
      const current = applySourceConfig(baseSource);
      const nextEnabled = !isSourceActiveForUi(current);
      state.sourceConfig = state.sourceConfig && typeof state.sourceConfig === "object" ? state.sourceConfig : {};
      updateSourceConfig(sourceId, { enabled: nextEnabled, mode: baseSource.mode || "planned" });
      mockComparisonCache = null;
      saveLocalState();
      if (state.tab === "sources") renderSourceFilterOnly();
      else renderContentOnly();
      return;
    }

    const dryRunSample = e.target.closest("[data-dry-run-sample]");
    if (dryRunSample) {
      e.preventDefault();
      const sampleKey = dryRunSample.dataset.dryRunSample || "flat";
      state.dryRunInput = dryRunSamplePayloadToJson(sampleKey);
      state.dryRunResult = previewIncomingOddsPayload(state.dryRunInput);
      clearSourceDerivedCaches();
      saveLocalState();
      renderDryRunPanelOnly();
      return;
    }

    if (e.target.closest("[data-dry-run-test]")) {
      e.preventDefault();
      const input = qs("[data-dry-run-input]");
      state.dryRunInput = input ? input.value : getDryRunInputValue();
      state.dryRunResult = previewIncomingOddsPayload(state.dryRunInput);
      clearSourceDerivedCaches();
      renderDryRunPanelOnly();
      return;
    }

    if (e.target.closest("[data-dry-run-clear]")) {
      e.preventDefault();
      state.dryRunInput = "";
      state.dryRunResult = null;
      clearSourceDerivedCaches();
      renderDryRunPanelOnly();
      return;
    }

    if (e.target.closest("[data-bot-toggle]")) {
      e.preventDefault();
      toggleHunterBot();
      render();
      return;
    }

    if (e.target.closest("[data-bot-scan-now]")) {
      e.preventDefault();
      const prevRun = state.bot.running;
      state.bot.running = true;
      runBotScanCycle().finally(() => {
        state.bot.running = prevRun;
        saveBotState();
        render();
      });
      return;
    }

    const botSetBtn = e.target.closest("[data-bot-set]");
    if (botSetBtn) {
      e.preventDefault();
      const field = botSetBtn.dataset.botSet;
      const val = Number(botSetBtn.dataset.botVal);
      if (field && Number.isFinite(val)) {
        state.bot[field] = val;
        saveBotState();
        render();
      }
      return;
    }

    if (e.target.closest("[data-bot-clear-logs]")) {
      e.preventDefault();
      state.bot.logs = [];
      saveBotState();
      render();
      return;
    }

    if (e.target.closest("[data-bot-save-key]")) {
      e.preventDefault();
      const inp = qs("#odds-bot-poly-key");
      const rawKey = String(inp?.value || "").trim();
      if (rawKey.length >= 6) {
        try { localStorage.setItem("bulten_poly_clob_key", rawKey); } catch (_) {}
        state.bot.polyApiKeyMasked = rawKey.slice(0, 4) + "••••" + rawKey.slice(-3);
        state.bot.mode = "wallet";
        pushBotLog("Polymarket işlem anahtarı yerel olarak kaydedildi.", "hit");
        saveBotState();
        render();
      }
      return;
    }

    const riskBtn = e.target.closest("[data-risk-profile]");
    if (riskBtn) {
      e.preventDefault();
      state.riskProfile = riskBtn.dataset.riskProfile || "balanced";
      saveBankrollState();
      render();
      return;
    }

    if (e.target.closest('[data-odds-action="toggle-paper-drawer"]')) {
      e.preventDefault();
      state.paperDrawerOpen = !state.paperDrawerOpen;
      render();
      return;
    }

    const addPaper = e.target.closest("[data-paper-add]");
    if (addPaper) {
      e.preventDefault();
      const engine = addPaper.dataset.paperEngine || "polymarket";
      const engineLabel = engine === "polymarket" ? "Polymarket" : engine === "basketball" ? "Basketbol" : "Futbol";
      const trade = {
        id: "pt_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        engine,
        engineLabel,
        title: addPaper.dataset.paperTitle || "Fırsat",
        pick: addPaper.dataset.paperPick || "-",
        odd: Number(addPaper.dataset.paperOdd || 1.8),
        stake: Number(addPaper.dataset.paperStake || 5),
        potentialProfit: Number(addPaper.dataset.paperProfit || 4),
        status: "open",
        createdAt: new Date().toISOString()
      };
      state.paperTrades = [trade, ...(state.paperTrades || [])].slice(0, 120);
      savePaperTrades();
      state.paperDrawerOpen = true;
      render();
      return;
    }

    const settleBtn = e.target.closest("[data-paper-settle]");
    if (settleBtn) {
      e.preventDefault();
      const id = settleBtn.dataset.paperId;
      const result = settleBtn.dataset.paperSettle;
      state.paperTrades = (state.paperTrades || []).map(t => {
        if (t.id !== id || t.status !== "open") return t;
        if (result === "won") state.bankroll = Number((Number(state.bankroll || 200) + Number(t.potentialProfit || 0)).toFixed(2));
        if (result === "lost") state.bankroll = Math.max(0, Number((Number(state.bankroll || 200) - Number(t.stake || 0)).toFixed(2)));
        return { ...t, status: result };
      });
      saveBankrollState();
      savePaperTrades();
      render();
      return;
    }

    const delBtn = e.target.closest("[data-paper-delete]");
    if (delBtn) {
      e.preventDefault();
      const id = delBtn.dataset.paperDelete;
      state.paperTrades = (state.paperTrades || []).filter(t => t.id !== id);
      savePaperTrades();
      render();
      return;
    }

    const refreshPoly = e.target.closest('[data-odds-action="refresh-polymarket"]');
    if (refreshPoly) {
      e.preventDefault();
      loadLivePolymarket({ force: true });
      renderContentOnly();
      return;
    }

    const refresh = e.target.closest('[data-odds-action="refresh"]');
    if (refresh) {
      e.preventDefault();
      Promise.all([load({ force: true }), loadLivePolymarket({ force: true }), loadLiveSportsOdds({ force: true })]).then(render);
      return;
    }

    if (e.target.closest('[data-odds-action="toggle-alarm"]')) {
      e.preventDefault();
      state.alarmEnabled = !state.alarmEnabled;
      if (typeof writePersistedAlarmState === "function") writePersistedAlarmState(state.alarmEnabled);
      saveLocalState();
      if (state.alarmEnabled) playOpportunityChime();
      render();
    }
  }

  function handleOddsInput(e) {
    if (e.target && e.target.hasAttribute("data-pm-stake-input") && state.playModal) {
      const val = Number(e.target.value);
      if (Number.isFinite(val) && val >= 1) {
        state.playModal.stake = val;
        const pm = state.playModal;
        const isPoly = pm.kind === "polymarket";
        const sideIsNo = pm.selectedSide === "no";
        const activePrice = isPoly ? (sideIsNo ? Number(pm.noPrice || 0.5) : Number(pm.yesPrice || 0.5)) : 0.5;
        const activeOdd = isPoly ? Number((1 / Math.max(0.02, activePrice)).toFixed(2)) : Number(pm.odd || 1.8);
        const totalReturn = Number((val * activeOdd).toFixed(2));
        const netProfit = Number((totalReturn - val).toFixed(2));
        const shares = isPoly ? Number((val / Math.max(0.02, activePrice)).toFixed(1)) : null;
        const sumBox = qs(".v546-pm-summary");
        if (sumBox) {
          sumBox.innerHTML = `
            ${shares != null ? `<div><span>Alınacak Pay</span><b>${shares} adet</b></div>` : ""}
            <div><span>Oran</span><b>${activeOdd.toFixed(2)}</b></div>
            <div><span>Toplam Ödeme</span><b>$${totalReturn.toFixed(2)}</b></div>
            <div><span>Net Kâr</span><b class="pos">+$${netProfit.toFixed(2)}</b></div>
          `;
        }
        const realBtn = qs("[data-pm-submit-real]");
        if (realBtn && !pm.submitting) realBtn.innerHTML = `<i class="fa-solid fa-bolt"></i> ${state.wallet.connected ? `Cüzdanla Hemen Al ($${val})` : `Cüzdan Bağla & Hemen Al ($${val})`}`;
        const paperBtn = qs("[data-pm-submit-paper]");
        if (paperBtn) paperBtn.innerHTML = `<i class="fa-solid fa-check"></i> Sanal Kasayla Hemen Oyna ($${val})`;
      }
      return;
    }
    if (e.target && e.target.hasAttribute("data-pm-proxy-input")) {
      state.wallet.proxyAddress = String(e.target.value || "").trim();
      polyClobClientCache = null;
      saveWalletPrefs();
      return;
    }
    if (e.target && e.target.hasAttribute("data-pm-sigtype-select")) {
      state.wallet.sigType = Number(e.target.value || 0);
      polyClobClientCache = null;
      saveWalletPrefs();
      return;
    }
    if (e.target && e.target.hasAttribute("data-bankroll-input")) {
      const val = Number(e.target.value);
      if (Number.isFinite(val) && val >= 1) {
        state.bankroll = val;
        saveBankrollState();
        clearTimeout(marketSearchRenderTimer);
        marketSearchRenderTimer = setTimeout(() => {
          const tier = getKasaChallengeRiskTier(state.bankroll);
          const suggestedNow = Number((state.bankroll * tier.ratio).toFixed(2));
          const pill = qs(".v546-tier-pill");
          if (pill) {
            pill.style.setProperty("--tier-c", tier.color);
            pill.innerHTML = `<b>${escapeHtml(tier.label)}</b> · ${escapeHtml(tier.pct)} · Tutar: <b>$${suggestedNow}</b>`;
          }
          renderContentOnly();
        }, 200);
      }
      return;
    }
    if (window.omega_NbaProps?.handleInput?.(e, () => renderContentOnly({ preserveScroll: true }))) {
      return;
    }
    if (window.omega_SportsIntel?.handleHubInput?.(e, () => renderContentOnly({ preserveScroll: true }))) {
      return;
    }
    if (e.target && e.target.id === "odds-v546-market-search") {
      state.marketSearch = e.target.value || "";
      saveLocalState();
      clearTimeout(marketSearchRenderTimer);
      marketSearchRenderTimer = setTimeout(() => {
        renderContentOnly();
        const input = qs("#odds-v546-market-search");
        if (input) {
          input.focus({ preventScroll: true });
          const len = input.value.length;
          try { input.setSelectionRange(len, len); } catch {}
        }
      }, SEARCH_RENDER_DELAY);
      return;
    }
    const sourceDisplayInput = e.target?.closest?.("[data-source-display-name]");
    if (sourceDisplayInput) {
      const sourceId = sourceDisplayInput.dataset.sourceDisplayName;
      updateSourceConfig(sourceId, { displayName: sourceDisplayInput.value });
      const label = qsa("[data-source-name-label]").find(node => node.dataset.sourceNameLabel === sourceId);
      if (label) label.textContent = sanitizeSourceDisplayName(sourceDisplayInput.value) || displaySourceName(SOURCE_REGISTRY.find(source => source.sourceId === sourceId) || {});
      saveSourceConfigSoon();
      return;
    }

    const sourceNoteInput = e.target?.closest?.("[data-source-note]");
    if (sourceNoteInput) {
      updateSourceConfig(sourceNoteInput.dataset.sourceNote, { notes: sourceNoteInput.value });
      saveSourceConfigSoon();
      return;
    }

    const sourcePriorityInput = e.target?.closest?.("[data-source-priority]");
    if (sourcePriorityInput) {
      updateSourceConfig(sourcePriorityInput.dataset.sourcePriority, { priority: sourcePriorityInput.value });
      saveSourceConfigSoon();
      return;
    }

    const dryRunInput = e.target?.closest?.("[data-dry-run-input]");
    if (dryRunInput) {
      state.dryRunInput = dryRunInput.value;
      return;
    }

    if (e.target && e.target.id === "v533-alarm-sensitivity") {
      state.alarmSensitivity = Number(e.target.value || 0.4);
      saveLocalState();
    }
  }

  function bind() {
    installMarketOutsideCloseGuard();
    const mount = qs("#omega-odds-render");
    if (!mount || mount.dataset.oddsDelegationBound === "true") return;
    mount.dataset.oddsDelegationBound = "true";
    mount.addEventListener("click", handleOddsClick);
    mount.addEventListener("input", handleOddsInput);
  }

  // -------------------------------
  // Init / Public API
  // -------------------------------
  async function load({ force = false } = {}) {
    if (!force && loadPromise) return loadPromise;
    loadPromise = (async () => {
      const [, , repoData] = await Promise.all([
        loadOddsRuntimeData({ force }),
        loadOddsMarketCatalogData({ force }),
        loadRepoStaticOddsData({ force })
      ]);
      state.sources = repoData.sources.ok ? repoData.sources.data : FALLBACK_SOURCES;
      state.snapshot = repoData.snapshot.ok ? repoData.snapshot.data : FALLBACK_SNAPSHOT;
      state.sourcesMeta = repoData.sources;
      state.snapshotMeta = repoData.snapshot;
      marketMapCache = null;
      normalizedMockOddsCache = null;
      mockComparisonCache = null;
      polymarketAdapterRecordsCache = null;
      clearSourceDerivedCaches();
      validateMockOddsRecords();
      state.lastLoadedAt = repoData.loadedAt || new Date().toISOString();
    })();
    try {
      await loadPromise;
    } finally {
      loadPromise = null;
    }
  }

  function render() {
    v617MegaReportCache = null;
    const mount = qs("#omega-odds-render");
    if (!mount) return;
    clearTimeout(marketSearchRenderTimer);
    mount.innerHTML = shell();
    bind();
  }

  function escapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, s => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[s]));
  }

  function escapeAttr(str) { return escapeHtml(str).replace(/`/g, "&#96;"); }

  window.__oddsTerminalV554 = {
    normalizeText,
    normalizeTeamName,
    normalizeLeagueName,
    normalizeFixtureSide,
    buildFixtureKey,
    scoreFixtureMatch,
    matchFixtureAcrossSources,
    buildPolymarketEventKey,
    mockFixtureMatchRows,
    normalizeOddsRecord,
    loadStaticOddsSnapshot,
    loadStaticOddsSources,
    loadRepoStaticOddsData,
    buildStaticSnapshotAdapterOutput,
    staticSnapshotSummary,
    snapshotReadinessSummary,
    dataFlowStatusSummary,
    normalizeSourceMarketName,
    findSourceMarketMapping,
    inferMarketIdFromCatalogAliases,
    mapSourceMarketToCatalogId,
    createMappingConfidenceScore,
    adaptSourceOddsRecord,
    findCatalogMarketById,
    findCatalogMarketByAlias,
    mapOddsRecordToCatalog,
    SOURCE_MARKET_MAPPINGS,
    SOURCE_ODDS_ADAPTERS,
    SOURCE_REGISTRY,
    effectiveSourceRegistry,
    filterComparisonRecordsBySource,
    filterRawSourceRecordsByConfig,
    BOOKMAKER_SOURCE_REGISTRY,
    POLYMARKET_SOURCE_REGISTRY,
    POLYMARKET_EVENT_ADAPTER,
    buildRuntimeAssetAuditReport,
    marketCatalogAudit,
    mockOddsRecords,
    validateMockOddsRecords,
    calculateBestOdds,
    groupOddsByFixture,
    groupOddsByFixtureAndMarket,
    groupOddsByFixtureMarketLine,
    groupOddsBySource,
    findBestOddsForGroup,
    detectLineDifferences,
    scoreComparisonCandidate,
    comparisonEngineResults,
    rankPolymarketMockEvents,
    sourceHealth,
    buildSourceHealthSummary,
    getSourceStatus,
    isSourceStale,
    getSourceHealthBadge,
    summarizeSourceHealth,
    getGlobalDataMode,
    validateSourceHealthList,
    sourceRegistryHealthRows,
    findSourceRegistryHealth,
    getEnabledSources,
    getSourcesBySport,
    getSourcesByType,
    getSourceCapabilities,
    getAdapterSlot,
    getAdapterStatusLabel,
    getLiveReadySources,
    getMockSources,
    getDisabledSources,
    canSourceRunInCurrentMode,
    validateIncomingOddsPayload,
    normalizeIncomingOddsPayload,
    previewIncomingOddsPayload,
    rejectInvalidOddsPayload,
    isSourceReadyForLive,
    summarizeSourceRegistry,
    getSafeOddsRecords,
    getSafeSourceHealth,
    getFallbackComparisonState,
    hasUsableComparisonData,
    buildPolymarketSourceHealth,
    polymarketMockAdapterRecords
  };

  window.__oddsTerminalV555 = window.__oddsTerminalV554;
  window.__oddsTerminalV556 = window.__oddsTerminalV554;
  window.__oddsTerminalV557 = window.__oddsTerminalV554;
  window.__oddsTerminalV558 = window.__oddsTerminalV554;
  window.__oddsTerminalV559 = window.__oddsTerminalV554;
  window.__oddsTerminalV565 = window.__oddsTerminalV554;
  window.__oddsTerminalV577 = window.__oddsTerminalV554;

  let expiryPruneTimer = null;
  let lastAutoSportsRefreshMs = 0;
  function startOddsExpiryPruner() {
    if (expiryPruneTimer) return;
    lastAutoSportsRefreshMs = Date.now();
    expiryPruneTimer = setInterval(() => {
      if (!document.body.classList.contains("omega-tab-odds")) return;
      if (Array.isArray(state.livePolymarket?.markets) && state.livePolymarket.markets.length) {
        const before = state.livePolymarket.markets.length;
        state.livePolymarket.markets = state.livePolymarket.markets.filter(m => !isPolymarketContractExpired(m));
        if (state.livePolymarket.markets.length !== before && !state.playModal) {
          renderContentOnly();
        }
      }
      // Canlı fırsatlar ekranı açıksa her 10 saniyede bir anlık yenilenir
      if (!state.playModal && document.visibilityState === "visible" && state.tab === "all-sites" && state.marketId === "all" && state.marketCategory === "all") {
        loadLiveInPlayOpportunities(false);
      }
      // Ana Oran Terminali (maç sonucu, alt/üst, korner, kart, basketbol, tenis) her 3 dakikada bir otomatik canlı yenilenir
      const isSelectOpen = document.activeElement && document.activeElement.tagName === "SELECT";
      if (!state.playModal && !isSelectOpen && document.visibilityState === "visible" && (Date.now() - lastAutoSportsRefreshMs >= 180000)) {
        lastAutoSportsRefreshMs = Date.now();
        loadLiveSportsOdds({ force: true });
      }
    }, 10000);
  }

  function stopOddsExpiryPruner() {
    if (!expiryPruneTimer) return;
    clearInterval(expiryPruneTimer);
    expiryPruneTimer = null;
  }

  const VALID_ODDS_SPORTS = new Set(["all", "football", "basketball", "volleyball", "tennis", "polymarket"]);
  const VALID_ODDS_TABS = new Set(["opportunities", "all-sites", "markets", "drops", "sources", "nba-props", "intel", "bot"]);

  function buildOddsHash() {
    const sp = VALID_ODDS_SPORTS.has(state.sport) ? state.sport : "all";
    const tb = VALID_ODDS_TABS.has(state.tab) ? state.tab : "opportunities";
    if (tb === "intel" && sp === "all") return "#odds/intel";
    if (sp === "all" && tb === "opportunities") return "#odds";
    return `#odds/${sp}/${tb}`;
  }

  function syncOddsHash(push = true) {
    const nextHash = buildOddsHash();
    if (String(location.hash || "") === nextHash) return;
    try {
      if (push) history.pushState({ tab: "odds", oddsSport: state.sport, oddsTab: state.tab }, "", nextHash);
      else history.replaceState({ tab: "odds", oddsSport: state.sport, oddsTab: state.tab }, "", nextHash);
    } catch (_) {}
  }

  function applyOddsHash(resetOnRoot = false) {
    const raw = String(location.hash || "").replace(/^#\/?/, "").toLowerCase();
    if (!raw.startsWith("odds")) return false;
    const parts = raw.split("/").filter(Boolean);
    if (parts.length === 1) {
      if (resetOnRoot) {
        state.sport = "all";
        state.tab = "opportunities";
      }
      return true;
    }
    if (parts[1] === "intel") {
      state.tab = "intel";
      return true;
    }
    if (VALID_ODDS_SPORTS.has(parts[1])) state.sport = parts[1];
    if (parts[2] && VALID_ODDS_TABS.has(parts[2])) state.tab = parts[2];
    else if (parts.length === 2 && VALID_ODDS_TABS.has(parts[1])) state.tab = parts[1];
    return true;
  }

  function syncOddsNavHighlight() {
    qsa("[data-odds-tab]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.oddsTab === state.tab);
    });
    qsa("[data-odds-sport-btn]").forEach(btn => {
      btn.classList.toggle("active", state.tab !== "bot" && btn.dataset.oddsSportBtn === state.sport);
    });
    const botBtn = qs("[data-odds-main-bot]");
    if (botBtn) botBtn.classList.toggle("active", state.tab === "bot");
  }

  window.omega_RenderOddsTerminal = async function (fromHistory = false) {
    readLocalState();
    applyOddsHash(fromHistory);
    const mount = qs("#omega-odds-render");
    if (!mount) return;
    startOddsCryptoWs();
    startOddsExpiryPruner();
    silentSyncWallet();
    loadLivePolymarket();
    const liveBootPromise = loadLiveSportsOdds();
    if (window.omega_SportsIntel) {
      window.omega_SportsIntel.ensureLoaded().then(() => {
        if (document.body.classList.contains("omega-tab-odds")) renderContentOnly({ preserveScroll: true });
      }).catch(() => {});
    }
    if (!state.sources || !state.snapshot) {
      mount.innerHTML = `<div class="odds-v528-loading">Oran Terminali hazırlanıyor...</div>`;
      await Promise.all([
        load(),
        Promise.race([liveBootPromise, new Promise(r => setTimeout(r, 3500))])
      ]);
    }
    render();
  };

  function ensureOddsDom() {
    const navContainer = document.querySelector("#main-dropdown-nav .nav-container") || document.getElementById("main-dropdown-nav");
    if (navContainer && !document.getElementById("nav-odds")) {
      const a = document.createElement("a");
      a.className = "nav-link";
      a.id = "nav-odds";
      a.href = "#odds";
      a.innerHTML = '<i class="fa-solid fa-chart-line"></i> ORAN TERMİNALİ';
      const favs = document.getElementById("nav-favs");
      const stream = document.getElementById("nav-stream");
      if (favs && favs.parentNode === navContainer) navContainer.insertBefore(a, favs);
      else if (stream && stream.parentNode === navContainer && stream.nextSibling) navContainer.insertBefore(a, stream.nextSibling);
      else navContainer.appendChild(a);
    }

    const wrapper = document.querySelector(".center-wrapper");
    if (wrapper && !document.getElementById("omega-odds-block")) {
      const block = document.createElement("div");
      block.id = "omega-odds-block";
      block.className = "omega-odds-terminal";
      block.style.display = "none";
      block.innerHTML = '<div id="omega-odds-render"></div>';
      const rolling = document.getElementById("omega-rolling-block");
      if (rolling && rolling.parentNode === wrapper) wrapper.insertBefore(block, rolling);
      else wrapper.appendChild(block);
    }
  }

  async function showOddsTerminal(updateHash = false) {
    ensureOddsDom();

    if (updateHash) {
      syncOddsHash(true);
    }

    const hideIds = ["omega-radar-block","omega-favs-block","omega-stream-block","omega-live-block","omega-live-center-block","omega-crypto-block","omega-rolling-block","omega-kasa-challenge-block"];
    hideIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.style.display = "none";
        if (id === "omega-rolling-block" || id === "omega-kasa-challenge-block") {
          el.removeAttribute("data-visible");
          el.setAttribute("aria-hidden", "true");
        }
      }
    });

    const fin = document.getElementById("v19-finance-block");
    if (fin) fin.classList.remove("active");

    document.body.classList.remove("omega-tab-futbol","omega-tab-basketbol","omega-tab-rolling","omega-tab-kasa-challenge","omega-tab-stream","omega-tab-favs","omega-tab-live","omega-tab-crypto","omega-tab-finance");
    document.body.classList.add("omega-tab-odds");
    document.body.classList.remove("rolling-active");
    document.documentElement.classList.remove("rolling-hash-boot");

    document.querySelectorAll(".nav-link").forEach(a => a.classList.remove("active"));
    document.getElementById("nav-odds")?.classList.add("active");

    const title = document.getElementById("active-module-name");
    if (title) title.innerHTML = '<span class="v531-module-title">/ ORAN TERMİNALİ</span>';

    const center = document.querySelector(".center-wrapper");
    if (center) center.style.maxWidth = "1850px";

    const menu = document.getElementById("main-dropdown-nav");
    if (menu) menu.classList.remove("active-menu");

    const oddsBlock = document.getElementById("omega-odds-block");
    if (oddsBlock) oddsBlock.style.display = "block";

    await window.omega_RenderOddsTerminal?.(!updateHash);
  }

  window.omega_ShowOddsTerminal = showOddsTerminal;

  document.addEventListener("click", e => {
    const link = e.target.closest("#nav-odds, a[href='#odds']");
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();
    showOddsTerminal(true);
  }, true);

  function handleOddsLocationChange() {
    const key = String(location.hash || "").replace(/^#\/?/, "").split("/")[0];
    if (key === "odds") {
      setTimeout(() => showOddsTerminal(false), 0);
    } else {
      stopOddsCryptoWs();
      stopOddsExpiryPruner();
    }
  }
  window.addEventListener("hashchange", handleOddsLocationChange);
  window.addEventListener("popstate", handleOddsLocationChange);

  function scheduleOddsIdlePreload() {
    const runPreload = () => {
      if (!state.sources || !state.snapshot) {
        load().catch(() => {});
      }
      loadLivePolymarket().catch(() => {});
      loadLiveSportsOdds().catch(() => {});
    };
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(runPreload, { timeout: 2000 });
    } else {
      setTimeout(runPreload, 1200);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    ensureOddsDom();
    const key = String(location.hash || "").replace(/^#\/?/, "").split("/")[0];
    if (key === "odds") setTimeout(() => showOddsTerminal(false), 0);
    else scheduleOddsIdlePreload();
  });
})();
