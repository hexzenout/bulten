// ===============================
// V30 RADAR CORE
// Futbol/Basketbol bülten, filtre, lig/saat sıralama ve favoriler.
// Bu dosya V30 modülerleştirme adımıdır; davranış değiştirmez.
// ===============================

async function omega_InitializeEngine() {
            try {
                const response = await fetch('v19_rapor.json?nocache=' + Date.now());
                const data = await response.json();
                _MASTER_DB = data.veriler || [];
                _LEAGUE_STATS_DB = data.sayac || {};
                omega_BuildUIComponents();
                omega_ExecuteRadarFilter();
                omega_RefreshFinanceDashboard();
            } catch (err) {
                document.getElementById('radar-render-output').innerHTML = `
                    <div style="padding:100px 0; text-align:center;">
                        <i class="fa-solid fa-triangle-exclamation" style="font-size:4em; color:var(--red); margin-bottom:20px;"></i>
                        <h2 style="font-weight:900; letter-spacing:2px; color:#fff;">RADAR ÇEVRİMDIŞI</h2>
                        <p style="color:var(--muted); margin-top:10px; font-size:0.9em;">v19_rapor.json dosyasına ulaşılamıyor.</p>
                    </div>`;
            }
        }

        function omega_IsBasketballLeague(l) {
            return ["NBA", "EUROLEAGUE", "KBSL", "BSL", "ACB", "LEGA A", "LNB", "BBL", "EUROCUP", "BCL", "VTB", "NCAA", "WNBA", "B.LEAGUE", "P.LEAGUE", "MPBL", "PBA", "NBL", "FIBA", "BSN", "DPB", "BASKET"].some(x => l.toUpperCase().includes(x));
        }

        function omega_GetFlagCode(l) {
            const s = l.toUpperCase();
            if(s.includes("TÜRKİYE")) return "tr";
            if(s.includes("İNGİLTERE")) return "gb-eng";
            if(s.includes("İSPANYA")) return "es";
            if(s.includes("ALMANYA")) return "de";
            if(s.includes("İTALYA")) return "it";
            if(s.includes("FRANSA")) return "fr";
            if(s.includes("HOLLANDA")) return "nl";
            if(s.includes("PORTEKİZ")) return "pt";
            if(s.includes("BREZİLYA")) return "br";
            if(s.includes("ARJANTİN")) return "ar";
            if(s.includes("RUSYA")) return "ru";
            if(s.includes("JAPONYA")) return "jp";
            if(s.includes("AVUSTRALYA")) return "au";
            if(s.includes("TAYVAN")) return "tw";
            if(s.includes("FİLİPİNLER")) return "ph";
            if(s.includes("PORTO RİKO")) return "pr";
            if(s.includes("KOLOMBİYA")) return "co";
            if(s.includes("AMERİKA") || s.includes("NBA")) return "us";
            if(s.includes("AVRUPA") || s.includes("UEFA")) return "eu";
            return "un";
        }

        function omega_FormatHumanDate(ds) {
            if(!ds) return "";
            const p = ds.split('-');
            const dObj = new Date(p[0], p[1] - 1, p[2]);
            const today = new Date();
            today.setHours(0,0,0,0);
            const diff = Math.round((dObj - today) / 86400000);
            if(diff === 0) return "BUGÜN";
            if(diff === 1) return "YARIN";
            const months = ["OCAK","ŞUBAT","MART","NİSAN","MAYIS","HAZİRAN","TEMMUZ","AĞUSTOS","EYLÜL","EKİM","KASIM","ARALIK"];
            return p[2] + " " + months[parseInt(p[1]) - 1];
        }

        function omega_GetMatchKickoffMs(dt, tm) {
            if (!dt || !tm) return 0;
            const dp = String(dt).split('-').map(Number);
            const tp = String(tm).split(':').map(Number);
            if (dp.length < 3 || tp.length < 2) return 0;
            // Match times in v19_rapor.json are TR time (UTC+3)
            return Date.UTC(dp[0], dp[1] - 1, dp[2], tp[0] - 3, tp[1], 0);
        }

        function omega_GetMatchStatusInfo(diffMs, isBasket) {
            if (!Number.isFinite(diffMs)) return { text: '', cls: '' };
            if (diffMs > 0) {
                const totalSec = Math.floor(diffMs / 1000);
                const days = Math.floor(totalSec / 86400);
                const hours = Math.floor((totalSec % 86400) / 3600);
                const mins = Math.floor((totalSec % 3600) / 60);
                const secs = totalSec % 60;
                const pad = n => String(n).padStart(2, '0');
                const text = days >= 1
                    ? `${days}g ${pad(hours)}:${pad(mins)}`
                    : hours >= 1
                        ? `${pad(hours)}:${pad(mins)}:${pad(secs)}`
                        : `${pad(mins)}:${pad(secs)}`;
                return { text, cls: 'is-upcoming' };
            }
            const elapsedMin = Math.floor(-diffMs / 60000);
            const liveLimit = isBasket ? 135 : 115;
            if (elapsedMin < liveLimit) return { text: 'BAŞLADI', cls: 'is-live' };
            return { text: 'BİTTİ', cls: 'is-ended' };
        }

        function omega_RenderMatchClock(dt, tm, ligName) {
            const ms = omega_GetMatchKickoffMs(dt, tm);
            const isBasket = omega_IsBasketballLeague(String(ligName || ''));
            const info = ms ? omega_GetMatchStatusInfo(ms - Date.now(), isBasket) : { text: '', cls: '' };
            const cdHtml = info.text
                ? `<span class="match-countdown ${info.cls}" data-kickoff-ms="${ms}" data-basket="${isBasket ? '1' : '0'}">${info.text}</span>`
                : '';
            return `<div class="match-clock-sup"><span class="match-clock-time">${tm}</span>${cdHtml}</div>`;
        }

        function omega_TickMatchCountdowns() {
            const nodes = document.querySelectorAll('.match-countdown[data-kickoff-ms]');
            if (!nodes.length) return;
            const now = Date.now();
            nodes.forEach(el => {
                const ms = Number(el.dataset.kickoffMs || 0);
                if (!ms) return;
                const isBasket = el.dataset.basket === '1';
                const info = omega_GetMatchStatusInfo(ms - now, isBasket);
                if (el.textContent !== info.text) el.textContent = info.text;
                el.className = `match-countdown ${info.cls}`;
            });
        }
        if (!window.__omegaCountdownTimer) {
            window.__omegaCountdownTimer = setInterval(omega_TickMatchCountdowns, 1000);
        }

        function omega_GetMatchVisibilityBucket(m) {
            const ms = omega_GetMatchKickoffMs(m?.dt, m?.tm);
            if (!ms) return 'active';
            const elapsedMin = (Date.now() - ms) / 60000;
            if (elapsedMin < 180) return 'active';        // Maç öncesi + başlangıçtan itibaren ilk 3 saat
            if (elapsedMin <= 420) return 'ended_drawer'; // 3 saat - 7 saat arası ("Bitenleri Göster" altında)
            return 'expired';                             // 7 saatten fazla geçmişse komple yok olur
        }

        function omega_IsMatchLiveOrSoon(m) {
            const ms = omega_GetMatchKickoffMs(m?.dt, m?.tm);
            if (!ms) return false;
            const elapsedMin = (Date.now() - ms) / 60000;
            const isBasket = omega_IsBasketballLeague(String(m?.l || ''));
            const liveLimit = isBasket ? 135 : 115;
            return elapsedMin >= -15 && elapsedMin < liveLimit;
        }

        function omega_ToggleOnlyLive() {
            window._ONLY_LIVE_FILTER = !Boolean(window._ONLY_LIVE_FILTER);
            omega_ExecuteRadarFilter();
        }

        function omega_ToggleOldEnded() {
            window._SHOW_OLD_ENDED = !Boolean(window._SHOW_OLD_ENDED);
            omega_ExecuteRadarFilter();
        }

        function omega_NormalizeSearchStr(s) {
            return String(s || '').replace(/İ/g, 'i').replace(/ı/g, 'i').toLowerCase()
                .replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c');
        }

        function omega_HandleRadarSearch(val) {
            window._RADAR_SEARCH_Q = String(val || '').trim();
            const clr = document.getElementById('v19-search-clear');
            if (clr) clr.style.display = window._RADAR_SEARCH_Q ? 'inline-flex' : 'none';
            omega_ExecuteRadarFilter();
        }

        function omega_ClearRadarSearch() {
            window._RADAR_SEARCH_Q = '';
            const inp = document.getElementById('v19-search-input');
            if (inp) inp.value = '';
            const clr = document.getElementById('v19-search-clear');
            if (clr) clr.style.display = 'none';
            omega_ExecuteRadarFilter();
        }

        function omega_GetMatchAlarmsMap() {
            try { return JSON.parse(localStorage.getItem('v19_match_alarms_v1') || '{}') || {}; } catch (_) { return {}; }
        }

        function omega_SaveMatchAlarmsMap(map) {
            try { localStorage.setItem('v19_match_alarms_v1', JSON.stringify(map || {})); } catch (_) {}
        }

        function omega_ToggleMatchAlarm(event, mID, matchTitle, ligName, dt, tm) {
            if (event) event.stopPropagation();
            const map = omega_GetMatchAlarmsMap();
            if (map[mID]) {
                delete map[mID];
            } else {
                const ms = omega_GetMatchKickoffMs(dt, tm);
                map[mID] = { id: mID, m: matchTitle, l: ligName, dt, tm, ms, fired: false };
                if (window.V26AlarmAudio?.unlock) {
                    try { window.V26AlarmAudio.unlock(); } catch (_) {}
                }
            }
            omega_SaveMatchAlarmsMap(map);
            omega_ExecuteRadarFilter();
        }

        function omega_ShowMatchAlarmBalloon(entry) {
            let wrap = document.getElementById('v26-alarm-balloon-wrap');
            if (!wrap) {
                wrap = document.createElement('div');
                wrap.id = 'v26-alarm-balloon-wrap';
                wrap.className = 'v26-alarm-balloon-wrap';
                document.body.appendChild(wrap);
            }
            const card = document.createElement('div');
            card.className = 'v26-alarm-balloon up';
            card.innerHTML = `
                <div class="v26-ab-top">
                    <span class="v26-ab-badge"><i class="fa-solid fa-bell fa-shake"></i> MAÇ BAŞLIYOR</span>
                    <button type="button" class="v26-ab-close" title="Kapat">×</button>
                </div>
                <div class="v26-ab-msg"><b>${String(entry.m || '').replace(/</g, '&lt;')}</b></div>
                <div class="v26-ab-meta"><span>${String(entry.l || '').replace(/</g, '&lt;')} · Saat ${entry.tm || ''}</span></div>
                <div class="v26-ab-actions">
                    <button type="button" class="v26-ab-mute"><i class="fa-solid fa-volume-xmark"></i> Sesi Sustur</button>
                </div>
            `;
            card.addEventListener('click', () => {
                if (window.V26AlarmAudio?.stop) window.V26AlarmAudio.stop();
                card.remove();
            });
            wrap.prepend(card);
        }

        function omega_CheckMatchAlarms() {
            const map = omega_GetMatchAlarmsMap();
            const now = Date.now();
            let changed = false;
            Object.keys(map).forEach(k => {
                const entry = map[k];
                if (!entry || !entry.ms) { delete map[k]; changed = true; return; }
                const diff = entry.ms - now;
                if (diff < -1800000) { delete map[k]; changed = true; return; }
                if (!entry.fired && diff <= 5 * 60 * 1000 && diff > -120000) {
                    entry.fired = true;
                    changed = true;
                    const msg = `MAÇ BAŞLIYOR: ${entry.m} (${entry.tm})`;
                    omega_ShowMatchAlarmBalloon(entry);
                    if (window.V26AlarmAudio?.play && navigator.userActivation?.hasBeenActive) {
                        try { window.V26AlarmAudio.play(msg); } catch (_) {}
                    }
                }
            });
            if (changed) omega_SaveMatchAlarmsMap(map);
        }
        if (!window.__omegaMatchAlarmTimer) {
            window.__omegaMatchAlarmTimer = setInterval(omega_CheckMatchAlarms, 15000);
        }

        function omega_RenderMatchAlarmBtn() {
            return '';
        }

        function omega_LookupLiveScore(m) {
            const list = Array.isArray(window.__omegaLiveScores) ? window.__omegaLiveScores : [];
            const isBasket = omega_IsBasketballLeague(String(m?.l || ''));
            const tKind = isBasket ? 'basketbol' : 'futbol';
            const parts = String(m?.m || '').split(' - ');
            if (list.length && parts.length === 2) {
                const h1 = omega_NormalizeTeamTokens(parts[0]);
                const a1 = omega_NormalizeTeamTokens(parts[1]);
                if (h1.length && a1.length) {
                    for (const s of list) {
                        if (s.t !== tKind) continue;
                        const h2 = omega_NormalizeTeamTokens(s.h);
                        const a2 = omega_NormalizeTeamTokens(s.a);
                        const hm = h1.some(x => h2.some(y => x === y || (x.length >= 5 && y.length >= 5 && (x.includes(y) || y.includes(x)))));
                        const am = a1.some(x => a2.some(y => x === y || (x.length >= 5 && y.length >= 5 && (x.includes(y) || y.includes(x)))));
                        if (hm && am) return { sc: `${s.hs} - ${s.as}`, st: s.st, mn: s.mn };
                    }
                }
            }
            if (m?.sc) {
                const ms = omega_GetMatchKickoffMs(m?.dt, m?.tm);
                const elapsedMin = ms ? (Date.now() - ms) / 60000 : 0;
                const endLimit = isBasket ? 135 : 115;
                if (elapsedMin >= endLimit && m.st === 'live') return null;
                return { sc: m.sc, st: m.st || 'ft', mn: m.mn || 'MS' };
            }
            return null;
        }

        function omega_RenderMatchScoreBadge(m) {
            const ms = omega_GetMatchKickoffMs(m?.dt, m?.tm);
            if (!ms || ms - Date.now() > 0) return '';
            const info = omega_LookupLiveScore(m);
            if (!info || !info.sc) return '';
            const isLive = info.st === 'live';
            const mnHtml = (isLive && info.mn) ? `<em>${info.mn}</em>` : '';
            return `<span class="badge-match-score ${isLive ? 'live' : 'ft'}"><b>${info.sc}</b>${mnHtml}</span>`;
        }

        (function initLiveScoresPoller() {
            const pull = async () => {
                const urls = ['/api/live-scores', 'https://thematrika.vercel.app/api/live-scores'];
                for (const u of urls) {
                    try {
                        const r = await fetch(u, { cache: 'no-store' });
                        if (!r.ok) continue;
                        const j = await r.json();
                        if (j && j.ok && Array.isArray(j.scores)) {
                            window.__omegaLiveScores = j.scores;
                            if (typeof omega_ExecuteRadarFilter === 'function' && (_ACTIVE_TAB === 'bulletin' || _ACTIVE_TAB === 'favs')) {
                                omega_ExecuteRadarFilter();
                            }
                            break;
                        }
                    } catch (_) {}
                }
            };
            setTimeout(pull, 300);
            setInterval(pull, 15000);
        })();

        function omega_GenerateMatchID(m) {
            return `${m.dt}_${m.tm}_${m.m.replace(/[^a-zA-Z0-9]/g, '')}`;
        }

        function omega_ToggleSidebar(e) {
            if(e) e.stopPropagation();
            const menu = document.getElementById('main-dropdown-nav');
            if(menu) menu.classList.toggle('active-menu');
        }

        function omega_ToggleDateDrop(e) {
            e.stopPropagation();
            const leagueMenu = document.getElementById('drop-menu-list');
            if (leagueMenu) leagueMenu.style.display = 'none';
            const menu = document.getElementById('date-drop-menu');
            if (menu) menu.style.display = menu.style.display === 'block' ? 'none' : 'block';
        }

        function omega_HandleDateSelection(val, label) {
            const sel = document.getElementById('v19-date-select');
            if (sel) sel.value = val;
            const lbl = document.getElementById('date-drop-label');
            if (lbl) lbl.innerHTML = `<i class="fa-regular fa-calendar"></i><span>${label}</span>`;
            const menu = document.getElementById('date-drop-menu');
            if (menu) {
                menu.style.display = 'none';
                menu.querySelectorAll('.league-drop-item').forEach(el => {
                    el.classList.toggle('selected', el.dataset.val === val);
                });
            }
            omega_ExecuteRadarFilter();
        }

        function omega_ToggleLeagueDrop(e) {
            e.stopPropagation();
            const dateMenu = document.getElementById('date-drop-menu');
            if (dateMenu) dateMenu.style.display = 'none';
            const menu = document.getElementById('drop-menu-list');
            if(menu) menu.style.display = menu.style.display === 'block' ? 'none' : 'block';
        }

        document.addEventListener('click', (event) => {
            const dateMenu = document.getElementById('date-drop-menu');
            const dateTrigger = document.getElementById('date-drop-trigger');
            if (dateMenu && dateMenu.style.display === 'block') {
                if (dateTrigger && !dateTrigger.contains(event.target) && !dateMenu.contains(event.target)) {
                    dateMenu.style.display = 'none';
                }
            }
            const dropMenu = document.getElementById('drop-menu-list');
            const dropTrigger = document.getElementById('drop-trigger');
            if (dropMenu && dropMenu.style.display === 'block') {
                if (dropTrigger && !dropTrigger.contains(event.target) && !dropMenu.contains(event.target)) {
                    dropMenu.style.display = 'none';
                }
            }
            const accordionMenu = document.getElementById('main-dropdown-nav');
            const menuBtn = document.getElementById('menu-trigger-btn');
            if (accordionMenu && accordionMenu.classList.contains('active-menu')) {
                if (!accordionMenu.contains(event.target) && !menuBtn.contains(event.target)) {
                    accordionMenu.classList.remove('active-menu');
                }
            }
        });


        function omega_HardHideRollingV493() {
            const rollingBlock = document.getElementById('omega-rolling-block');
            if (rollingBlock) {
                rollingBlock.style.display = 'none';
                rollingBlock.style.visibility = 'hidden';
                rollingBlock.style.height = '0';
                rollingBlock.style.maxHeight = '0';
                rollingBlock.style.overflow = 'hidden';
                rollingBlock.removeAttribute('data-visible');
                rollingBlock.setAttribute('aria-hidden', 'true');
            }
            document.body.classList.remove('omega-tab-rolling', 'rolling-active');
            document.documentElement.classList.remove('rolling-hash-boot');
        }

        function omega_SwitchMainTab(targetModule, clickedElement, updateHistory = true) {
            const keepRollingOpen = (targetModule === 'finance' || targetModule === 'rolling') && /^#(finance|rolling)\/rolling\/\d+/.test(String(location.hash || ''));
            if (!keepRollingOpen) omega_CloseRollingExcel(true);
            omega_CloseChannelManager();
            if (targetModule !== 'rolling') omega_HardHideRollingV493();

            const topMenu = document.getElementById('main-dropdown-nav');
            if(topMenu) topMenu.classList.remove('active-menu');

            if (updateHistory && location.hash !== '#' + targetModule) history.pushState({ tab: targetModule }, '', '#' + targetModule);

            document.body.classList.remove('omega-tab-futbol','omega-tab-basketbol','omega-tab-rolling','omega-tab-kasa-challenge','omega-tab-stream','omega-tab-favs','omega-tab-live','omega-tab-odds','omega-tab-crypto','omega-tab-finance');
            document.body.classList.add('omega-tab-' + targetModule);

            document.querySelectorAll('.nav-link').forEach(i => i.classList.remove('active'));
            const _activeNavEl = clickedElement || document.getElementById('nav-' + targetModule);
            if(_activeNavEl) _activeNavEl.classList.add('active');

            const radarBlock = document.getElementById('omega-radar-block');
            const favsBlock = document.getElementById('omega-favs-block');
            const streamBlock = document.getElementById('omega-stream-block');
            const liveBlock = document.getElementById('omega-live-block');
            const liveCenterBlock = document.getElementById('omega-live-center-block');
            const rollingBlock = document.getElementById('omega-rolling-block');
            const kasaChallengeBlock = document.getElementById('omega-kasa-challenge-block');
            const cryptoBlock = document.getElementById('omega-crypto-block');
            const financeBlock = document.getElementById('v19-finance-block');
            const oddsBlock = document.getElementById('omega-odds-block');

            if (radarBlock) radarBlock.style.display = 'none';
            if (favsBlock) favsBlock.style.display = 'none';
            if (streamBlock) streamBlock.style.display = 'none';
            if (liveBlock) liveBlock.style.display = 'none';
            if (liveCenterBlock) liveCenterBlock.style.display = 'none';
            if (cryptoBlock) cryptoBlock.style.display = 'none';
            if (oddsBlock) oddsBlock.style.display = 'none';
            if (kasaChallengeBlock && targetModule !== 'kasa-challenge') {
                if (typeof window.omega_DeactivateKasaChallenge === 'function') window.omega_DeactivateKasaChallenge();
                else kasaChallengeBlock.style.display = 'none';
            }
            if (rollingBlock) {
                rollingBlock.style.display = 'none';
                rollingBlock.removeAttribute('data-visible');
                rollingBlock.setAttribute('aria-hidden', 'true');
            }
            if (!keepRollingOpen) document.documentElement.classList.remove('rolling-hash-boot');
            document.body.classList.remove('rolling-active');
            if (financeBlock) financeBlock.classList.remove('active');

            const centerWrapper = document.querySelector('.center-wrapper');
            if(centerWrapper) {
                if(targetModule === 'kasa-challenge') centerWrapper.style.maxWidth = '100%';
                else if(targetModule === 'stream') centerWrapper.style.maxWidth = '1800px';
                else if(targetModule === 'finance' || targetModule === 'rolling') centerWrapper.style.maxWidth = '1700px';
                else if(targetModule === 'crypto' || targetModule === 'odds') centerWrapper.style.maxWidth = '1850px';
                else centerWrapper.style.maxWidth = '1000px';
            }

            const titleElem = document.getElementById('active-module-name');

            if(targetModule === 'futbol' || targetModule === 'basketbol') {
                const sportChanged = _ACTIVE_SPORT !== targetModule;
                _ACTIVE_SPORT = targetModule;
                _ACTIVE_TAB = 'bulletin';

                if (sportChanged) {
                    _ACTIVE_LEAGUE_FILTER = 'ALL';
                    window._ONLY_LIVE_FILTER = false;
                    window._SHOW_OLD_ENDED = false;
                    const dateSelect = document.getElementById('v19-date-select');
                    if (dateSelect) dateSelect.value = 'ALL';
                    const dateLbl = document.getElementById('date-drop-label');
                    if (dateLbl) dateLbl.innerHTML = '<i class="fa-regular fa-calendar"></i><span>TÜM TARİHLER</span>';
                    const dropLabel = document.getElementById('drop-text-label');
                    if (dropLabel) dropLabel.innerHTML = 'TÜM LİGLER';
                }

                if (radarBlock) radarBlock.style.display = 'block';
                if (titleElem) {
                    titleElem.innerHTML = targetModule === 'futbol'
                        ? '<span style="color:var(--green)">/ FUTBOL</span>'
                        : '<span style="color:var(--orange)">/ BASKETBOL</span>';
                }
                document.getElementById('btn-sport-futbol')?.classList.toggle('active', targetModule === 'futbol');
                document.getElementById('btn-sport-basketbol')?.classList.toggle('active', targetModule === 'basketbol');
                omega_BuildUIComponents();
                omega_ExecuteRadarFilter();

            } else if(targetModule === 'rolling') {
                _ACTIVE_TAB = 'rolling';
                if (rollingBlock) {
                    rollingBlock.setAttribute('data-visible', 'true');
                    rollingBlock.removeAttribute('aria-hidden');
                    rollingBlock.style.visibility = 'visible';
                    rollingBlock.style.height = 'auto';
                    rollingBlock.style.maxHeight = 'none';
                    rollingBlock.style.overflow = 'visible';
                    rollingBlock.style.display = 'block';
                }
                if (titleElem) titleElem.innerHTML = '<span class="module-title-rolling" style="color:#7E22CE">/ ROLLING</span>';
                if (typeof omega_RenderRollingModule === 'function') omega_RenderRollingModule();

            } else if(targetModule === 'kasa-challenge') {
                _ACTIVE_TAB = 'kasa-challenge';
                if (titleElem) titleElem.innerHTML = '<span class="v508-title-kasa-challenge" style="color:#f97316">/ KASA CHALLENGE</span>';
                if (typeof window.omega_ActivateKasaChallenge === 'function') window.omega_ActivateKasaChallenge();
                else if (kasaChallengeBlock) kasaChallengeBlock.style.display = 'block';

            } else if(targetModule === 'favs') {
                _ACTIVE_TAB = 'favs';
                if (favsBlock) favsBlock.style.display = 'block';
                if (titleElem) titleElem.innerHTML = '<span style="color:var(--red)">/ FAVORİLERİM</span>';
                omega_ExecuteRadarFilter();

            } else if(targetModule === 'stream') {
                _ACTIVE_TAB = 'stream';
                if (streamBlock) streamBlock.style.display = 'block';
                if (titleElem) titleElem.innerHTML = '<span class="module-title-stream" style="color:#3b82f6">/ CANLI YAYIN</span>';
                setTimeout(() => {
                    if (typeof omega_BootStreamV49 === 'function') omega_BootStreamV49(true);
                    else if (typeof omega_BuildStreamMatrix === 'function') omega_BuildStreamMatrix(1);
                }, 40);

            } else if(targetModule === 'crypto') {
                _ACTIVE_TAB = 'crypto';
                if (rollingBlock) {
                    rollingBlock.style.display = 'none';
                    rollingBlock.removeAttribute('data-visible');
                    rollingBlock.setAttribute('aria-hidden', 'true');
                }
                document.body.classList.remove('omega-tab-rolling','rolling-active');
                document.documentElement.classList.remove('rolling-hash-boot');
                if (cryptoBlock) cryptoBlock.style.display = 'block';
                if (titleElem) titleElem.innerHTML = '<span style="color:#f97316">/ KRİPTO TERMİNAL</span>';
                if (typeof window.omega_TVRefreshCryptoChart === 'function') setTimeout(() => window.omega_TVRefreshCryptoChart(true), 80);
                if (typeof window.omega_RefreshCryptoLive === 'function') setTimeout(() => window.omega_RefreshCryptoLive(true), 160);

            } else if(targetModule === 'live') {
                _ACTIVE_TAB = 'live';
                const liveBlock = document.getElementById('omega-live-center-block') || document.getElementById('omega-live-block');
                if (liveBlock) liveBlock.style.display = 'block';
                if (titleElem) titleElem.innerHTML = '<span style="color:#3b82f6">/ CANLI TAKİP</span>';

            } else if(targetModule === 'finance') {
                _ACTIVE_TAB = 'finance';
                if (financeBlock) financeBlock.classList.add('active');
                if (titleElem) titleElem.innerHTML = '<span style="color:var(--green)">/ KASA YÖNETİMİ</span>';
                if (typeof omega_RefreshFinanceDashboard === 'function') omega_RefreshFinanceDashboard();
                if (typeof omega_RenderApexSupremeChart === 'function') setTimeout(omega_RenderApexSupremeChart, 250);
                if (typeof omega_RenderDailyTradeGrid === 'function' || typeof omega_RefreshCryptoLive === 'function') {
                    setTimeout(() => {
                        if (typeof omega_RenderDailyTradeGrid === 'function') omega_RenderDailyTradeGrid();
                        if (typeof omega_RefreshCryptoLive === 'function') omega_RefreshCryptoLive(true);
                    }, 450);
                }
            }
        }

        function omega_BuildUIComponents() {
            const dateSelectElement = document.getElementById('v19-date-select');
            const dropdownMenuArea = document.getElementById('drop-menu-list');
            if (!dateSelectElement || !dropdownMenuArea) return;

            const previousDate = dateSelectElement.value || 'ALL';
            let dateHtml = '<option value="ALL">TÜM TARİHLER</option>';

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Bugün dahil 10 günlük sabit tarih listesi
            for (let i = 0; i < 10; i++) {
                const d = new Date(today);
                d.setDate(today.getDate() + i);

                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                const value = `${y}-${m}-${day}`;

                dateHtml += `<option value="${value}">${omega_FormatHumanDate(value)}</option>`;
            }

            dateSelectElement.innerHTML = dateHtml;

            const stillExists = [...dateSelectElement.options].some(opt => opt.value === previousDate);
            const activeDateVal = stillExists ? previousDate : 'ALL';
            dateSelectElement.value = activeDateVal;

            const dateMenuEl = document.getElementById('date-drop-menu');
            if (dateMenuEl) {
                dateMenuEl.innerHTML = [...dateSelectElement.options].map(opt => {
                    const isSel = opt.value === activeDateVal;
                    const safeLbl = opt.textContent.replace(/'/g, "\\'");
                    return `<div class="league-drop-item ${isSel ? 'selected' : ''}" data-val="${opt.value}" onclick="omega_HandleDateSelection('${opt.value}', '${safeLbl}')"><span>${opt.textContent}</span></div>`;
                }).join('');
            }
            const dateLblEl = document.getElementById('date-drop-label');
            if (dateLblEl) {
                const activeOpt = [...dateSelectElement.options].find(opt => opt.value === activeDateVal);
                dateLblEl.innerHTML = `<i class="fa-regular fa-calendar"></i><span>${activeOpt ? activeOpt.textContent : 'TÜM TARİHLER'}</span>`;
            }

            let leagueHtml = `<div class="league-drop-item" onclick="omega_HandleLeagueSelection('ALL', 'TÜM LİGLER')">TÜM LİGLER</div>`;

            const statsArray = _ACTIVE_SPORT === 'basketbol'
                ? GOLD_BASKET_LIST
                : Object.keys(_LEAGUE_STATS_DB).filter(l => !omega_IsBasketballLeague(l));

            statsArray.forEach(ligName => {
                const matchCount = _LEAGUE_STATS_DB[ligName] || 0;
                leagueHtml += `
                    <div class="league-drop-item" onclick="omega_HandleLeagueSelection('${ligName}', this.innerHTML)">
                        <img src="https://flagcdn.com/w40/${omega_GetFlagCode(ligName)}.png">
                        <span>${ligName} (${matchCount})</span>
                    </div>`;
            });

            dropdownMenuArea.innerHTML = leagueHtml;
        }

        function omega_HandleLeagueSelection(val, htmlContent) {
            _ACTIVE_LEAGUE_FILTER = val;
            document.getElementById('drop-text-label').innerHTML = htmlContent;
            document.getElementById('drop-menu-list').style.display = 'none';
            omega_ExecuteRadarFilter();
        }

        function omega_SetSortMode(mode) {
            _ACTIVE_SORT_MODE = mode;
            document.querySelectorAll('.btn-mode-supreme').forEach(b => b.classList.remove('active'));
            document.getElementById('btn-sort-' + mode).classList.add('active');
            omega_ExecuteRadarFilter();
        }

        function omega_ExecuteRadarFilter() {
            const targetID = (_ACTIVE_TAB === 'favs') ? 'favs-render-output' : 'radar-render-output';
            const renderArea = document.getElementById(targetID);
            if(!renderArea) return;
            const selectedDate = document.getElementById('v19-date-select').value;

            // GEÇMİŞ MAÇLARI ENGELLE (ancak gece yarısını geçen canlı/yeni bitmiş akşam maçlarını koru)
            const todayMidnight = new Date();
            todayMidnight.setHours(0, 0, 0, 0);
            const todayStr = `${todayMidnight.getFullYear()}-${String(todayMidnight.getMonth() + 1).padStart(2, '0')}-${String(todayMidnight.getDate()).padStart(2, '0')}`;

            const searchQ = omega_NormalizeSearchStr(window._RADAR_SEARCH_Q || '');

            let filteredData = _MASTER_DB.filter(m => {
                const isBasket = omega_IsBasketballLeague(m.l);
                const sportMatch = (_ACTIVE_SPORT === 'basketbol' && isBasket) || (_ACTIVE_SPORT === 'futbol' && !isBasket);
                const leagueMatch = (_ACTIVE_LEAGUE_FILTER === 'ALL' || m.l === _ACTIVE_LEAGUE_FILTER);
                const searchMatch = !searchQ || omega_NormalizeSearchStr(`${m.m} ${m.l}`).includes(searchQ);
                const p = m.dt.split('-');
                const matchDate = new Date(p[0], p[1] - 1, p[2]);
                const kickoffMs = omega_GetMatchKickoffMs(m.dt, m.tm);
                const elapsedMin = kickoffMs ? (Date.now() - kickoffMs) / 60000 : -1;
                const isCarryover = Boolean(kickoffMs && matchDate < todayMidnight && elapsedMin >= -15 && elapsedMin <= 420);
                const dateMatch = (selectedDate === 'ALL' || m.dt === selectedDate || (selectedDate === todayStr && isCarryover));
                const notPast = (matchDate >= todayMidnight) || isCarryover;
                if(_ACTIVE_TAB === 'favs') {
                    const mID = omega_GenerateMatchID(m);
                    return _FAV_MATCHES.includes(mID) && dateMatch && notPast && searchMatch;
                }
                return sportMatch && dateMatch && leagueMatch && notPast && searchMatch;
            });

            let finalHtmlBuffer = "";
            const groupedByDay = {};
            filteredData.forEach(m => {
                const p = m.dt.split('-');
                const matchDate = new Date(p[0], p[1] - 1, p[2]);
                const dayKey = (matchDate < todayMidnight) ? todayStr : m.dt;
                if(!groupedByDay[dayKey]) groupedByDay[dayKey] = [];
                groupedByDay[dayKey].push(m);
            });

            const onlyLive = Boolean(window._ONLY_LIVE_FILTER);
            const liveSoonAll = filteredData.filter(omega_IsMatchLiveOrSoon);
            const liveSoonCount = liveSoonAll.length;
            const liveToggleHtml = `<button type="button" class="btn-toggle-live ${onlyLive ? 'active' : ''}" onclick="omega_ToggleOnlyLive()"><span class="live-dot"></span><span>CANLI</span><em class="live-cnt">${liveSoonCount}</em></button>`;

            if (onlyLive) {
                finalHtmlBuffer += `<div class="day-section-header"><div class="day-section-left"><span>BUGÜN</span>${liveToggleHtml}</div></div>`;
                if (!liveSoonAll.length) {
                    finalHtmlBuffer += `<div class="live-empty-note">Şu an başlayan veya başlamasına 15 dakika kalan maç yok.</div>`;
                } else {
                    const liveByLeague = {};
                    liveSoonAll.forEach(m => {
                        if (!liveByLeague[m.l]) liveByLeague[m.l] = [];
                        liveByLeague[m.l].push(m);
                    });
                    if (_ACTIVE_SORT_MODE === 'time') {
                        liveSoonAll.sort((a, b) => (omega_GetMatchKickoffMs(a.dt, a.tm) || 0) - (omega_GetMatchKickoffMs(b.dt, b.tm) || 0)).forEach(m => {
                            const mID = omega_GenerateMatchID(m);
                            const isFav = _FAV_MATCHES.includes(mID);
                            const flagCode = omega_GetFlagCode(m.l);
                            finalHtmlBuffer += `
                                <div class="league-container-pro" style="margin-bottom:12px; border-radius:8px;">
                                    <div class="league-header-bar" style="padding:10px 20px; font-size:0.7em; background:#1f1f1f; border-bottom:1px solid #2a2a2a; color:var(--muted);">
                                        <div style="display:flex; align-items:center;">
                                            <img src="https://flagcdn.com/w40/${flagCode}.png" style="width:16px; border-radius:2px; margin-right:12px;">
                                            <span>${m.l}</span>
                                        </div>
                                    </div>
                                    <div class="match-row-pro" style="padding:12px 20px;">
                                        <i class="fa-solid fa-star fav-star-box ${isFav?'active':''}" onclick="omega_ToggleFavoriteMatch(event, '${mID}')"></i>
                                        ${omega_RenderMatchAlarmBtn(mID, m)}
                                        ${omega_RenderMatchClock(m.dt, m.tm, m.l)}
                                        <div class="match-teams-main"><span>${m.m}</span>${omega_RenderMatchScoreBadge(m)}</div>
                                        ${omega_RenderMatchStreamActions(mID, m.m, m.l, m.tv, m.nesine)}
                                    </div>
                                </div>`;
                        });
                    } else {
                        Object.keys(liveByLeague).sort((a, b) => (HIERARCHY_SCORES[b] || 0) - (HIERARCHY_SCORES[a] || 0)).forEach(ligName => {
                            const flagCode = omega_GetFlagCode(ligName);
                            finalHtmlBuffer += `
                                <div class="league-container-pro">
                                    <div class="league-header-bar">
                                        <div>
                                            <img src="https://flagcdn.com/w40/${flagCode}.png" style="width:20px; border-radius:2px; margin-right:12px; vertical-align:middle;">
                                            <span>${ligName}</span>
                                        </div>
                                    </div>
                                    <div class="league-content">`;
                            liveByLeague[ligName].sort((a, b) => (omega_GetMatchKickoffMs(a.dt, a.tm) || 0) - (omega_GetMatchKickoffMs(b.dt, b.tm) || 0)).forEach(m => {
                                const mID = omega_GenerateMatchID(m);
                                const isFav = _FAV_MATCHES.includes(mID);
                                finalHtmlBuffer += `
                                    <div class="match-row-pro">
                                        <i class="fa-solid fa-star fav-star-box ${isFav?'active':''}" onclick="omega_ToggleFavoriteMatch(event, '${mID}')"></i>
                                        ${omega_RenderMatchAlarmBtn(mID, m)}
                                        ${omega_RenderMatchClock(m.dt, m.tm, m.l)}
                                        <div class="match-teams-main"><span>${m.m}</span>${omega_RenderMatchScoreBadge(m)}</div>
                                        ${omega_RenderMatchStreamActions(mID, m.m, m.l, m.tv, m.nesine)}
                                    </div>`;
                            });
                            finalHtmlBuffer += `</div></div>`;
                        });
                    }
                }
                renderArea.innerHTML = finalHtmlBuffer;
                return;
            }

            Object.keys(groupedByDay).sort().forEach((day, dayIdx) => {
                const isToday = omega_FormatHumanDate(day) === 'BUGÜN';
                const dayAll = groupedByDay[day].filter(m => omega_GetMatchVisibilityBucket(m) !== 'expired');
                if (!dayAll.length) return;
                const oldEndedCount = dayAll.filter(m => omega_GetMatchVisibilityBucket(m) === 'ended_drawer').length;
                const showOldEnded = Boolean(window._SHOW_OLD_ENDED);
                const dayMatches = (!showOldEnded && oldEndedCount > 0)
                    ? dayAll.filter(m => omega_GetMatchVisibilityBucket(m) === 'active')
                    : dayAll;
                const toggleBtnHtml = (oldEndedCount > 0)
                    ? `<button type="button" class="btn-toggle-ended ${showOldEnded ? 'active' : ''}" onclick="omega_ToggleOldEnded()"><i class="fa-regular ${showOldEnded ? 'fa-eye-slash' : 'fa-eye'}"></i><span>${showOldEnded ? 'Bitenleri Gizle' : `Bitenleri Göster (${oldEndedCount})`}</span></button>`
                    : '';
                const leftHtml = (isToday || dayIdx === 0)
                    ? `<div class="day-section-left"><span>${omega_FormatHumanDate(day)}</span>${liveToggleHtml}</div>`
                    : `<span>${omega_FormatHumanDate(day)}</span>`;
                finalHtmlBuffer += `<div class="day-section-header">${leftHtml}${toggleBtnHtml}</div>`;
                if (!dayMatches.length) return;
                if(_ACTIVE_SORT_MODE === 'time') {
                    dayMatches.sort((a,b) => (omega_GetMatchKickoffMs(a.dt, a.tm) || 0) - (omega_GetMatchKickoffMs(b.dt, b.tm) || 0)).forEach(m => {
                        const mID = omega_GenerateMatchID(m);
                        const isFav = _FAV_MATCHES.includes(mID);
                        const hasCustomStream = Boolean(omega_GetMatchStream(mID)?.url);
                        const flagCode = omega_GetFlagCode(m.l);
                        const safeMatchLabel = String(m.m || '').replace(/'/g, "\\'");
                        finalHtmlBuffer += `
                            <div class="league-container-pro" style="margin-bottom:12px; border-radius:8px;">
                                <div class="league-header-bar" style="padding:10px 20px; font-size:0.7em; background:#1f1f1f; border-bottom:1px solid #2a2a2a; color:var(--muted);">
                                    <div style="display:flex; align-items:center;">
                                        <img src="https://flagcdn.com/w40/${flagCode}.png" style="width:16px; border-radius:2px; margin-right:12px;">
                                        <span>${m.l}</span>
                                    </div>
                                </div>
                                <div class="match-row-pro" style="padding:12px 20px;">
                                    <i class="fa-solid fa-star fav-star-box ${isFav?'active':''}" onclick="omega_ToggleFavoriteMatch(event, '${mID}')"></i>
                                    ${omega_RenderMatchAlarmBtn(mID, m)}
                                    ${omega_RenderMatchClock(m.dt, m.tm, m.l)}
                                    <div class="match-teams-main"><span>${m.m}</span>${omega_RenderMatchScoreBadge(m)}</div>
                                    ${omega_RenderMatchStreamActions(mID, m.m, m.l, m.tv, m.nesine)}
                                </div>
                            </div>`;
                    });
                } else {
                    const leagueGroups = {};
                    dayMatches.forEach(m => {
                        if(!leagueGroups[m.l]) leagueGroups[m.l] = [];
                        leagueGroups[m.l].push(m);
                    });
                    Object.keys(leagueGroups).sort((a,b) => {
                        const scoreA = HIERARCHY_SCORES[a] || 0;
                        const scoreB = HIERARCHY_SCORES[b] || 0;
                        if(scoreA !== scoreB) return scoreB - scoreA;
                        let timeA = leagueGroups[a].reduce((min, x) => Math.min(min, omega_GetMatchKickoffMs(x.dt, x.tm) || Infinity), Infinity);
                        let timeB = leagueGroups[b].reduce((min, x) => Math.min(min, omega_GetMatchKickoffMs(x.dt, x.tm) || Infinity), Infinity);
                        return timeA - timeB;
                    }).forEach(ligName => {
                        const flagCode = omega_GetFlagCode(ligName);
                        finalHtmlBuffer += `
                            <div class="league-container-pro">
                                <div class="league-header-bar">
                                    <div>
                                        <img src="https://flagcdn.com/w40/${flagCode}.png" style="width:20px; border-radius:2px; margin-right:12px; vertical-align:middle;">
                                        <span>${ligName}</span>
                                    </div>
                                </div>
                                <div class="league-content">`;
                        leagueGroups[ligName].sort((a,b) => (omega_GetMatchKickoffMs(a.dt, a.tm) || 0) - (omega_GetMatchKickoffMs(b.dt, b.tm) || 0)).forEach(m => {
                            const mID = omega_GenerateMatchID(m);
                            const isFav = _FAV_MATCHES.includes(mID);
                            const hasCustomStream = Boolean(omega_GetMatchStream(mID)?.url);
                            const safeMatchLabel = String(m.m || '').replace(/'/g, "\\'");
                            finalHtmlBuffer += `
                                <div class="match-row-pro">
                                    <i class="fa-solid fa-star fav-star-box ${isFav?'active':''}" onclick="omega_ToggleFavoriteMatch(event, '${mID}')"></i>
                                    ${omega_RenderMatchAlarmBtn(mID, m)}
                                    ${omega_RenderMatchClock(m.dt, m.tm, m.l)}
                                    <div class="match-teams-main"><span>${m.m}</span>${omega_RenderMatchScoreBadge(m)}</div>
                                    ${omega_RenderMatchStreamActions(mID, m.m, m.l, m.tv, m.nesine)}
                                </div>`;
                        });
                        finalHtmlBuffer += `</div></div>`;
                    });
                }
            });

            renderArea.innerHTML = finalHtmlBuffer || "";
        }

        function omega_ToggleFavoriteMatch(event, matchID) {
            event.stopPropagation();
            if(_FAV_MATCHES.includes(matchID)) {
                _FAV_MATCHES = _FAV_MATCHES.filter(id => id !== matchID);
            } else {
                _FAV_MATCHES.push(matchID);
            }
            localStorage.setItem('v19_fav_m', JSON.stringify(_FAV_MATCHES));
            omega_ExecuteRadarFilter();
        }

        function omega_NormalizeTeamTokens(str) {
            const norm = String(str || '').toLowerCase()
                .replace(/ğ/g,'g').replace(/ü/g,'u').replace(/ş/g,'s')
                .replace(/ı/g,'i').replace(/ö/g,'o').replace(/ç/g,'c')
                .replace(/ø/g,'o').replace(/ł/g,'l').replace(/đ/g,'d')
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                .replace(/\bpsg\b/g, 'paris saint germain')
                .replace(/[^a-z0-9\s]/g, ' ');
            const stop = new Set(['sk','fc','bc','fk','as','ac','sc','cf','cd','vfl','fsv','club','spor','basket','basketball','team','vs','canli','live','yayin','maci']);
            return norm.split(/\s+/).filter(w => w.length >= 4 && !stop.has(w));
        }

        function omega_MatchLiveYouTube(matchTitle) {
            const streams = Array.isArray(window.__omegaLiveYtStreams) ? window.__omegaLiveYtStreams : [];
            if (!streams.length) return null;
            const tokens = omega_NormalizeTeamTokens(matchTitle);
            if (!tokens.length) return null;
            for (const s of streams) {
                const titleNorm = omega_NormalizeTeamTokens(s.title).join(' ');
                const hits = tokens.filter(t => titleNorm.includes(t));
                if (hits.length >= 2 || (tokens.length <= 2 && hits.length >= 1 && hits[0].length >= 5)) {
                    return s;
                }
            }
            return null;
        }

        function omega_GetFreeChannelUrl(tvName) {
            const u = String(tvName || '').toUpperCase();
            if (!u) return '';
            if (u.includes('TRT SPOR YILDIZ') || u.includes('TRT SPOR YİLDİZ')) return 'https://www.trtspor.com.tr/canli-yayin-izle/trt-spor-yildiz';
            if (u.includes('TRT SPOR')) return 'https://www.trtspor.com.tr/canli-yayin-izle/trt-spor';
            if (u.includes('TRT 1') || u === 'TRT1') return 'https://www.trtizle.com/canli/tv/trt-1';
            if (u.includes('TRT AVAZ')) return 'https://www.trtizle.com/canli/tv/trt-avaz';
            if (u.includes('TRT TÜRK') || u.includes('TRT TURK')) return 'https://www.trtizle.com/canli/tv/trt-turk';
            if (u.includes('A SPOR') || u.includes('ASPOR')) return 'https://www.aspor.com.tr/webtv/canli-yayin';
            if (u === 'ATV' || u.startsWith('ATV ')) return 'https://www.atv.com.tr/canli-yayin';
            if (u.includes('HT SPOR')) return 'https://www.htspor.com/canli-yayin';
            if (u.includes('TV8.5') || u.includes('TV8,5')) return 'https://www.tv8bucuk.com/tv8-5-canli-yayin';
            if (u === 'TV8') return 'https://www.tv8.com.tr/canli-yayin';
            if (u.includes('BEIN SPORTS HABER') || u.includes('BEİN SPORTS HABER')) return 'https://www.youtube.com/@beINSPORTSTurkiye/live';
            if (u.includes('TBF TV') || u.includes('TBF')) return 'https://www.youtube.com/@TBF/live';
            if (u.includes('YOUTUBE')) return `https://www.youtube.com/results?search_query=${encodeURIComponent(tvName + ' canlı')}&sp=EgJAAQ%253D%253D`;
            return '';
        }

        function omega_GetTvBadgeClass(tvName) {
            const u = String(tvName || '').toUpperCase();
            if (u.includes('BEIN') || u.includes('BEİN')) return 'bein';
            if (u.includes('S SPORT')) return 'ssport';
            if (u.includes('TIVIBU') || u.includes('TİVİBU')) return 'tivibu';
            if (u.includes('TRT')) return 'trt';
            if (u.includes('TABII') || u.includes('TABİİ')) return 'tabii';
            if (u.includes('HT SPOR')) return 'htspor';
            if (u.includes('A SPOR') || u === 'ATV') return 'trt';
            if (u.includes('SMART')) return 'smart';
            if (u.includes('EXXEN') || u.includes('TV8')) return 'exxen';
            if (u.includes('PRIME')) return 'prime';
            if (u.includes('IDMAN') || u.includes('CBC')) return 'idman';
            if (u.includes('YOUTUBE') || u.includes('TBF')) return 'yt';
            return 'foreign';
        }

        function omega_RenderSingleTvItem(tv) {
            const safeTv = String(tv || '').replace(/"/g, '').trim();
            if (!safeTv) return '';
            const cls = omega_GetTvBadgeClass(safeTv);
            const freeUrl = omega_GetFreeChannelUrl(safeTv);
            if (freeUrl) {
                const safeHref = freeUrl.replace(/'/g, "\\'");
                return `<button type="button" class="badge-match-tv ${cls} is-free" title="${safeTv} — Ücretsiz Canlı İzle" onclick="omega_OpenFreeTv(event, '${safeHref}')"><span>${safeTv}</span><i class="fa-solid fa-arrow-up-right-from-square"></i></button>`;
            }
            return `<span class="badge-match-tv ${cls}" title="${safeTv}">${safeTv}</span>`;
        }

        function omega_OpenFreeTv(event, url) {
            if (event) event.stopPropagation();
            if (url) window.open(url, '_blank', 'noopener');
        }

        function omega_ToggleExtraStreams(event, btn) {
            if (event) event.stopPropagation();
            const wrap = btn?.closest('.match-stream-more-wrap');
            if (!wrap) return;
            const wasOpen = wrap.classList.contains('open');
            document.querySelectorAll('.match-stream-more-wrap.open').forEach(el => el.classList.remove('open'));
            if (!wasOpen) wrap.classList.add('open');
        }

        document.addEventListener('click', (event) => {
            if (!event.target.closest('.match-stream-more-wrap')) {
                document.querySelectorAll('.match-stream-more-wrap.open').forEach(el => el.classList.remove('open'));
            }
        });

        function omega_RenderMatchStreamActions(mID, matchTitle, leagueName, tvChannel, isNesine) {
            const ytMatch = omega_MatchLiveYouTube(matchTitle);
            const showNesine = Boolean(isNesine);

            const freeItems = [];
            const paidItems = [];

            if (ytMatch) {
                const chName = String(ytMatch.channelName || 'YouTube');
                const isTrt = /TRT|A SPOR|HT SPOR/i.test(chName);
                if (isTrt) {
                    freeItems.push(`<button type="button" class="btn-match-trt" title="${chName.replace(/"/g,'')} Canlı İzle" onclick="omega_PlayMatchedYt(event, '${ytMatch.embedUrl}')">${chName.slice(0, 12)}</button>`);
                } else {
                    freeItems.push(`<button type="button" class="btn-match-yt live" title="Canlı Yayın: ${chName.replace(/"/g,'')}" onclick="omega_PlayMatchedYt(event, '${ytMatch.embedUrl}')"><i class="fa-brands fa-youtube"></i><span>${chName.slice(0, 10)}</span></button>`);
                }
            }

            const rawTv = String(tvChannel || '').trim();
            if (rawTv && !/yayın yok|yayin yok/i.test(rawTv)) {
                const tvList = rawTv.split(',').map(s => s.trim()).filter(s => s && !/idman\s*tv|cbc\s*sport/i.test(s)).slice(0, 4);
                tvList.forEach(tv => {
                    const html = omega_RenderSingleTvItem(tv);
                    if (!html) return;
                    if (omega_GetFreeChannelUrl(tv)) {
                        freeItems.push(html);
                    } else {
                        paidItems.push(html);
                    }
                });
            }

            if (showNesine) {
                freeItems.push(`<button type="button" class="btn-match-nesine" title="Nesine Canlı İzle (Ücretsiz)" onclick="omega_OpenNesineMatch(event)"><img src="assets/icons/nesine-logo.jpg" alt="Nesine"></button>`);
            }

            const ordered = [...freeItems, ...paidItems];
            if (!ordered.length) return '';

            if (ordered.length === 1) {
                return `<div class="match-stream-actions">${ordered[0]}</div>`;
            }

            const primary = ordered[0];
            const extras = ordered.slice(1);
            return `
                <div class="match-stream-actions">
                    ${primary}
                    <div class="match-stream-more-wrap">
                        <button type="button" class="btn-match-more" title="Diğer yayınlar (${extras.length})" onclick="omega_ToggleExtraStreams(event, this)">+${extras.length}<i class="fa-solid fa-chevron-down"></i></button>
                        <div class="match-stream-more-menu">
                            ${extras.map(item => `<div class="match-stream-more-item">${item}</div>`).join('')}
                        </div>
                    </div>
                </div>`;
        }

        function omega_PlayMatchedYt(event, embedUrl) {
            if (event) event.stopPropagation();
            if (typeof window.omega_PlayMatchStream === 'function') {
                window.omega_PlayMatchStream(embedUrl, false);
            }
        }

        async function omega_FetchYtLiveApi(query = '') {
            const qParam = query ? `?q=${encodeURIComponent(query)}` : '';
            const endpoints = [`/api/yt-live${qParam}`, `https://thematrika.vercel.app/api/yt-live${qParam}`];
            for (const url of endpoints) {
                try {
                    const r = await fetch(url, { cache: 'no-store' });
                    if (!r.ok) continue;
                    const j = await r.json();
                    if (j && j.ok && Array.isArray(j.streams)) return j.streams;
                } catch (_) {}
            }
            return [];
        }

        async function omega_SearchMatchYt(event, matchTitle) {
            if (event) event.stopPropagation();
            const btn = event?.currentTarget;
            if (btn) btn.style.opacity = '0.5';
            const streams = await omega_FetchYtLiveApi(matchTitle);
            if (btn) btn.style.opacity = '1';
            if (streams.length && typeof window.omega_PlayMatchStream === 'function') {
                window.omega_PlayMatchStream(streams[0].embedUrl, false);
            } else {
                const q = encodeURIComponent(String(matchTitle || '') + ' canlı');
                window.open(`https://www.youtube.com/results?search_query=${q}&sp=EgJAAQ%253D%253D`, '_blank', 'noopener');
            }
        }

        function omega_OpenNesineMatch(event) {
            if (event) event.stopPropagation();
            window.open('https://www.nesine.com/iddaa/canli-izle', '_blank', 'noopener');
        }

        (function initYtLiveScanner(){
            const refresh = async () => {
                const streams = await omega_FetchYtLiveApi('');
                if (streams.length) {
                    window.__omegaLiveYtStreams = streams;
                    if (typeof omega_ExecuteRadarFilter === 'function') omega_ExecuteRadarFilter();
                }
            };
            setTimeout(refresh, 1500);
            setInterval(refresh, 120000);
        })();

        function omega_GetMatchStreamMap() {
            try { return JSON.parse(localStorage.getItem('v19_match_streams') || '{}') || {}; } catch(_) { return {}; }
        }
        function omega_GetMatchStream(matchID) {
            return omega_GetMatchStreamMap()[matchID] || null;
        }
        function omega_WatchMatchStream(event, matchID) {
            if (event) event.stopPropagation();
            const saved = omega_GetMatchStream(matchID);
            if (saved?.url && typeof window.omega_PlayMatchStream === 'function') {
                window.omega_PlayMatchStream(saved.url, Boolean(saved.external));
                return;
            }
            const fallbackUrl = (typeof _CHANNELS_DB !== 'undefined' && _CHANNELS_DB[0]?.url) || 'https://www.canlitribun939.top/';
            window.open(fallbackUrl, '_blank', 'noopener');
        }
        function omega_OpenMatchStreamModal(event, matchID, matchTitle) {
            if (event) event.stopPropagation();
            let modal = document.getElementById('omega-match-stream-modal');
            if (!modal) {
                modal = document.createElement('div');
                modal.id = 'omega-match-stream-modal';
                modal.className = 'match-stream-modal-bg';
                modal.innerHTML = `
                    <div class="match-stream-modal-card">
                        <div class="match-stream-modal-head">
                            <b id="ms-modal-title">Maç Yayın Linki</b>
                            <button type="button" id="ms-modal-close">×</button>
                        </div>
                        <input type="text" id="ms-modal-url" class="select-supreme" style="width:100%;min-width:0;" placeholder="https://www.canlitribun939.top/...">
                        <label class="ms-modal-chk"><input type="checkbox" id="ms-modal-ext"> <span>Site içinde açılmazsa doğrudan yeni sekmede aç</span></label>
                        <div class="match-stream-modal-foot">
                            <button type="button" id="ms-modal-clear" class="ms-btn-sec">Temizle</button>
                            <button type="button" id="ms-modal-save" class="ms-btn-pri">Kaydet ve İzle</button>
                        </div>
                    </div>`;
                document.body.appendChild(modal);
                modal.addEventListener('click', (e) => { if (e.target === modal) modal.style.display = 'none'; });
                document.getElementById('ms-modal-close').onclick = () => { modal.style.display = 'none'; };
            }
            const cur = omega_GetMatchStream(matchID);
            document.getElementById('ms-modal-title').textContent = matchTitle || 'Maç Yayın Linki';
            const urlInp = document.getElementById('ms-modal-url');
            const extChk = document.getElementById('ms-modal-ext');
            urlInp.value = cur?.url || '';
            extChk.checked = Boolean(cur?.external);
            modal.style.display = 'flex';
            setTimeout(() => urlInp.focus(), 30);

            document.getElementById('ms-modal-save').onclick = () => {
                const map = omega_GetMatchStreamMap();
                const raw = urlInp.value.trim();
                if (raw) {
                    map[matchID] = { url: raw, external: extChk.checked };
                } else {
                    delete map[matchID];
                }
                localStorage.setItem('v19_match_streams', JSON.stringify(map));
                modal.style.display = 'none';
                omega_ExecuteRadarFilter();
                if (raw && typeof window.omega_PlayMatchStream === 'function') {
                    window.omega_PlayMatchStream(raw, extChk.checked);
                }
            };
            document.getElementById('ms-modal-clear').onclick = () => {
                const map = omega_GetMatchStreamMap();
                delete map[matchID];
                localStorage.setItem('v19_match_streams', JSON.stringify(map));
                modal.style.display = 'none';
                omega_ExecuteRadarFilter();
            };
        }
