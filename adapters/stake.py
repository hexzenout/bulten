"""
Stake Live & Upcoming SSR Hydration Adapter (adapters/stake.py).
Extracts embedded SvelteKit GraphQL fixtureList payloads from Stake mirror HTML.
"""

from __future__ import annotations

import json
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from adapters.base import (
    BaseOddsAdapter,
    CatalogMarketMapper,
    http_get_text,
    normalize_team_name,
)

STAKE_BASES: List[str] = [
    "https://stake3117.com",
    "https://stake3118.com",
    "https://stake3119.com",
    "https://stake3120.com",
    "https://stake3121.com",
]

STAKE_PATHS: List[Tuple[str, bool, str]] = [
    ("football", True, "/tr/sports/live/soccer"),
    ("football", False, "/tr/sports/soccer"),
    ("football", False, "/tr/sports/soccer/live-upcoming"),
    ("football", False, "/tr/sports/soccer/turkiye/super-lig"),
    ("football", False, "/tr/sports/soccer/england/premier-league"),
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


def _fetch_html(url: str, timeout: float = 8.0) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": DEFAULT_UA, "Accept": "text/html,*/*"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read().decode("utf-8", "ignore")
    except Exception:
        return ""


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


class StakeAdapter(BaseOddsAdapter):
    source_id = "stake"
    source_name = "Stake"
    source_type = "bookmaker"

    def __init__(self, mapper: Optional[CatalogMarketMapper] = None) -> None:
        super().__init__(mapper=mapper)

    def _resolve_active_base(self) -> str:
        for base in STAKE_BASES:
            probe = http_get_text(f"{base}/tr/sports/live/soccer", timeout=5.5) or ""
            if "fixtureList" in probe:
                return base
        return STAKE_BASES[0]

    def fetch_records(self) -> List[Dict[str, Any]]:
        base = self._resolve_active_base()
        pages = [(sp, live, f"{base}{path}") for sp, live, path in STAKE_PATHS]
        with ThreadPoolExecutor(max_workers=6) as pool:
            htmls = list(pool.map(lambda p: http_get_text(p[2], timeout=8.0) or "", pages))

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

                for grp in fx.get("groups") or []:
                    for tmpl in grp.get("templates") or []:
                        for mk in tmpl.get("markets") or []:
                            mk_name = str(mk.get("name") or tmpl.get("name") or "").lower()
                            market_id = "match_winner"
                            market_name = "Maç Sonucu" if sport == "football" else "Maç Kazananı"
                            if any(k in mk_name for k in ("toplam", "total", "alt", "üst", "over", "under")):
                                market_id = "total_points_over_under" if sport == "basketball" else "total_goals_over_under"
                                market_name = "Toplam Sayı Alt/Üst" if sport == "basketball" else "Toplam Gol Alt/Üst"
                            elif any(k in mk_name for k in ("handikap", "handicap", "spread")):
                                market_id = "point_handicap" if sport == "basketball" else "asian_handicap"
                                market_name = "Sayı Handikabı" if sport == "basketball" else "Asya Handikabı"
                            elif any(k in mk_name for k in ("karşılıklı", "both teams")):
                                market_id = "both_teams_to_score"
                                market_name = "Karşılıklı Gol"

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
