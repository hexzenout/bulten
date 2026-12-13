"""
Statistical Form, Streak & Deep-Market Line Alert Engine (adapters/stats_radar.py).
Fetches teams' last 8-10 completed matches (and boxscore stats: corners, cards, fouls,
shots, quarter/half scores) from ESPN public APIs, then cross-checks against live
bookmaker lines (1xBet, Gamdom, Stake, Iddaa) to emit high-confidence alerts.
"""
from __future__ import annotations


from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

from adapters.base import http_get_json, normalize_team_name

STATS_LEAGUES: List[Tuple[str, str]] = [
    ("basketball", "basketball/nba"),
    ("basketball", "basketball/wnba"),
    ("football", "soccer/eng.1"),
    ("football", "soccer/eng.2"),
    ("football", "soccer/tur.1"),
    ("football", "soccer/esp.1"),
    ("football", "soccer/esp.2"),
    ("football", "soccer/ita.1"),
    ("football", "soccer/ita.2"),
    ("football", "soccer/ger.1"),
    ("football", "soccer/ger.2"),
    ("football", "soccer/fra.1"),
    ("football", "soccer/fra.2"),
    ("football", "soccer/ned.1"),
    ("football", "soccer/por.1"),
    ("football", "soccer/bel.1"),
    ("football", "soccer/sco.1"),
    ("football", "soccer/gre.1"),
    ("football", "soccer/aut.1"),
    ("football", "soccer/sui.1"),
    ("football", "soccer/den.1"),
    ("football", "soccer/nor.1"),
    ("football", "soccer/swe.1"),
    ("football", "soccer/rus.1"),
    ("football", "soccer/bra.1"),
    ("football", "soccer/arg.1"),
    ("football", "soccer/mex.1"),
    ("football", "soccer/usa.1"),
    ("football", "soccer/ksa.1"),
    ("football", "soccer/jpn.1"),
    ("football", "soccer/aus.1"),
    ("football", "soccer/uefa.champions"),
    ("football", "soccer/uefa.europa"),
    ("football", "soccer/uefa.europa.conf"),
    ("football", "soccer/conmebol.libertadores"),
]


def _to_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    if isinstance(val, dict):
        val = val.get("value") if val.get("value") is not None else val.get("displayValue")
    try:
        return float(str(val).replace("%", "").strip())
    except Exception:
        return None


_STOP_TOKENS = {"state", "city", "united", "real", "sport", "athletic", "club", "team", "youth", "women"}


def _tokens(name: str) -> set:
    return {w for w in normalize_team_name(name).split() if len(w) >= 3 and w not in _STOP_TOKENS}


def _team_matches(norm_a: str, norm_b: str) -> bool:
    if not norm_a or not norm_b:
        return False
    if norm_a == norm_b:
        return True
    ta, tb = _tokens(norm_a), _tokens(norm_b)
    if not ta or not tb:
        return False
    common = ta & tb
    if len(ta) == 1 or len(tb) == 1:
        return len(common) >= 1 and (norm_a in norm_b or norm_b in norm_a)
    return len(common) >= 2 or (len(common) >= 1 and (norm_a in norm_b or norm_b in norm_a))


class StatsRadarEnricher:
    """Builds per-team recent form & deep-stat profiles and enriches odds records."""

    def __init__(self, max_summary_per_team: int = 4) -> None:
        self.max_summary_per_team = max_summary_per_team
        self.team_profiles: Dict[Tuple[str, str], Dict[str, Any]] = {}

    def _collect_active_teams(self) -> List[Tuple[str, str, str, str]]:
        """Returns [(sport, espn_path, team_id, team_name)] for upcoming/live teams."""
        urls = [
            (sp, path, f"https://site.api.espn.com/apis/site/v2/sports/{path}/scoreboard")
            for sp, path in STATS_LEAGUES
        ]
        with ThreadPoolExecutor(max_workers=8) as pool:
            resps = list(pool.map(lambda x: http_get_json(x[2], timeout=6.0), urls))

        seen = set()
        teams: List[Tuple[str, str, str, str]] = []
        for (sp, path, _u), data in zip(urls, resps):
            for ev in (data or {}).get("events") or []:
                comp = ((ev.get("competitions") or [None])[0]) or {}
                if (comp.get("status") or {}).get("type", {}).get("state") == "post":
                    continue
                for c in comp.get("competitors") or []:
                    t = c.get("team") or {}
                    tid = str(t.get("id") or "").strip()
                    tname = str(t.get("displayName") or "").strip()
                    if tid and tname and (sp, path, tid) not in seen:
                        seen.add((sp, path, tid))
                        teams.append((sp, path, tid, tname))
        return teams[:140]

    def _fetch_team_profile(self, item: Tuple[str, str, str, str]) -> Optional[Tuple[Tuple[str, str], Dict[str, Any]]]:
        sport, path, tid, tname = item
        sch = http_get_json(
            f"https://site.api.espn.com/apis/site/v2/sports/{path}/teams/{tid}/schedule",
            timeout=6.5,
        )
        if not isinstance(sch, dict):
            return None

        completed = [
            e
            for e in (sch.get("events") or [])
            if ((e.get("competitions") or [{}])[0].get("status") or {}).get("type", {}).get("completed")
        ]
        recent = completed[-10:]
        if len(recent) < 3:
            return None

        totals: List[float] = []
        team_pts: List[float] = []
        btts_hits = 0
        over15_hits = 0
        over25_hits = 0
        event_ids: List[str] = []

        for ev in recent:
            comp = (ev.get("competitions") or [{}])[0]
            cs = comp.get("competitors") or []
            if len(cs) < 2:
                continue
            s0 = _to_float(cs[0].get("score"))
            s1 = _to_float(cs[1].get("score"))
            if s0 is None or s1 is None:
                continue
            tot = s0 + s1
            totals.append(tot)
            my_c = next((c for c in cs if str((c.get("team") or {}).get("id")) == tid), cs[0])
            my_s = _to_float(my_c.get("score"))
            if my_s is not None:
                team_pts.append(my_s)
            if sport == "football":
                if s0 > 0 and s1 > 0:
                    btts_hits += 1
                if tot > 1.5:
                    over15_hits += 1
                if tot > 2.5:
                    over25_hits += 1
            if ev.get("id"):
                event_ids.append(str(ev["id"]))

        if not totals:
            return None

        n = len(totals)
        profile: Dict[str, Any] = {
            "team": tname,
            "norm": normalize_team_name(tname),
            "sport": sport,
            "games": n,
            "avg_total": round(sum(totals) / n, 2),
            "avg_team": round(sum(team_pts) / len(team_pts), 2) if team_pts else 0.0,
            "totals": totals,
            "team_pts": team_pts,
            "btts_rate": round(btts_hits / n, 2),
            "btts_hits": btts_hits,
            "over15_hits": over15_hits,
            "over25_hits": over25_hits,
            "avg_corners": None,
            "avg_cards": None,
            "avg_fouls": None,
            "avg_shots": None,
            "avg_q1": None,
            "avg_h1": None,
        }

        # Pull boxscore / linescore details for last N events
        corners_list: List[float] = []
        cards_list: List[float] = []
        fouls_list: List[float] = []
        shots_list: List[float] = []
        q1_list: List[float] = []
        h1_list: List[float] = []

        for eid in event_ids[-self.max_summary_per_team:]:
            sdata = http_get_json(
                f"https://site.api.espn.com/apis/site/v2/sports/{path}/summary?event={eid}",
                timeout=5.5,
            )
            if not isinstance(sdata, dict):
                continue
            if sport == "football":
                teams_box = (sdata.get("boxscore") or {}).get("teams") or []
                if len(teams_box) >= 2:
                    c_sum, k_sum, f_sum, sh_sum = 0.0, 0.0, 0.0, 0.0
                    has_c = has_k = has_f = has_sh = False
                    for tb in teams_box:
                        st_map = {st.get("name"): _to_float(st.get("displayValue")) for st in (tb.get("statistics") or [])}
                        if st_map.get("wonCorners") is not None:
                            c_sum += st_map["wonCorners"]
                            has_c = True
                        if st_map.get("yellowCards") is not None:
                            k_sum += st_map["yellowCards"]
                            has_k = True
                        if st_map.get("foulsCommitted") is not None:
                            f_sum += st_map["foulsCommitted"]
                            has_f = True
                        if st_map.get("totalShots") is not None:
                            sh_sum += st_map["totalShots"]
                            has_sh = True
                    if has_c:
                        corners_list.append(c_sum)
                    if has_k:
                        cards_list.append(k_sum)
                    if has_f:
                        fouls_list.append(f_sum)
                    if has_sh:
                        shots_list.append(sh_sum)
            elif sport == "basketball":
                comp = ((sdata.get("header") or {}).get("competitions") or [{}])[0]
                cs = comp.get("competitors") or []
                if len(cs) >= 2:
                    ls0 = cs[0].get("linescores") or []
                    ls1 = cs[1].get("linescores") or []
                    if ls0 and ls1:
                        q1_0 = _to_float(ls0[0].get("displayValue"))
                        q1_1 = _to_float(ls1[0].get("displayValue"))
                        if q1_0 is not None and q1_1 is not None:
                            q1_list.append(q1_0 + q1_1)
                        if len(ls0) >= 2 and len(ls1) >= 2:
                            q2_0 = _to_float(ls0[1].get("displayValue"))
                            q2_1 = _to_float(ls1[1].get("displayValue"))
                            if None not in (q1_0, q1_1, q2_0, q2_1):
                                h1_list.append(q1_0 + q1_1 + q2_0 + q2_1)

        if corners_list:
            profile["avg_corners"] = round(sum(corners_list) / len(corners_list), 1)
        if cards_list:
            profile["avg_cards"] = round(sum(cards_list) / len(cards_list), 1)
        if fouls_list:
            profile["avg_fouls"] = round(sum(fouls_list) / len(fouls_list), 1)
        if shots_list:
            profile["avg_shots"] = round(sum(shots_list) / len(shots_list), 1)
        if q1_list:
            profile["avg_q1"] = round(sum(q1_list) / len(q1_list), 1)
        if h1_list:
            profile["avg_h1"] = round(sum(h1_list) / len(h1_list), 1)

        return (sport, profile["norm"]), profile

    def build_profiles(self) -> None:
        teams = self._collect_active_teams()
        if not teams:
            return
        with ThreadPoolExecutor(max_workers=10) as pool:
            results = list(pool.map(self._fetch_team_profile, teams))
        for res in results:
            if res:
                key, prof = res
                self.team_profiles[key] = prof

    def _find_profile(self, sport: str, team_name: str) -> Optional[Dict[str, Any]]:
        norm = normalize_team_name(team_name)
        if (sport, norm) in self.team_profiles:
            return self.team_profiles[(sport, norm)]
        for (sp, pnorm), prof in self.team_profiles.items():
            if sp == sport and _team_matches(norm, pnorm):
                return prof
        return None

    def enrich_records(self, records: List[Dict[str, Any]]) -> int:
        if not self.team_profiles:
            self.build_profiles()
        if not self.team_profiles:
            return 0

        enriched_count = 0
        for r in records:
            if r.get("isLive"):
                # Never compare pre-match 10-game averages against live in-play lines
                continue
            sp = str(r.get("sport") or "")
            if sp not in ("football", "basketball"):
                continue
            try:
                odd_val = float(r.get("current") or 0)
            except Exception:
                odd_val = 0.0
            if odd_val < 1.25:
                continue
            home_p = self._find_profile(sp, str(r.get("home") or ""))
            away_p = self._find_profile(sp, str(r.get("away") or ""))
            if not home_p and not away_p:
                continue

            profs = [p for p in (home_p, away_p) if p]
            mid = str(r.get("matchedMarketId") or r.get("marketId") or r.get("market") or "").lower()
            outcome = str(r.get("outcome") or "").lower()
            line = r.get("line")
            try:
                line_f = float(line) if line is not None else None
            except Exception:
                line_f = None

            alert_title = ""
            alert_info = ""
            stat_hit = ""
            stat_avg = None
            boost_ev = 0.0

            is_sub_scope = any(
                k in mid
                for k in (
                    "ilk_yari", "ikinci_yari", "first_half", "second_half", "1h", "2h",
                    "ev_sahibi", "deplasman", "team1", "team2", "home", "away",
                )
            )

            if sp == "football":
                # 1. Total Goals Over/Under (full-match only)
                if not is_sub_scope and "total_" in mid and "goal" in mid and line_f is not None:
                    tot_games = sum(p["games"] for p in profs)
                    if line_f <= 1.5 and ("üst" in outcome or "over" in outcome):
                        hits = sum(p["over15_hits"] for p in profs)
                        pct = round((hits / tot_games) * 100)
                        if pct >= 78 and tot_games >= 6:
                            stat_hit = f"{hits}/{tot_games} (%{pct})"
                            stat_avg = round(sum(p["avg_total"] for p in profs) / len(profs), 2)
                            alert_title = f"Seri Yakalandı ({hits}/{tot_games})"
                            alert_info = f"Son {tot_games} maçın {hits}'inde 1.5 Üst geldi (%{pct}) · Ort: {stat_avg} gol"
                            boost_ev = 4.5 if pct >= 85 else 3.2
                    elif abs(line_f - 2.5) < 0.01 and ("üst" in outcome or "over" in outcome):
                        hits = sum(p["over25_hits"] for p in profs)
                        pct = round((hits / tot_games) * 100)
                        if pct >= 70 and tot_games >= 6:
                            stat_hit = f"{hits}/{tot_games} (%{pct})"
                            stat_avg = round(sum(p["avg_total"] for p in profs) / len(profs), 2)
                            alert_title = f"Seri Yakalandı ({hits}/{tot_games})"
                            alert_info = f"Son {tot_games} maçın {hits}'inde 2.5 Üst geldi (%{pct}) · Ort: {stat_avg} gol"
                            boost_ev = 5.0 if pct >= 80 else 3.5

                # 2. Both Teams To Score (KG Var)
                elif "karsilikli_gol" in mid and ("var" in outcome or "yes" in outcome or "evet" in outcome):
                    tot_games = sum(p["games"] for p in profs)
                    hits = sum(p["btts_hits"] for p in profs)
                    pct = round((hits / tot_games) * 100)
                    if pct >= 70 and tot_games >= 6:
                        stat_hit = f"{hits}/{tot_games} (%{pct})"
                        alert_title = f"KG Var Serisi ({hits}/{tot_games})"
                        alert_info = f"İki takımın son {tot_games} maçının {hits}'inde karşılıklı gol oldu (%{pct})"
                        boost_ev = 4.5

                # 3. Corners Over/Under (full-match combined total ONLY — never 1H or single team!)
                elif not is_sub_scope and ("corner" in mid or "korner" in mid) and line_f is not None:
                    c_vals = [p["avg_corners"] for p in profs if p.get("avg_corners") is not None]
                    if c_vals:
                        avg_c = round(sum(c_vals) / len(c_vals), 1)
                        if ("üst" in outcome or "over" in outcome) and avg_c >= line_f + 1.0:
                            stat_avg = avg_c
                            alert_title = f"Korner Ort. {avg_c} > {line_f}"
                            alert_info = f"Son maçlarda maç başı ortalama {avg_c} korner çıkmış; açık barem {line_f}!"
                            boost_ev = 5.2
                        elif ("alt" in outcome or "under" in outcome) and avg_c <= line_f - 1.2:
                            stat_avg = avg_c
                            alert_title = f"Korner Ort. {avg_c} < {line_f}"
                            alert_info = f"Son maçlarda maç başı ortalama {avg_c} korner çıkmış; açık barem {line_f} yüksek kalmış!"
                            boost_ev = 4.8

                # 4. Yellow Cards Over/Under (full-match combined total ONLY)
                elif not is_sub_scope and ("card" in mid or "kart" in mid) and line_f is not None:
                    k_vals = [p["avg_cards"] for p in profs if p.get("avg_cards") is not None]
                    if k_vals:
                        avg_k = round(sum(k_vals) / len(k_vals), 1)
                        if ("üst" in outcome or "over" in outcome) and avg_k >= line_f + 0.7:
                            stat_avg = avg_k
                            alert_title = f"Kart Ort. {avg_k} > {line_f}"
                            alert_info = f"Son maçlarda ortalama {avg_k} sarı kart çıkmış; açık barem {line_f}!"
                            boost_ev = 4.9

                # 5. Fouls / Shots (full-match combined total ONLY)
                elif not is_sub_scope and ("foul" in mid or "faul" in mid) and line_f is not None:
                    f_vals = [p["avg_fouls"] for p in profs if p.get("avg_fouls") is not None]
                    if f_vals:
                        avg_f = round(sum(f_vals) / len(f_vals), 1)
                        if ("üst" in outcome or "over" in outcome) and avg_f >= line_f + 2.0:
                            stat_avg = avg_f
                            alert_title = f"Faul Ort. {avg_f} > {line_f}"
                            alert_info = f"Son maçlarda ortalama {avg_f} faul çıkmış; açık barem {line_f}!"
                            boost_ev = 5.0

            elif sp == "basketball":
                # 1. Total Points Over/Under
                if "total_points" in mid and line_f is not None:
                    avg_tot = round(sum(p["avg_total"] for p in profs) / len(profs), 1)
                    if ("üst" in outcome or "over" in outcome) and avg_tot >= line_f + 5.0:
                        stat_avg = avg_tot
                        alert_title = f"Sayı Ort. {avg_tot} > {line_f}"
                        alert_info = f"Son {profs[0]['games']} maç ortalaması {avg_tot} sayı; açık barem {line_f} düşük kalmış!"
                        boost_ev = 5.4
                    elif ("alt" in outcome or "under" in outcome) and avg_tot <= line_f - 5.0:
                        stat_avg = avg_tot
                        alert_title = f"Sayı Ort. {avg_tot} < {line_f}"
                        alert_info = f"Son {profs[0]['games']} maç ortalaması {avg_tot} sayı; açık barem {line_f} yüksek kalmış!"
                        boost_ev = 5.4
                # 2. First Quarter / First Half Points
                elif ("ilk_ceyrek" in mid or "q1" in mid) and line_f is not None:
                    q_vals = [p["avg_q1"] for p in profs if p.get("avg_q1") is not None]
                    if q_vals:
                        avg_q = round(sum(q_vals) / len(q_vals), 1)
                        if ("üst" in outcome or "over" in outcome) and avg_q >= line_f + 2.5:
                            stat_avg = avg_q
                            alert_title = f"1.Çeyrek Ort. {avg_q} > {line_f}"
                            alert_info = f"Son maçlarda 1. çeyrek ortalaması {avg_q} sayı; açık barem {line_f}!"
                            boost_ev = 5.1

            if alert_title:
                r["statAlert"] = alert_title
                if stat_hit:
                    r["statHitRate"] = stat_hit
                if stat_avg is not None:
                    r["statAvg"] = stat_avg
                if not r.get("signalType"):
                    r["signalType"] = alert_title
                if not r.get("info"):
                    r["info"] = alert_info
                if not r.get("evPct") or float(r.get("evPct") or 0) < boost_ev:
                    r["evPct"] = boost_ev
                enriched_count += 1

        return enriched_count
