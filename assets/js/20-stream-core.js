// ===============================
// V30 STREAM CORE
// Canlı Yayın kanal yönetimi ve 1/2/4/6 ekran matrix fonksiyonları.
// Bu dosya V30 modülerleştirme adımıdır; davranış değiştirmez.
// ===============================

function omega_OpenChannelManager() {
            document.getElementById('channel-manager-overlay').style.display = 'flex';
            setTimeout(() => { document.getElementById('channel-manager-overlay').classList.add('show-modal'); }, 10);
            omega_RenderChannelTable();
        }

        function omega_CloseChannelManager() {
            document.getElementById('channel-manager-overlay').classList.remove('show-modal');
            setTimeout(() => { document.getElementById('channel-manager-overlay').style.display = 'none'; }, 300);
        }

        const OMEGA_YT_CHANNEL_IDS = {
            '@aspor': 'UCJElRTCNEmLemgirqvsW63Q',
            '@trtspor': 'UCfYNqluOf8EbQkL44otydMw',
            '@trt1': 'UCvFudBDDILdDljN4VIZ4Msw',
            '@htspor': 'UCK3mI2lsk3LSo8PBUc8JTSw',
            '@beinsportstürkiye': 'UCPe9vNjHF1kEExT5kHwc7aw',
            '@beinsportsturkiye': 'UCPe9vNjHF1kEExT5kHwc7aw',
            '@b.leagueinternational': 'UCx4M7pOU3Yhq9VAxmEbe1Vg',
            '@baloncestosuperiornacionalpr': 'UCZOFf3DbBqAMSwmzYl8RPnA',
            '@basketballcl': 'UCZUkv6tSC5OfX54gLgjV9aw',
            '@dpbcolombia': 'UCsgwugwJ4DQXhYr2dES3EBA',
            'fiba': 'UCtInrnU3QbWqFGsdKT1GZtg',
            '@fiba': 'UCtInrnU3QbWqFGsdKT1GZtg',
            '@mpblofficial': 'UCbxiLsJzOnnpDOZSwB5HWUQ',
            '@nbl': 'UCQOt5-Mc5m03JCO_W9SWySA',
            '@onesportsphl': 'UCXDG9ue-emCN8Ad3h7lERqQ',
            '@pleagueofficial': 'UCBGpG-uiIlxb348HZrEprEA',
            '@tbf': 'UC0BH4JA92bO7AOtqOWBNqdg',
            '@nblpilipinas': 'UCJDBLldRGVJPEvyjJdSHefw',
            '@euroleague': 'UCGr3nR_XH9r6E5b09ZJAT9w',
            '@fiba3x3': 'UC7LpyJP5fupiJu2CdzRQheg'
        };

        const OMEGA_YT_EMBED_PARAMS = "autoplay=1&rel=0&playsinline=1&enablejsapi=1";

        function omega_NormalizeStreamUrl(raw) {
            let url = String(raw || '').trim();
            if (!url) return '';
            if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
            if (/youtube\.com\/embed\/live_stream/i.test(url)) {
                return url.includes('enablejsapi=1') ? url : url + (url.includes('?') ? '&' : '?') + OMEGA_YT_EMBED_PARAMS;
            }
            const chanIdMatch = url.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/i);
            if (chanIdMatch && chanIdMatch[1]) {
                return "https://www.youtube.com/embed/live_stream?channel=" + chanIdMatch[1] + "&" + OMEGA_YT_EMBED_PARAMS;
            }
            const handleMatch = url.match(/youtube\.com\/(@?[^/?#]+)/i);
            if (handleMatch && handleMatch[1]) {
                let key = handleMatch[1];
                try { key = decodeURIComponent(key); } catch(_) {}
                const mappedId = OMEGA_YT_CHANNEL_IDS[key.toLowerCase()];
                if (mappedId) {
                    return "https://www.youtube.com/embed/live_stream?channel=" + mappedId + "&" + OMEGA_YT_EMBED_PARAMS;
                }
            }
            const ytMatch = url.match(/(?:youtu\.be\/|(?:www\.|m\.)?youtube\.com\/(?:embed\/|v\/|live\/|shorts\/|watch\?v=|watch\?.+&v=))([A-Za-z0-9_-]{11})/);
            if (ytMatch && ytMatch[1] && ytMatch[1] !== 'live_stream') {
                url = "https://www.youtube.com/embed/" + ytMatch[1] + "?" + OMEGA_YT_EMBED_PARAMS;
            }
            return url;
        }

        window.omega_ToggleStreamMute = function(id, btn) {
            const fr = document.getElementById('s-fr-' + id);
            if (!fr || !fr.contentWindow) return;
            const muted = btn && btn.dataset.muted === '1';
            const cmd = muted ? 'unMute' : 'mute';
            try {
                fr.contentWindow.postMessage(JSON.stringify({ event: 'command', func: cmd, args: '' }), '*');
                if (btn) {
                    btn.dataset.muted = muted ? '0' : '1';
                    btn.innerHTML = muted ? '<i class="fa-solid fa-volume-high"></i>' : '<i class="fa-solid fa-volume-xmark"></i>';
                    btn.style.color = muted ? '#f8fafc' : '#ef4444';
                }
            } catch (_) {}
        };

        function omega_MatchYtHandleStream(rawUrl, streams) {
            const m = String(rawUrl || '').match(/youtube\.com\/(@[^/?#]+)/i);
            if (!m || !Array.isArray(streams)) return '';
            const target = decodeURIComponent(m[1]).toLowerCase();
            const hit = streams.find(s => String(s?.channelHandle || '').toLowerCase() === target && s?.embedUrl);
            return hit ? hit.embedUrl : '';
        }

        (function seedDefaultCanliTribun(){
            try {
                if (typeof _CHANNELS_DB === 'undefined' || !Array.isArray(_CHANNELS_DB)) return;
                if (localStorage.getItem('v19_canlitribun_seeded_v1') !== '1') {
                    const defaultUrl = 'https://www.canlitribun939.top/';
                    if (!_CHANNELS_DB.some(ch => String(ch.url || '').includes('canlitribun'))) {
                        _CHANNELS_DB.unshift({ id: Date.now(), name: 'Canlı Tribün', url: defaultUrl });
                    }
                    localStorage.setItem('v19_canlitribun_seeded_v1', '1');
                }
                if (localStorage.getItem('v19_official_tv_seeded_v1') !== '1') {
                    const extras = [
                        { id: Date.now() + 1, name: 'TRT 1', url: 'https://www.trtizle.com/canli/tv/trt-1' },
                        { id: Date.now() + 2, name: 'TRT Spor', url: 'https://www.trtizle.com/canli/tv/trt-spor' },
                        { id: Date.now() + 3, name: 'A Spor (YouTube)', url: 'https://www.youtube.com/@aspor/live' }
                    ];
                    extras.forEach(ex => {
                        if (!_CHANNELS_DB.some(ch => String(ch.name || '').toLowerCase() === ex.name.toLowerCase())) {
                            _CHANNELS_DB.push(ex);
                        }
                    });
                    localStorage.setItem('v19_official_tv_seeded_v1', '1');
                }
                localStorage.setItem('v19_channels', JSON.stringify(_CHANNELS_DB));
            } catch(_) {}
        })();

        function omega_AddCustomChannel() {
            const nameEl = document.getElementById('new-ch-name');
            const urlEl = document.getElementById('new-ch-url');
            const chName = (nameEl?.value || '').trim();
            const chUrl = omega_NormalizeStreamUrl(urlEl?.value || '');
            if(!chName || !chUrl) return;
            _CHANNELS_DB.push({ id: Date.now(), name: chName, url: chUrl });
            localStorage.setItem('v19_channels', JSON.stringify(_CHANNELS_DB));
            if (nameEl) nameEl.value = "";
            if (urlEl) urlEl.value = "";
            omega_RenderChannelTable();
            omega_UpdateMatrixDropdowns();
        }

        function omega_DeleteCustomChannel(index) {
            _CHANNELS_DB.splice(index, 1);
            localStorage.setItem('v19_channels', JSON.stringify(_CHANNELS_DB));
            omega_RenderChannelTable();
            omega_UpdateMatrixDropdowns();
        }

        function omega_RenderChannelTable() {
            const tbody = document.getElementById('channel-table-body');
            let rowsHtml = "";
            if(_CHANNELS_DB.length === 0) {
                rowsHtml = `<tr><td colspan="3" style="text-align:center; padding:30px; color:var(--muted); font-weight:700;">Sistemde kayıtlı kanal bulunamadı.</td></tr>`;
            } else {
                _CHANNELS_DB.forEach((ch, index) => {
                    rowsHtml += `
                        <tr>
                            <td style="font-weight:900; color:var(--gold); padding:12px;">${ch.name}</td>
                            <td style="font-family:'JetBrains Mono'; font-size:0.85em; color:var(--muted); word-break:break-all; padding:12px;">${ch.url}</td>
                            <td style="text-align:right; padding:12px;">
                                <button onclick="omega_DeleteCustomChannel(${index})" style="background:var(--red); border:none; padding:6px 15px; border-radius:6px; color:#fff; cursor:pointer; font-weight:bold;">SİL</button>
                            </td>
                        </tr>`;
                });
            }
            tbody.innerHTML = rowsHtml;
        }

        function omega_UpdateMatrixDropdowns() {
            let optionsHtml = `<option value="">KANAL SEÇ...</option>`;
            _CHANNELS_DB.forEach(ch => {
                optionsHtml += `<option value="${ch.url}">${ch.name}</option>`;
            });
            document.querySelectorAll('.matrix-channel-select').forEach(selectElem => {
                const prevVal = selectElem.value;
                selectElem.innerHTML = optionsHtml;
                selectElem.value = prevVal;
            });
        }

        function omega_FullscreenIframe(id) {
            const iframe = document.getElementById('s-fr-' + id);
            if (!iframe) return;
            if (iframe.requestFullscreen) iframe.requestFullscreen();
            else if (iframe.webkitRequestFullscreen) iframe.webkitRequestFullscreen();
            else if (iframe.msRequestFullscreen) iframe.msRequestFullscreen();
        }

        function omega_BuildStreamMatrix(numScreens) {
            numScreens = Number(numScreens || 1);
            if (![1,2,4,6].includes(numScreens)) numScreens = 1;
            const now = Date.now();
            if (window.__v523_stream_building && window.__v523_stream_building.layout === numScreens && now - window.__v523_stream_building.ts < 120) return;
            window.__v523_stream_building = { layout: numScreens, ts: now };

            const scrollY = window.scrollY || window.pageYOffset || 0;

            _ACTIVE_LAYOUT = numScreens;
            localStorage.setItem('v49_stream_layout', numScreens);

            const gridContainer = document.getElementById('omega-matrix-grid');
            if (!gridContainer) return;

            gridContainer.className = `stream-master-grid active m-lay-${numScreens}`;

            document.querySelectorAll('.btn-stream-layout').forEach(b => b.classList.remove('active'));
            const clickedBtn = document.getElementById('lay-btn-' + numScreens);
            if(clickedBtn) clickedBtn.classList.add('active');

            let optionsHtml = `<option value="">KANAL SEÇ...</option>`;
            _CHANNELS_DB.forEach(ch => {
                optionsHtml += `<option value="${ch.url}">${ch.name}</option>`;
            });

            const blocks = [];
            for(let i=1; i<=numScreens; i++) {
                let savedUrl = omega_NormalizeStreamUrl(_ACTIVE_STREAMS[i-1] || "");
                if (savedUrl && savedUrl !== _ACTIVE_STREAMS[i-1]) {
                    _ACTIVE_STREAMS[i-1] = savedUrl;
                    try { localStorage.setItem('v19_streams', JSON.stringify(_ACTIVE_STREAMS)); } catch(_) {}
                }
                blocks.push(`
                    <div class="matrix-unit">
                        <div class="matrix-nav">
                            <select id="s-sel-${i}" class="matrix-channel-select select-supreme" style="padding:6px; min-width:120px; font-size:11px" onchange="omega_LoadChannelToInput(${i})">
                                ${optionsHtml}
                            </select>
                            <input id="s-in-${i}" value="${savedUrl}" onkeydown="if(event.key==='Enter'){event.preventDefault();omega_LaunchStreamUnit(${i});}" style="flex:1; background:#000; border:1px solid #333; color:#fff; padding:8px; border-radius:4px; font-size:11px;" placeholder="Yayın URL...">
                            <button onclick="omega_LaunchStreamUnit(${i})" style="background:var(--green); border:none; padding:0 12px; border-radius:4px; font-weight:800; cursor:pointer;">İZLE</button>
                            <button onclick="omega_ToggleStreamMute(${i}, this)" title="Sesi Aç / Kapat" style="background:#272727; color:#f8fafc; border:none; padding:0 10px; border-radius:4px; cursor:pointer;"><i class="fa-solid fa-volume-high"></i></button>
                            <button onclick="omega_OpenExternalStream(${i})" title="Yeni Sekmede Aç" style="background:#272727; color:#f8fafc; border:none; padding:0 10px; border-radius:4px; cursor:pointer;"><i class="fa-solid fa-arrow-up-right-from-square"></i></button>
                            <button onclick="omega_FullscreenIframe(${i})" style="background:#272727; color:var(--blue-accent); border:none; padding:0 12px; border-radius:4px; cursor:pointer;"><i class="fa-solid fa-expand"></i></button>
                            <button onclick="omega_TerminateStreamUnit(${i})" style="background:var(--red); color:#fff; border:none; padding:0 12px; border-radius:4px; cursor:pointer;"><i class="fa-solid fa-xmark"></i></button>
                        </div>
                        <iframe id="s-fr-${i}" style="flex:1; border:none; background:#000000;" src="${savedUrl || 'about:blank'}" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-read; clipboard-write; web-share" allowfullscreen></iframe>
                    </div>`);
            }

            gridContainer.innerHTML = blocks.join('');
            window.scrollTo({ top: scrollY, left: 0, behavior: 'auto' });
            if (typeof omega_RenderYtLiveShelf === 'function') omega_RenderYtLiveShelf();
        }

        function omega_LoadChannelToInput(id) {
            const selectElem = document.getElementById('s-sel-' + id);
            const inputElem = document.getElementById('s-in-' + id);
            if(selectElem.value) {
                inputElem.value = selectElem.value;
                omega_LaunchStreamUnit(id);
            }
        }

        function omega_OpenExternalStream(id) {
            const raw = document.getElementById('s-in-' + id)?.value || _ACTIVE_STREAMS[id - 1] || '';
            const url = omega_NormalizeStreamUrl(raw);
            if (url) window.open(url, '_blank', 'noopener');
        }

        async function omega_LaunchStreamUnit(id) {
            const inputEl = document.getElementById('s-in-' + id);
            let url = omega_NormalizeStreamUrl(inputEl ? inputEl.value : '');
            if (!url) return;
            if (/youtube\.com\/@[^/?#]+/i.test(url)) {
                let resolved = omega_MatchYtHandleStream(url, window.__omegaLiveYtStreams);
                if (!resolved && typeof omega_FetchYtLiveApi === 'function') {
                    const list = await omega_FetchYtLiveApi('');
                    if (list.length) window.__omegaLiveYtStreams = list;
                    resolved = omega_MatchYtHandleStream(url, list);
                }
                if (resolved) url = resolved;
            }
            if (inputEl) inputEl.value = url;
            const fr = document.getElementById('s-fr-' + id);
            if (fr) fr.src = url;
            _ACTIVE_STREAMS[id-1] = url;
            localStorage.setItem('v19_streams', JSON.stringify(_ACTIVE_STREAMS));
            if (typeof omega_RenderYtLiveShelf === 'function') omega_RenderYtLiveShelf();
        }

        window.omega_PlayMatchStream = function(customUrl, forceExternal) {
            const fallbackUrl = (typeof _CHANNELS_DB !== 'undefined' && _CHANNELS_DB[0]?.url) || 'https://www.canlitribun939.top/';
            const targetUrl = omega_NormalizeStreamUrl(customUrl || fallbackUrl);
            if (!targetUrl) return;
            if (forceExternal) {
                window.open(targetUrl, '_blank', 'noopener');
                return;
            }
            if (typeof omega_SwitchMainTab === 'function') {
                omega_SwitchMainTab('stream', document.getElementById('nav-stream'));
            } else {
                location.hash = '#stream';
            }
            setTimeout(() => {
                if (typeof omega_BootStreamV49 === 'function') omega_BootStreamV49(false);
                const in1 = document.getElementById('s-in-1');
                if (in1) {
                    in1.value = targetUrl;
                    omega_LaunchStreamUnit(1);
                }
            }, 60);
        };

        function omega_TerminateStreamUnit(id) {
            document.getElementById('s-sel-' + id).value = "";
            document.getElementById('s-in-' + id).value = "";
            document.getElementById('s-fr-' + id).src = "about:blank";
            _ACTIVE_STREAMS[id-1] = "";
            localStorage.setItem('v19_streams', JSON.stringify(_ACTIVE_STREAMS));
            if (typeof omega_RenderYtLiveShelf === 'function') omega_RenderYtLiveShelf();
        }


function omega_BootStreamV49(forceOne = false) {
    const grid = document.getElementById('omega-matrix-grid');
    if (!grid) return;

    const currentTab = String(location.hash || '').replace('#','').split('/')[0];
    const streamVisible = currentTab === 'stream'
        || document.body.classList.contains('omega-tab-stream')
        || document.getElementById('omega-stream-block')?.style.display === 'block';

    if (!streamVisible && !forceOne) return;

    const saved = parseInt(localStorage.getItem('v49_stream_layout') || String(_ACTIVE_LAYOUT || 1), 10);
    const layout = [1,2,4,6].includes(saved) ? saved : 1;

    // V523: forceOne artık 1 ekrana sıfırlamaz. Eski router hâlâ forceOne=true çağırsa bile
    // kullanıcı 2/4/6 seçimini korur; sadece boş/uyumsuz grid varsa yeniden basar.
    if (!grid.children.length || !grid.classList.contains('m-lay-' + layout)) {
        omega_BuildStreamMatrix(layout);
    }

    window.__v523_stream_ready = true;
    document.documentElement.classList.remove('v536-stream-preboot');
    document.documentElement.classList.remove('v534-stream-preboot');
    if (typeof omega_LoadYtLiveShelf === 'function') omega_LoadYtLiveShelf(false);
}

window.addEventListener('hashchange', () => {
    const tab = String(location.hash || '').replace('#','').split('/')[0];
    if (tab === 'stream') {
        setTimeout(() => omega_BootStreamV49(false), 30);
    }
});


/* ===============================
   V534 STREAM LAYOUT HARD GUARD
   F5 sonrası 1 ekran flash'ını gizler ve seçili layout'u korur.
================================ */
(function(){
    function savedLayout(){
        const n = parseInt(localStorage.getItem('v49_stream_layout') || '1', 10);
        return [1,2,4,6].includes(n) ? n : 1;
    }

    document.addEventListener('click', function(e){
        const btn = e.target.closest('.btn-stream-layout');
        if (!btn || !btn.id) return;
        const m = btn.id.match(/lay-btn-(\d+)/);
        if (m) {
            const n = parseInt(m[1], 10);
            if ([1,2,4,6].includes(n)) {
                try { localStorage.setItem('v49_stream_layout', String(n)); } catch {}
            }
        }
    }, true);

    document.addEventListener('DOMContentLoaded', function(){
        const key = String(location.hash || '').replace(/^#\/?/, '').split('/')[0];
        if (key === 'stream') {
            setTimeout(function(){
                if (typeof window.omega_BootStreamV49 === 'function') window.omega_BootStreamV49(false);
                document.documentElement.classList.remove('v534-stream-preboot');
            }, 0);
            setTimeout(function(){
                const grid = document.getElementById('omega-matrix-grid');
                const n = savedLayout();
                if (grid && !grid.classList.contains('m-lay-' + n) && typeof window.omega_BuildStreamMatrix === 'function') {
                    window.omega_BuildStreamMatrix(n);
                }
                document.documentElement.classList.remove('v534-stream-preboot');
            }, 90);
        }
    });
})();


/* ===============================
   V536 STREAM LAYOUT HARD GUARD
   F5 sonrası 1 ekran flash'ını gizler ve seçili layout'u korur.
================================ */
(function(){
    function savedLayout(){
        const n = parseInt(localStorage.getItem('v49_stream_layout') || '1', 10);
        return [1,2,4,6].includes(n) ? n : 1;
    }

    document.addEventListener('click', function(e){
        const btn = e.target.closest('.btn-stream-layout');
        if (!btn || !btn.id) return;
        const m = btn.id.match(/lay-btn-(\d+)/);
        if (m) {
            const n = parseInt(m[1], 10);
            if ([1,2,4,6].includes(n)) {
                try { localStorage.setItem('v49_stream_layout', String(n)); } catch {}
            }
        }
    }, true);

    document.addEventListener('DOMContentLoaded', function(){
        const key = String(location.hash || '').replace(/^#\/?/, '').split('/')[0];
        if (key === 'stream') {
            setTimeout(function(){
                if (typeof window.omega_BootStreamV49 === 'function') window.omega_BootStreamV49(false);
                document.documentElement.classList.remove('v536-stream-preboot');
            }, 0);
            setTimeout(function(){
                const grid = document.getElementById('omega-matrix-grid');
                const n = savedLayout();
                if (grid && !grid.classList.contains('m-lay-' + n) && typeof window.omega_BuildStreamMatrix === 'function') {
                    window.omega_BuildStreamMatrix(n);
                }
                document.documentElement.classList.remove('v536-stream-preboot');
            }, 90);
        }
    });
})();


/* ===============================
   YOUTUBE LIVE MATCHES SHELF (#stream)
   Takip edilen YouTube kanallarından sadece o an CANLI olan
   maç ve TV yayınlarını otomatik listeler, tek tıkla ekrana açar.
================================ */
(function(){
    const YT_TRACKED_CHANNELS = [
        { handle: '@b.leagueinternational', name: 'B.LEAGUE' },
        { handle: '@BaloncestoSuperiorNacionalPR', name: 'BSN PR' },
        { handle: '@BasketballCL', name: 'BCL' },
        { handle: '@dpbcolombia', name: 'DPB Colombia' },
        { handle: 'fiba', name: 'FIBA' },
        { handle: '@MPBLOfficial', name: 'MPBL' },
        { handle: '@nbl', name: 'NBL' },
        { handle: '@OneSportsPHL', name: 'One Sports' },
        { handle: '@PLEAGUEofficial', name: 'P.LEAGUE+' },
        { handle: '@TBF', name: 'TBF' },
        { handle: '@NBLPilipinas', name: 'NBL Pilipinas' },
        { handle: '@EuroLeague', name: 'EuroLeague' },
        { handle: '@FIBA3x3', name: 'FIBA 3x3' }
    ];
    const YT_TV_HANDLES = new Set(['@aspor', '@trtspor', '@trt1', '@htspor', '@beinsportstürkiye', '@beinsportsturkiye']);
    const state = {
        streams: [],
        filter: localStorage.getItem('v1412_yt_shelf_filter') || 'match',
        collapsed: localStorage.getItem('v1412_yt_shelf_collapsed') === '1',
        showChannels: false,
        loading: false,
        lastFetch: 0,
        timer: null
    };

    function escHtml(s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getStreamGroup(s) {
        if (s && (s.group === 'tv' || s.group === 'match')) return s.group;
        const h = String(s?.channelHandle || '').toLowerCase();
        return YT_TV_HANDLES.has(h) ? 'tv' : 'match';
    }

    function findPlayingSlot(videoId) {
        if (!videoId || !Array.isArray(_ACTIVE_STREAMS)) return 0;
        const count = Number(_ACTIVE_LAYOUT || 1);
        for (let i = 0; i < count; i++) {
            if (String(_ACTIVE_STREAMS[i] || '').includes(videoId)) return i + 1;
        }
        return 0;
    }

    function pickTargetSlot() {
        const count = Number(_ACTIVE_LAYOUT || 1);
        if (count <= 1) return 1;
        for (let i = 0; i < count; i++) {
            if (!String(_ACTIVE_STREAMS[i] || '').trim()) return i + 1;
        }
        return 1;
    }

    async function fetchYtLiveList(force) {
        const q = force ? '?refresh=1' : '';
        const endpoints = [`/api/yt-live${q}`, `https://thematrika.vercel.app/api/yt-live${q}`];
        for (const url of endpoints) {
            try {
                const res = await fetch(url, { cache: 'no-store' });
                if (!res.ok) continue;
                const data = await res.json();
                if (data && data.ok && Array.isArray(data.streams)) {
                    if (data.streams.length || url.startsWith('/api/')) {
                        return data.streams;
                    }
                }
            } catch (_) {}
        }
        return Array.isArray(window.__omegaLiveYtStreams) ? window.__omegaLiveYtStreams : [];
    }

    window.omega_SetYtShelfFilter = function(filter) {
        state.filter = ['match', 'tv', 'all'].includes(filter) ? filter : 'match';
        try { localStorage.setItem('v1412_yt_shelf_filter', state.filter); } catch(_) {}
        window.omega_RenderYtLiveShelf();
    };

    window.omega_ToggleYtShelfCollapse = function() {
        state.collapsed = !state.collapsed;
        try { localStorage.setItem('v1412_yt_shelf_collapsed', state.collapsed ? '1' : '0'); } catch(_) {}
        window.omega_RenderYtLiveShelf();
    };

    window.omega_ToggleYtTrackedChannels = function() {
        state.showChannels = !state.showChannels;
        window.omega_RenderYtLiveShelf();
    };

    window.omega_PlayYtShelfItem = function(videoId, slotNum) {
        if (!videoId) return;
        const embedUrl = 'https://www.youtube.com/embed/' + encodeURIComponent(videoId) + '?' + OMEGA_YT_EMBED_PARAMS;
        const target = slotNum ? Number(slotNum) : pickTargetSlot();
        const inputEl = document.getElementById('s-in-' + target);
        if (inputEl) {
            inputEl.value = embedUrl;
            omega_LaunchStreamUnit(target);
        } else {
            omega_BuildStreamMatrix(Math.max(Number(_ACTIVE_LAYOUT || 1), target));
            setTimeout(() => {
                const inRetry = document.getElementById('s-in-' + target);
                if (inRetry) {
                    inRetry.value = embedUrl;
                    omega_LaunchStreamUnit(target);
                }
            }, 60);
        }
    };

    window.omega_RenderYtLiveShelf = function() {
        const host = document.getElementById('omega-yt-live-shelf');
        if (!host) return;

        const allowedHandles = new Set(YT_TRACKED_CHANNELS.map(c => c.handle.toLowerCase()));
        const allowedNames = new Set(YT_TRACKED_CHANNELS.map(c => c.name.toLowerCase()));
        const fakeTitleRe = /\b(live score(?:board|s)?|match tracker|score updates|press conference|2k2[4567]|nba 2k|simulation|24\/7|replay|highlights|full game|podcast|talk show|draw ceremony|reaction|watchalong)\b/i;
        const all = Array.isArray(state.streams) ? state.streams : [];
        const matchList = all.filter(s => {
            if (!s || !s.videoId || getStreamGroup(s) !== 'match') return false;
            const h = String(s.channelHandle || '').toLowerCase();
            const n = String(s.channelName || '').toLowerCase();
            if (!allowedHandles.has(h) && !allowedNames.has(n)) return false;
            if (fakeTitleRe.test(String(s.title || ''))) return false;
            return true;
        });

        if (!matchList.length) {
            host.innerHTML = '';
            host.style.display = 'none';
            return;
        }
        host.style.display = '';
        const layoutCount = Number(_ACTIVE_LAYOUT || 1);

        let bodyHtml = '';
        if (!state.collapsed) {
            if (state.loading && !matchList.length) {
                bodyHtml = `<div class="yt-live-empty">YouTube maç kanalları taranıyor...</div>`;
            } else if (!matchList.length) {
                bodyHtml = `<div class="yt-live-empty">Şu an takip edilen kanallarda canlı maç yayını yok. Maç başladığında burada otomatik görünecek.</div>`;
            } else {
                const cards = matchList.map(s => {
                    const vid = String(s.videoId || '');
                    const thumb = s.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(vid)}/hqdefault.jpg`;
                    const slot = findPlayingSlot(vid);
                    let slotButtons = '';
                    if (layoutCount > 1) {
                        const btns = [];
                        for (let i = 1; i <= layoutCount; i++) {
                            btns.push(`<button type="button" class="yt-live-slot-btn" onclick="event.stopPropagation();omega_PlayYtShelfItem('${escHtml(vid)}',${i})" title="Ekran ${i}'de aç">${i}</button>`);
                        }
                        slotButtons = `<div class="yt-live-slot-row"><span style="font-size:10px;color:#8b95a7;font-weight:700;">Ekran:</span><div style="display:flex;gap:3px;">${btns.join('')}</div></div>`;
                    }
                    return `
                        <div class="yt-live-card${slot ? ' playing' : ''}" onclick="omega_PlayYtShelfItem('${escHtml(vid)}', 0)" title="${escHtml(s.title)}">
                            <div class="yt-live-thumb-wrap">
                                <img class="yt-live-thumb" src="${escHtml(thumb)}" alt="${escHtml(s.channelName)}" loading="lazy">
                                <span class="yt-live-badge">CANLI</span>
                                ${slot ? `<span class="yt-live-playing-pill">EKRAN ${slot}</span>` : ''}
                                <span class="yt-live-ch-badge">${escHtml(s.channelName)}</span>
                            </div>
                            <div class="yt-live-card-body">
                                <div class="yt-live-card-title">${escHtml(s.title)}</div>
                                ${slotButtons}
                            </div>
                        </div>`;
                }).join('');
                bodyHtml = `<div class="yt-live-strip">${cards}</div>`;
            }
        }

        const liveHandles = new Set(matchList.map(s => String(s.channelHandle || '').toLowerCase()));
        let trackedHtml = '';
        if (state.showChannels) {
            const chips = YT_TRACKED_CHANNELS.map(ch => {
                const isLive = liveHandles.has(ch.handle.toLowerCase());
                return `<span class="yt-tracked-chip${isLive ? ' is-live' : ''}"><span class="yt-tracked-dot"></span>${escHtml(ch.name)}</span>`;
            }).join('');
            trackedHtml = `<div class="yt-tracked-bar">${chips}</div>`;
        }

        host.innerHTML = `
            <div class="yt-live-shelf-head">
                <div class="yt-live-shelf-title">
                    <span class="yt-live-pulse"></span>
                    <span>CANLI YOUTUBE MAÇLARI (${matchList.length})</span>
                </div>
                <div class="yt-live-actions">
                    <button type="button" class="yt-live-btn${state.showChannels ? ' active' : ''}" onclick="omega_ToggleYtTrackedChannels()">Takip Edilen (${YT_TRACKED_CHANNELS.length})</button>
                    <button type="button" class="yt-live-btn" onclick="omega_LoadYtLiveShelf(true)">${state.loading ? 'Taranıyor...' : 'Yenile'}</button>
                    <button type="button" class="yt-live-btn" onclick="omega_ToggleYtShelfCollapse()">${state.collapsed ? 'Göster' : 'Gizle'}</button>
                </div>
            </div>
            ${trackedHtml}
            ${bodyHtml}
        `;
    };

    // Boş alana tıklayınca duraklamış YouTube oynatıcılarındaki "Diğer videolar" / üst kaplamaları kapatıp yayına devam et
    document.addEventListener('click', function(e) {
        const streamBlock = document.getElementById('omega-stream-block');
        if (!streamBlock || streamBlock.style.display === 'none') return;
        if (e.target.closest('button, input, select, a, .yt-live-card')) return;
        const iframes = streamBlock.querySelectorAll('iframe[id^="s-fr-"]');
        iframes.forEach(fr => {
            try {
                if (fr.src && fr.src.includes('youtube.com/embed/') && fr.contentWindow) {
                    fr.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: '' }), '*');
                }
            } catch (_) {}
        });
        if (document.activeElement && document.activeElement.tagName === 'IFRAME') {
            try { document.activeElement.blur(); } catch (_) {}
        }
    });

    window.omega_LoadYtLiveShelf = async function(force) {
        const now = Date.now();
        if (state.loading) return;
        if (!force && state.streams.length && (now - state.lastFetch < 45000)) {
            window.omega_RenderYtLiveShelf();
            return;
        }
        state.loading = true;
        window.omega_RenderYtLiveShelf();
        try {
            const list = await fetchYtLiveList(Boolean(force));
            state.streams = Array.isArray(list) ? list : [];
            state.lastFetch = Date.now();
            if (state.streams.length) window.__omegaLiveYtStreams = state.streams;
        } finally {
            state.loading = false;
            window.omega_RenderYtLiveShelf();
        }
        if (!state.timer) {
            state.timer = setInterval(() => {
                const tab = String(location.hash || '').replace(/^#\/?/, '').split('/')[0];
                if (tab === 'stream') window.omega_LoadYtLiveShelf(false);
            }, 90000);
        }
    };
})();
