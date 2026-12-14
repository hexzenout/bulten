"""
İddaa Live Football & Basketball Adapter (adapters/iddaa.py).
Maps local Turkish bulletin odds onto BULTEN's exact catalog market IDs.
"""
from __future__ import annotations


import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from adapters.base import (
    BaseOddsAdapter,
    CatalogMarketMapper,
    build_fixture_norm,
    http_get_json,
    normalize_team_name,
)


class IddaaAdapter(BaseOddsAdapter):
    source_id = "iddaa"
    source_name = "İddaa"
    source_type = "bookmaker"

    def __init__(self, mapper: Optional[CatalogMarketMapper] = None) -> None:
        super().__init__(mapper=mapper)

    def _emit(
        self,
        out: List[Dict[str, Any]],
        base_meta: Dict[str, Any],
        market_id: str,
        fallback_label: str,
        line: Optional[Any],
        outcome: str,
        odd_val: Any,
        open_val: Any = None,
    ) -> None:
        try:
            odd = round(float(odd_val), 2)
        except Exception:
            return
        if odd < 1.15 or odd > 8.5:
            return
        try:
            open_odd = round(float(open_val), 2) if open_val is not None and float(open_val) > 1.05 else odd
        except Exception:
            open_odd = odd
        drop_pct = round(((open_odd - odd) / open_odd) * 100.0, 1) if open_odd > odd else 0.0
        resolved_id, resolved_label = self.mapper.resolve(
            market_id, fallback_label=fallback_label, sport=base_meta["sport"]
        )
        out.append({
            **base_meta,
            "market": resolved_id,
            "marketId": resolved_id,
            "matchedMarketId": resolved_id,
            "marketLabel": resolved_label,
            "sourceMarketName": fallback_label,
            "line": line,
            "outcome": outcome,
            "selection": outcome,
            "bookmaker": "iddaa",
            "source": "iddaa",
            "opening": open_odd,
            "current": odd,
            "odds": odd,
            "dropPct": drop_pct,
            "history": [open_odd, odd] if open_odd != odd else [odd],
            "confidence": 0.94,
            "matched": True,
            "matchedBy": "iddaa_catalog_mapper",
            "dataMode": "live",
        })

    def fetch_records(self) -> List[Dict[str, Any]]:
        urls = [
            "https://sportsbookv2.iddaa.com/sportsbook/competitions",
            "https://sportsbookv2.iddaa.com/sportsbook/events?st=1&type=0&version=0",
            "https://sportsbookv2.iddaa.com/sportsbook/events?st=2&type=0&version=0",
            "https://sportsbookv2.iddaa.com/sportsbook/events?st=5&type=0&version=0",
            "https://sportsbookv2.iddaa.com/sportsbook/events?st=23&type=0&version=0",
        ]
        with ThreadPoolExecutor(max_workers=5) as pool:
            comp_data, fb_data, bk_data, tn_data, vb_data = list(pool.map(lambda u: http_get_json(u, timeout=8.5), urls))

        comp_map: Dict[Any, str] = {}
        for c in (comp_data or {}).get("data") or []:
            if isinstance(c, dict) and c.get("i") is not None:
                comp_map[c["i"]] = str(c.get("n") or "")

        rows: List[Dict[str, Any]] = []
        now_sec = int(time.time())
        max_sec = now_sec + 42 * 3600
        updated_hm = datetime.now().strftime("%H:%M")

        def process_events(events: Any, sport: str) -> None:
            for ev in events or []:
                if not isinstance(ev, dict):
                    continue
                ts = int(ev.get("d") or 0)
                if not ts or ts < now_sec - 1800 or ts > max_sec:
                    continue
                home = str(ev.get("hn") or "").strip()
                away = str(ev.get("an") or "").strip()
                if not home or not away:
                    continue
                league = comp_map.get(ev.get("ci")) or {"football": "Futbol", "basketball": "Basketbol", "tennis": "Tenis", "volleyball": "Voleybol"}.get(sport, "Spor")
                if re.search(r"amatör|u19|u20|u21|rezerv", league, re.I):
                    continue
                kickoff_iso = datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()
                slug = re.sub(r"[^a-z0-9]+", "-", f"{normalize_team_name(home)}-{normalize_team_name(away)}").strip("-")
                base_meta = {
                    "matchId": f"iddaa-{ev.get('i') or slug[:40]}",
                    "fixtureNorm": build_fixture_norm(home, away),
                    "sport": sport,
                    "league": league,
                    "kickoff": kickoff_iso,
                    "startsAt": kickoff_iso,
                    "hoursLeft": round((ts - now_sec) / 3600.0, 1),
                    "match": f"{home} - {away}",
                    "home": home,
                    "away": away,
                    "homeTeam": home,
                    "awayTeam": away,
                    "updatedAt": updated_hm,
                }

                eid_str = str(ev.get("i") or "")
                if sport == "football" and eid_str in iddaa_deep_map:
                    st_map = {
                        48: ("football.corners.toplam_korner_alt_ust", "Toplam Korner Alt / Üst"),
                        49: ("football.corners.ilk_yari_korner_alt_ust", "İlk Yarı Korner Alt / Üst"),
                        822: ("football.corners.ev_sahibi_korner_alt_ust", "Ev Sahibi Korner Alt / Üst"),
                        823: ("football.corners.deplasman_korner_alt_ust", "Deplasman Korner Alt / Üst"),
                    }
                    for dm in iddaa_deep_map[eid_str]:
                        if not isinstance(dm, dict) or dm.get("t") != 2:
                            continue
                        st_code = dm.get("st")
                        outs = dm.get("o") or []
                        if st_code in st_map and len(outs) >= 2:
                            try:
                                lv = float(dm.get("sov"))
                            except Exception:
                                continue
                            mid, lbl = st_map[st_code]
                            for o in outs:
                                sel = str(o.get("n") or "").strip()
                                if sel in ("Alt", "Üst"):
                                    self._emit(rows, base_meta, mid, lbl, lv, sel, o.get("odd"), o.get("w"))
                        elif st_code == 861 and len(outs) >= 2:
                            for o in outs:
                                sel = str(o.get("n") or "").strip()
                                if sel in ("Evet", "Hayır"):
                                    lbl_out = "Olur" if sel == "Evet" else "Olmaz"
                                    self._emit(rows, base_meta, "football.cards.kirmizi_kart_olur_olmaz", "Kırmızı Kart Olur / Olmaz", None, lbl_out, o.get("odd"), o.get("w"))

                for m in ev.get("m") or []:
                    mt = m.get("t")
                    sov = str(m.get("sov") or "").strip()
                    outcomes = m.get("o") or []
                    if not outcomes:
                        continue
                    if sport == "football":
                        if mt == 1 and len(outcomes) >= 3:
                            for idx, lbl in enumerate(["1", "X", "2"]):
                                o = outcomes[idx]
                                self._emit(rows, base_meta, "football.result.full_time_1x2", "Maç Sonucu", None, lbl, o.get("odd"), o.get("w"))
                        elif mt == 2 and m.get("st") == 101 and sov in ("1.5", "2.5", "3.5") and len(outcomes) >= 2:
                            n0 = str(outcomes[0].get("n") or "").strip()
                            n1 = str(outcomes[1].get("n") or "").strip()
                            if n0 == "Alt" and n1 == "Üst":
                                line_num = float(sov)
                                mid = f"football.goals.total_{sov.replace('.', '_')}_ou"
                                self._emit(rows, base_meta, mid, f"{sov} Gol Alt / Üst", line_num, "Alt", outcomes[0].get("odd"), outcomes[0].get("w"))
                                self._emit(rows, base_meta, mid, f"{sov} Gol Alt / Üst", line_num, "Üst", outcomes[1].get("odd"), outcomes[1].get("w"))
                        elif mt == 6 and len(outcomes) >= 2:
                            self._emit(rows, base_meta, "football.team_goals.karsilikli_gol_var", "Karşılıklı Gol Var", None, "Var", outcomes[0].get("odd"), outcomes[0].get("w"))
                            self._emit(rows, base_meta, "football.team_goals.karsilikli_gol_yok", "Karşılıklı Gol Yok", None, "Yok", outcomes[1].get("odd"), outcomes[1].get("w"))
                    else:
                        win_id = "basket.match_winner" if sport == "basketball" else f"{sport}.match_winner"
                        n0 = str(outcomes[0].get("n") or "").strip() if len(outcomes) >= 2 else ""
                        n1 = str(outcomes[1].get("n") or "").strip() if len(outcomes) >= 2 else ""
                        if mt == 1 and not sov and len(outcomes) == 2 and n0 == "1" and n1 == "2":
                            self._emit(rows, base_meta, win_id, "Maç Kazananı" if sport != "basketball" else "Maç Sonucu", None, "1", outcomes[0].get("odd"), outcomes[0].get("w"))
                            self._emit(rows, base_meta, win_id, "Maç Kazananı" if sport != "basketball" else "Maç Sonucu", None, "2", outcomes[1].get("odd"), outcomes[1].get("w"))
                        elif sport == "basketball" and sov and len(outcomes) == 2 and n0 == "Alt" and n1 == "Üst":
                            try:
                                lv = float(sov)
                                if 130 <= lv <= 265:
                                    self._emit(rows, base_meta, "basket.total_points_ou", "Toplam Sayı Alt / Üst", lv, "Alt", outcomes[0].get("odd"), outcomes[0].get("w"))
                                    self._emit(rows, base_meta, "basket.total_points_ou", "Toplam Sayı Alt / Üst", lv, "Üst", outcomes[1].get("odd"), outcomes[1].get("w"))
                            except Exception:
                                pass
                if sport == "football" and str(ev.get("i") or "") in iddaa_deep_map:
                    _emit_iddaa_detail_markets(iddaa_deep_map[str(ev.get("i") or "")], base_meta)


        fb_events = ((fb_data or {}).get("data") or {}).get("events") or []
        detail_candidates = [
            str(e.get("i")) for e in fb_events
            if isinstance(e, dict) and e.get("i") and len(e.get("m") or []) >= 25
        ][:45]
        iddaa_deep_map: Dict[str, List[Dict[str, Any]]] = {}
        if detail_candidates:
            def _fetch_iddaa_detail(eid: str) -> List[Dict[str, Any]]:
                det = http_get_json(f"https://sportsbookv2.iddaa.com/sportsbook/event/{eid}", timeout=6.5) or {}
                return ((det.get("data") or {}).get("m") or [])
            with ThreadPoolExecutor(max_workers=8) as dpool:
                futs = {dpool.submit(_fetch_iddaa_detail, eid): eid for eid in detail_candidates}
                for fut, eid in futs.items():
                    try:
                        res = fut.result(timeout=7.5) or []
                        if res:
                            iddaa_deep_map[eid] = res
                    except Exception:
                        pass

        def _emit_iddaa_detail_markets(ev_markets: List[Dict[str, Any]], meta: Dict[str, Any]) -> None:
            if not isinstance(ev_markets, list):
                return
            seen_m = 0
            for dm in ev_markets:
                if not isinstance(dm, dict):
                    continue
                dmt = dm.get("mt")
                dsov = str(dm.get("sov") or "").strip()
                dname = str(dm.get("mn") or dm.get("n") or "").strip().lower()
                douts = dm.get("o") or dm.get("outcomes") or []
                if not isinstance(douts, list) or not douts:
                    continue
                if dmt in (11, 12, 13) and len(douts) >= 3:
                    self._emit(rows, meta, "football.double_chance", "Çifte Şans", None, "1-X", douts[0].get("odd"), douts[0].get("w"))
                    self._emit(rows, meta, "football.double_chance", "Çifte Şans", None, "1-2", douts[1].get("odd"), douts[1].get("w"))
                    self._emit(rows, meta, "football.double_chance", "Çifte Şans", None, "X-2", douts[2].get("odd"), douts[2].get("w"))
                    seen_m += 1
                elif dmt in (3, 4) and len(douts) >= 3:
                    self._emit(rows, meta, "football.ht.result_1x2", "İlk Yarı Sonucu", None, "1", douts[0].get("odd"), douts[0].get("w"))
                    self._emit(rows, meta, "football.ht.result_1x2", "İlk Yarı Sonucu", None, "X", douts[1].get("odd"), douts[1].get("w"))
                    self._emit(rows, meta, "football.ht.result_1x2", "İlk Yarı Sonucu", None, "2", douts[2].get("odd"), douts[2].get("w"))
                    seen_m += 1
                elif dsov in ("0.5", "1.5") and ("ilk yarı" in dname or "iy" in dname or "ht" in dname) and len(douts) >= 2:
                    lv = float(dsov)
                    mid = f"football.ht.total_{dsov.replace('.', '_')}_ou"
                    self._emit(rows, meta, mid, f"İlk Yarı {dsov} Gol Alt / Üst", lv, "Alt", douts[0].get("odd"), douts[0].get("w"))
                    self._emit(rows, meta, mid, f"İlk Yarı {dsov} Gol Alt / Üst", lv, "Üst", douts[1].get("odd"), douts[1].get("w"))
                    seen_m += 1
                elif ("ev sahibi" in dname or "home" in dname) and dsov in ("0.5", "1.5") and len(douts) >= 2:
                    lv = float(dsov)
                    mid = f"football.home.total_{dsov.replace('.', '_')}_ou"
                    self._emit(rows, meta, mid, f"Ev Sahibi {dsov} Gol Alt / Üst", lv, "Alt", douts[0].get("odd"), douts[0].get("w"))
                    self._emit(rows, meta, mid, f"Ev Sahibi {dsov} Gol Alt / Üst", lv, "Üst", douts[1].get("odd"), douts[1].get("w"))
                    seen_m += 1
                elif ("deplasman" in dname or "away" in dname or "konuk" in dname) and dsov in ("0.5", "1.5") and len(douts) >= 2:
                    lv = float(dsov)
                    mid = f"football.away.total_{dsov.replace('.', '_')}_ou"
                    self._emit(rows, meta, mid, f"Deplasman {dsov} Gol Alt / Üst", lv, "Alt", douts[0].get("odd"), douts[0].get("w"))
                    self._emit(rows, meta, mid, f"Deplasman {dsov} Gol Alt / Üst", lv, "Üst", douts[1].get("odd"), douts[1].get("w"))
                    seen_m += 1
                elif ("handikap" in dname or "handicap" in dname) and len(douts) >= 3:
                    h_line = None
                    try:
                        h_line = float(dsov) if dsov else None
                    except Exception:
                        h_line = None
                    self._emit(rows, meta, "football.handicap.result_1x2", "Handikaplı Maç Sonucu", h_line, "1", douts[0].get("odd"), douts[0].get("w"))
                    self._emit(rows, meta, "football.handicap.result_1x2", "Handikaplı Maç Sonucu", h_line, "X", douts[1].get("odd"), douts[1].get("w"))
                    self._emit(rows, meta, "football.handicap.result_1x2", "Handikaplı Maç Sonucu", h_line, "2", douts[2].get("odd"), douts[2].get("w"))
                    seen_m += 1
                elif ("gol aralığı" in dname or "goal range" in dname or "toplam gol" in dname) and len(douts) >= 2:
                    for idx, do in enumerate(douts[:6]):
                        lbl = str(do.get("n") or f"Aralık {idx+1}").strip()
                        self._emit(rows, meta, "football.goals.range", "Toplam Gol Aralığı", None, lbl, do.get("odd"), do.get("w"))
                    seen_m += 1
                if seen_m >= 7:
                    break

        process_events(((fb_data or {}).get("data") or {}).get("events"), "football")
        process_events(((bk_data or {}).get("data") or {}).get("events"), "basketball")
        process_events(((tn_data or {}).get("data") or {}).get("events"), "tennis")
        process_events(((vb_data or {}).get("data") or {}).get("events"), "volleyball")
        return rows
