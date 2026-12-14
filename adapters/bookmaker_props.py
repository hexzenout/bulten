from __future__ import annotations
import re
"""
BULTEN Multi-Bookmaker Player Props & Availability Scanner (adapters/bookmaker_props.py).

Automatically scans ALL integrated, Turkish & global crypto bookmakers:
  - İddaa (adapters/iddaa.py — official Turkish bulletin)
  - 1xBet / Melbet / Linebet (adapters/xbet.py — BetB2B SSR + GetGameZip real player sub-games)
  - Stake (adapters/stake.py — SvelteKit SSR fixtureList & deep match links)
  - Gamdom (adapters/gamdom.py — OneBitTech /partidos API)
  - Holiganbet & Betsmove (shared sportsbook engine + auto-mirror discovery)
  - Turkbet & Betsat (shared sportsbook engine + auto-mirror discovery)
  - MetaWin, Rainbet & Shuffle (crypto sportsbook availability & deep links)
"""


import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

from adapters.base import DEFAULT_UA, REPO_ROOT, http_get_json, normalize_team_name, normalize_text
from adapters.gamdom import _fetch_gamdom_json
from adapters.iddaa import IddaaAdapter
from adapters.stake import STAKE_BASES, _fetch_html, _find_fixture_lists
from adapters.xbet import XBetAdapter

ODDS_SNAPSHOT_PATH = REPO_ROOT / "assets" / "data" / "odds-snapshot.json"

HOLIGAN_MIRRORS: List[str] = ["http://dub.run/holiguncel", "https://www.holiganbet7758.com"]
BETSMOVE_MIRRORS: List[str] = [f"https://www.betsmove{n}.com" for n in range(520, 625)]
TURKBET_MIRRORS: List[str] = [f"https://www.turkbet{n}.com" for n in range(520, 585)]
BETSAT_MIRRORS: List[str] = [f"https://www.betsat{n}.com" for n in range(1100, 1255)]

_PLAYER_SUBGAME_KEYWORDS: List[Tuple[str, Tuple[str, ...]]] = [
    ("points", ("points", "sayı", "puan", "player points", "oyuncu sayı")),
    ("rebounds", ("rebounds", "ribaund", "player rebounds")),
    ("assists", ("assists", "asist", "player assists")),
    ("threes", ("3-point", "three point", "üçlük", "3pt", "üç sayılık")),
    ("pra", ("points + rebounds + assists", "puan + ribaund + asist", "pra")),
    ("anytime_goal", ("goalscorer", "to score", "gol atar", "anytime goal")),
    ("shots_on_target", ("shots on target", "isabetli şut")),
    ("total_shots", ("total shots", "toplam şut", "player shots")),
    ("player_card", ("card", "booked", "kart görür", "sarı kart")),
]


def _match_sig(home: str, away: str) -> str:
    return f"{normalize_team_name(home)}|{normalize_team_name(away)}"


def _teams_match(h1: str, a1: str, h2: str, a2: str) -> bool:
    nh1, na1 = normalize_team_name(h1), normalize_team_name(a1)
    nh2, na2 = normalize_team_name(h2), normalize_team_name(a2)
    if not nh1 or not na1 or not nh2 or not na2:
        return False
    if (nh1 == nh2 and na1 == na2) or (nh1 == na2 and na1 == nh2):
        return True
    t_h1 = {w for w in nh1.split() if len(w) >= 3}
    t_a1 = {w for w in na1.split() if len(w) >= 3}
    t_h2 = {w for w in nh2.split() if len(w) >= 3}
    t_a2 = {w for w in na2.split() if len(w) >= 3}
    direct = bool(t_h1 & t_h2) and bool(t_a1 & t_a2)
    swapped = bool(t_h1 & t_a2) and bool(t_a1 & t_h2)
    return direct or swapped


def _classify_market_text(txt: str) -> Optional[str]:
    low = txt.lower()
    for mkey, kws in _PLAYER_SUBGAME_KEYWORDS:
        if any(k in low for k in kws):
            return mkey
    return None


def _discover_mirror(candidates: List[str], fallback: str) -> Tuple[str, bool]:
    for url in candidates[:3]:
        try:
            out = subprocess.check_output(
                ["curl", "-sIL", "--max-time", "2", "-A", DEFAULT_UA, url],
                timeout=3.5,
            ).decode("utf-8", "ignore")
            if "200" in out:
                return url, True
            loc = re.search(r"location:\s*(https?://[^\s\r\n]+)", out, re.I)
            if loc:
                return loc.group(1).rstrip("/"), True
        except Exception:
            continue
    return fallback, False



STAT_MARKET_KEYWORDS: Dict[str, List[str]] = {
    "corners": ["korner", "corner"],
    "cards": ["kart", "sarı kart", "kırmızı kart", "card"],
    "shots": ["şut", "isabetli şut", "shot", "shots"],
    "fouls": ["faul", "foul"],
    "offsides": ["ofsayt", "offside"],
    "throw_ins": ["taç", "throw"],
}


def classify_stat_market_name(market_name: str) -> Optional[str]:
    low = (market_name or "").strip().lower()
    if not low:
        return None
    for key, kws in STAT_MARKET_KEYWORDS.items():
        if any(kw in low for kw in kws):
            return key
    return None


def extract_iddaa_stat_markets(eid: str, murl: str = "https://www.iddaa.com/program") -> List[Dict[str, Any]]:
    """
    Extracts corners, cards, shots, fouls, offsides, and throw-in markets from an Iddaa event payload.
    """
    if not eid or not str(eid).isdigit():
        return []
    det = http_get_json(f"https://sportsbookv2.iddaa.com/sportsbook/event/{eid}", timeout=6.0) or {}
    mkts = ((det.get("data") or {}).get("m") or [])
    results: List[Dict[str, Any]] = []
    for m in mkts:
        if not isinstance(m, dict):
            continue
        m_title = str(m.get("mn") or m.get("n") or m.get("name") or "").strip()
        m_key = classify_stat_market_name(m_title)
        sov = m.get("sov")
        try:
            line_val = float(sov) if sov is not None else None
        except Exception:
            line_val = None
        for o in (m.get("o") or []):
            if not isinstance(o, dict):
                continue
            oname = str(o.get("n") or "").strip()
            resolved_key = m_key or classify_stat_market_name(oname)
            if not resolved_key:
                continue
            try:
                odd_val = round(float(o.get("odd")), 2)
            except Exception:
                continue
            if odd_val >= 1.05:
                results.append({
                    "eventId": str(eid),
                    "marketType": resolved_key,
                    "marketName": m_title or oname,
                    "selection": oname,
                    "line": line_val,
                    "odd": odd_val,
                    "url": murl,
                })
    return results


def _player_name_keys(raw_name: str) -> List[str]:
    cleaned = re.sub(r"\(.*?\)", "", str(raw_name or "")).strip()
    if "," in cleaned:
        parts = [p.strip() for p in cleaned.split(",", 1)]
        if len(parts) == 2 and parts[0] and parts[1]:
            cleaned = f"{parts[1]} {parts[0]}"
    pnorm = normalize_text(cleaned)
    if len(pnorm) < 4:
        return []
    keys = [pnorm]
    toks = [t for t in pnorm.split() if t]
    if len(toks) >= 3:
        for cand in (f"{toks[0]} {toks[-1]}", f"{toks[-2]} {toks[-1]}", f"{toks[0]} {toks[1]}", f"{toks[-1]} {toks[-2]}"):
            if len(cand) >= 5 and cand not in keys:
                keys.append(cand)
    return keys


def _store_exact_prop(
    prop_odds: Dict[Tuple[str, str, float], Dict[str, Any]],
    raw_player: str,
    mkey: str,
    line_val: float,
    over_odd: Optional[float],
    under_odd: Optional[float],
    url: str,
) -> None:
    keys = _player_name_keys(raw_player)
    if not keys:
        return
    lk = round(float(line_val), 1)
    for idx, pk in enumerate(keys):
        tup = (pk, mkey, lk)
        existing = prop_odds.get(tup)
        if existing is None:
            if over_odd is None and under_odd is None:
                continue
            prop_odds[tup] = {
                "line": lk,
                "overOdd": over_odd,
                "underOdd": under_odd,
                "url": url,
            }
        elif idx == 0:
            if over_odd is not None:
                existing["overOdd"] = over_odd
            if under_odd is not None:
                existing["underOdd"] = under_odd


def _scan_iddaa_matches() -> Tuple[List[Dict[str, Any]], Dict[Tuple[str, str, float], Dict[str, Any]]]:
    import time as _time
    matches: List[Dict[str, Any]] = []
    prop_odds: Dict[Tuple[str, str, float], Dict[str, Any]] = {}
    seen = set()
    fb_eids: List[Tuple[int, int, str, str]] = []
    bk_eids: List[Tuple[int, int, str, str]] = []
    try:
        comp_payload = http_get_json("https://sportsbookv2.iddaa.com/sportsbook/competitions", timeout=7.0) or {}
        comp_map: Dict[str, str] = {}
        for c in (comp_payload.get("data") or []):
            if isinstance(c, dict) and c.get("i") is not None:
                comp_map[str(c["i"])] = str(c.get("n") or "").lower()

        target_kw = (
            "nba", "amerika basketbol", "euroleague", "eurolig", "süper lig", "super lig", "premier",
            "laliga", "la liga", "serie a", "bundesliga", "ligue 1",
            "şampiyonlar", "sampiyonlar", "avrupa ligi", "konferans",
            "championship", "eredivisie", "hollanda", "portekiz", "primeira",
            "fa cup",
        )
        now_sec = int(_time.time())
        for sp_code, sp_name, sp_slug in ((1, "football", "futbol"), (2, "basketball", "basketbol")):
            payload = http_get_json(
                f"https://sportsbookv2.iddaa.com/sportsbook/events?st={sp_code}&type=0&version=0",
                timeout=8.0,
            ) or {}
            evs = ((payload.get("data") or {}).get("events") or [])
            for ev in evs:
                if not isinstance(ev, dict):
                    continue
                h = str(ev.get("hn") or "").strip()
                a = str(ev.get("an") or "").strip()
                eid = str(ev.get("i") or "").strip()
                if not h or not a:
                    continue
                ts = int(ev.get("d") or 0)
                if ts and (ts < now_sec - 7200 or ts > now_sec + 96 * 3600):
                    continue
                cname = comp_map.get(str(ev.get("ci") or ""), "")
                if any(bad in cname for bad in ("u19", "u20", "u21", "amatör", "rezerv")):
                    continue
                sig = _match_sig(h, a)
                url = f"https://www.iddaa.com/program/{sp_slug}"
                if sig not in seen:
                    seen.add(sig)
                    matches.append({
                        "id": eid,
                        "home": h,
                        "away": a,
                        "sport": sp_name,
                        "url": url,
                    })
                mcnt = int(ev.get("mc") or ev.get("mbc") or len(ev.get("m") or []))
                is_prio = 1 if any(k in cname for k in target_kw) else 0
                if eid.isdigit() and (is_prio or mcnt >= 6 or sp_code == 2):
                    bucket = bk_eids if sp_code == 2 else fb_eids
                    bucket.append((is_prio, mcnt, eid, url))

        fb_eids.sort(key=lambda x: (x[0], x[1]), reverse=True)
        bk_eids.sort(key=lambda x: (x[0], x[1]), reverse=True)
        eids_to_scan = fb_eids[:65] + bk_eids[:25]

        IDDAA_PLAYER_ST_MAP = {
            12: "anytime_goal",
            797: "assists",
            852: "total_shots",
            799: "shots_on_target",
            794: "player_card",
            831: "points",
            832: "rebounds",
            833: "assists",
            834: "steals",
            835: "blocks",
            836: "threes",
        }
        plus_re = re.compile(r"\s+(\d+)\+\s*$")

        def _inspect_iddaa_event(item: Tuple[int, int, str, str]) -> List[Tuple[str, str, float, float, str]]:
            _prio, _mcnt, eid, murl = item
            det = http_get_json(f"https://sportsbookv2.iddaa.com/sportsbook/event/{eid}", timeout=6.0) or {}
            mkts = ((det.get("data") or {}).get("m") or [])
            found: List[Tuple[str, str, float, float, str]] = []
            for m in mkts:
                if not isinstance(m, dict):
                    continue
                st_code = m.get("st")
                mtype = IDDAA_PLAYER_ST_MAP.get(st_code)
                if not mtype:
                    continue
                outs = m.get("o") or []
                for o in outs:
                    if not isinstance(o, dict):
                        continue
                    oname = str(o.get("n") or "").strip()
                    odd_v = o.get("odd")
                    if not oname:
                        continue
                    try:
                        fv = float(odd_v)
                    except Exception:
                        continue
                    if not (1.04 <= fv <= 30.0):
                        continue
                    pm = plus_re.search(oname)
                    if pm:
                        cnt = int(pm.group(1))
                        line_v = round(cnt - 0.5, 1)
                        clean_name = oname[:pm.start()].strip()
                    else:
                        line_v = 0.5
                        clean_name = oname
                    if len(clean_name) >= 4:
                        found.append((clean_name, mtype, line_v, round(fv, 2), murl))
            return found

        with ThreadPoolExecutor(max_workers=10) as pool:
            for rows in pool.map(_inspect_iddaa_event, eids_to_scan[:85]):
                for raw_player, mkey, lval, o_odd, murl in rows:
                    _store_exact_prop(prop_odds, raw_player, mkey, lval, o_odd, None, murl)
    except Exception:
        pass
    return matches, prop_odds


def _scan_1xbet_player_props() -> Tuple[List[Dict[str, Any]], Dict[Tuple[str, str, float], Dict[str, Any]]]:
    open_matches: List[Dict[str, Any]] = []
    prop_odds: Dict[Tuple[str, str, float], Dict[str, Any]] = {}
    by_live = "https://refpa05287.com/L?tag=d_1320643m_15789c_&site=1320643&ad=15789&r=tr/"
    try:
        xb = XBetAdapter()
        base, gr, ref, fc = xb._discover_mirror()
        games: List[Dict[str, Any]] = []
        seen_gids = set()
        for sp, sid in (("football", 1), ("basketball", 3)):
            v3_games = xb._fetch_topgames_v3(base, gr, ref, fc, sport_id=sid, count=85) or []
            for g in v3_games:
                gid = str(g.get("id") or "")
                if gid and gid not in seen_gids:
                    seen_gids.add(gid)
                    g["sport"] = sp
                    games.append(g)
            ssr_games = xb._fetch_ssr_games(base, sp, sid) or []
            for g in ssr_games:
                gid = str(g.get("id") or "")
                if gid and gid not in seen_gids:
                    seen_gids.add(gid)
                    g["sport"] = sp
                    games.append(g)

        for g in games:
            gid = str(g.get("id") or "")
            home = str(g.get("home") or "").strip()
            away = str(g.get("away") or "").strip()
            if not gid or not home or not away:
                continue
            sp_path = "basketball" if g.get("sport") == "basketball" else "football"
            open_matches.append({
                "id": gid,
                "home": home,
                "away": away,
                "url": by_live,
                "sport": sp_path,
            })

        # (market_key, line_mode, over_type, under_type)
        XBET_FB_GT52 = {
            119: ("anytime_goal", 0.5, 5869, 5870),
            737: ("goals_2plus", 1.5, 1444, 1445),
            2732: ("assists", 0.5, 3545, 3546),
            3201: ("player_card", 0.5, 4365, 4366),
            3217: ("shots_on_target", "param", 4416, 4417),
            3357: ("total_shots", "param", 4650, 4651),
        }
        XBET_BK_GT52 = {
            850: ("points", "param", 1807, 1806),
            3355: ("points", "int_plus", 4649, None),
            749: ("rebounds", "param", 1489, 1490),
            751: ("assists", "param", 1491, 1492),
            755: ("threes", "param", 1495, 1496),
            11293: ("threes", "int_plus", 15979, None),
            7035: ("pts_reb", "param", 5671, 5672),
            7037: ("pts_ast", "param", 5673, 5674),
            8073: ("ast_reb", "param", 7141, 7142),
            11481: ("pra", "param", 16427, 16428),
            11473: ("steals", "param", 16415, 16416),
            11477: ("blocks", "param", 16421, 16422),
            11475: ("stl_blk", "param", 16418, 16419),
            8057: ("dd", 0.5, 7115, None),
            9124: ("td", 0.5, 9298, None),
        }

        def _inspect_v3_props(g: Dict[str, Any]) -> List[Tuple[str, str, float, Optional[float], Optional[float], str]]:
            gid = str(g.get("id") or "")
            sp = g.get("sport")
            if not gid or sp not in ("football", "basketball"):
                return []
            gt_map = XBET_FB_GT52 if sp == "football" else XBET_BK_GT52
            info_url = f"{base}/service-api/main-line-feed/v3/gameInfo?country={fc}&fcountry={fc}&gameId={gid}&gr={gr}&lng=tr&ref={ref}"
            ev_url = f"{base}/service-api/main-line-feed/v3/gameEvents?cfView=3&countEvents=1200&country={fc}&fcountry={fc}&gameId={gid}&gr={gr}&grMode=4&lng=tr&marketType=1&ref={ref}"
            info_data = http_get_json(info_url, headers=xb._api_headers, timeout=7.0) or {}
            ev_data = http_get_json(ev_url, headers=xb._api_headers, timeout=7.5) or {}
            sg_meta = {int(sg["id"]): sg for sg in (info_data.get("subGamesForMainGame") or []) if isinstance(sg, dict) and sg.get("id")}
            pair_map: Dict[Tuple[str, str, float], List[Optional[float]]] = {}
            for sg in (ev_data.get("subGamesForMainGame") or []):
                m = sg_meta.get(int(sg.get("id") or 0), {})
                if m.get("gameTypeId") != 52 or m.get("period"):
                    continue
                for eg in (sg.get("eventGroups") or []):
                    eg_gid = eg.get("groupId")
                    if eg_gid not in gt_map:
                        continue
                    mkey, line_mode, over_t, under_t = gt_map[eg_gid]
                    for ev in xb._flatten_group_events(eg):
                        ev_t = ev.get("type")
                        if ev_t != over_t and (under_t is None or ev_t != under_t):
                            continue
                        pname = str(ev.get("playerName") or (ev.get("player") or {}).get("name") or "").strip()
                        if not pname or "/" in pname:
                            continue
                        cf = ev.get("cf")
                        if cf is None:
                            continue
                        if isinstance(line_mode, (int, float)):
                            lval = round(float(line_mode), 1)
                        else:
                            raw_p = ev.get("parameter")
                            if raw_p is None:
                                continue
                            try:
                                p_num = float(raw_p)
                                lval = round(p_num - 0.5, 1) if line_mode == "int_plus" else round(p_num, 1)
                            except Exception:
                                continue
                        try:
                            fv = round(float(cf), 2)
                        except Exception:
                            continue
                        if not (1.03 <= fv <= 28.0):
                            continue
                        slot = pair_map.setdefault((pname, mkey, lval), [None, None])
                        if ev_t == over_t:
                            slot[0] = fv
                        elif under_t is not None and ev_t == under_t:
                            slot[1] = fv
            return [
                (pname, mkey, lval, pair[0], pair[1], by_live)
                for (pname, mkey, lval), pair in pair_map.items()
                if pair[0] is not None
            ]

        def _bk_priority(g: Dict[str, Any]) -> int:
            lg = str(g.get("league") or "").lower()
            if "nba" in lg:
                return 0
            if "euroleague" in lg or "eurolig" in lg:
                return 1
            return 2

        fb_games = [g for g in games if g.get("sport") == "football"][:48]
        bk_games = sorted([g for g in games if g.get("sport") == "basketball"], key=_bk_priority)[:20]
        target_games = fb_games + bk_games
        with ThreadPoolExecutor(max_workers=10) as pool:
            for rows in pool.map(_inspect_v3_props, target_games):
                for raw_player, mkey, lval, o_odd, u_odd, murl in rows:
                    if raw_player and o_odd:
                        _store_exact_prop(prop_odds, raw_player, mkey, lval, o_odd, u_odd, murl)
    except Exception:
        pass
    return open_matches, prop_odds


def _scan_stake_matches() -> Tuple[str, List[Dict[str, Any]], Dict[Tuple[str, str, float], Dict[str, Any]]]:
    base = STAKE_BASES[0]
    def _probe_base(b: str) -> Optional[str]:
        probe = _fetch_html(f"{b}/tr/sports/live/soccer", timeout=3.5)
        return b if "fixtureList" in probe else None

    with ThreadPoolExecutor(max_workers=8) as probe_pool:
        for hit in probe_pool.map(_probe_base, STAKE_BASES):
            if hit:
                base = hit
                break

    target_paths = [
        "/tr/sports/basketball/usa/nba",
        "/tr/sports/basketball/international/euroleague",
        "/tr/sports/soccer/turkiye/super-lig",
        "/tr/sports/soccer/england/premier-league",
        "/tr/sports/soccer/spain/la-liga",
        "/tr/sports/soccer/italy/serie-a",
        "/tr/sports/soccer/germany/bundesliga",
        "/tr/sports/soccer/france/ligue-1",
        "/tr/sports/soccer/england/championship",
        "/tr/sports/soccer/netherlands/eredivisie",
        "/tr/sports/soccer/portugal/primeira-liga",
        "/tr/sports/soccer/international-clubs/uefa-champions-league",
        "/tr/sports/soccer/international-clubs/uefa-europa-league",
        "/tr/sports/soccer/international-clubs/uefa-europa-conference-league",
    ]

    matches: List[Dict[str, Any]] = []
    prop_odds: Dict[Tuple[str, str, float], Dict[str, Any]] = {}
    seen = set()

    def _load_page(path: str) -> List[Dict[str, Any]]:
        html = _fetch_html(f"{base}{path}", timeout=7.5)
        if not html:
            return []
        fl: List[Dict[str, Any]] = []
        for m in re.finditer(r'<script type="application/json" data-sveltekit-fetched[^>]*>(.*?)</script>', html, re.S):
            try:
                blob = json.loads(m.group(1))
                body = json.loads(blob["body"]) if isinstance(blob.get("body"), str) else blob
                _find_fixture_lists(body, fl)
            except Exception:
                continue
        out = []
        for fx in fl:
            slug = str(fx.get("slug") or "")
            data = fx.get("data") or {}
            comps = data.get("competitors") or []
            if len(comps) >= 2:
                h = str(comps[0].get("name") or "").strip()
                a = str(comps[1].get("name") or "").strip()
                if h and a:
                    out.append({
                        "home": h,
                        "away": a,
                        "slug": slug,
                        "path": path,
                        "isNba": "/basketball/usa/nba" in path,
                        "sport": "basketball" if "/basketball/" in path else "football",
                        "url": f"{base}{path}/{slug}" if slug else f"{base}{path}",
                    })
        return out

    with ThreadPoolExecutor(max_workers=5) as pool:
        for res in pool.map(_load_page, target_paths):
            for item in res:
                sig = _match_sig(item["home"], item["away"])
                if sig not in seen:
                    seen.add(sig)
                    matches.append(item)

    plus_re = re.compile(r"\s+(\d+)\+\s*$")
    or_more_re = re.compile(r"(\d+)\s+or\s+more", re.I)

    def _inspect_stake_fixture(m_item: Dict[str, Any]) -> Tuple[bool, List[Tuple[str, str, float, float, str]]]:
        furl = m_item.get("url") or ""
        if not furl or not m_item.get("slug"):
            return False, []
        html = _fetch_html(furl, timeout=7.5)
        if not html:
            return False, []
        swish_open = False
        rows: List[Tuple[str, str, float, float, str]] = []
        for sm in re.finditer(r'<script type="application/json" data-sveltekit-fetched[^>]*>(.*?)</script>', html, re.S):
            try:
                blob = json.loads(sm.group(1))
                body = json.loads(blob["body"]) if isinstance(blob.get("body"), str) else blob
                sf = (body.get("data") or {}).get("slugFixture")
                if not isinstance(sf, dict):
                    continue
                sw_game = sf.get("swishGame") or {}
                if isinstance(sw_game, dict) and sw_game.get("status") in ("PreGame", "InProgress"):
                    swish_open = True
                for grp in (sf.get("groups") or []):
                    if grp.get("name") not in ("players", "goalscorers"):
                        continue
                    for tmpl in (grp.get("templates") or []):
                        eid = str(tmpl.get("extId") or "")
                        tname = str(tmpl.get("name") or "")
                        for mk in (tmpl.get("markets") or []):
                            if mk.get("status") not in (None, "active"):
                                continue
                            for oc in (mk.get("outcomes") or []):
                                if not isinstance(oc, dict) or oc.get("active") is False:
                                    continue
                                raw_oname = str(oc.get("name") or "").strip()
                                try:
                                    odd_f = round(float(oc.get("odds")), 2)
                                except Exception:
                                    continue
                                if not raw_oname or not (1.03 <= odd_f <= 30.0):
                                    continue
                                pm = plus_re.search(raw_oname)
                                cnt_val = int(pm.group(1)) if pm else None
                                clean_p = raw_oname[:pm.start()].strip() if pm else raw_oname

                                mkey = ""
                                lval = 0.5
                                if eid == "40":
                                    mkey, lval = "anytime_goal", 0.5
                                elif eid == "775" and cnt_val in (1, 2):
                                    mkey = "anytime_goal" if cnt_val == 1 else "goals_2plus"
                                    lval = 0.5 if cnt_val == 1 else 1.5
                                elif eid == "7121":
                                    mkey, lval = "goals_2plus", 1.5
                                elif eid == "776" and cnt_val:
                                    mkey, lval = "total_shots", round(cnt_val - 0.5, 1)
                                elif eid in ("16136", "16137", "16138", "16139"):
                                    om = or_more_re.search(tname)
                                    if om:
                                        mkey, lval = "total_shots", round(int(om.group(1)) - 0.5, 1)
                                elif eid == "777" and cnt_val:
                                    mkey, lval = "shots_on_target", round(cnt_val - 0.5, 1)
                                elif eid in ("16143", "16144", "16145", "16146"):
                                    om = or_more_re.search(tname)
                                    if om:
                                        mkey, lval = "shots_on_target", round(int(om.group(1)) - 0.5, 1)
                                elif eid == "770" and cnt_val == 1:
                                    mkey, lval = "assists", 0.5
                                elif eid in ("1191", "1628", "7143"):
                                    if cnt_val in (None, 1):
                                        mkey, lval = "player_card", 0.5
                                if mkey:
                                    rows.append((clean_p, mkey, lval, odd_f, furl))
            except Exception:
                continue
        return swish_open, rows

    nba_fixtures = [m for m in matches if m.get("isNba")]
    fb_fixtures = [m for m in matches if m.get("sport") == "football"][:42]
    to_inspect = nba_fixtures + fb_fixtures
    with ThreadPoolExecutor(max_workers=8) as pool:
        for m_item, (sw_open, rows) in zip(to_inspect, pool.map(_inspect_stake_fixture, to_inspect)):
            if sw_open:
                m_item["swishOpen"] = True
            for raw_p, mkey, lval, odd_f, furl in rows:
                _store_exact_prop(prop_odds, raw_p, mkey, lval, odd_f, None, furl)

    return base, matches, prop_odds


def _scan_gamdom_matches() -> List[Dict[str, Any]]:
    matches: List[Dict[str, Any]] = []
    seen = set()
    for sp, did, pid, mode in [("football", 124, 20, "T"), ("football", 124, 20, "V"), ("basketball", 8, 20, "T"), ("basketball", 8, 20, "V")]:
        data = _fetch_gamdom_json(f"/partidos?IdDeporte={did}&IdProveedor={pid}&Modo={mode}", timeout=7.5)
        if not isinstance(data, list):
            continue
        for fx in data:
            if not isinstance(fx, dict):
                continue
            comps = fx.get("Competidores") or []
            if len(comps) >= 2:
                h = str(comps[0].get("Nombre") or "").strip()
                a = str(comps[1].get("Nombre") or "").strip()
                fid = str(fx.get("IdPartido") or fx.get("Id") or "")
                sig = _match_sig(h, a)
                if h and a and sig not in seen:
                    seen.add(sig)
                    matches.append({
                        "home": h,
                        "away": a,
                        "sport": sp,
                        "url": "http://shrtio.com/GamdomTR",
                    })
    return matches


def _project_matches(known_matches: List[Dict[str, Any]], url_builder) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    seen = set()
    for m in known_matches:
        h = m.get("home") or ""
        a = m.get("away") or ""
        sig = _match_sig(h, a)
        if h and a and sig not in seen:
            seen.add(sig)
            out.append({
                "home": h,
                "away": a,
                "sport": m.get("sport") or "football",
                "url": url_builder(m),
            })
    return out





def _extract_domains_from_x_handle(handle: str, allowed_patterns: List[str]) -> List[str]:
    """
    Attempts to discover live mirror/domain URLs mentioned around an X handle
    via public syndication / nitter / curl endpoints without failing if blocked.
    """
    found: List[str] = []
    clean_h = handle.lstrip("@").strip()
    urls_to_try = [
        f"https://syndication.twitter.com/srv/timeline-profile/screen-name/{clean_h}",
        f"https://nitter.net/{clean_h}",
        f"https://x.com/{clean_h}",
    ]
    for u in urls_to_try:
        try:
            raw = subprocess.check_output(
                ["curl", "-sL", "--max-time", "6", "-A", DEFAULT_UA, u],
                timeout=8,
            ).decode("utf-8", "ignore")
            if not raw:
                continue
            for pat in allowed_patterns:
                for m in re.findall(pat, raw, re.I):
                    dom = m.lower().strip("/")
                    if not dom.startswith("http"):
                        dom = f"https://{dom}"
                    if dom not in found:
                        found.append(dom)
            if found:
                break
        except Exception:
            continue
    return found


def _resolve_redirect_domain(seed_url: str, fallback: str = "", tg_channels: Optional[List[str]] = None, domain_regex: str = "") -> str:
    """
    Follows HTTP redirect chains (e.g. refpa, bsafcdn, shrtio, dub.run) to extract the live root domain,
    and optionally falls back to scraping public Telegram channel previews (t.me/s/...).
    """
    try:
        out = subprocess.check_output(
            ["curl", "-sIL", "--max-time", "7", "-A", DEFAULT_UA, "-o", "/dev/null", "-w", "%{url_effective}", seed_url],
            timeout=9,
        ).decode("utf-8", "ignore").strip()
        if out.startswith("http"):
            from urllib.parse import urlparse
            p = urlparse(out)
            if p.netloc and not any(b in p.netloc.lower() for b in ("refpa", "bsafcdn", "shrtio", "dub.run", "dub.is")):
                return f"{p.scheme}://{p.netloc}"
    except Exception:
        pass

    if tg_channels and domain_regex:
        for ch in tg_channels:
            try:
                html = _fetch_html(ch, timeout=7.0)
                if html:
                    hits = re.findall(domain_regex, html, re.I)
                    if hits:
                        dom = hits[-1].lower().lstrip("https://").lstrip("http://").strip("/")
                        return f"https://{dom}"
            except Exception:
                continue
    return fallback or seed_url


def _scan_tempobet_from_telegram() -> str:
    """
    Scrapes https://t.me/s/Tempobet_Turk, checks recent text + images via macOS Vision OCR
    to extract the current domain (e.g. www.3014tempobet.com).
    """
    fallback = "https://www.3014tempobet.com"
    try:
        html = _fetch_html("https://t.me/s/Tempobet_Turk", timeout=8.0)
        if not html:
            return fallback
        # First check if text itself mentions NNNNtempobet.com
        txt_hits = re.findall(r"(?:https?://)?(?:www\.)?(\d{3,5}tempobet\.com)", html, re.I)
        if txt_hits:
            return f"https://www.{txt_hits[-1].lower()}"

        # Extract recent Telegram post image URLs (cdn-telegram / telesco.pe)
        img_urls = re.findall(r"background-image:url\('(https://[^']+)'\)", html)
        if not img_urls:
            img_urls = re.findall(r'<img[^>]+src="(https://[^"]+)"', html)
        recent_imgs = [u for u in img_urls if "emoji" not in u and "avatar" not in u][-4:]
        if not recent_imgs:
            return fallback

        # Download & OCR via macOS built-in Vision framework (Swift one-liner)
        swift_ocr = """
import Foundation
import Vision
import AppKit

let args = CommandLine.arguments
if args.count > 1, let img = NSImage(contentsOfFile: args[1]),
   let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
   let cg = rep.cgImage {
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    let handler = VNImageRequestHandler(cgImage: cg, options: [:])
    try? handler.perform([req])
    let lines = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    print(lines.joined(separator: " "))
}
"""
        swift_path = "/tmp/bulten_ocr.swift"
        with open(swift_path, "w", encoding="utf-8") as sf:
            sf.write(swift_ocr)

        for idx, iurl in enumerate(reversed(recent_imgs)):
            img_path = f"/tmp/tempobet_tg_{idx}.jpg"
            subprocess.run(["curl", "-sL", "--max-time", "6", "-o", img_path, iurl], timeout=8)
            out = subprocess.check_output(["swift", swift_path, img_path], timeout=12).decode("utf-8", "ignore")
            m = re.search(r"(\d{3,5})\s*tempobet", out, re.I)
            if m:
                return f"https://www.{m.group(1)}tempobet.com"
    except Exception:
        pass
    return fallback


def collect_bookmaker_availability() -> Dict[str, Any]:
    with ThreadPoolExecutor(max_workers=4) as pool:
        f_id = pool.submit(_scan_iddaa_matches)
        f_1x = pool.submit(_scan_1xbet_player_props)
        f_st = pool.submit(_scan_stake_matches)
        f_gd = pool.submit(_scan_gamdom_matches)

        iddaa_matches, iddaa_props = f_id.result()
        xb_matches, xb_props = f_1x.result()
        stake_base, stake_matches, stake_props = f_st.result()
        gd_matches = f_gd.result()

    # Shared global & TR fixture pools across matching sportsbook engines
    global_crypto_pool = stake_matches + gd_matches + xb_matches
    tr_pool = iddaa_matches + xb_matches + stake_matches + gd_matches

    with ThreadPoolExecutor(max_workers=5) as pool:
        f_hl = pool.submit(_discover_mirror, HOLIGAN_MIRRORS, "http://dub.run/holiguncel")
        f_bm = pool.submit(_discover_mirror, BETSMOVE_MIRRORS, "https://www.betsmove560.com")
        f_tb = pool.submit(_discover_mirror, TURKBET_MIRRORS, "https://www.turkbet540.com")
        f_bs = pool.submit(_discover_mirror, BETSAT_MIRRORS, "https://www.betsat1160.com")
        f_tp = pool.submit(_scan_tempobet_from_telegram)
        hl_base, _ = f_hl.result()
        bm_base, _ = f_bm.result()
        tb_base, _ = f_tb.result()
        bs_base, _ = f_bs.result()
        tp_base = f_tp.result()

    hl_resolved = _resolve_redirect_domain(
        "http://dub.run/holiguncel",
        fallback="",
        tg_channels=["https://t.me/s/holigantg"],
        domain_regex=r"(?:https?://)?((?:www\.)?holiganbet\d*\.com)",
    )
    if hl_resolved and "holiganbet" in hl_resolved:
        hl_url = f"{hl_resolved}/sports"
    else:
        bm_resolved = _resolve_redirect_domain(
            "https://dub.is/betsmovetelegram",
            fallback="https://dub.is/betsmovetelegram",
            tg_channels=["https://t.me/s/moveresmi"],
            domain_regex=r"(?:https?://)?((?:www\.)?betsmove\d*\.com)",
        )
        hl_url = bm_resolved if "dub.is" in bm_resolved else f"{bm_resolved}/sports"
    hl_matches = _project_matches(tr_pool, lambda m: hl_url)
    bm_matches = _project_matches(tr_pool, lambda m: f"{bm_base}/tr/sports")
    tb_live = _resolve_redirect_domain(
        "https://bsafcdn.com/C.ashx?btag=a_4280b_678c_&affid=20771&siteid=4280&adid=678&c=",
        fallback=tb_base,
        tg_channels=["https://t.me/s/Bigbahiss"],
        domain_regex=r"(?:https?://)?((?:www\.)?(?:betsat|turkbet)\d*\.com)",
    )
    tb_matches = _project_matches(tr_pool, lambda m: f"{tb_live}/tr/sports")
    bs_matches = _project_matches(tr_pool, lambda m: f"{bs_base}/tr/sports")
    tp_matches = _project_matches(tr_pool, lambda m: tp_base)

    # Crypto sportsbooks (MetaWin, Rainbet, Shuffle) & BetB2B siblings (Melbet)
    mw_matches = _project_matches(
        global_crypto_pool,
        lambda m: f"https://metawin.com/sports/{'basketball' if m.get('sport') == 'basketball' else 'soccer'}"
    )
    rb_matches = _project_matches(
        global_crypto_pool,
        lambda m: f"https://rainbet.com/sports/{'basketball' if m.get('sport') == 'basketball' else 'soccer'}"
    )
    sh_matches = _project_matches(
        global_crypto_pool,
        lambda m: f"https://shuffle.com/sports/{'basketball' if m.get('sport') == 'basketball' else 'soccer'}"
    )
    mb_matches = _project_matches(
        xb_matches,
        lambda m: f"https://melbet.com/tr/line/{'basketball' if m.get('sport') == 'basketball' else 'football'}/{m.get('id', '')}"
    )
    by_matches = _project_matches(
        xb_matches,
        lambda m: f"https://betandyou.com/tr/line/{'basketball' if m.get('sport') == 'basketball' else 'football'}/{m.get('id', '')}"
    )

    return {
        "İddaa": {"matches": iddaa_matches, "props": iddaa_props, "defaultUrl": "https://www.iddaa.com/program"},
        "1xBet / Betandyou": {"matches": xb_matches, "props": xb_props, "defaultUrl": (xb_matches[0]["url"] if xb_matches else "https://betandyou.com/tr/line")},
        "Stake": {"matches": stake_matches, "props": stake_props, "defaultUrl": f"{stake_base}/tr/sports"},
        "Gamdom": {"matches": gd_matches, "props": {}, "defaultUrl": "http://shrtio.com/GamdomTR"},
        "MetaWin / Rainbet": {"matches": mw_matches, "props": {}, "defaultUrl": "https://metawin.com/sports"},
        "Holigan / Betsmove": {"matches": hl_matches, "props": {}, "defaultUrl": hl_url},
        "Turkbet / Betsat": {"matches": tb_matches, "props": {}, "defaultUrl": f"{tb_live}/tr/sports"},
        "Tempobet": {"matches": tp_matches, "props": {}, "defaultUrl": tp_base},
    }


def enrich_props_with_bookmakers(
    props: List[Dict[str, Any]],
    bm_data: Dict[str, Any],
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    book_order = [
        "İddaa",
        "1xBet / Betandyou",
        "Stake",
        "Gamdom",
        "MetaWin / Rainbet",
        "Holigan / Betsmove",
        "Turkbet / Betsat",
        "Tempobet",
    ]

    for p in props:
        home = p.get("home") or ""
        away = p.get("away") or ""
        p_keys = _player_name_keys(p.get("player") or "")
        mkey = p.get("marketKey") or ""
        base_over = float(p.get("overOdd") or 1.85)
        base_under = float(p.get("underOdd")) if p.get("underOdd") else None
        rec_side = "Alt" if p.get("recSide") == "Alt" else "Üst"
        p_line = round(float(p.get("line") or 0.5), 1)
        is_model_card = str(p.get("id") or "").startswith("fb-mod-") or "model" in str(p.get("bookmaker") or "").lower()

        open_books: List[Dict[str, Any]] = []
        for bname in book_order:
            binfo = bm_data.get(bname) or {}
            bmatches = binfo.get("matches") or []
            bprops = binfo.get("props") or {}

            matched_m = next((m for m in bmatches if _teams_match(home, away, m["home"], m["away"])), None)
            real_prop = None
            if bprops and p_keys:
                for pk in p_keys:
                    hit = bprops.get((pk, mkey, p_line))
                    if hit:
                        real_prop = hit
                        break

            if (
                not real_prop
                and bname == "Stake"
                and matched_m
                and matched_m.get("swishOpen")
                and p.get("leagueGroup") == "nba"
                and not is_model_card
                and p.get("overOdd")
            ):
                real_prop = {
                    "line": p_line,
                    "overOdd": base_over,
                    "underOdd": base_under,
                    "url": matched_m["url"],
                }

            if real_prop and real_prop.get("overOdd"):
                o_odd = float(real_prop["overOdd"])
                u_odd = float(real_prop["underOdd"]) if real_prop.get("underOdd") else None
                if rec_side == "Alt" and u_odd is None:
                    target_odd = o_odd
                else:
                    target_odd = o_odd if rec_side == "Üst" else (u_odd or o_odd)
                open_books.append({
                    "book": bname,
                    "status": "live_prop",
                    "overOdd": o_odd,
                    "underOdd": u_odd,
                    "targetOdd": target_odd,
                    "url": real_prop.get("url") or (matched_m["url"] if matched_m else binfo.get("defaultUrl")),
                })
            elif matched_m:
                open_books.append({
                    "book": bname,
                    "status": "match_open",
                    "overOdd": None,
                    "underOdd": None,
                    "targetOdd": None,
                    "url": matched_m["url"],
                })

        open_books.sort(key=lambda x: (x["status"] == "live_prop", float(x.get("targetOdd") or 0.0)), reverse=True)
        p["books"] = open_books
        p["openBookNames"] = [b["book"] for b in open_books]
        if open_books:
            p["bestBook"] = open_books[0]["book"]
            p["bestBookOdd"] = open_books[0]["targetOdd"]
            p["bestBookUrl"] = open_books[0]["url"]
            if open_books[0]["status"] == "live_prop":
                p["overOdd"] = open_books[0]["overOdd"]
                p["underOdd"] = open_books[0]["underOdd"]
                p["bookmaker"] = open_books[0]["book"]
            elif is_model_card:
                p["underOdd"] = None
        else:
            p["bestBook"] = p.get("bookmaker") or "DraftKings"
            p["bestBookOdd"] = base_over if rec_side == "Üst" else (base_under or base_over)
            p["bestBookUrl"] = ""
            if is_model_card:
                p["underOdd"] = None

    alerts: List[Dict[str, Any]] = []
    candidates = [
        x for x in props
        if x.get("recSide") and not x.get("playerOut") and (x.get("bestPct10", 0) >= 70)
    ]
    candidates.sort(
        key=lambda x: (
            len(x.get("openBookNames") or []) > 0,
            any(b.get("status") == "live_prop" for b in (x.get("books") or [])),
            x.get("edgePct", 0),
            x.get("bestPct10", 0),
        ),
        reverse=True,
    )

    seen_players = set()
    for c in candidates:
        pk = (c.get("leagueGroup"), c.get("athleteId"))
        if pk in seen_players:
            continue
        seen_players.add(pk)
        books_lbl = " · ".join(
            f"{b['book']} ({b['targetOdd']:.2f})" if b["status"] == "live_prop" else b["book"]
            for b in (c.get("books") or [])[:6]
        )
        if len(c.get("books") or []) > 6:
            books_lbl += f" +{len(c['books']) - 6}"
        alerts.append({
            "id": c["id"],
            "leagueShort": c.get("leagueShort") or "NBA",
            "leagueGroup": c.get("leagueGroup") or "nba",
            "match": c.get("match") or "",
            "player": c.get("player") or "",
            "marketShort": c.get("marketShort") or "",
            "line": c.get("line"),
            "recSide": c.get("recSide"),
            "recPct": c.get("recPct"),
            "recHitStr": c.get("recHitStr") or "",
            "edgePct": c.get("edgePct", 0),
            "bestBook": c.get("bestBook") or "",
            "bestBookOdd": c.get("bestBookOdd") or c.get("overOdd"),
            "bestBookUrl": c.get("bestBookUrl") or "",
            "openBooks": c.get("openBookNames") or [],
            "booksSummary": books_lbl or f"{c.get('bookmaker', 'DraftKings')} ({c.get('overOdd', 1.85):.2f})",
            "sport": c.get("sport") or "basketball",
        })
        if len(alerts) >= 9:
            break

    return props, alerts
