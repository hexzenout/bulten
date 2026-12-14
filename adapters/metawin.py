"""
MetaWin Live & Upcoming Sportsbook Adapter (adapters/metawin.py).
Fetches real-time soccer, basketball, tennis, and volleyball odds from Gamdom's
OneBitTech sportsbook API (api.metawin.onebittech.com).
"""
from __future__ import annotations


import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from adapters.base import (
    DEFAULT_UA,
    BaseOddsAdapter,
    CatalogMarketMapper,
    http_get_text,
    normalize_team_name,
)

METAWIN_API_BASE = "https://api.metawin.onebittech.com/api"

METAWIN_HEADERS: Dict[str, str] = {
    "User-Agent": DEFAULT_UA,
    "Origin": "https://sb.metawin.onebittech.com",
    "Referer": "https://sb.metawin.onebittech.com/",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en",
}

# (sport_key, sport_id, provider_id, mode)
METAWIN_FEEDS: List[Tuple[str, int, int, str]] = [
    ("football", 124, 20, "V"),
    ("football", 124, 20, "T"),
    ("basketball", 8, 20, "V"),
    ("basketball", 8, 20, "T"),
    ("tennis", 200, 20, "V"),
    ("tennis", 200, 20, "T"),
    ("volleyball", 190, 20, "V"),
    ("volleyball", 190, 20, "T"),
]


def _fetch_metawin_json(path: str, timeout: float = 10.0) -> Any:
    url = f"{METAWIN_API_BASE}{path}"
    try:
        cmd = [
            "curl",
            "-s",
            "--max-time",
            str(int(timeout)),
            "-H",
            f"User-Agent: {METAWIN_HEADERS['User-Agent']}",
            "-H",
            f"Origin: {METAWIN_HEADERS['Origin']}",
            "-H",
            f"Referer: {METAWIN_HEADERS['Referer']}",
            "-H",
            f"Accept: {METAWIN_HEADERS['Accept']}",
            "-H",
            f"Accept-Language: {METAWIN_HEADERS['Accept-Language']}",
            url,
        ]
        raw = subprocess.check_output(cmd, timeout=timeout + 2).decode("utf-8", "ignore")
        if raw.strip().startswith(("[", "{")):
            return json.loads(raw)
    except Exception:
        pass

    txt = http_get_text(url, headers=METAWIN_HEADERS, timeout=timeout)
    if txt and txt.strip().startswith(("[", "{")):
        try:
            return json.loads(txt)
        except Exception:
            return None
    return None


def _parse_metawin_kickoff(raw_dt: Any) -> str:
    s = str(raw_dt or "").strip()
    if not s:
        return datetime.now(timezone.utc).isoformat()
    try:
        # Gamdom OneBitTech server timestamps are in UTC-03:00 (husoHorarioServidor: "-03:00")
        srv_tz = timezone(timedelta(hours=-3))
        dt = datetime.strptime(s[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=srv_tz)
        return dt.astimezone(timezone.utc).isoformat()
    except Exception:
        return datetime.now(timezone.utc).isoformat()


def _extract_line(spec: Any, oferta_name: str) -> Optional[float]:
    for text in (str(spec or ""), str(oferta_name or "")):
        m = re.search(r"([+-]?\d+(?:\.\d+)?)", text)
        if m:
            try:
                return float(m.group(1))
            except Exception:
                continue
    return None


def _resolve_stat_market_hint(mk: str, sport: str):
    if sport != "football":
        return None
    if any(k in mk for k in ("corner", "korner")):
        if any(p in mk for p in ("1st half", "first half", "ilk yarı", "1. yarı")):
            return "football.corners.ilk_yari_korner_alt_ust", "İlk Yarı Korner Alt / Üst"
        if any(h in mk for h in ("home", "ev sahibi", "team 1")):
            return "football.corners.ev_sahibi_korner_alt_ust", "Ev Sahibi Korner Alt / Üst"
        if any(a in mk for a in ("away", "deplasman", "team 2")):
            return "football.corners.deplasman_korner_alt_ust", "Deplasman Korner Alt / Üst"
        return "football.corners.toplam_korner_alt_ust", "Toplam Korner Alt / Üst"
    if any(k in mk for k in ("card", "kart", "booking")):
        if any(r in mk for r in ("red card", "kırmızı kart")):
            return "football.cards.kirmizi_kart_olur_olmaz", "Kırmızı Kart Olur / Olmaz"
        if any(h in mk for h in ("home", "ev sahibi", "team 1")):
            return "football.cards.ev_sahibi_kart_alt_ust", "Ev Sahibi Kart Alt / Üst"
        if any(a in mk for a in ("away", "deplasman", "team 2")):
            return "football.cards.deplasman_kart_alt_ust", "Deplasman Kart Alt / Üst"
        return "football.cards.toplam_kart_alt_ust", "Toplam Kart Alt / Üst"
    if any(k in mk for k in ("shot on target", "shots on target", "kaleyi bulan şut", "isabetli şut")):
        return "football.stats.toplam_isabetli_sut_alt_ust", "Toplam İsabetli Şut Alt / Üst"
    if any(k in mk for k in ("total shots", "shots", "şut")):
        return "football.stats.toplam_sut_alt_ust", "Toplam Şut Alt / Üst"
    if any(k in mk for k in ("foul", "faul")):
        return "football.stats.toplam_faul_alt_ust", "Toplam Faul Alt / Üst"
    if any(k in mk for k in ("offside", "ofsayt")):
        return "football.stats.toplam_ofsayt_alt_ust", "Toplam Ofsayt Alt / Üst"
    if any(k in mk for k in ("throw", "taç")):
        return "football.stats.toplam_tac_alt_ust", "Toplam Taç Alt / Üst"
    return None


def _map_metawin_market(mod_name: str, sport: str) -> Tuple[str, str]:
    mk = mod_name.lower()
    stat_hit = _resolve_stat_market_hint(mk, sport)
    if stat_hit:
        return stat_hit
    if any(k in mk for k in ("1x2", "winner", "moneyline", "match result")):
        if sport == "football" and "1x2" in mk:
            return "match_winner", "Maç Sonucu"
        return "match_winner", "Maç Sonucu" if sport == "football" else "Maç Kazananı"
    if any(k in mk for k in ("double chance", "çifte şans")):
        return "double_chance", "Çifte Şans"
    if any(k in mk for k in ("both teams", "btts", "gg")):
        return "both_teams_to_score", "Karşılıklı Gol"
    if any(k in mk for k in ("handicap", "spread")):
        if sport == "basketball":
            return "point_handicap", "Sayı Handikabı"
        return "asian_handicap", "Asya Handikabı"
    if any(k in mk for k in ("total", "over/under", "alt/üst")):
        if any(p in mk for p in ("1st half", "first half", "2nd half", "second half", "1st quarter", "quarter", "period", "home", "away", "team 1", "team 2")):
            return f"{sport}.other.{re.sub(r'[^a-z0-9]+', '_', mk).strip('_')[:40]}", mod_name or "Diğer Toplam"
        if sport == "basketball":
            return "total_points_over_under", "Toplam Sayı Alt/Üst"
        if sport == "tennis":
            return "total_sets_over_under", "Toplam Set Alt/Üst"
        return "total_goals_over_under", "Toplam Gol Alt/Üst"
    return "match_winner", mod_name or "Maç Sonucu"


class MetaWinAdapter(BaseOddsAdapter):
    source_id = "metawin"
    source_name = "MetaWin"
    source_type = "bookmaker"

    def __init__(self, mapper: Optional[CatalogMarketMapper] = None) -> None:
        super().__init__(mapper=mapper)

    def fetch_records(self) -> List[Dict[str, Any]]:
        def _load(feed: Tuple[str, int, int, str]) -> Tuple[str, bool, List[Dict[str, Any]]]:
            sport, did, pid, mode = feed
            data = _fetch_metawin_json(
                f"/partidos?IdDeporte={did}&IdProveedor={pid}&Modo={mode}",
                timeout=10.0,
            )
            return sport, (mode == "V"), data if isinstance(data, list) else []

        with ThreadPoolExecutor(max_workers=4) as pool:
            batches = list(pool.map(_load, METAWIN_FEEDS))

        records: List[Dict[str, Any]] = []
        seen_keys = set()

        for sport, feed_live, matches in batches:
            sport_label = {
                "basketball": "Basketbol",
                "tennis": "Tenis",
                "volleyball": "Voleybol",
            }.get(sport, "Futbol")

            for fx in matches:
                if not isinstance(fx, dict) or fx.get("EsOutright") == "S":
                    continue
                comps = fx.get("Competidores") or []
                if len(comps) >= 2:
                    home = str(comps[0].get("Nombre") or "").strip()
                    away = str(comps[1].get("Nombre") or "").strip()
                else:
                    desc = str(fx.get("Descripcion") or "")
                    parts = re.split(r"\s+vs\.?\s+", desc, maxsplit=1, flags=re.I)
                    if len(parts) != 2:
                        continue
                    home, away = parts[0].strip(), parts[1].strip()

                if not home or not away:
                    continue

                match_name = f"{home} - {away}"
                fixture_norm = f"{normalize_team_name(home)}|{normalize_team_name(away)}"
                league = str(fx.get("InstanciaTorneo") or fx.get("Categoria") or sport_label)
                kickoff = _parse_metawin_kickoff(fx.get("FechaPlanInicioPartido"))
                sb = fx.get("Scoreboard") or {}
                is_live = (
                    feed_live
                    or fx.get("Estado") == "J"
                    or str(sb.get("MatchStatus") or "").lower() == "live"
                )
                score = ""
                if is_live and sb.get("HomeScore") is not None and sb.get("AwayScore") is not None:
                    score = f"{sb.get('HomeScore')}-{sb.get('AwayScore')}"
                minute = str(fx.get("EventTime") or ("Canlı" if is_live else "")).strip()
                if is_live and minute and minute.isdigit():
                    minute = f"{minute}'"

                fx_id = str(fx.get("IdPartido") or normalize_team_name(match_name).replace(" ", "-"))
                match_id = f"metawin-{fx_id}"

                for mod in fx.get("Modalidades") or []:
                    mod_name = str(mod.get("Modalidad") or "").strip()
                    market_id, market_name = _map_metawin_market(mod_name, sport)
                    ofertas = mod.get("Ofertas") or []
                    if not ofertas:
                        continue

                    for oc in ofertas:
                        if oc.get("Estado") not in (None, "A"):
                            continue
                        try:
                            odd = float(oc.get("CotizacionTicket") or oc.get("CotizacionWeb") or 0)
                        except Exception:
                            continue
                        if odd <= 1.01 or odd > 100:
                            continue

                        oc_name = str(oc.get("OfertaEvento") or "").strip()
                        outcome = oc_name
                        if market_id == "match_winner":
                            if re.search(r"^draw$|^x$|beraber", oc_name, re.I):
                                outcome = "X"
                            elif normalize_team_name(oc_name) == normalize_team_name(home) or oc.get("Localia") == 1 and "draw" not in oc_name.lower():
                                if normalize_team_name(oc_name) == normalize_team_name(home):
                                    outcome = "1"
                                elif normalize_team_name(oc_name) == normalize_team_name(away):
                                    outcome = "2"
                            elif normalize_team_name(oc_name) == normalize_team_name(away):
                                outcome = "2"
                        elif market_id in ("total_goals_over_under", "total_points_over_under", "total_sets_over_under"):
                            if oc_name.lower().startswith("over"):
                                outcome = "Üst"
                            elif oc_name.lower().startswith("under"):
                                outcome = "Alt"

                        line = None
                        if market_id != "match_winner":
                            line = _extract_line(oc.get("Especificador"), oc_name)

                        dedup = (match_id, market_id, outcome, line)
                        if dedup in seen_keys:
                            continue
                        seen_keys.add(dedup)

                        resolved_id, resolved_name = self.mapper.resolve(market_id, market_name, sport)
                        records.append(
                            {
                                "id": f"metawin-{fx_id}-{resolved_id}-{outcome}-{line or ''}"[:72],
                                "matchId": match_id,
                                "sport": sport,
                                "league": league,
                                "match": match_name,
                                "home": home,
                                "away": away,
                                "fixtureNorm": fixture_norm,
                                "kickoff": kickoff,
                                "isLive": is_live,
                                "minute": minute or ("Canlı" if is_live else ""),
                                "score": score,
                                "marketId": resolved_id,
                                "marketName": resolved_name,
                                "line": line,
                                "outcome": outcome,
                                "selection": outcome,
                                "bookmaker": "metawin",
                                "source": "metawin",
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
                                "matchedBy": "metawin_onebittech_api",
                            }
                        )

        return records
