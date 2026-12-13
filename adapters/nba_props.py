"""
BULTEN Global Player Props, Last-5/10 Form & Alternate Ladder Engine (adapters/nba_props.py).

Supports:
  - Basketball: NBA (ESPN Core API + ESPN Game Logs + Live Injury Boost)
                EuroLeague (Official EuroLeague Live API v2 E2026 Game Boxscores)
  - Football:   Top 5 Leagues (Premier League, La Liga, Serie A, Bundesliga, Ligue 1),
                Türkiye Süper Lig, +3 Leagues (Championship, Eredivisie, Primeira Liga),
                UEFA Champions League (UCL) & UEFA Europa League (UEL)
                (ESPN Soccer Core propBets + Team Recent Match Roster Boxscores)
Writes assets/data/player-props.json and assets/data/nba-player-props.json.
"""
from __future__ import annotations


import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from adapters.base import REPO_ROOT, http_get_json, normalize_team_name, normalize_text
from adapters.bookmaker_props import collect_bookmaker_availability, enrich_props_with_bookmakers

NBA_PROPS_PATH = REPO_ROOT / "assets" / "data" / "nba-player-props.json"
GLOBAL_PROPS_PATH = REPO_ROOT / "assets" / "data" / "player-props.json"
INTEL_SNAPSHOT_PATH = REPO_ROOT / "assets" / "data" / "sports-intel-snapshot.json"

PROP_TYPE_META: Dict[str, Dict[str, Any]] = {
    "1": {"key": "points", "label": "Sayı (Puan)", "short": "Sayı", "step": 2.0, "stat": "PTS"},
    "3": {"key": "rebounds", "label": "Ribaund", "short": "Ribaund", "step": 1.0, "stat": "REB"},
    "2": {"key": "assists", "label": "Asist", "short": "Asist", "step": 1.0, "stat": "AST"},
    "4": {"key": "threes", "label": "Üçlük (3PT)", "short": "3PT", "step": 1.0, "stat": "3PT"},
    "5": {"key": "steals", "label": "Top Çalma", "short": "Top Çalma", "step": 1.0, "stat": "STL"},
    "6": {"key": "blocks", "label": "Blok", "short": "Blok", "step": 1.0, "stat": "BLK"},
    "88": {"key": "pts_reb", "label": "Puan + Ribaund", "short": "P+R", "step": 2.0, "stat": "PTS+REB"},
    "87": {"key": "pts_ast", "label": "Puan + Asist", "short": "P+A", "step": 2.0, "stat": "PTS+AST"},
    "89": {"key": "ast_reb", "label": "Asist + Ribaund", "short": "A+R", "step": 2.0, "stat": "AST+REB"},
    "90": {"key": "pra", "label": "Puan + Ribaund + Asist", "short": "PRA", "step": 3.0, "stat": "PRA"},
    "91": {"key": "stl_blk", "label": "Top Çalma + Blok", "short": "Ç+B", "step": 1.0, "stat": "STL+BLK"},
    "92": {"key": "dd", "label": "Double-Double", "short": "DD", "step": 0.0, "stat": "DD"},
    "93": {"key": "td", "label": "Triple-Double", "short": "TD", "step": 0.0, "stat": "TD"},
}

SOCCER_PROP_TYPE_META: Dict[str, Dict[str, Any]] = {
    "37": {"key": "anytime_goal", "label": "Gol Atar (0.5 Üst)", "short": "Gol", "step": 1.0, "stat": "G", "defaultLine": 0.5},
    "38": {"key": "last_goal", "label": "Son Golü Atar", "short": "Son Gol", "step": 0.0, "stat": "G", "defaultLine": 0.5},
    "39": {"key": "goals_2plus", "label": "2+ Gol Atar (1.5 Üst)", "short": "2+ Gol", "step": 1.0, "stat": "G", "defaultLine": 1.5},
    "40": {"key": "goals_3plus", "label": "Hat-Trick / 3+ Gol", "short": "3+ Gol", "step": 1.0, "stat": "G", "defaultLine": 2.5},
    "208": {"key": "shots_on_target", "label": "İsabetli Şut", "short": "İsabetli Şut", "step": 1.0, "stat": "SOT", "defaultLine": 0.5},
    "219": {"key": "total_shots", "label": "Toplam Şut", "short": "Şut", "step": 1.0, "stat": "SH", "defaultLine": 1.5},
    "230": {"key": "assists", "label": "Asist Yapar", "short": "Asist", "step": 1.0, "stat": "A", "defaultLine": 0.5},
    "253": {"key": "player_card", "label": "Kart Görür", "short": "Kart", "step": 0.0, "stat": "YC", "defaultLine": 0.5},
    "254": {"key": "shots_on_target", "label": "İsabetli Şut", "short": "İsabetli Şut", "step": 1.0, "stat": "SOT", "defaultLine": 0.5},
    "255": {"key": "total_shots", "label": "Toplam Şut", "short": "Şut", "step": 1.0, "stat": "SH", "defaultLine": 1.5},
    "256": {"key": "assists", "label": "Asist Yapar", "short": "Asist", "step": 1.0, "stat": "A", "defaultLine": 0.5},
    "257": {"key": "anytime_goal", "label": "Gol Atar (0.5 Üst)", "short": "Gol", "step": 1.0, "stat": "G", "defaultLine": 0.5},
}

SOCCER_TARGET_LEAGUES: List[Dict[str, str]] = [
    {"slug": "eng.1", "name": "İNGİLTERE - PREMIER LEAGUE", "short": "Premier League", "group": "top5"},
    {"slug": "esp.1", "name": "İSPANYA - LA LIGA", "short": "La Liga", "group": "top5"},
    {"slug": "ita.1", "name": "İTALYA - SERIE A", "short": "Serie A", "group": "top5"},
    {"slug": "ger.1", "name": "ALMANYA - BUNDESLIGA", "short": "Bundesliga", "group": "top5"},
    {"slug": "fra.1", "name": "FRANSA - LIGUE 1", "short": "Ligue 1", "group": "top5"},
    {"slug": "tur.1", "name": "TÜRKİYE - SÜPER LİG", "short": "Süper Lig", "group": "superlig"},
    {"slug": "eng.2", "name": "İNGİLTERE - CHAMPIONSHIP", "short": "Championship", "group": "plus3"},
    {"slug": "ned.1", "name": "HOLLANDA - EREDIVISIE", "short": "Eredivisie", "group": "plus3"},
    {"slug": "por.1", "name": "PORTEKİZ - PRIMEIRA LIGA", "short": "Primeira Liga", "group": "plus3"},
    {"slug": "uefa.champions", "name": "AVRUPA - ŞAMPİYONLAR LİGİ", "short": "UCL", "group": "uefa"},
    {"slug": "uefa.europa", "name": "AVRUPA - AVRUPA LİGİ", "short": "UEL", "group": "uefa"},
    {"slug": "uefa.europa.conf", "name": "AVRUPA - KONFERANS LİGİ", "short": "UECL", "group": "uefa"},
]

_ATH_ID_RE = re.compile(r"/athletes/(\d+)")


def _to_float(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        return float(str(val).strip())
    except Exception:
        return None


def _parse_made(val: str) -> float:
    s = str(val or "").strip()
    if "-" in s:
        s = s.split("-", 1)[0]
    try:
        return float(s)
    except Exception:
        return 0.0


def _parse_espn_odd(odds_obj: Dict[str, Any]) -> Optional[float]:
    if not isinstance(odds_obj, dict):
        return None
    dec = _to_float((odds_obj.get("decimal") or {}).get("value"))
    if dec is not None and dec > 1.02:
        return round(dec, 2)
    ml = _to_float(odds_obj.get("moneyLine"))
    if ml is None:
        ml = _to_float((odds_obj.get("american") or {}).get("value"))
    if ml is not None and ml != 0:
        dec_ml = 1.0 + (ml / 100.0) if ml > 0 else 1.0 + (100.0 / abs(ml))
        if dec_ml > 1.02:
            return round(dec_ml, 2)
    return None


def _load_star_injuries_by_team() -> Tuple[Dict[str, List[str]], Dict[str, str]]:
    by_team: Dict[str, List[str]] = {}
    out_players: Dict[str, str] = {}
    if not INTEL_SNAPSHOT_PATH.exists():
        return by_team, out_players
    try:
        d = json.loads(INTEL_SNAPSHOT_PATH.read_text(encoding="utf-8"))
        for inj in (d.get("nbaInjuries") or []):
            st = str(inj.get("status") or "").lower()
            pnorm = normalize_text(inj.get("player") or "")
            if pnorm and st in ("out", "doubtful", "suspension"):
                out_players[pnorm] = inj.get("statusTr") or st.upper()
            if inj.get("role") == "star" and st in ("out", "doubtful", "suspension"):
                tn = normalize_team_name(inj.get("team") or "").replace("la clippers", "los angeles clippers")
                label = f"{inj['player']} ({inj.get('ppg', 0):.1f} sayı)" if inj.get("ppg") else inj["player"]
                arr = by_team.setdefault(tn, [])
                if label not in arr:
                    arr.append(label)
    except Exception:
        pass
    return by_team, out_players


def _fetch_nba_athletes_index() -> Dict[str, Dict[str, str]]:
    url = (
        "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/"
        "statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false"
        "&page=1&limit=400&sort=general.avgMinutes:desc"
    )
    data = http_get_json(url, timeout=9.0) or {}
    out: Dict[str, Dict[str, str]] = {}
    for item in (data.get("athletes") or []):
        ath = item.get("athlete") or {}
        aid = str(ath.get("id") or "")
        if not aid:
            continue
        teams = ath.get("teams") or []
        team_name = str(teams[0].get("displayName") or "") if teams else ""
        pos = str((ath.get("position") or {}).get("abbreviation") or "")
        out[aid] = {
            "name": str(ath.get("displayName") or "").strip(),
            "team": team_name.strip(),
            "pos": pos.strip(),
        }
    return out


def _fetch_player_gamelog(aid: str) -> Optional[Dict[str, Any]]:
    url = f"https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/{aid}/gamelog"
    data = http_get_json(url, timeout=8.0)
    if not isinstance(data, dict):
        return None
    names = data.get("names") or []
    idx = {n: i for i, n in enumerate(names)}
    events_meta = data.get("events") or {}

    raw_rows: List[Tuple[str, Dict[str, float]]] = []
    for st in (data.get("seasonTypes") or []):
        for cat in (st.get("categories") or []):
            for ev in (cat.get("events") or []):
                eid = str(ev.get("eventId") or "")
                vals = ev.get("stats") or []
                if not vals or len(vals) < 10:
                    continue
                ev_info = events_meta.get(eid) or {}
                gdate = str(ev_info.get("gameDate") or "")

                def _g(col: str) -> float:
                    i = idx.get(col)
                    if i is None or i >= len(vals):
                        return 0.0
                    return _parse_made(vals[i])

                pts = _g("points")
                reb = _g("totalRebounds")
                ast = _g("assists")
                threes = _g("threePointFieldGoalsMade-threePointFieldGoalsAttempted")
                stl = _g("steals")
                blk = _g("blocks")
                mins = _g("minutes")
                dbls = sum(1 for x in (pts, reb, ast, stl, blk) if x >= 10.0)
                raw_rows.append((gdate, {
                    "points": pts,
                    "rebounds": reb,
                    "assists": ast,
                    "threes": threes,
                    "steals": stl,
                    "blocks": blk,
                    "minutes": mins,
                    "pts_reb": pts + reb,
                    "pts_ast": pts + ast,
                    "ast_reb": ast + reb,
                    "pra": pts + reb + ast,
                    "stl_blk": stl + blk,
                    "dd": 1.0 if dbls >= 2 else 0.0,
                    "td": 1.0 if dbls >= 3 else 0.0,
                }))

    if not raw_rows:
        return None
    raw_rows.sort(key=lambda x: x[0], reverse=True)
    last10 = [r[1] for r in raw_rows[:10]]
    return {"games": last10}


def _fetch_single_athlete_meta(aid: str) -> Dict[str, str]:
    d = http_get_json(f"https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/seasons/2027/athletes/{aid}?lang=en&region=us", timeout=6.0) or {}
    return {
        "name": str(d.get("displayName") or d.get("fullName") or f"Oyuncu #{aid}").strip(),
        "team": "",
        "pos": str((d.get("position") or {}).get("abbreviation") or "").strip(),
    }


def _build_ladder(stat_key: str, line: float, step: float, last10_vals: List[float]) -> List[Dict[str, Any]]:
    if not last10_vals or step <= 0:
        return []
    n = len(last10_vals)
    offsets = [-2 * step, -step, 0.0, step, 2 * step]
    ladder: List[Dict[str, Any]] = []
    seen = set()
    for off in offsets:
        alt = round(line + off, 1)
        if alt < 0.5 or alt in seen:
            continue
        seen.add(alt)
        hits_over = sum(1 for v in last10_vals if v > alt)
        pct_over = round((hits_over / n) * 100)
        p_emp = max(0.06, min(0.94, hits_over / n))
        est_odd = round(1.0 / p_emp, 2)
        ladder.append({
            "line": alt,
            "isMain": abs(off) < 0.01,
            "hitsOver": hits_over,
            "total": n,
            "pctOver": pct_over,
            "estOdd": est_odd,
        })
    return ladder


def _score_prop_record(
    *,
    prop_id: str,
    sport: str,
    league: str,
    league_short: str,
    league_group: str,
    event_id: str,
    match_name: str,
    home: str,
    away: str,
    home_short: str,
    away_short: str,
    kickoff: str,
    is_live: bool,
    athlete_id: str,
    player_name: str,
    team_name: str,
    pos: str,
    market_key: str,
    market_label: str,
    market_short: str,
    stat_col: str,
    step: float,
    line: float,
    open_line: float,
    over_odd: float,
    under_odd: Optional[float],
    vals_last10: List[float],
    stars_out: List[str],
    player_out_status: str,
    bookmaker: str = "DraftKings",
    avg_min5: Optional[float] = None,
) -> Dict[str, Any]:
    vals_last5 = vals_last10[:5]
    n10 = len(vals_last10)
    n5 = len(vals_last5)
    avg10 = round(sum(vals_last10) / n10, 1) if n10 else 0.0
    avg5 = round(sum(vals_last5) / n5, 1) if n5 else 0.0
    over_hits10 = sum(1 for v in vals_last10 if v > line)
    under_hits10 = sum(1 for v in vals_last10 if v < line)
    over_hits5 = sum(1 for v in vals_last5 if v > line)
    under_hits5 = sum(1 for v in vals_last5 if v < line)
    over_pct10 = round((over_hits10 / n10) * 100) if n10 else 0
    under_pct10 = round((under_hits10 / n10) * 100) if n10 else 0
    over_pct5 = round((over_hits5 / n5) * 100) if n5 else 0
    under_pct5 = round((under_hits5 / n5) * 100) if n5 else 0

    is_hot_over = n5 >= 3 and over_pct5 >= 75 and over_pct10 >= 65
    is_hot_under = (under_odd is not None) and n5 >= 3 and under_pct5 >= 75 and under_pct10 >= 65
    rec_side = ""
    rec_pct = 0
    rec_hit_str = ""
    if is_hot_over and (not is_hot_under or over_pct10 >= under_pct10):
        rec_side = "Üst"
        rec_pct = over_pct10
        rec_hit_str = f"Son 5: {over_hits5}/{n5} (% {over_pct5}) · Son 10: {over_hits10}/{n10} (%{over_pct10})"
    elif is_hot_under:
        rec_side = "Alt"
        rec_pct = under_pct10
        rec_hit_str = f"Son 5: {under_hits5}/{n5} (% {under_pct5}) · Son 10: {under_hits10}/{n10} (%{under_pct10})"

    best_side = rec_side or ("Üst" if over_pct10 >= under_pct10 else "Alt")
    best_pct10 = over_pct10 if best_side == "Üst" else under_pct10
    best_pct5 = over_pct5 if best_side == "Üst" else under_pct5
    best_odd = over_odd if best_side == "Üst" else (under_odd or over_odd)

    implied_prob = round((1.0 / best_odd) * 100, 1) if best_odd > 1.0 else 50.0
    edge_pct = round(best_pct10 - implied_prob, 1)
    if stars_out and best_side == "Üst" and not player_out_status:
        edge_pct = round(edge_pct + 6.5, 1)

    ladder = _build_ladder(market_key, line, step, vals_last10)
    line_move = round(line - open_line, 1)

    return {
        "id": prop_id,
        "sport": sport,
        "league": league,
        "leagueShort": league_short,
        "leagueGroup": league_group,
        "eventId": event_id,
        "match": match_name,
        "home": home,
        "away": away,
        "homeShort": home_short,
        "awayShort": away_short,
        "kickoff": kickoff,
        "isLive": is_live,
        "athleteId": athlete_id,
        "player": player_name,
        "team": team_name,
        "pos": pos,
        "playerOut": player_out_status,
        "marketKey": market_key,
        "marketLabel": market_label,
        "marketShort": market_short,
        "statCol": stat_col,
        "line": line,
        "openLine": open_line,
        "lineMove": line_move,
        "overOdd": over_odd,
        "underOdd": under_odd,
        "bookmaker": bookmaker,
        "last5": vals_last5,
        "last10": vals_last10,
        "avg5": avg5,
        "avg10": avg10,
        "avgMin5": avg_min5,
        "gamesCount": n10,
        "games10": n10,
        "hit5Over": over_hits5,
        "hit5Under": under_hits5,
        "hit10Over": over_hits10,
        "hit10Under": under_hits10,
        "pct5Over": over_pct5,
        "pct5Under": under_pct5,
        "pct10Over": over_pct10,
        "pct10Under": under_pct10,
        "recSide": rec_side,
        "recPct": rec_pct,
        "recHitStr": rec_hit_str,
        "bestPct5": best_pct5,
        "bestPct10": best_pct10,
        "bestOdd": best_odd,
        "impliedProb": implied_prob,
        "edgePct": edge_pct,
        "starsOut": stars_out,
        "ladder": ladder,
    }


def _fetch_nba_event_props(ev: Dict[str, Any]) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    eid = str(ev.get("id") or "")
    comp = (ev.get("competitions") or [{}])[0]
    comps = comp.get("competitors") or []
    home_c = next((c for c in comps if c.get("homeAway") == "home"), comps[0] if comps else {})
    away_c = next((c for c in comps if c.get("homeAway") == "away"), comps[1] if len(comps) > 1 else {})
    home = str((home_c.get("team") or {}).get("displayName") or "").strip()
    away = str((away_c.get("team") or {}).get("displayName") or "").strip()
    home_short = str((home_c.get("team") or {}).get("shortDisplayName") or home).strip()
    away_short = str((away_c.get("team") or {}).get("shortDisplayName") or away).strip()
    status_state = str(((comp.get("status") or {}).get("type") or {}).get("state") or "pre")
    kickoff = str(ev.get("date") or "")

    match_meta = {
        "eventId": f"nba-{eid}",
        "sport": "basketball",
        "league": "AMERİKA - NBA",
        "leagueShort": "NBA",
        "leagueGroup": "nba",
        "match": f"{home} - {away}",
        "home": home,
        "away": away,
        "homeShort": home_short,
        "awayShort": away_short,
        "kickoff": kickoff,
        "isLive": status_state == "in",
        "status": status_state,
        "propsCount": 0,
    }
    if status_state == "post":
        return match_meta, []

    raw_items: List[Dict[str, Any]] = []
    for page in (1, 2):
        url = f"https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/{eid}/competitions/{eid}/odds/100/propBets?limit=250&page={page}"
        pb = http_get_json(url, timeout=8.5)
        if not isinstance(pb, dict):
            break
        batch = pb.get("items") or []
        raw_items.extend(batch)
        if page >= int(pb.get("pageCount") or 1):
            break

    grouped: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
    for it in raw_items:
        tid = str((it.get("type") or {}).get("id") or "")
        if tid not in PROP_TYPE_META:
            continue
        ath_ref = str((it.get("athlete") or {}).get("$ref") or "")
        m = _ATH_ID_RE.search(ath_ref)
        if not m:
            continue
        aid = m.group(1)
        grouped.setdefault((aid, tid), []).append(it)

    parsed: List[Dict[str, Any]] = []
    for (aid, tid), pair in grouped.items():
        meta = PROP_TYPE_META[tid]
        p0 = pair[0]
        p1 = pair[1] if len(pair) > 1 else None
        line = _to_float(((p0.get("current") or {}).get("target") or {}).get("value"))
        if line is None:
            line = _to_float(((p0.get("odds") or {}).get("total") or {}).get("value"))
        open_line = _to_float(((p0.get("open") or {}).get("target") or {}).get("value"))
        if open_line is None:
            open_line = _to_float(((p0.get("odds") or {}).get("total") or {}).get("open"))
        over_odd = _parse_espn_odd(p0.get("odds") or {})
        under_odd = _parse_espn_odd(p1.get("odds") or {}) if p1 else None
        if line is None and tid in ("92", "93"):
            line = 0.5
        if line is None or over_odd is None:
            continue
        parsed.append({
            "eventId": eid,
            "match": match_meta["match"],
            "home": home,
            "away": away,
            "homeShort": home_short,
            "awayShort": away_short,
            "kickoff": kickoff,
            "isLive": match_meta["isLive"],
            "athleteId": aid,
            "marketKey": meta["key"],
            "marketLabel": meta["label"],
            "marketShort": meta["short"],
            "statCol": meta["stat"],
            "step": meta["step"],
            "line": round(line, 1),
            "openLine": round(open_line, 1) if open_line is not None else round(line, 1),
            "overOdd": over_odd,
            "underOdd": under_odd,
        })
    return match_meta, parsed


def _collect_euroleague_props() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    el = http_get_json("https://api-live.euroleague.net/v2/competitions/E/seasons/E2026/games", timeout=12.0) or {}
    games = el.get("data") or []
    if not games:
        return [], []

    played = [g for g in games if g.get("played")]
    upcoming = [g for g in games if not g.get("played")]
    played.sort(key=lambda g: str(g.get("date") or ""), reverse=True)
    upcoming.sort(key=lambda g: str(g.get("date") or ""))

    round_games = upcoming[:9]
    if not round_games:
        return [], []

    active_teams: set = set()
    matches_meta: List[Dict[str, Any]] = []
    for g in round_games:
        gcode = str(g.get("gameCode") or "")
        loc = g.get("local") or {}
        road = g.get("road") or {}
        home = str((loc.get("club") or {}).get("name") or "").strip()
        away = str((road.get("club") or {}).get("name") or "").strip()
        home_short = str((loc.get("club") or {}).get("abbreviatedName") or home).strip()
        away_short = str((road.get("club") or {}).get("abbreviatedName") or away).strip()
        h_code = str((loc.get("club") or {}).get("code") or "").strip()
        a_code = str((road.get("club") or {}).get("code") or "").strip()
        if h_code:
            active_teams.add(h_code)
        if a_code:
            active_teams.add(a_code)
        matches_meta.append({
            "eventId": f"el-{gcode}",
            "gameCode": gcode,
            "sport": "basketball",
            "league": "AVRUPA - EUROLEAGUE",
            "leagueShort": "EuroLeague",
            "leagueGroup": "euroleague",
            "match": f"{home} - {away}",
            "home": home,
            "away": away,
            "homeShort": home_short,
            "awayShort": away_short,
            "homeCode": h_code,
            "awayCode": a_code,
            "kickoff": str(g.get("date") or ""),
            "isLive": False,
            "status": "pre",
            "propsCount": 0,
        })

    recent_played = played[:45]

    def _fetch_el_box(gcode: Any) -> Tuple[str, Dict[str, Any]]:
        d = http_get_json(f"https://api-live.euroleague.net/v2/competitions/E/seasons/E2026/games/{gcode}/stats", timeout=9.0) or {}
        return str(gcode), d if isinstance(d, dict) else {}

    player_logs: Dict[str, Dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(_fetch_el_box, g.get("gameCode")) for g in recent_played if g.get("gameCode")]
        box_map = dict([f.result() for f in futs])

    for g in recent_played:
        gcode = str(g.get("gameCode") or "")
        box = box_map.get(gcode) or {}
        for side_key in ("local", "road"):
            t_code = str(((g.get(side_key) or {}).get("club") or {}).get("code") or "").strip()
            t_name = str(((g.get(side_key) or {}).get("club") or {}).get("name") or "").strip()
            if active_teams and t_code not in active_teams:
                continue
            players = (box.get(side_key) or {}).get("players") or []
            for p_row in players:
                p_obj = (p_row.get("player") or {}).get("person") or {}
                pcode = str(p_obj.get("code") or "").strip()
                raw_name = str(p_obj.get("name") or "").strip()
                if not pcode or not raw_name:
                    continue
                if "," in raw_name:
                    parts = [x.strip().title() for x in raw_name.split(",", 1)]
                    disp_name = f"{parts[1]} {parts[0]}"
                else:
                    disp_name = raw_name.title()
                st = p_row.get("stats") or {}
                mins = _to_float(st.get("timePlayed"))
                if mins is None and ":" in str(st.get("timePlayed") or ""):
                    try:
                        mm, ss = str(st.get("timePlayed")).split(":", 1)
                        mins = float(mm) + float(ss) / 60.0
                    except Exception:
                        mins = 0.0
                if (mins or 0.0) <= 0.1 and _to_float(st.get("points")) in (None, 0.0):
                    continue
                pts = float(_to_float(st.get("points")) or 0.0)
                reb = float(_to_float(st.get("totalRebounds")) or 0.0)
                ast = float(_to_float(st.get("assistances")) or _to_float(st.get("assists")) or 0.0)
                threes = float(_to_float(st.get("fieldGoalsMade3")) or 0.0)
                stl = float(_to_float(st.get("steals")) or 0.0)
                blk = float(_to_float(st.get("blocksFavour")) or 0.0)
                entry = player_logs.setdefault(pcode, {
                    "code": pcode,
                    "name": disp_name,
                    "teamCode": t_code,
                    "team": t_name,
                    "games": [],
                })
                if len(entry["games"]) < 10:
                    entry["games"].append({
                        "points": pts,
                        "rebounds": reb,
                        "assists": ast,
                        "threes": threes,
                        "steals": stl,
                        "blocks": blk,
                        "minutes": round(float(mins or 0.0), 1),
                        "pra": pts + reb + ast,
                    })

    team_to_match: Dict[str, Dict[str, Any]] = {}
    for mm in matches_meta:
        if mm["homeCode"]:
            team_to_match[mm["homeCode"]] = mm
        if mm["awayCode"]:
            team_to_match[mm["awayCode"]] = mm

    el_markets = [
        ("points", "Sayı (Puan)", "Sayı", "PTS", 2.0, 5.5),
        ("rebounds", "Ribaund", "Ribaund", "REB", 1.0, 2.5),
        ("assists", "Asist", "Asist", "AST", 1.0, 1.5),
        ("threes", "Üçlük (3PT)", "3PT", "3PT", 1.0, 0.5),
        ("pra", "Puan + Ribaund + Asist", "PRA", "PRA", 3.0, 8.5),
    ]

    props_out: List[Dict[str, Any]] = []
    for pcode, pdata in player_logs.items():
        glist = pdata["games"]
        if len(glist) < 3:
            continue
        mm = team_to_match.get(pdata["teamCode"])
        if not mm:
            continue
        m5 = [g["minutes"] for g in glist[:5] if g.get("minutes")]
        avg_m5 = round(sum(m5) / len(m5), 1) if m5 else None
        for mkey, mlabel, mshort, scol, step, min_thresh in el_markets:
            vals = [g[mkey] for g in glist]
            avg = sum(vals) / len(vals)
            if avg < min_thresh:
                continue
            line = round(int(avg) + 0.5, 1)
            if line < 0.5:
                line = 0.5
            rec = _score_prop_record(
                prop_id=f"el-prop-{mm['eventId']}-{pcode}-{mkey}",
                sport="basketball",
                league="AVRUPA - EUROLEAGUE",
                league_short="EuroLeague",
                league_group="euroleague",
                event_id=mm["eventId"],
                match_name=mm["match"],
                home=mm["home"],
                away=mm["away"],
                home_short=mm["homeShort"],
                away_short=mm["awayShort"],
                kickoff=mm["kickoff"],
                is_live=False,
                athlete_id=pcode,
                player_name=pdata["name"],
                team_name=pdata["team"],
                pos="",
                market_key=mkey,
                market_label=mlabel,
                market_short=mshort,
                stat_col=scol,
                step=step,
                line=line,
                open_line=line,
                over_odd=1.85,
                under_odd=1.85,
                vals_last10=vals,
                stars_out=[],
                player_out_status="",
                bookmaker="EuroLeague Model / 1xBet",
                avg_min5=avg_m5,
            )
            props_out.append(rec)

    return matches_meta, props_out


def _collect_soccer_props() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    matches_meta: List[Dict[str, Any]] = []
    props_out: List[Dict[str, Any]] = []

    now_utc = datetime.now(timezone.utc)
    next_days = [(now_utc + timedelta(days=d)).strftime("%Y%m%d") for d in range(0, 10)]

    def _process_league(lg_cfg: Dict[str, str]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        slug = lg_cfg["slug"]
        lg_name = lg_cfg["name"]
        lg_short = lg_cfg["short"]
        lg_group = lg_cfg["group"]

        sb = http_get_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard", timeout=8.0) or {}
        evs = list(sb.get("events") or [])
        open_evs = [
            e for e in evs
            if ((e.get("competitions") or [{}])[0].get("status") or {}).get("type", {}).get("state") != "post"
        ][:6]

        # If default scoreboard has no upcoming fixtures yet, scan next days
        if not open_evs:
            seen_e = set()
            for ds in next_days:
                sb_d = http_get_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates={ds}", timeout=6.0) or {}
                for e in (sb_d.get("events") or []):
                    eid = str(e.get("id") or "")
                    st = ((e.get("competitions") or [{}])[0].get("status") or {}).get("type", {}).get("state")
                    if eid and eid not in seen_e and st != "post":
                        seen_e.add(eid)
                        open_evs.append(e)
                if len(open_evs) >= 4:
                    break

        if not open_evs:
            return [], []

        team_ids: set = set()
        ev_records: List[Dict[str, Any]] = []
        for ev in open_evs[:6]:
            eid = str(ev.get("id") or "")
            comp = (ev.get("competitions") or [{}])[0]
            comps = comp.get("competitors") or []
            home_c = next((c for c in comps if c.get("homeAway") == "home"), comps[0] if comps else {})
            away_c = next((c for c in comps if c.get("homeAway") == "away"), comps[1] if len(comps) > 1 else {})
            ht = home_c.get("team") or {}
            at = away_c.get("team") or {}
            hid = str(ht.get("id") or "")
            aid_t = str(at.get("id") or "")
            if hid:
                team_ids.add(hid)
            if aid_t:
                team_ids.add(aid_t)
            home = str(ht.get("displayName") or "").strip()
            away = str(at.get("displayName") or "").strip()
            status_state = str(((comp.get("status") or {}).get("type") or {}).get("state") or "pre")
            ev_records.append({
                "rawId": eid,
                "eventId": f"fb-{slug}-{eid}",
                "sport": "football",
                "league": lg_name,
                "leagueShort": lg_short,
                "leagueGroup": lg_group,
                "match": f"{home} - {away}",
                "home": home,
                "away": away,
                "homeShort": str(ht.get("shortDisplayName") or home).strip(),
                "awayShort": str(at.get("shortDisplayName") or away).strip(),
                "homeId": hid,
                "awayId": aid_t,
                "kickoff": str(ev.get("date") or ""),
                "isLive": status_state == "in",
                "status": status_state,
                "propsCount": 0,
            })

        completed_ids: List[str] = []
        seen_cids: set = set()
        def _fetch_team_completed(tid_val: str) -> List[str]:
            tsch = http_get_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/teams/{tid_val}/schedule", timeout=6.5) or {}
            t_cids: List[str] = []
            for pe in reversed(tsch.get("events") or []):
                pcomp = (pe.get("competitions") or [{}])[0]
                if ((pcomp.get("status") or {}).get("type") or {}).get("state") == "post":
                    peid = str(pe.get("id") or "")
                    if peid:
                        t_cids.append(peid)
                if len(t_cids) >= 10:
                    break
            return t_cids

        with ThreadPoolExecutor(max_workers=8) as tpool:
            for t_list in tpool.map(_fetch_team_completed, list(team_ids)[:16]):
                for peid in t_list:
                    if peid not in seen_cids:
                        seen_cids.add(peid)
                        completed_ids.append(peid)

        player_hist: Dict[str, Dict[str, Any]] = {}
        def _fetch_summary(peid_val: str) -> Dict[str, Any]:
            return http_get_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/summary?event={peid_val}", timeout=6.5) or {}

        with ThreadPoolExecutor(max_workers=8) as spool:
            summaries = list(spool.map(_fetch_summary, completed_ids[:65]))

        for summ in summaries:
            for ros in (summ.get("rosters") or []):
                t_obj = ros.get("team") or {}
                tid_str = str(t_obj.get("id") or "")
                t_name = str(t_obj.get("displayName") or "").strip()
                if team_ids and tid_str not in team_ids:
                    continue
                for p_entry in (ros.get("roster") or []):
                    ath = p_entry.get("athlete") or {}
                    pid = str(ath.get("id") or "").strip()
                    pname = str(ath.get("displayName") or "").strip()
                    if not pid or not pname:
                        continue
                    stat_map: Dict[str, float] = {}
                    for st_item in (p_entry.get("stats") or []):
                        sname = str(st_item.get("name") or "")
                        sval = _to_float(st_item.get("value"))
                        if sval is None:
                            sval = _to_float(st_item.get("displayValue"))
                        if sname and sval is not None:
                            stat_map[sname] = sval
                    if not p_entry.get("starter") and not p_entry.get("subbedIn") and not stat_map:
                        continue
                    goals = float(stat_map.get("totalGoals") or stat_map.get("goals") or 0.0)
                    assists = float(stat_map.get("goalAssists") or stat_map.get("assists") or 0.0)
                    shots = float(stat_map.get("totalShots") or stat_map.get("shots") or 0.0)
                    sot = float(stat_map.get("shotsOnTarget") or 0.0)
                    yc = float(stat_map.get("yellowCards") or 0.0)
                    rc = float(stat_map.get("redCards") or 0.0)
                    rec = player_hist.setdefault(pid, {
                        "id": pid,
                        "name": pname,
                        "teamId": tid_str,
                        "team": t_name,
                        "pos": str((p_entry.get("position") or {}).get("abbreviation") or ""),
                        "games": [],
                    })
                    if len(rec["games"]) < 10:
                        rec["games"].append({
                            "anytime_goal": goals,
                            "last_goal": goals,
                            "goals_2plus": goals,
                            "goals_3plus": goals,
                            "assists": assists,
                            "total_shots": shots,
                            "shots_on_target": sot,
                            "player_card": 1.0 if (yc + rc) > 0 else 0.0,
                        })

        lg_props: List[Dict[str, Any]] = []
        for ev_m in ev_records:
            raw_eid = ev_m["rawId"]
            pb = http_get_json(
                f"https://sports.core.api.espn.com/v2/sports/soccer/leagues/{slug}/events/{raw_eid}/competitions/{raw_eid}/odds/100/propBets?limit=250",
                timeout=6.5,
            ) or {}
            items = pb.get("items") or []
            seen_pairs = set()
            for it in items:
                tid = str((it.get("type") or {}).get("id") or "")
                if tid not in SOCCER_PROP_TYPE_META:
                    continue
                ath_ref = str((it.get("athlete") or {}).get("$ref") or "")
                m = _ATH_ID_RE.search(ath_ref)
                if not m:
                    continue
                aid = m.group(1)
                if (aid, tid) in seen_pairs:
                    continue
                seen_pairs.add((aid, tid))
                meta = SOCCER_PROP_TYPE_META[tid]
                line = _to_float(((it.get("current") or {}).get("target") or {}).get("value"))
                if line is None:
                    line = meta["defaultLine"]
                open_line = _to_float(((it.get("open") or {}).get("target") or {}).get("value")) or line
                over_odd = _parse_espn_odd(it.get("odds") or {})
                if over_odd is None:
                    continue
                ph = player_hist.get(aid) or {}
                pname = ph.get("name") or f"Oyuncu #{aid}"
                tname = ph.get("team") or ev_m["home"]
                vals = [g.get(meta["key"], 0.0) for g in (ph.get("games") or [])]
                lg_props.append(_score_prop_record(
                    prop_id=f"fb-prop-{slug}-{raw_eid}-{aid}-{meta['key']}",
                    sport="football",
                    league=lg_name,
                    league_short=lg_short,
                    league_group=lg_group,
                    event_id=ev_m["eventId"],
                    match_name=ev_m["match"],
                    home=ev_m["home"],
                    away=ev_m["away"],
                    home_short=ev_m["homeShort"],
                    away_short=ev_m["awayShort"],
                    kickoff=ev_m["kickoff"],
                    is_live=ev_m["isLive"],
                    athlete_id=aid,
                    player_name=pname,
                    team_name=tname,
                    pos=ph.get("pos") or "",
                    market_key=meta["key"],
                    market_label=meta["label"],
                    market_short=meta["short"],
                    stat_col=meta["stat"],
                    step=meta["step"],
                    line=round(line, 1),
                    open_line=round(open_line, 1),
                    over_odd=over_odd,
                    under_odd=None,
                    vals_last10=vals,
                    stars_out=[],
                    player_out_status="",
                    bookmaker="DraftKings",
                ))

            if not any(p["eventId"] == ev_m["eventId"] for p in lg_props):
                for pid, ph in player_hist.items():
                    if ph["teamId"] not in (ev_m["homeId"], ev_m["awayId"]):
                        continue
                    glist = ph["games"]
                    if not glist:
                        continue
                    for mkey, mlabel, mshort, scol, step, dline, min_avg in [
                        ("shots_on_target", "İsabetli Şut (0.5 Üst / 1+)", "İsabetli Şut", "SOT", 1.0, 0.5, 0.32),
                        ("shots_on_target", "İsabetli Şut (1.5 Üst / 2+)", "İsabetli Şut", "SOT", 1.0, 1.5, 0.85),
                        ("shots_on_target", "İsabetli Şut (2.5 Üst / 3+)", "İsabetli Şut", "SOT", 1.0, 2.5, 1.45),
                        ("total_shots", "Toplam Şut (0.5 Üst / 1+)", "Şut", "SH", 1.0, 0.5, 0.65),
                        ("total_shots", "Toplam Şut (1.5 Üst / 2+)", "Şut", "SH", 1.0, 1.5, 0.85),
                        ("total_shots", "Toplam Şut (2.5 Üst / 3+)", "Şut", "SH", 1.0, 2.5, 1.45),
                        ("anytime_goal", "Gol Atar (0.5 Üst)", "Gol", "G", 1.0, 0.5, 0.22),
                        ("assists", "Asist Yapar (0.5 Üst / 1+)", "Asist", "A", 1.0, 0.5, 0.16),
                        ("player_card", "Kart Görür (0.5 Üst)", "Kart", "YC", 0.0, 0.5, 0.28),
                    ]:
                        vals = [g[mkey] for g in glist]
                        if len(vals) < 5 or (sum(vals) / len(vals)) < min_avg:
                            continue
                        hit_rate = max(0.12, min(0.88, sum(1 for v in vals if v > dline) / len(vals)))
                        est_over = round(max(1.15, min(6.50, 0.93 / hit_rate)), 2)
                        line_tag = str(dline).replace(".", "_")
                        lg_props.append(_score_prop_record(
                            prop_id=f"fb-mod-{slug}-{raw_eid}-{pid}-{mkey}-{line_tag}",
                            sport="football",
                            league=lg_name,
                            league_short=lg_short,
                            league_group=lg_group,
                            event_id=ev_m["eventId"],
                            match_name=ev_m["match"],
                            home=ev_m["home"],
                            away=ev_m["away"],
                            home_short=ev_m["homeShort"],
                            away_short=ev_m["awayShort"],
                            kickoff=ev_m["kickoff"],
                            is_live=ev_m["isLive"],
                            athlete_id=pid,
                            player_name=ph["name"],
                            team_name=ph["team"],
                            pos=ph["pos"],
                            market_key=mkey,
                            market_label=mlabel,
                            market_short=mshort,
                            stat_col=scol,
                            step=step,
                            line=dline,
                            open_line=dline,
                            over_odd=est_over,
                            under_odd=None,
                            vals_last10=vals,
                            stars_out=[],
                            player_out_status="",
                            bookmaker="Form Modeli",
                        ))

        return ev_records, lg_props

    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = [pool.submit(_process_league, cfg) for cfg in SOCCER_TARGET_LEAGUES]
        for fut in futs:
            try:
                m_list, p_list = fut.result()
                matches_meta.extend(m_list)
                props_out.extend(p_list)
            except Exception:
                continue

    return matches_meta, props_out


class NbaPlayerPropsCollector:
    def collect(self) -> Dict[str, Any]:
        now_utc = datetime.now(timezone.utc)
        d0 = now_utc.strftime("%Y%m%d")
        d1 = (now_utc + timedelta(days=1)).strftime("%Y%m%d")
        sb0 = http_get_json(f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={d0}", timeout=8.0) or {}
        sb1 = http_get_json(f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={d1}", timeout=8.0) or {}
        seen_eids: set = set()
        events: List[Dict[str, Any]] = []
        for e in (sb0.get("events") or []) + (sb1.get("events") or []):
            eid = str(e.get("id") or "")
            st = ((e.get("competitions") or [{}])[0].get("status") or {}).get("type", {}).get("state")
            if eid and eid not in seen_eids and st != "post":
                seen_eids.add(eid)
                events.append(e)

        # Run EuroLeague separately first so concurrent thread contention never drops it
        el_matches, el_props = _collect_euroleague_props()

        with ThreadPoolExecutor(max_workers=10) as pool:
            ath_fut = pool.submit(_fetch_nba_athletes_index)
            fb_fut = pool.submit(_collect_soccer_props)
            ev_futs = [pool.submit(_fetch_nba_event_props, ev) for ev in events]

            ath_index = ath_fut.result()
            fb_matches, fb_props = fb_fut.result()
            ev_results = [f.result() for f in ev_futs]

        matches_meta: List[Dict[str, Any]] = []
        raw_props: List[Dict[str, Any]] = []
        for mm, plist in ev_results:
            if plist:
                matches_meta.append(mm)
                raw_props.extend(plist)

        unique_aids = sorted({p["athleteId"] for p in raw_props})
        missing_aids = [aid for aid in unique_aids if aid not in ath_index]

        with ThreadPoolExecutor(max_workers=14) as pool:
            gl_futs = {aid: pool.submit(_fetch_player_gamelog, aid) for aid in unique_aids}
            miss_futs = {aid: pool.submit(_fetch_single_athlete_meta, aid) for aid in missing_aids}
            gamelogs = {aid: f.result() for aid, f in gl_futs.items()}
            for aid, f in miss_futs.items():
                ath_index[aid] = f.result()

        stars_out_by_team, out_players_map = _load_star_injuries_by_team()

        enriched_props: List[Dict[str, Any]] = []
        for p in raw_props:
            aid = p["athleteId"]
            ameta = ath_index.get(aid) or {"name": f"Oyuncu #{aid}", "team": "", "pos": ""}
            pname = ameta["name"]
            tname = ameta["team"]
            pos = ameta["pos"]

            gl = gamelogs.get(aid) or {}
            games = gl.get("games") or []
            mkey = p["marketKey"]
            vals_last10 = [float(g.get(mkey, 0.0)) for g in games]
            m5 = [float(g.get("minutes", 0.0)) for g in games[:5] if g.get("minutes")]
            avg_m5 = round(sum(m5) / len(m5), 1) if m5 else None

            tnorm = normalize_team_name(tname).replace("la clippers", "los angeles clippers")
            stars_out = stars_out_by_team.get(tnorm, [])
            if not stars_out:
                hnorm = normalize_team_name(p["home"]).replace("la clippers", "los angeles clippers")
                anorm = normalize_team_name(p["away"]).replace("la clippers", "los angeles clippers")
                if tnorm and tnorm in hnorm:
                    stars_out = stars_out_by_team.get(hnorm, [])
                elif tnorm and tnorm in anorm:
                    stars_out = stars_out_by_team.get(anorm, [])

            player_out_status = out_players_map.get(normalize_text(pname), "")
            if player_out_status:
                continue

            rec = _score_prop_record(
                prop_id=f"nba-prop-{p['eventId']}-{aid}-{mkey}",
                sport="basketball",
                league="AMERİKA - NBA",
                league_short="NBA",
                league_group="nba",
                event_id=f"nba-{p['eventId']}",
                match_name=p["match"],
                home=p["home"],
                away=p["away"],
                home_short=p["homeShort"],
                away_short=p["awayShort"],
                kickoff=p["kickoff"],
                is_live=p["isLive"],
                athlete_id=aid,
                player_name=pname,
                team_name=tname,
                pos=pos,
                market_key=mkey,
                market_label=p["marketLabel"],
                market_short=p["marketShort"],
                stat_col=p["statCol"],
                step=p["step"],
                line=p["line"],
                open_line=p["openLine"],
                over_odd=p["overOdd"],
                under_odd=p["underOdd"],
                vals_last10=vals_last10,
                stars_out=stars_out,
                player_out_status=player_out_status,
                bookmaker="DraftKings",
                avg_min5=avg_m5,
            )
            enriched_props.append(rec)

        all_matches = matches_meta + el_matches + fb_matches
        all_props = enriched_props + el_props + fb_props

        bm_data = collect_bookmaker_availability()
        all_props, alerts = enrich_props_with_bookmakers(all_props, bm_data)

        # Populate exact propsCount on each match object for UI pills
        cnt_by_ev: Dict[str, int] = {}
        for pr in all_props:
            cnt_by_ev[pr["eventId"]] = cnt_by_ev.get(pr["eventId"], 0) + 1
        for mm in all_matches:
            mm["propsCount"] = cnt_by_ev.get(mm["eventId"], 0)
        all_matches = [m for m in all_matches if m["propsCount"] > 0]

        all_props.sort(
            key=lambda x: (
                bool(x["recSide"]),
                x["bestPct10"] >= 70,
                x["edgePct"],
                x["bestPct10"],
                x["bestPct5"],
            ),
            reverse=True,
        )

        hot_streaks = sum(1 for x in all_props if x["recSide"])
        star_boosts = sum(1 for x in all_props if x["starsOut"] and x["recSide"] == "Üst")
        line_moves = sum(1 for x in all_props if abs(x["lineMove"]) >= 0.5)

        return {
            "version": "v1323-global-player-props",
            "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "matchesCount": len(all_matches),
            "playersCount": len({(x["leagueGroup"], x["athleteId"]) for x in all_props}),
            "totalProps": len(all_props),
            "hotStreaksCount": hot_streaks,
            "starBoostCount": star_boosts,
            "lineMovesCount": line_moves,
            "alerts": alerts,
            "bookmakerCoverage": {k: len(v.get("matches") or []) for k, v in bm_data.items()},
            "matches": all_matches,
            "props": all_props,
        }

    def write_snapshot(self, output_path: Path = NBA_PROPS_PATH) -> Dict[str, Any]:
        snap = self.collect()
        payload = json.dumps(snap, ensure_ascii=False, separators=(",", ":"))
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(payload, encoding="utf-8")
        GLOBAL_PROPS_PATH.write_text(payload, encoding="utf-8")
        return snap


if __name__ == "__main__":
    snap = NbaPlayerPropsCollector().write_snapshot()
    print(
        f"[GlobalPlayerPropsCollector] Wrote {snap['totalProps']} props | "
        f"{snap['matchesCount']} matches | {snap['playersCount']} players | "
        f"HotStreaks: {snap['hotStreaksCount']}"
    )
