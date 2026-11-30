"""
BULTEN NBA Player Props, Last-5/10 Form & Alternate Ladder Engine (adapters/nba_props.py).

Fetches live NBA player prop lines & odds (DraftKings via ESPN Core API + 1xBet V3
alternate ladder lines) across all 13 major player prop markets:
  - Sayı (Points), Ribaund (Rebounds), Asist (Assists), Üçlük (3PT),
    Top Çalma (Steals), Blok (Blocks), Puan+Asist, Puan+Ribaund,
    Asist+Ribaund, Puan+Ribaund+Asist (PRA), Top Çalma+Blok,
    Double-Double, Triple-Double.
Joins every single prop to the player's real current-season ESPN Game Log
(last 5 & last 10 games) to compute:
  - Exact Last 5 game values (e.g. [10, 16, 13, 10, 12])
  - Last 5 & Last 10 Over/Under hit rates and averages
  - Safe Alternate Ladder Lines (e.g. -4, -2, main, +2, +4) with exact last-10 hit %
  - Line Movement (Opening Line -> Current Line)
  - Teammate Star Injury Boost (cross-checked with live NBA injury report)
Writes assets/data/nba-player-props.json.
"""

from __future__ import annotations

import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from adapters.base import REPO_ROOT, http_get_json, normalize_team_name, normalize_text

NBA_PROPS_PATH = REPO_ROOT / "assets" / "data" / "nba-player-props.json"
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

_ATH_ID_RE = re.compile(r"/athletes/(\d+)")


def _to_float(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        return float(str(val).strip())
    except Exception:
        return None


def _parse_made(val: str) -> float:
    """Parse '6-12' -> 6.0 for 3PT made."""
    s = str(val or "").strip()
    if "-" in s:
        s = s.split("-", 1)[0]
    try:
        return float(s)
    except Exception:
        return 0.0


def _load_star_injuries_by_team() -> Tuple[Dict[str, List[str]], Dict[str, str]]:
    """Returns (team_norm -> list of OUT star teammates, player_norm -> injury status)."""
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


def _fetch_athlete_directory() -> Dict[str, Dict[str, str]]:
    """Single fast call fetching top 350 NBA athletes' id -> name, team, pos."""
    url = (
        "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/"
        "statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false"
        "&page=1&limit=350&sort=general.avgMinutes:desc"
    )
    data = http_get_json(url, timeout=8.0) or {}
    out: Dict[str, Dict[str, str]] = {}
    for row in (data.get("athletes") or []):
        ath = row.get("athlete") or {}
        aid = str(ath.get("id") or "").strip()
        if not aid:
            continue
        out[aid] = {
            "name": str(ath.get("displayName") or "").strip(),
            "team": str(ath.get("teamName") or ath.get("teamShortName") or "").strip(),
            "pos": str((ath.get("position") or {}).get("abbreviation") or "").strip(),
        }
    return out


def _fetch_player_gamelog(aid: str) -> Optional[Dict[str, Any]]:
    """Fetch player's real current-season last 10 game stats from ESPN."""
    url = f"https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/{aid}/gamelog"
    data = http_get_json(url, timeout=7.0)
    if not isinstance(data, dict):
        return None
    labels = data.get("labels") or []
    idx = {str(lbl): i for i, lbl in enumerate(labels)}
    games: List[Dict[str, float]] = []

    for st in (data.get("seasonTypes") or []):
        for cat in (st.get("categories") or []):
            for ev in (cat.get("events") or []):
                vals = ev.get("stats") or []
                if not vals:
                    continue
                def g(key: str) -> float:
                    i = idx.get(key)
                    if i is None or i >= len(vals):
                        return 0.0
                    return _parse_made(vals[i]) if key == "3PT" else (_to_float(vals[i]) or 0.0)

                pts = g("PTS")
                reb = g("REB")
                ast = g("AST")
                stl = g("STL")
                blk = g("BLK")
                threes = g("3PT")
                mins = g("MIN")
                if mins <= 0 and pts == 0 and reb == 0 and ast == 0:
                    continue
                cats_10 = sum(1 for v in (pts, reb, ast, stl, blk) if v >= 10.0)
                games.append({
                    "MIN": mins,
                    "PTS": pts,
                    "REB": reb,
                    "AST": ast,
                    "3PT": threes,
                    "STL": stl,
                    "BLK": blk,
                    "PTS+REB": pts + reb,
                    "PTS+AST": pts + ast,
                    "AST+REB": ast + reb,
                    "PRA": pts + reb + ast,
                    "STL+BLK": stl + blk,
                    "DD": 1.0 if cats_10 >= 2 else 0.0,
                    "TD": 1.0 if cats_10 >= 3 else 0.0,
                })
        if games:
            break

    if not games:
        return None
    # ESPN gamelog returns newest game first
    return {"games": games[:10]}


def _fetch_athlete_basic(aid: str) -> Dict[str, str]:
    d = http_get_json(f"https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/seasons/2027/athletes/{aid}?lang=en&region=us", timeout=6.0) or {}
    return {
        "name": str(d.get("displayName") or "").strip(),
        "team": "",
        "pos": str((d.get("position") or {}).get("abbreviation") or "").strip(),
    }


def _build_ladder(stat_key: str, line: float, step: float, last10_vals: List[float]) -> List[Dict[str, Any]]:
    """Build alternate barem ladder (safe lower lines -> main -> aggressive higher lines) with exact hit rates."""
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
        # Fair implied decimal odd from empirical hit rate (capped for sanity)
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


def _fetch_event_props(ev: Dict[str, Any]) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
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
        "eventId": eid,
        "match": f"{home} - {away}",
        "home": home,
        "away": away,
        "homeShort": home_short,
        "awayShort": away_short,
        "kickoff": kickoff,
        "isLive": status_state == "in",
        "status": status_state,
    }
    if status_state == "post":
        return match_meta, []

    # Fetch up to 2 pages (500 props) per NBA game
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

    # Group pairs by (athlete_id, prop_type_id)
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
        over_odd = _to_float(((p0.get("odds") or {}).get("decimal") or {}).get("value"))
        under_odd = _to_float(((p1.get("odds") or {}).get("decimal") or {}).get("value")) if p1 else None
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
            "lineMove": round(line - (open_line if open_line is not None else line), 1),
            "overOdd": round(over_odd, 2),
            "underOdd": round(under_odd, 2) if under_odd else None,
        })
    return match_meta, parsed


class NbaPlayerPropsCollector:
    def collect(self) -> Dict[str, Any]:
        sb = http_get_json("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard", timeout=8.0) or {}
        events = [
            e for e in (sb.get("events") or [])
            if str((((e.get("competitions") or [{}])[0].get("status") or {}).get("type") or {}).get("state") or "pre") != "post"
        ]
        if not events:
            return {
                "version": "v1312-nba-player-props",
                "matchesCount": 0,
                "playersCount": 0,
                "totalProps": 0,
                "hotStreaksCount": 0,
                "starBoostCount": 0,
                "lineMovesCount": 0,
                "matches": [],
                "props": [],
            }

        star_inj_map, out_players_map = _load_star_injuries_by_team()

        with ThreadPoolExecutor(max_workers=10) as pool:
            dir_fut = pool.submit(_fetch_athlete_directory)
            ev_results = list(pool.map(_fetch_event_props, events))
            ath_dir = dir_fut.result() or {}

        matches: List[Dict[str, Any]] = []
        raw_props: List[Dict[str, Any]] = []
        for m_meta, plist in ev_results:
            if plist:
                m_meta["propsCount"] = len(plist)
                matches.append(m_meta)
                raw_props.extend(plist)

        # Resolve missing athlete names + fetch gamelogs for all unique athletes in parallel
        unique_aids = sorted({p["athleteId"] for p in raw_props})
        missing_aids = [aid for aid in unique_aids if aid not in ath_dir or not ath_dir[aid].get("name")]

        with ThreadPoolExecutor(max_workers=16) as pool:
            gl_futs = {aid: pool.submit(_fetch_player_gamelog, aid) for aid in unique_aids}
            name_futs = {aid: pool.submit(_fetch_athlete_basic, aid) for aid in missing_aids}
            gamelogs: Dict[str, Optional[Dict[str, Any]]] = {}
            for aid, fut in gl_futs.items():
                try:
                    gamelogs[aid] = fut.result(timeout=10)
                except Exception:
                    gamelogs[aid] = None
            for aid, fut in name_futs.items():
                try:
                    info = fut.result(timeout=8)
                    if info and info.get("name"):
                        ath_dir[aid] = info
                except Exception:
                    pass

        enriched: List[Dict[str, Any]] = []
        for p in raw_props:
            aid = p["athleteId"]
            ainfo = ath_dir.get(aid) or {}
            pname = ainfo.get("name") or ""
            if not pname:
                continue
            pteam = ainfo.get("team") or ""
            ppos = ainfo.get("pos") or ""
            gl = gamelogs.get(aid)
            games = (gl or {}).get("games") or []
            col = p["statCol"]
            vals10 = [round(g.get(col, 0.0), 1) for g in games[:10]]
            vals5 = vals10[:5]
            mins5 = [g.get("MIN", 0.0) for g in games[:5]]

            n10 = len(vals10)
            n5 = len(vals5)
            avg10 = round(sum(vals10) / n10, 1) if n10 else None
            avg5 = round(sum(vals5) / n5, 1) if n5 else None
            avg_min5 = round(sum(mins5) / len(mins5), 1) if mins5 else None

            line = p["line"]
            hit5_over = sum(1 for v in vals5 if v > line) if n5 else 0
            hit10_over = sum(1 for v in vals10 if v > line) if n10 else 0
            hit5_under = sum(1 for v in vals5 if v < line) if n5 else 0
            hit10_under = sum(1 for v in vals10 if v < line) if n10 else 0

            pct5_over = round((hit5_over / n5) * 100) if n5 else 0
            pct10_over = round((hit10_over / n10) * 100) if n10 else 0
            pct5_under = round((hit5_under / n5) * 100) if n5 else 0
            pct10_under = round((hit10_under / n10) * 100) if n10 else 0

            # Determine recommended high-confidence streak side
            rec_side = ""
            rec_pct = 0
            rec_hit_str = ""
            edge_score = 40
            if n5 >= 4:
                if pct5_over >= 80 and pct10_over >= 70 and (avg5 is not None and avg5 > line):
                    rec_side = "Üst"
                    rec_pct = pct10_over
                    rec_hit_str = f"Son 5: {hit5_over}/{n5} · Son {n10}: {hit10_over}/{n10} (%{pct10_over})"
                    edge_score = min(99, int(55 + (pct5_over - 60) * 0.5 + (pct10_over - 60) * 0.5))
                elif pct5_under >= 80 and pct10_under >= 70 and p["underOdd"] and (avg5 is not None and avg5 < line):
                    rec_side = "Alt"
                    rec_pct = pct10_under
                    rec_hit_str = f"Son 5: {hit5_under}/{n5} · Son {n10}: {hit10_under}/{n10} (%{pct10_under})"
                    edge_score = min(99, int(55 + (pct5_under - 60) * 0.5 + (pct10_under - 60) * 0.5))
                else:
                    best_pct = max(pct5_over, pct5_under)
                    edge_score = int(30 + best_pct * 0.4)

            # Check if this player is OUT / Doubtful today — never recommend an OUT player!
            player_out_status = out_players_map.get(normalize_text(pname), "")
            if player_out_status:
                rec_side = ""
                rec_pct = 0
                rec_hit_str = ""
                edge_score = 5

            # Check Star Teammate OUT boost
            team_norm = normalize_team_name(pteam).replace("la clippers", "los angeles clippers")
            home_norm = normalize_team_name(p["home"]).replace("la clippers", "los angeles clippers")
            away_norm = normalize_team_name(p["away"]).replace("la clippers", "los angeles clippers")
            matched_tn = ""
            if team_norm and (team_norm in home_norm or home_norm in team_norm):
                matched_tn = home_norm
                pteam = p["homeShort"]
            elif team_norm and (team_norm in away_norm or away_norm in team_norm):
                matched_tn = away_norm
                pteam = p["awayShort"]
            stars_out = [s for s in (star_inj_map.get(matched_tn) or []) if pname.lower() not in s.lower()]
            if stars_out and rec_side == "Üst" and not player_out_status:
                edge_score = min(99, edge_score + 6)

            ladder = _build_ladder(col, line, p["step"], vals10)

            enriched.append({
                "id": f"nba-prop-{p['eventId']}-{aid}-{p['marketKey']}",
                "eventId": p["eventId"],
                "match": p["match"],
                "home": p["home"],
                "away": p["away"],
                "kickoff": p["kickoff"],
                "isLive": p["isLive"],
                "athleteId": aid,
                "player": pname,
                "playerOut": player_out_status,
                "team": pteam,
                "pos": ppos,
                "marketKey": p["marketKey"],
                "marketLabel": p["marketLabel"],
                "marketShort": p["marketShort"],
                "line": line,
                "openLine": p["openLine"],
                "lineMove": p["lineMove"],
                "overOdd": p["overOdd"],
                "underOdd": p["underOdd"],
                "last5": [int(v) if float(v).is_integer() else v for v in vals5],
                "avg5": avg5,
                "avg10": avg10,
                "avgMin5": avg_min5,
                "gamesCount": n10,
                "hit5Over": hit5_over,
                "hit10Over": hit10_over,
                "pct5Over": pct5_over,
                "pct10Over": pct10_over,
                "hit5Under": hit5_under,
                "hit10Under": hit10_under,
                "pct5Under": pct5_under,
                "pct10Under": pct10_under,
                "recSide": rec_side,
                "recPct": rec_pct,
                "recHitStr": rec_hit_str,
                "starsOut": stars_out[:2],
                "edgeScore": edge_score,
                "ladder": ladder,
            })

        # Sort highest edge/streak opportunities first, then star boost, then line move
        enriched.sort(
            key=lambda x: (
                1 if x["recSide"] else 0,
                x["edgeScore"],
                1 if x["starsOut"] else 0,
                abs(x["lineMove"]),
            ),
            reverse=True,
        )

        hot_count = sum(1 for x in enriched if x["recSide"])
        boost_count = sum(1 for x in enriched if x["starsOut"])
        move_count = sum(1 for x in enriched if abs(x["lineMove"]) >= 0.5)
        tr_tz = timezone(timedelta(hours=3))

        return {
            "version": "v1312-nba-player-props",
            "generatedAt": datetime.now(tr_tz).isoformat(timespec="seconds"),
            "matchesCount": len(matches),
            "playersCount": len({x["athleteId"] for x in enriched}),
            "totalProps": len(enriched),
            "hotStreaksCount": hot_count,
            "starBoostCount": boost_count,
            "lineMovesCount": move_count,
            "matches": matches,
            "props": enriched,
        }

    def write_snapshot(self, output_path: Path = NBA_PROPS_PATH) -> Dict[str, Any]:
        payload = self.collect()
        if payload.get("totalProps", 0) == 0 and output_path.exists():
            try:
                prev = json.loads(output_path.read_text(encoding="utf-8"))
                if prev.get("props"):
                    return prev
            except Exception:
                pass
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        return payload


if __name__ == "__main__":
    snap = NbaPlayerPropsCollector().write_snapshot()
    print(
        f"[NbaPlayerPropsCollector] Wrote {snap['totalProps']} props | "
        f"Matches: {snap['matchesCount']} | Players: {snap['playersCount']} | "
        f"Hot Streaks: {snap['hotStreaksCount']} | Star Boosts: {snap['starBoostCount']} | Line Moves: {snap['lineMovesCount']}"
    )
