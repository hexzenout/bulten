"""
Stake Live & Upcoming SSR Hydration Adapter (adapters/stake.py).
Extracts embedded SvelteKit GraphQL fixtureList payloads from Stake mirror HTML.
"""
from __future__ import annotations


import json
import re
import subprocess
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from adapters.base import (
    DEFAULT_UA,
    BaseOddsAdapter,
    CatalogMarketMapper,
    http_get_text,
    normalize_team_name,
)

STAKE_BASES: List[str] = [
    *[f"https://stake{n}.com" for n in range(3117, 3136)],
    "https://stake.ac",
    "https://stake.bet",
    "https://stake.mba",
    "https://stake.games",
    "https://stake.pet",
    "https://stake.ceo",
    "https://stake.com",
]

STAKE_PATHS: List[Tuple[str, bool, str]] = [
    ("football", True, "/tr/sports/live/soccer"),
    ("football", False, "/tr/sports/soccer"),
    ("football", False, "/tr/sports/soccer/live-upcoming"),
    ("football", False, "/tr/sports/soccer/turkiye/super-lig"),
    ("football", False, "/tr/sports/soccer/england/premier-league"),
    ("football", False, "/tr/sports/soccer/england/championship"),
    ("football", False, "/tr/sports/soccer/netherlands/eredivisie"),
    ("football", False, "/tr/sports/soccer/portugal/primeira-liga"),
    ("football", False, "/tr/sports/soccer/spain/la-liga"),
    ("football", False, "/tr/sports/soccer/italy/serie-a"),
    ("football", False, "/tr/sports/soccer/germany/bundesliga"),
    ("football", False, "/tr/sports/soccer/france/ligue-1"),
    ("football", False, "/tr/sports/soccer/brazil/brasileiro-serie-a"),
    ("basketball", True, "/tr/sports/live/basketball"),
    ("basketball", False, "/tr/sports/basketball"),
    ("basketball", False, "/tr/sports/basketball/live-upcoming"),
    ("basketball", False, "/tr/sports/basketball/usa/nba"),
    ("tennis", True, "/tr/sports/live/tennis"),
    ("tennis", False, "/tr/sports/tennis"),
    ("volleyball", True, "/tr/sports/live/volleyball"),
    ("volleyball", False, "/tr/sports/volleyball"),
]

_FETCHED_SCRIPT_RE = re.compile(
    r'<script type="application/json" data-sveltekit-fetched[^>]*>(.*?)</script>',
    re.S,
)


def _fetch_html(url: str, timeout: float = 9.0) -> str:
    try:
        out = subprocess.check_output(
            [
                "curl",
                "-sL",
                "--max-time",
                str(int(timeout)),
                "-H",
                f"User-Agent: {DEFAULT_UA}",
                "-H",
                "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "-H",
                "Accept-Language: tr-TR,tr;q=0.9,en;q=0.8",
                url,
            ],
            timeout=timeout + 2,
        )
        return out.decode("utf-8", "ignore")
    except Exception:
        return http_get_text(url, timeout=timeout) or ""


def _find_fixture_lists(node: Any, out: List[Dict[str, Any]]) -> None:
    if isinstance(node, list):
        for item in node:
            _find_fixture_lists(item, out)
        return
    if not isinstance(node, dict):
        return
    fl = node.get("fixtureList")
    if isinstance(fl, list):
        out.extend(x for x in fl if isinstance(x, dict))
    for val in node.values():
        if isinstance(val, (dict, list)):
            _find_fixture_lists(val, out)


def _find_category_and_tournament_paths(node: Any, sport_slug: str, out: Dict[str, int]) -> None:
    if isinstance(node, list):
        for item in node:
            _find_category_and_tournament_paths(item, sport_slug, out)
        return
    if not isinstance(node, dict):
        return
    clist = node.get("categoryList")
    if isinstance(clist, list):
        for c in clist:
            if not isinstance(c, dict):
                continue
            cslug = str(c.get("slug") or "").strip()
            fcount = int(c.get("fixtureCount") or 0)
            if cslug and fcount > 0:
                path = f"/tr/sports/{sport_slug}/{cslug}"
                if fcount > out.get(path, 0):
                    out[path] = fcount
    for key in ("tournamentList", "tournaments", "popularTournaments"):
        tlist = node.get(key)
        if isinstance(tlist, list):
            for t in tlist:
                if not isinstance(t, dict):
                    continue
                tslug = str(t.get("slug") or "").strip()
                cslug = str((t.get("category") or {}).get("slug") or "").strip()
                fcount = int(t.get("fixtureCount") or 0)
                if tslug and cslug and fcount > 0:
                    path = f"/tr/sports/{sport_slug}/{cslug}/{tslug}"
                    if fcount > out.get(path, 0):
                        out[path] = fcount
    for val in node.values():
        if isinstance(val, (dict, list)):
            _find_category_and_tournament_paths(val, sport_slug, out)


class StakeAdapter(BaseOddsAdapter):
    source_id = "stake"
    source_name = "Stake"
    source_type = "bookmaker"

    def __init__(self, mapper: Optional[CatalogMarketMapper] = None) -> None:
        super().__init__(mapper=mapper)

    def _resolve_active_base(self) -> str:
        for base in STAKE_BASES:
            probe = _fetch_html(f"{base}/tr/sports/live/soccer", timeout=6.0)
            if "fixtureList" in probe:
                return base
        return STAKE_BASES[0]

    def fetch_records(self) -> List[Dict[str, Any]]:
        base = self._resolve_active_base()
        pages = [(sp, live, f"{base}{path}") for sp, live, path in STAKE_PATHS]
        with ThreadPoolExecutor(max_workers=4) as pool:
            htmls = list(pool.map(lambda p: _fetch_html(p[2], timeout=9.0), pages))

        # Dynamically discover category (country/region) & tournament pages per sport
        # so new tournaments are automatically picked up and non-football sports are never starved.
        seen_urls = {p[2] for p in pages}
        per_sport_discovered: Dict[str, Dict[str, int]] = {
            "football": {},
            "basketball": {},
            "tennis": {},
            "volleyball": {},
        }
        sport_slug_map = {
            "football": "soccer",
            "basketball": "basketball",
            "tennis": "tennis",
            "volleyball": "volleyball",
        }
        for (sport, _live, url), html in zip(pages, htmls):
            if not html or url.count("/") > 6:
                continue
            sport_slug = sport_slug_map.get(sport, "soccer")
            discovered: Dict[str, int] = {}
            for raw_script in _FETCHED_SCRIPT_RE.findall(html):
                try:
                    outer = json.loads(raw_script)
                    body_str = outer.get("body")
                    if not isinstance(body_str, str):
                        continue
                    body = json.loads(body_str)
                    _find_category_and_tournament_paths(body, sport_slug, discovered)
                except Exception:
                    continue
            bucket = per_sport_discovered.setdefault(sport, {})
            for rel_path, cnt in discovered.items():
                full_url = f"{base}{rel_path}"
                if full_url not in seen_urls and cnt > bucket.get(full_url, 0):
                    bucket[full_url] = cnt

        sport_limits = {"football": 25, "basketball": 15, "tennis": 15, "volleyball": 15}
        extra_pages: List[Tuple[str, bool, str]] = []
        for sp, bucket in per_sport_discovered.items():
            # Prefer country/category pages (fewer requests, automatically includes new tournaments)
            sorted_urls = sorted(
                bucket.items(),
                key=lambda kv: (0 if kv[0].count("/") == 6 else 1, -kv[1]),
            )[:sport_limits.get(sp, 15)]
            for url, _cnt in sorted_urls:
                extra_pages.append((sp, False, url))

        if extra_pages:
            with ThreadPoolExecutor(max_workers=5) as pool:
                extra_htmls = list(pool.map(lambda p: _fetch_html(p[2], timeout=9.0), extra_pages))
            pages.extend(extra_pages)
            htmls.extend(extra_htmls)

        records: List[Dict[str, Any]] = []
        seen_keys = set()

        for (sport, page_live, _url), html in zip(pages, htmls):
            if not html:
                continue
            fixtures: List[Dict[str, Any]] = []
            for raw_script in _FETCHED_SCRIPT_RE.findall(html):
                try:
                    outer = json.loads(raw_script)
                    body_str = outer.get("body")
                    if not isinstance(body_str, str):
                        continue
                    body = json.loads(body_str)
                    if isinstance(body.get("data"), (dict, list)):
                        _find_fixture_lists(body["data"], fixtures)
                except Exception:
                    continue

            for fx in fixtures:
                data = fx.get("data") or {}
                comps = data.get("competitors") or data.get("teams") or []
                if len(comps) < 2:
                    continue
                home = str(comps[0].get("name") or "").strip()
                away = str(comps[1].get("name") or "").strip()
                if not home or not away:
                    continue

                match_name = f"{home} - {away}"
                fixture_norm = f"{normalize_team_name(home)}|{normalize_team_name(away)}"
                sport_label = {"basketball": "Basketbol", "tennis": "Tenis", "volleyball": "Voleybol"}.get(sport, "Futbol")
                league = str((fx.get("tournament") or {}).get("name") or sport_label)
                kickoff = str(data.get("startTime") or datetime.now(timezone.utc).isoformat())
                is_live = page_live or fx.get("status") == "live"
                fx_id = str(fx.get("id") or normalize_team_name(match_name).replace(" ", "-"))
                match_id = f"stake-{fx_id}"
                stake_market_counts: Dict[str, int] = {}

                for grp in fx.get("groups") or []:
                    for tmpl in grp.get("templates") or []:
                        for mk in tmpl.get("markets") or []:
                            mk_name = str(mk.get("name") or tmpl.get("name") or "").lower()
                            stat_hit = _resolve_stat_market_hint(mk_name, sport)
                            market_id = stat_hit[0] if stat_hit else "match_winner"
                            market_name = stat_hit[1] if stat_hit else ("Maç Sonucu" if sport == "football" else "Maç Kazananı")
                            if any(k in mk_name for k in ("toplam", "total", "alt", "üst", "over", "under")):
                                market_id = "total_points_over_under" if sport == "basketball" else "total_goals_over_under"
                                market_name = "Toplam Sayı Alt/Üst" if sport == "basketball" else "Toplam Gol Alt/Üst"
                            elif any(k in mk_name for k in ("handikap", "handicap", "spread")):
                                market_id = "point_handicap" if sport == "basketball" else "asian_handicap"
                                market_name = "Sayı Handikabı" if sport == "basketball" else "Asya Handikabı"
                            elif any(k in mk_name for k in ("karşılıklı", "both teams")):
                                market_id = "both_teams_to_score"
                                market_name = "Karşılıklı Gol"

                            if market_id not in stake_market_counts:
                                if len(stake_market_counts) >= 2:
                                    continue
                                stake_market_counts[market_id] = 0
                            stake_market_counts[market_id] += 1
                            for oc in mk.get("outcomes") or []:
                                try:
                                    odd = float(oc.get("odds") or 0)
                                except Exception:
                                    continue
                                if odd <= 1.01 or odd > 100:
                                    continue

                                oc_name = str(oc.get("name") or "").strip()
                                outcome = oc_name
                                if market_id == "match_winner":
                                    if re.search(r"beraber|draw|^x$", oc_name, re.I):
                                        outcome = "X"
                                    elif normalize_team_name(oc_name) == normalize_team_name(home) or oc_name == "1":
                                        outcome = "1"
                                    elif normalize_team_name(oc_name) == normalize_team_name(away) or oc_name == "2":
                                        outcome = "2"

                                line = None
                                if market_id != "match_winner":
                                    lm = re.search(r"([+-]?\d+(?:\.\d+)?)", oc_name)
                                    if lm:
                                        try:
                                            line = float(lm.group(1))
                                        except Exception:
                                            line = None

                                dedup = (match_id, market_id, outcome, line)
                                if dedup in seen_keys:
                                    continue
                                seen_keys.add(dedup)

                                resolved_id, resolved_name = self.mapper.resolve(market_id, market_name, sport)
                                records.append(
                                    {
                                        "id": f"stake-{fx_id}-{market_id}-{outcome}"[:72],
                                        "matchId": match_id,
                                        "sport": sport,
                                        "league": league,
                                        "match": match_name,
                                        "home": home,
                                        "away": away,
                                        "fixtureNorm": fixture_norm,
                                        "kickoff": kickoff,
                                        "isLive": is_live,
                                        "minute": "Canlı" if is_live else "",
                                        "score": "",
                                        "marketId": resolved_id,
                                        "marketName": resolved_name,
                                        "line": line,
                                        "outcome": outcome,
                                        "selection": outcome,
                                        "bookmaker": "stake",
                                        "source": "stake",
                                        "opening": round(odd, 2),
                                        "current": round(odd, 2),
                                        "dropPct": 0.0,
                                        "fairProb": None,
                                        "referenceProb": None,
                                        "referenceOdd": None,
                                        "evPct": None,
                                        "lineGap": None,
                                        "signalType": "",
                                        "info": "",
                                        "matchedBy": "stake_ssr_feed",
                                    }
                                )

        return records
