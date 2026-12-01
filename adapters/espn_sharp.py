"""
International Sharp Reference Adapter (adapters/espn_sharp.py).
Fetches NBA, NCAA & Top 13 European/Global Football odds and maps onto BULTEN catalog IDs.
"""
from __future__ import annotations


import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from adapters.base import (
    BaseOddsAdapter,
    CatalogMarketMapper,
    build_fixture_norm,
    http_get_json,
    is_timestamp_expired,
    normalize_team_name,
)

SHARP_FEEDS = [
    ("basketball", "NBA", "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"),
    ("basketball", "NCAA Basketbol", "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard"),
    ("football", "Premier League", "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard"),
    ("football", "Championship", "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.2/scoreboard"),
    ("football", "La Liga", "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard"),
    ("football", "Serie A", "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard"),
    ("football", "Bundesliga", "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard"),
    ("football", "Ligue 1", "https://site.api.espn.com/apis/site/v2/sports/soccer/fra.1/scoreboard"),
    ("football", "Süper Lig", "https://site.api.espn.com/apis/site/v2/sports/soccer/tur.1/scoreboard"),
    ("football", "Eredivisie", "https://site.api.espn.com/apis/site/v2/sports/soccer/ned.1/scoreboard"),
    ("football", "Primeira Liga", "https://site.api.espn.com/apis/site/v2/sports/soccer/por.1/scoreboard"),
    ("football", "Şampiyonlar Ligi", "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard"),
    ("football", "Avrupa Ligi", "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa/scoreboard"),
]


def _american_to_decimal(val: Any) -> Optional[float]:
    try:
        n = float(val)
    except Exception:
        return None
    if n == 0:
        return None
    if n > 0:
        return round(1.0 + n / 100.0, 2)
    return round(1.0 + 100.0 / abs(n), 2)


class EspnReferenceAdapter(BaseOddsAdapter):
    source_id = "pinnacle"
    source_name = "Pinnacle / Sharp Ref"
    source_type = "reference"

    def __init__(self, mapper: Optional[CatalogMarketMapper] = None) -> None:
        super().__init__(mapper=mapper)

    def fetch_records(self) -> List[Dict[str, Any]]:
        with ThreadPoolExecutor(max_workers=8) as pool:
            responses = list(pool.map(lambda f: http_get_json(f[2], timeout=6.5), SHARP_FEEDS))

        rows: List[Dict[str, Any]] = []
        updated_hm = datetime.now().strftime("%H:%M")

        for idx, data in enumerate(responses):
            sport, league, _ = SHARP_FEEDS[idx]
            for ev in (data or {}).get("events") or []:
                comp = ((ev.get("competitions") or [None])[0]) or {}
                if (comp.get("status") or {}).get("type", {}).get("state") == "post":
                    continue
                kickoff = ev.get("date")
                if is_timestamp_expired(kickoff, grace_seconds=7200):
                    continue
                cs = comp.get("competitors") or []
                if len(cs) < 2:
                    continue
                home_c = next((c for c in cs if c.get("homeAway") == "home"), cs[0])
                away_c = next((c for c in cs if c.get("homeAway") == "away"), cs[1])
                home = str((home_c.get("team") or {}).get("displayName") or "").strip()
                away = str((away_c.get("team") or {}).get("displayName") or "").strip()
                odds_obj = ((comp.get("odds") or [None])[0]) or None
                if not home or not away or not odds_obj:
                    continue

                match_id = f"espn-{ev.get('id') or normalize_team_name(home)}"
                base = {
                    "matchId": match_id,
                    "fixtureNorm": build_fixture_norm(home, away),
                    "sport": sport,
                    "league": league,
                    "kickoff": kickoff,
                    "startsAt": kickoff,
                    "match": f"{home} - {away}",
                    "home": home,
                    "away": away,
                    "homeTeam": home,
                    "awayTeam": away,
                    "updatedAt": updated_hm,
                }

                h_ml = _american_to_decimal((odds_obj.get("homeTeamOdds") or {}).get("moneyLine"))
                a_ml = _american_to_decimal((odds_obj.get("awayTeamOdds") or {}).get("moneyLine"))
                d_ml = _american_to_decimal((odds_obj.get("drawOdds") or {}).get("moneyLine"))

                if h_ml and a_ml:
                    ph, pa = 1.0 / h_ml, 1.0 / a_ml
                    pd = (1.0 / d_ml) if (d_ml and sport == "football") else 0.0
                    tot_p = ph + pa + pd
                    m_id, m_lbl = self.mapper.resolve(
                        "basket.match_winner" if sport == "basketball" else "football.result.full_time_1x2",
                        fallback_label="Maç Sonucu",
                        sport=sport,
                    )
                    for outcome, odd_val, prob in [("1", h_ml, ph / tot_p), ("X", d_ml, pd / tot_p if d_ml else 0), ("2", a_ml, pa / tot_p)]:
                        if not odd_val or (outcome == "X" and sport != "football"):
                            continue
                        if 1.14 <= odd_val <= 9.0:
                            rows.append({
                                **base,
                                "market": m_id,
                                "marketId": m_id,
                                "matchedMarketId": m_id,
                                "marketLabel": m_lbl,
                                "line": None,
                                "outcome": outcome,
                                "selection": outcome,
                                "bookmaker": "pinnacle",
                                "source": "pinnacle",
                                "opening": odd_val,
                                "current": odd_val,
                                "odds": odd_val,
                                "fairProb": round(prob, 4),
                                "referenceProb": round(prob, 4),
                                "history": [odd_val],
                                "confidence": 0.96,
                                "matched": True,
                                "matchedBy": "sharp_reference",
                                "dataMode": "live",
                                "info": "Keskin uluslararası referans oranı.",
                            })

                ou = odds_obj.get("overUnder")
                if ou is not None:
                    try:
                        ou_val = float(ou)
                        o_odd = _american_to_decimal(odds_obj.get("overOdds"))
                        u_odd = _american_to_decimal(odds_obj.get("underOdds"))
                        if not o_odd or not u_odd:
                            continue
                        s_ou = (1.0 / o_odd) + (1.0 / u_odd)
                        raw_mid = (
                            "basket.total_points_ou"
                            if sport == "basketball"
                            else f"football.goals.total_{str(ou_val).replace('.', '_')}_ou"
                        )
                        m_id, m_lbl = self.mapper.resolve(raw_mid, fallback_label=f"{ou_val} Alt / Üst", sport=sport)
                        for outcome, odd_val, prob in [("Üst", o_odd, (1.0 / o_odd) / s_ou), ("Alt", u_odd, (1.0 / u_odd) / s_ou)]:
                            rows.append({
                                **base,
                                "market": m_id,
                                "marketId": m_id,
                                "matchedMarketId": m_id,
                                "marketLabel": m_lbl,
                                "line": ou_val,
                                "outcome": outcome,
                                "selection": outcome,
                                "bookmaker": "pinnacle",
                                "source": "pinnacle",
                                "opening": odd_val,
                                "current": odd_val,
                                "odds": odd_val,
                                "fairProb": round(prob, 4),
                                "referenceProb": round(prob, 4),
                                "history": [odd_val],
                                "confidence": 0.95,
                                "matched": True,
                                "matchedBy": "sharp_reference",
                                "dataMode": "live",
                            })
                    except Exception:
                        pass
        return rows
