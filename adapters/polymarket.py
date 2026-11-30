"""
Polymarket Short-Term Active Contract Adapter (adapters/polymarket.py).
Automatically hides/filters out any closed, resolved, archived, or expired contracts.
"""
from __future__ import annotations


import json
import re
import time
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from adapters.base import BaseOddsAdapter, CatalogMarketMapper, http_get_json, is_timestamp_expired


def _parse_json_list(val: Any) -> List[Any]:
    if isinstance(val, list):
        return val
    if isinstance(val, str):
        try:
            res = json.loads(val)
            return res if isinstance(res, list) else []
        except Exception:
            return []
    return []


class PolymarketAdapter(BaseOddsAdapter):
    source_id = "polymarket"
    source_name = "Polymarket"
    source_type = "prediction_market"

    def __init__(self, mapper: Optional[CatalogMarketMapper] = None) -> None:
        super().__init__(mapper=mapper)

    def fetch_records(self) -> List[Dict[str, Any]]:
        now_dt = datetime.now(timezone.utc)
        now_iso = now_dt.isoformat()
        max_48h_iso = (now_dt + timedelta(hours=48)).isoformat()
        url = (
            "https://gamma-api.polymarket.com/markets"
            f"?active=true&closed=false&archived=false&limit=90&order=volume24hr&ascending=false"
            f"&end_date_min={urllib.parse.quote(now_iso)}&end_date_max={urllib.parse.quote(max_48h_iso)}"
        )
        raw_list = http_get_json(url, timeout=8.5)
        if not isinstance(raw_list, list):
            return []

        records: List[Dict[str, Any]] = []
        now_ts = time.time()

        for raw in raw_list:
            if not isinstance(raw, dict):
                continue
            # Strictly hide closed, archived, resolved, or non-order-accepting contracts
            if (
                raw.get("closed") is True
                or raw.get("archived") is True
                or raw.get("acceptingOrders") is False
                or str(raw.get("umaResolutionStatus") or "").lower() == "resolved"
            ):
                continue

            ev0 = ((raw.get("events") or [None])[0]) or {}
            if ev0.get("closed") is True or ev0.get("archived") is True:
                continue

            end_date = raw.get("endDate") or raw.get("endDateIso") or ev0.get("endDate")
            if not end_date or is_timestamp_expired(end_date, grace_seconds=-120):
                continue

            game_start = raw.get("gameStartTime") or raw.get("eventStartTime") or ev0.get("startTime")
            if game_start and is_timestamp_expired(game_start, grace_seconds=int(2.75 * 3600)):
                continue

            q = str(raw.get("question") or raw.get("title") or "").strip()
            full_low = f"{q} {ev0.get('title') or ''} {raw.get('slug') or ''}".lower()
            if re.search(
                r"\b(election|seat|parliament|president|senate|trump|biden|2027|2028|championship\?|nba finals|super bowl|counter-strike|cs2|valorant|dota|nfl|mlb|nhl|tennis)\b",
                full_low,
            ):
                continue

            is_crypto = bool(re.search(r"\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|doge|bnb)\b", full_low))
            is_nba = bool(re.search(r"\b(nba|euroleague|lakers|celtics|warriors|bucks|nuggets|knicks|suns|mavericks|clippers|heat|76ers|thunder|timberwolves|cavaliers|magic|pacers|rockets|spurs|grizzlies|kings|hawks|bulls|raptors|nets|hornets|pistons|wizards|blazers|jazz|pelicans)\b", full_low))
            is_fb = bool(re.search(r"\b(premier league|championship|eredivisie|primeira liga|liga portugal|champions league|europa league|la liga|serie a|bundesliga|ligue 1|super lig|fc |afc |real madrid|barcelona|arsenal|liverpool|manchester|chelsea|tottenham|newcastle|bayern|inter|milan|juventus|psg|galatasaray|fenerbahce|win on 202|end in a draw)\b", full_low))
            if not (is_crypto or is_nba or is_fb):
                continue

            outcomes = _parse_json_list(raw.get("outcomes"))
            prices = [float(x) for x in _parse_json_list(raw.get("outcomePrices")) if str(x).strip()]
            tokens = [str(x) for x in _parse_json_list(raw.get("clobTokenIds"))]
            if len(prices) < 2 or prices[0] <= 0.12 or prices[0] >= 0.88:
                continue

            p0, p1 = prices[0], prices[1]
            pick_idx = 0 if p0 >= p1 else 1
            pick_price = p0 if pick_idx == 0 else p1
            implied_odd = round(1.0 / pick_price, 2)
            if implied_odd < 1.14 or implied_odd > 5.0:
                continue

            s_iso = str(end_date).replace("Z", "+00:00")
            end_ts = datetime.fromisoformat(s_iso).timestamp()
            hours_left = round((end_ts - now_ts) / 3600.0, 2)
            if hours_left <= 0.04 or hours_left > 48:
                continue

            cid = str(raw.get("id") or raw.get("slug") or "")
            pick_lbl = str(outcomes[pick_idx] if pick_idx < len(outcomes) else ("EVET" if pick_idx == 0 else "HAYIR"))
            event_slug = ev0.get("slug") or ""
            slug = raw.get("slug") or ""
            poly_url = f"https://polymarket.com/event/{event_slug}" if event_slug else f"https://polymarket.com/market/{slug}"

            records.append({
                "id": cid,
                "matchId": f"poly-{cid}",
                "slug": slug,
                "url": poly_url,
                "sport": "prediction",
                "type": "prediction_market",
                "sourceType": "prediction_market",
                "category": "crypto" if is_crypto else "sports",
                "eventType": "Kripto" if is_crypto else ("NBA" if is_nba else "Futbol"),
                "league": "Kripto" if is_crypto else ("NBA" if is_nba else "Futbol"),
                "question": q,
                "match": q,
                "market": "prediction_yes_no",
                "marketLabel": "Tahmin Kontratı",
                "outcome": f"{pick_lbl} ({round(pick_price * 100)}¢)",
                "pickIdx": pick_idx,
                "yesLabel": str(outcomes[0] if len(outcomes) > 0 else "EVET"),
                "noLabel": str(outcomes[1] if len(outcomes) > 1 else "HAYIR"),
                "yesPrice": round(p0, 3),
                "noPrice": round(p1, 3),
                "yesTokenId": tokens[0] if len(tokens) > 0 else "",
                "noTokenId": tokens[1] if len(tokens) > 1 else "",
                "tickSize": str(raw.get("orderPriceMinTickSize") or "0.01"),
                "negRisk": bool(raw.get("negRisk")),
                "bookmaker": "polymarket",
                "source": "polymarket",
                "opening": implied_odd,
                "current": implied_odd,
                "liquidity": round(float(raw.get("liquidityNum") or raw.get("liquidity") or 0)),
                "volume24h": round(float(raw.get("volume24hr") or 0)),
                "expiresAt": end_date,
                "gameStartTime": game_start,
                "hoursLeft": hours_left,
                "dataMode": "live",
            })
        return records
