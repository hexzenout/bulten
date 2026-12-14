"""
1xBet / BetB2B V3 Live Main & Deep Sub-Market Adapter (adapters/xbet.py).

Fetches live Football & Basketball fixtures and deep sub-markets (Corners, Cards,
First 5 Minutes, First 15 Minutes, Halves, Quarters, Fouls, Point Races) and maps
every market 1-to-1 onto BULTEN's 55-odds-terminal-catalog.json IDs.
"""
from __future__ import annotations


import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from adapters.base import (
    BaseOddsAdapter,
    CatalogMarketMapper,
    build_fixture_norm,
    http_get_json,
    http_get_text,
    normalize_team_name,
)

XBET_MIRRORS = [
    ("https://afropari.com", "afropari.com", 2470, 300, 190),
    ("https://melbet.com", "melbet.com", 8, 8, 190),
    ("https://linebet.com", "linebet.com", 65, 65, 190),
    ("https://1xbet.com", "1xbet.com", 1, 1, 190),
]



def _parse_streak_goal_event(ev: dict) -> tuple[str, str, str] | None:
    raw_txt = " ".join(str(ev.get(k) or "") for k in ("name", "marketName", "groupName", "desc", "title")).lower()
    if not any(k in raw_txt for k in ("consecutive", "streak", "art arda", "pes peşe", "pes pese", "seri halinde", "seri gol")):
        return None
    n_val = 2
    for n in (4, 3, 2):
        if f" {n} " in f" {raw_txt} " or f"art arda {n}" in raw_txt or f"{n} veya daha fazla" in raw_txt:
            n_val = n
            break
    if any(k in raw_txt for k in ("takım 1", "takim 1", "ev sahibi", "team 1", "home")):
        side = "home"
        side_tr = "Ev Sahibi"
    elif any(k in raw_txt for k in ("takım 2", "takim 2", "deplasman", "team 2", "away")):
        side = "away"
        side_tr = "Deplasman"
    else:
        side = "any"
        side_tr = "Herhangi Bir Takım"
    mid = f"football.streak.{side}_{n_val}plus"
    lbl = f"{side_tr} Art Arda {n_val} Gol Atar / Atmaz"
    return mid, lbl, str(n_val)



def _resolve_streak_outcome(ev: dict, t_map: dict, group_evs: list | None = None) -> str | None:
    mapped = t_map.get(ev.get("type"))
    if mapped:
        return mapped
    txt = " ".join(
        str(ev.get(k) or "")
        for k in ("name", "outcome", "title", "desc", "label", "T", "C")
    ).strip().lower()
    if any(k in txt for k in ("hayır", "hayir", "atmaz", "no ", " no", "under", "olmaz")):
        return "Hayır"
    if any(k in txt for k in ("evet", "atar", "yes", "over", "olur")):
        return "Evet"
    if group_evs and len(group_evs) == 2:
        try:
            idx = next((i for i, item in enumerate(group_evs) if item is ev), -1)
            if idx == 0:
                return "Evet"
            if idx == 1:
                return "Hayır"
        except Exception:
            pass
    return None

STREAK_GID_TYPE_MAP = {
    2880: ("home", "Ev Sahibi", {1125: "Evet", 1126: "Hayır"}),
    2882: ("away", "Deplasman", {1127: "Evet", 1128: "Hayır"}),
    3493: ("any", "Herhangi Bir Takım", {4852: "Evet", 4853: "Hayır"}),
}

class XBetAdapter(BaseOddsAdapter):
    source_id = "1xbet"
    source_name = "1xBet"
    source_type = "bookmaker"

    def __init__(
        self,
        mapper: Optional[CatalogMarketMapper] = None,
        max_football: int = 18,
        max_basketball: int = 12,
        max_tennis: int = 10,
        max_volleyball: int = 10,
    ) -> None:
        super().__init__(mapper=mapper)
        self.max_football = max_football
        self.max_basketball = max_basketball
        self.max_tennis = max_tennis
        self.max_volleyball = max_volleyball
        self._api_headers = {
            "X-Svc-Source": "__BETTING_APP__",
            "X-app-n": "__BETTING_APP__",
            "Accept": "application/json, text/plain, */*",
        }

    def _discover_mirror(self) -> Tuple[str, int, int, int]:
        for base_url, domain, default_gr, default_ref, default_fc in XBET_MIRRORS:
            cfg_url = (
                f"{base_url}/bff-api/config/group/get"
                f"?groups=b.core,d.core&lang=tr&d={domain}&g=TR&p={default_gr}&m=0"
            )
            cfg = http_get_json(cfg_url, headers=self._api_headers, timeout=5.5)
            if isinstance(cfg, dict) and cfg:
                flat: Dict[Any, Any] = {}
                for k, v in cfg.items():
                    if isinstance(v, dict) and k not in ("-1012", -1012):
                        flat.update(v)
                    else:
                        flat[k] = v
                ref = int(flat.get("-1000") or flat.get(-1000) or default_ref)
                gr = int(flat.get("-1001") or flat.get(-1001) or default_gr)
                fc_raw = flat.get("-1012") or flat.get(-1012) or {"id": default_fc}
                fc = int(fc_raw.get("id", default_fc)) if isinstance(fc_raw, dict) else int(fc_raw)
                return base_url, gr, ref, fc
        return XBET_MIRRORS[0][0], XBET_MIRRORS[0][2], XBET_MIRRORS[0][3], XBET_MIRRORS[0][4]

    def _fetch_ssr_games(self, base_url: str, sport_slug: str, sport_id: int) -> List[Dict[str, Any]]:
        html = http_get_text(f"{base_url}/en/line/{sport_slug}", timeout=7.5) or ""
        if not html:
            return []
        pattern = re.compile(
            r'\\"id\\":(\d+),\\"mainGameId\\":\d+,\\"permanentId\\":\d+,\\"sportId\\":'
            + str(sport_id)
            + r',.*?\\"champName\\":\\"([^\\"]+)\\",.*?\\"firstOpponentName\\":\\"([^\\"]+)\\",'
            r'.*?\\"secondOpponentName\\":\\"([^\\"]+)\\",\\"secondOpponentCountryId\\":\d+,'
            r'.*?\\"startUnixTimestamp\\":(\d+)',
            re.S,
        )
        games: List[Dict[str, Any]] = []
        seen = set()
        now_ts = int(time.time())
        for m in pattern.finditer(html):
            gid = int(m.group(1))
            if gid in seen:
                continue
            start_ts = int(m.group(5))
            if start_ts < now_ts - 7200 or start_ts > now_ts + 72 * 3600:
                continue
            seen.add(gid)
            games.append({
                "id": gid,
                "sportId": sport_id,
                "league": m.group(2),
                "home": m.group(3),
                "away": m.group(4),
                "startTs": start_ts,
            })
        return games

    def _fetch_topgames_v3(
        self, base_url: str, gr: int, ref: int, fc: int, sport_id: int, count: int
    ) -> List[Dict[str, Any]]:
        url = (
            f"{base_url}/service-api/main-line-feed/v3/topgames1x2"
            f"?cfView=3&count={count}&country={fc}&fcountry={fc}"
            f"&gr={gr}&grMode=4&lng=tr&ref={ref}&sportIds={sport_id}"
        )
        data = http_get_json(url, headers=self._api_headers, timeout=7.5)
        items = data if isinstance(data, list) else (data.get("items") or data.get("data") or []) if isinstance(data, dict) else []
        games: List[Dict[str, Any]] = []
        now_ts = int(time.time())
        for item in items:
            if not isinstance(item, dict):
                continue
            gid = item.get("id") or item.get("I")
            start_ts = int(item.get("startTs") or item.get("S") or 0)
            if not gid or start_ts < now_ts - 7200 or start_ts > now_ts + 72 * 3600:
                continue
            home = (item.get("opponent1") or {}).get("fullName") or item.get("O1") or ""
            away = (item.get("opponent2") or {}).get("fullName") or item.get("O2") or ""
            league = (item.get("liga") or {}).get("name") or item.get("L") or ""
            if not home or not away:
                continue
            if re.search(r"amatör|u19|u20|rezerv|cyber|esports|table|masa", league, re.I):
                continue
            games.append({
                "id": int(gid),
                "sportId": sport_id,
                "league": league,
                "home": home,
                "away": away,
                "startTs": start_ts,
            })
        return games

    def _emit_record(
        self,
        out: List[Dict[str, Any]],
        base_meta: Dict[str, Any],
        market_id: str,
        fallback_label: str,
        line: Optional[Any],
        outcome: str,
        odd_val: Any,
        info: str = "",
    ) -> None:
        try:
            odd = round(float(odd_val), 2)
        except Exception:
            return
        if odd < 1.02 or odd > 25.0:
            return

        resolved_id, resolved_label = self.mapper.resolve(
            market_id, fallback_label=fallback_label, sport=base_meta["sport"]
        )
        rec = {
            **base_meta,
            "market": resolved_id,
            "marketId": resolved_id,
            "matchedMarketId": resolved_id,
            "marketLabel": resolved_label,
            "sourceMarketName": fallback_label or resolved_label,
            "line": line,
            "outcome": outcome,
            "selection": outcome,
            "bookmaker": "1xbet",
            "source": "1xbet",
            "opening": odd,
            "current": odd,
            "odds": odd,
            "dropPct": 0.0,
            "history": [odd],
            "confidence": 0.96,
            "matched": True,
            "matchedBy": "xbet_catalog_mapper",
            "dataMode": "live",
        }
        if info:
            rec["info"] = info
        out.append(rec)

    @staticmethod
    def _flatten_group_events(event_group: Dict[str, Any]) -> List[Dict[str, Any]]:
        cols = event_group.get("events") or []
        flat: List[Dict[str, Any]] = []
        for col in cols:
            if isinstance(col, list):
                for ev in col:
                    if isinstance(ev, dict):
                        flat.append(ev)
            elif isinstance(col, dict):
                flat.append(col)
        return flat

    def _parse_football_game(
        self,
        base_meta: Dict[str, Any],
        info_data: Dict[str, Any],
        ev_data: Dict[str, Any],
    ) -> List[Dict[str, Any]]:
        rows: List[Dict[str, Any]] = []
        sg_meta: Dict[int, Dict[str, Any]] = {}
        for sg in info_data.get("subGamesForMainGame") or []:
            if isinstance(sg, dict) and sg.get("id"):
                sg_meta[int(sg["id"])] = sg

        # 1. Main Football Markets
        for eg in ev_data.get("eventGroups") or []:
            gid = eg.get("groupId")
            evs = self._flatten_group_events(eg)
            if gid in STREAK_GID_TYPE_MAP:
                side_key, side_tr, t_map = STREAK_GID_TYPE_MAP[gid]
                for ev in evs:
                    out_lbl = _resolve_streak_outcome(ev, t_map, None)
                    raw_param = ev.get("parameter") if ev.get("parameter") is not None else ev.get("param")
                    try:
                        n_val = int(round(float(raw_param)))
                    except (TypeError, ValueError):
                        continue
                    if out_lbl and n_val in (2, 3, 4, 5) and ev.get("cf") is not None:
                        s_mid = f"football.streak.{side_key}_{n_val}plus"
                        s_lbl = f"{side_tr} Art Arda {n_val} Gol Atar / Atmaz"
                        self._emit_record(rows, base_meta, s_mid, s_lbl, str(n_val), out_lbl, ev.get("cf"))
            if gid == 1:  # 1X2
                for ev in evs:
                    t = ev.get("type")
                    if t == 1:
                        self._emit_record(rows, base_meta, "football.result.full_time_1x2", "Maç Sonucu", None, "1", ev.get("cf"))
                    elif t == 2:
                        self._emit_record(rows, base_meta, "football.result.full_time_1x2", "Maç Sonucu", None, "X", ev.get("cf"))
                    elif t == 3:
                        self._emit_record(rows, base_meta, "football.result.full_time_1x2", "Maç Sonucu", None, "2", ev.get("cf"))
            elif gid == 8:  # Double Chance
                for ev in evs:
                    t = ev.get("type")
                    if t == 4:
                        self._emit_record(rows, base_meta, "football.result.cifte_sans", "Çifte Şans", None, "1X", ev.get("cf"))
                    elif t == 5:
                        self._emit_record(rows, base_meta, "football.result.cifte_sans", "Çifte Şans", None, "12", ev.get("cf"))
                    elif t == 6:
                        self._emit_record(rows, base_meta, "football.result.cifte_sans", "Çifte Şans", None, "X2", ev.get("cf"))
            elif gid == 19:  # BTTS & Both Teams 1.5+ Over
                for ev in evs:
                    t = ev.get("type")
                    p = ev.get("parameter")
                    if t == 180 and p is None:
                        self._emit_record(rows, base_meta, "football.team_goals.karsilikli_gol_var", "Karşılıklı Gol Var", None, "Var", ev.get("cf"))
                    elif t == 181 and p is None:
                        self._emit_record(rows, base_meta, "football.team_goals.karsilikli_gol_yok", "Karşılıklı Gol Yok", None, "Yok", ev.get("cf"))
                    elif t == 11273 and p == 2.0:
                        self._emit_record(rows, base_meta, "football.team_goals.her_iki_takim_da_1_5_ust_gol_atar", "Her İki Takım da 1.5 Üst Gol Atar / Atmaz", 1.5, "Evet", ev.get("cf"))
                    elif t == 11274 and p == 2.0:
                        self._emit_record(rows, base_meta, "football.team_goals.her_iki_takim_da_1_5_ust_gol_atar", "Her İki Takım da 1.5 Üst Gol Atar / Atmaz", 1.5, "Hayır", ev.get("cf"))
            elif gid == 17:  # Total Goals O/U (all standard lines 0.5 .. 6.5)
                for ev in evs:
                    p = ev.get("parameter")
                    if p in (0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.5, 6.5):
                        is_int = float(p).is_integer()
                        p_slug = str(int(p)) if is_int else str(p).replace(".", "_")
                        mid = f"football.goals.toplam_{p_slug}_gol_alt_ust" if is_int else f"football.goals.{p_slug}_gol_alt_ust"
                        lbl = f"Toplam {int(p)} Gol Alt / Üst" if is_int else f"{p} Gol Alt / Üst"
                        if ev.get("type") == 9:
                            self._emit_record(rows, base_meta, mid, lbl, p, "Üst", ev.get("cf"))
                        elif ev.get("type") == 10:
                            self._emit_record(rows, base_meta, mid, lbl, p, "Alt", ev.get("cf"))
            elif gid == 15:  # Toplam 1 = Ev Sahibi Gol Alt / Üst (0.5 .. 4.5)
                for ev in evs:
                    p = ev.get("parameter")
                    t = ev.get("type")
                    if p in (0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5) and t in (11, 12):
                        is_int = float(p).is_integer()
                        p_slug = str(int(p)) if is_int else str(p).replace(".", "_")
                        p_disp = str(int(p)) if is_int else str(p)
                        mid = f"football.team_goals.ev_sahibi_{p_slug}_gol_alt_ust"
                        lbl = f"Ev Sahibi {p_disp} Gol Alt / Üst"
                        out_lbl = "Üst" if t == 11 else "Alt"
                        self._emit_record(rows, base_meta, mid, lbl, p, out_lbl, ev.get("cf"))
                        if p == 0.5:
                            self._emit_record(rows, base_meta, "football.team_goals.ev_sahibi_gol_atar", "Ev Sahibi Gol Atar / Atmaz", 0.5, "Atar" if t == 11 else "Atmaz", ev.get("cf"))
                            if t == 12:
                                self._emit_record(rows, base_meta, "football.team_goals.deplasman_gol_yemez", "Deplasman Gol Yemez", 0.5, "Evet", ev.get("cf"))
            elif gid == 62:  # Toplam 2 = Deplasman Gol Alt / Üst (0.5 .. 4.5)
                for ev in evs:
                    p = ev.get("parameter")
                    t = ev.get("type")
                    if p in (0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5) and t in (13, 14):
                        is_int = float(p).is_integer()
                        p_slug = str(int(p)) if is_int else str(p).replace(".", "_")
                        p_disp = str(int(p)) if is_int else str(p)
                        mid = f"football.team_goals.deplasman_{p_slug}_gol_alt_ust"
                        lbl = f"Deplasman {p_disp} Gol Alt / Üst"
                        out_lbl = "Üst" if t == 13 else "Alt"
                        self._emit_record(rows, base_meta, mid, lbl, p, out_lbl, ev.get("cf"))
                        if p == 0.5:
                            self._emit_record(rows, base_meta, "football.team_goals.deplasman_gol_atar", "Deplasman Gol Atar / Atmaz", 0.5, "Atar" if t == 13 else "Atmaz", ev.get("cf"))
                            if t == 14:
                                self._emit_record(rows, base_meta, "football.team_goals.ev_sahibi_gol_yemez", "Ev Sahibi Gol Yemez", 0.5, "Evet", ev.get("cf"))
            elif gid == 2:  # Handicap / Draw No Bet
                for ev in evs:
                    p = ev.get("parameter")
                    params_list = (ev.get("eventParams") or {}).get("params") or []
                    is_zero = p == 0 or p is None and "(0)" in params_list
                    if is_zero:
                        if ev.get("type") == 7:
                            self._emit_record(rows, base_meta, "football.result.beraberlikte_iade", "Beraberlikte İade", 0, "1", ev.get("cf"))
                        elif ev.get("type") == 8:
                            self._emit_record(rows, base_meta, "football.result.beraberlikte_iade", "Beraberlikte İade", 0, "2", ev.get("cf"))
                    elif p in (-3.5, -3.0, -2.5, -2.0, -1.5, -1.0, -0.5, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5) and ev.get("type") in (7, 8):
                        out_lbl = f"1 ({p})" if ev.get("type") == 7 else f"2 ({p})"
                        self._emit_record(rows, base_meta, "football.handicap.mac_handikapi", "Maç Handikapı", p, out_lbl, ev.get("cf"))
            elif gid == 75:  # First Team to Score
                for ev in evs:
                    t = ev.get("type")
                    if t == 651:
                        self._emit_record(rows, base_meta, "football.goal_time.ilk_golu_ev_sahibi_atar", "İlk Golü Ev Sahibi Atar", None, "Ev Sahibi", ev.get("cf"))
                    elif t == 652:
                        self._emit_record(rows, base_meta, "football.goal_time.ilk_golu_deplasman_atar", "İlk Golü Deplasman Atar", None, "Deplasman", ev.get("cf"))
            elif gid == 2663:  # 1 & 1X + Total Goals Combos
                combo_map = {196: ("1", "Alt"), 197: ("1", "Üst"), 198: ("1_x", "Alt"), 199: ("1_x", "Üst")}
                for ev in evs:
                    t = ev.get("type")
                    p = ev.get("parameter")
                    if t in combo_map and p in (0.5, 1.5, 2.5, 3.5, 4.5, 5.5):
                        side_slug, ou_lbl = combo_map[t]
                        ou_slug = "ust" if ou_lbl == "Üst" else "alt"
                        p_slug = str(p).replace(".", "_")
                        side_disp = "1-X" if side_slug == "1_x" else "1"
                        mid = f"football.result_total_combos.{side_slug}_ve_{p_slug}_gol_{ou_slug}"
                        lbl = f"{side_disp} ve {p} Gol {ou_lbl}"
                        self._emit_record(rows, base_meta, mid, lbl, p, f"{side_disp} & {p} {ou_lbl}", ev.get("cf"))
            elif gid == 2665:  # 2 & X2 + Total Goals Combos
                combo_map = {191: ("2", "Alt"), 192: ("2", "Üst"), 193: ("x_2", "Alt"), 194: ("x_2", "Üst")}
                for ev in evs:
                    t = ev.get("type")
                    p = ev.get("parameter")
                    if t in combo_map and p in (0.5, 1.5, 2.5, 3.5, 4.5, 5.5):
                        side_slug, ou_lbl = combo_map[t]
                        ou_slug = "ust" if ou_lbl == "Üst" else "alt"
                        p_slug = str(p).replace(".", "_")
                        side_disp = "X-2" if side_slug == "x_2" else "2"
                        mid = f"football.result_total_combos.{side_slug}_ve_{p_slug}_gol_{ou_slug}"
                        lbl = f"{side_disp} ve {p} Gol {ou_lbl}"
                        self._emit_record(rows, base_meta, mid, lbl, p, f"{side_disp} & {p} {ou_lbl}", ev.get("cf"))
            elif gid == 11:  # HT/FT (İlk Yarı / Maç Sonucu)
                htft_map = {15: "1/1", 16: "1/X", 17: "1/2", 18: "X/1", 19: "X/X", 20: "X/2", 21: "2/1", 22: "2/X", 23: "2/2"}
                for ev in evs:
                    t = ev.get("type")
                    if t in htft_map:
                        self._emit_record(rows, base_meta, "football.result.ilk_yari_mac_sonucu", "İlk Yarı / Maç Sonucu", None, htft_map[t], ev.get("cf"))
            elif gid == 14:  # Total Goals Odd/Even
                for ev in evs:
                    t = ev.get("type")
                    if t in (182, 183):
                        self._emit_record(rows, base_meta, "football.goals.toplam_gol_tek_cift", "Toplam Gol Tek / Çift", None, "Çift" if t == 182 else "Tek", ev.get("cf"))
            elif gid == 18:  # Highest Scoring Half
                for ev in evs:
                    t = ev.get("type")
                    if t in (188, 189, 190):
                        out_lbl = {188: "1. Yarı", 189: "Eşit", 190: "2. Yarı"}[t]
                        self._emit_record(rows, base_meta, "football.halves.en_cok_gol_hangi_yarida", "En Çok Gol Hangi Yarıda", None, out_lbl, ev.get("cf"))
            elif gid == 2460:  # Goal in minute intervals (1-10, 1-15, 16-30, 31-45, 46-60, 61-75, 76-90)
                interval_map = {
                    ("1", "15"): ("football.goal_time.ilk_gol_dakika_araligi_1_15_olur_olmaz", "İlk Gol Dakika Aralığı 1-15 Olur / Olmaz", 15),
                    ("16", "30"): ("football.goal_time.dakika_araligi_16_30_gol_olur_olmaz", "16-30 Dakika Aralığı Gol Olur / Olmaz", 30),
                    ("31", "45"): ("football.goal_time.dakika_araligi_31_45_gol_olur_olmaz", "31-45 Dakika Aralığı Gol Olur / Olmaz", 45),
                    ("46", "60"): ("football.goal_time.dakika_araligi_46_60_gol_olur_olmaz", "46-60 Dakika Aralığı Gol Olur / Olmaz", 60),
                    ("61", "75"): ("football.goal_time.dakika_araligi_61_75_gol_olur_olmaz", "61-75 Dakika Aralığı Gol Olur / Olmaz", 75),
                    ("76", "90"): ("football.goal_time.dakika_araligi_76_90_gol_olur_olmaz", "76-90 Dakika Aralığı Gol Olur / Olmaz", 90),
                    ("1", "10"): ("football.goal_time.ilk_10_dakika_gol_olur_olmaz", "İlk 10 Dakika Gol Olur / Olmaz", 10),
                    ("1", "30"): ("football.goal_time.ilk_30_dakika_gol_olur_olmaz", "İlk 30 Dakika Gol Olur / Olmaz", 30),
                }
                for ev in evs:
                    ps = tuple((ev.get("eventParams") or {}).get("params") or [])
                    if ps in interval_map and ev.get("type") in (2860, 2861):
                        mid, lbl, line_m = interval_map[ps]
                        out_lbl = "Olur" if ev.get("type") == 2860 else "Olmaz"
                        self._emit_record(
                            rows, base_meta, mid, lbl, line_m, out_lbl, ev.get("cf"),
                            info=f"1xBet derin dakika aralığı marketi ({ps[0]}-{ps[1]} dk)."
                        )
            elif gid == 130:  # First Goal Minute Interval (1-15 etc.)
                for ev in evs:
                    if ev.get("type") == 1781 and ev.get("parameter") == 1.015:
                        self._emit_record(
                            rows, base_meta,
                            "football.goal_time.ilk_gol_dakika_araligi_1_15_olur_olmaz",
                            "İlk Gol Dakika Aralığı 1-15 Olur / Olmaz",
                            15, "Olur", ev.get("cf"),
                            info="1xBet ilk gol 1-15 dakika aralığı."
                        )
            elif gid == 887:  # Goal in 1-15 minute interval (Yes/No)
                for ev in evs:
                    ps = tuple((ev.get("eventParams") or {}).get("params") or [])
                    if ps == ("1", "15") and ev.get("type") in (2949, 2950):
                        out_lbl = "Olur" if ev.get("type") == 2949 else "Olmaz"
                        self._emit_record(
                            rows, base_meta,
                            "football.goal_time.ilk_gol_dakika_araligi_1_15_olur_olmaz",
                            "İlk Gol Dakika Aralığı 1-15 Olur / Olmaz",
                            15, out_lbl, ev.get("cf"),
                            info="1xBet 1-15 dk gol olur/olmaz."
                        )
            elif gid in (309, 9151, 9152):  # Goals up to minute (Match / Home / Away)
                scope_cfg = {
                    309: ("macta", "Maçta", 1197, 1198),
                    9151: ("ev_sahibi", "Ev Sahibi", 9436, 9437),
                    9152: ("deplasman", "Deplasman", 9438, 9439),
                }[gid]
                sc_slug, sc_lbl, over_t, under_t = scope_cfg
                for ev in evs:
                    t = ev.get("type")
                    if t not in (over_t, under_t):
                        continue
                    ps = (ev.get("eventParams") or {}).get("params") or []
                    if len(ps) < 2:
                        continue
                    raw_line, raw_min = str(ps[0]).strip(), str(ps[1]).strip()
                    if raw_min not in ("15", "30", "45", "60", "75"):
                        continue
                    try:
                        lval = float(raw_line)
                    except Exception:
                        continue
                    if lval not in (0.5, 1.0, 1.5, 2.0, 2.5):
                        continue
                    l_disp = str(int(lval)) if lval == int(lval) else str(lval)
                    l_slug = l_disp.replace(".", "_")
                    out_lbl = "Üst" if t == over_t else "Alt"
                    mid = f"football.goal_time.{sc_slug}_{raw_min}_dakikaya_kadar_{l_slug}_gol_alt_ust"
                    lbl = f"{sc_lbl} {raw_min}. Dakikaya Kadar {l_disp} Gol Alt / Üst"
                    self._emit_record(rows, base_meta, mid, lbl, lval, out_lbl, ev.get("cf"), info=f"1xBet {raw_min}. dakikaya kadar toplam gol.")
            elif gid == 50:  # Penalty Awarded (Penaltı Olur / Olmaz)
                for ev in evs:
                    t = ev.get("type")
                    if t in (518, 519):
                        out_lbl = "Olur" if t == 518 else "Olmaz"
                        self._emit_record(
                            rows, base_meta,
                            "football.penalties.penalti_olur_olmaz",
                            "Penaltı Olur / Olmaz",
                            None, out_lbl, ev.get("cf"),
                            info="1xBet penaltı kazanılacak marketi."
                        )

        # 2. Deep Sub-Markets (Corners, Cards, First 5 Minutes, 1st Half, Fouls)
        for sg in ev_data.get("subGamesForMainGame") or []:
            sg_id = int(sg.get("id") or 0)
            meta = sg_meta.get(sg_id, {})
            sg_name = str(meta.get("subGameName") or sg.get("gameTypeName") or "")
            game_type_id = meta.get("gameTypeId")
            period = meta.get("period")

            # A) 1st Half & 2nd Half Main Markets (Result, DC, O/U, Team Goals, BTTS)
            if period in (1, 2) and not game_type_id:
                h_slug = "ilk_yari" if period == 1 else "ikinci_yari"
                h_lbl = "İlk Yarı" if period == 1 else "İkinci Yarı"
                for eg in sg.get("eventGroups") or []:
                    eg_gid = eg.get("groupId")
                    evs = self._flatten_group_events(eg)
                    if eg_gid == 1:
                        for ev in evs:
                            if ev.get("type") in (1, 2, 3):
                                out_lbl = {1: "1", 2: "X", 3: "2"}[ev["type"]]
                                self._emit_record(rows, base_meta, f"football.result.{h_slug}_sonucu", f"{h_lbl} Sonucu", None, out_lbl, ev.get("cf"))
                    elif eg_gid == 8:
                        for ev in evs:
                            if ev.get("type") in (4, 5, 6):
                                out_lbl = {4: "1X", 5: "12", 6: "X2"}[ev["type"]]
                                self._emit_record(rows, base_meta, f"football.halves.{h_slug}_cifte_sans", f"{h_lbl} Çifte Şans", None, out_lbl, ev.get("cf"))
                    elif eg_gid == 2:  # 1st/2nd Half Handicap
                        for ev in evs:
                            t = ev.get("type")
                            p = ev.get("parameter")
                            if t in (7, 8) and p in (-1.5, -0.5, 0.5, 1.5):
                                out_lbl = f"1 ({p})" if t == 7 else f"2 ({p})"
                                self._emit_record(rows, base_meta, f"football.handicap.{h_slug}_handikap", f"{h_lbl} Handikap", p, out_lbl, ev.get("cf"))
                                abs_p = str(abs(p)).replace(".", "_")
                                side_slug = "ev_sahibi" if t == 7 else "deplasman"
                                side_lbl = "Ev Sahibi" if t == 7 else "Deplasman"
                                self._emit_record(rows, base_meta, f"football.halves.{h_slug}_{side_slug}_handikap_{abs_p}", f"{h_lbl} {side_lbl} Handikap {abs(p)}", p, out_lbl, ev.get("cf"))
                    elif eg_gid == 17:
                        for ev in evs:
                            p = ev.get("parameter")
                            if p in (0.5, 1.0, 1.5, 2.0, 2.5) and ev.get("type") in (9, 10):
                                is_int = float(p).is_integer()
                                p_slug = str(int(p)) if is_int else str(p).replace(".", "_")
                                p_disp = str(int(p)) if is_int else str(p)
                                out_lbl = "Üst" if ev.get("type") == 9 else "Alt"
                                self._emit_record(rows, base_meta, f"football.halves.{h_slug}_{p_slug}_gol_alt_ust", f"{h_lbl} {p_disp} Gol Alt / Üst", p, out_lbl, ev.get("cf"))
                    elif eg_gid == 15:
                        for ev in evs:
                            p = ev.get("parameter")
                            t = ev.get("type")
                            if p in (0.5, 1.0, 1.5, 2.0, 2.5) and t in (11, 12):
                                is_int = float(p).is_integer()
                                p_slug = str(int(p)) if is_int else str(p).replace(".", "_")
                                p_disp = str(int(p)) if is_int else str(p)
                                out_lbl = "Üst" if t == 11 else "Alt"
                                self._emit_record(rows, base_meta, f"football.halves.{h_slug}_ev_sahibi_{p_slug}_gol_alt_ust", f"{h_lbl} Ev Sahibi {p_disp} Gol Alt / Üst", p, out_lbl, ev.get("cf"))
                                if p == 0.5:
                                    self._emit_record(rows, base_meta, f"football.team_goals.ev_sahibi_{h_slug}_gol_atar", f"Ev Sahibi {h_lbl} Gol Atar", 0.5, "Atar" if t == 11 else "Atmaz", ev.get("cf"))
                    elif eg_gid == 62:
                        for ev in evs:
                            p = ev.get("parameter")
                            t = ev.get("type")
                            if p in (0.5, 1.0, 1.5, 2.0, 2.5) and t in (13, 14):
                                is_int = float(p).is_integer()
                                p_slug = str(int(p)) if is_int else str(p).replace(".", "_")
                                p_disp = str(int(p)) if is_int else str(p)
                                out_lbl = "Üst" if t == 13 else "Alt"
                                self._emit_record(rows, base_meta, f"football.halves.{h_slug}_deplasman_{p_slug}_gol_alt_ust", f"{h_lbl} Deplasman {p_disp} Gol Alt / Üst", p, out_lbl, ev.get("cf"))
                                if p == 0.5:
                                    self._emit_record(rows, base_meta, f"football.team_goals.deplasman_{h_slug}_gol_atar", f"Deplasman {h_lbl} Gol Atar", 0.5, "Atar" if t == 13 else "Atmaz", ev.get("cf"))
                    elif eg_gid == 19:
                        for ev in evs:
                            if ev.get("parameter") is None and ev.get("type") == 180:
                                self._emit_record(rows, base_meta, f"football.halves.{h_slug}_karsilikli_gol_var", f"{h_lbl} Karşılıklı Gol Var", None, "Var", ev.get("cf"))
                            elif ev.get("parameter") is None and ev.get("type") == 181:
                                self._emit_record(rows, base_meta, f"football.halves.{h_slug}_karsilikli_gol_yok", f"{h_lbl} Karşılıklı Gol Yok", None, "Yok", ev.get("cf"))

            # B) CORNERS (Full Time & First 5 / 15 Mins & Race to 5)
            elif game_type_id == 2 and not period:
                for eg in sg.get("eventGroups") or []:
                    gid = eg.get("groupId")
                    evs = self._flatten_group_events(eg)
                    if gid == 17:
                        for ev in evs:
                            p = ev.get("parameter")
                            if p in (6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5):
                                p_slug = str(p).replace(".", "_")
                                mid = f"football.corner.total_{p_slug}_ou"
                                lbl = f"{p} Korner Alt / Üst"
                                out_lbl = "Üst" if ev.get("type") == 9 else "Alt" if ev.get("type") == 10 else ""
                                if out_lbl:
                                    self._emit_record(rows, base_meta, mid, lbl, p, out_lbl, ev.get("cf"), info="1xBet Korner derin market.")
                                if ev.get("isCenter") and out_lbl:
                                    self._emit_record(rows, base_meta, "football.corners.toplam_korner_alt_ust", "Toplam Korner Alt / Üst", p, out_lbl, ev.get("cf"))
                    elif gid == 1:  # Corner 1X2
                        for ev in evs:
                            if ev.get("type") in (1, 2, 3):
                                out_lbl = {1: "1", 2: "X", 3: "2"}[ev["type"]]
                                self._emit_record(rows, base_meta, "football.corners.korner_mac_sonucu", "Korner Maç Sonucu", None, out_lbl, ev.get("cf"))
                    elif gid == 2:  # Corner Handicap
                        for ev in evs:
                            if ev.get("parameter") is not None and ev.get("type") in (7, 8) and (ev.get("isCenter") or abs(float(ev.get("parameter") or 0)) <= 4.5):
                                p = ev.get("parameter")
                                out_lbl = f"1 ({p})" if ev.get("type") == 7 else f"2 ({p})"
                                self._emit_record(rows, base_meta, "football.corners.korner_handikap", "Korner Handikap", p, out_lbl, ev.get("cf"))
                    elif gid == 15:  # Team 1 Corners O/U
                        for ev in evs:
                            if ev.get("isCenter") and ev.get("type") in (11, 12) and ev.get("parameter") is not None:
                                out_lbl = "Üst" if ev.get("type") == 11 else "Alt"
                                self._emit_record(rows, base_meta, "football.corners.ev_sahibi_korner_alt_ust", "Ev Sahibi Korner Alt / Üst", ev.get("parameter"), out_lbl, ev.get("cf"))
                    elif gid == 62:  # Team 2 Corners O/U
                        for ev in evs:
                            if ev.get("isCenter") and ev.get("type") in (13, 14) and ev.get("parameter") is not None:
                                out_lbl = "Üst" if ev.get("type") == 13 else "Alt"
                                self._emit_record(rows, base_meta, "football.corners.deplasman_korner_alt_ust", "Deplasman Korner Alt / Üst", ev.get("parameter"), out_lbl, ev.get("cf"))
                    elif gid == 309:  # First 5 Minutes Corner Yes/No!
                        for ev in evs:
                            ps = (ev.get("eventParams") or {}).get("params") or []
                            if ps == ["0.5", "5"]:
                                out_lbl = "Olur" if ev.get("type") == 1197 else "Olmaz" if ev.get("type") == 1198 else ""
                                if out_lbl:
                                    self._emit_record(
                                        rows, base_meta,
                                        "football.corners.ilk_5_dakika_korner_olur_olmaz",
                                        "İlk 5 Dakika Korner Olur / Olmaz",
                                        0.5, out_lbl, ev.get("cf"),
                                        info="1xBet İlk 5 Dakika Korner alt marketi."
                                    )
                    elif gid == 2460:  # First 15 Minutes Corner Yes/No!
                        for ev in evs:
                            ps = (ev.get("eventParams") or {}).get("params") or []
                            if ps == ["1", "15"]:
                                out_lbl = "Olur" if ev.get("type") == 2860 else "Olmaz" if ev.get("type") == 2861 else ""
                                if out_lbl:
                                    self._emit_record(
                                        rows, base_meta,
                                        "football.corners.ilk_15_dakika_korner_olur_olmaz",
                                        "İlk 15 Dakika Korner Olur / Olmaz",
                                        15, out_lbl, ev.get("cf"),
                                        info="1xBet İlk 15 Dakika Korner alt marketi."
                                    )
                    elif gid == 60:  # Race to 5 Corners
                        for ev in evs:
                            if ev.get("parameter") == 5.0 and ev.get("type") in (2172, 2173):
                                out_lbl = "Ev Sahibi" if ev.get("type") == 2172 else "Deplasman"
                                self._emit_record(
                                    rows, base_meta,
                                    "football.corners.ilk_5_kornere_ulasan_takim",
                                    "İlk 5 Kornere Ulaşan Takım",
                                    5, out_lbl, ev.get("cf"),
                                    info="1xBet İlk 5 Korner yarışı."
                                )

            # C) 1st Half & 2nd Half Corners (Total, 1X2 Most Corners, Home/Away 0.5-2.5)
            elif game_type_id == 2 and period in (1, 2):
                hc_slug = "ilk_yari" if period == 1 else "ikinci_yari"
                hc_lbl = "İlk Yarı" if period == 1 else "İkinci Yarı"
                for eg in sg.get("eventGroups") or []:
                    eg_gid = eg.get("groupId")
                    evs = self._flatten_group_events(eg)
                    if eg_gid == 17:
                        for ev in evs:
                            p = ev.get("parameter")
                            out_lbl = "Üst" if ev.get("type") == 9 else "Alt" if ev.get("type") == 10 else ""
                            if not out_lbl:
                                continue
                            if ev.get("isCenter") or p == 4.5:
                                self._emit_record(rows, base_meta, f"football.corners.{hc_slug}_korner_alt_ust", f"{hc_lbl} Korner Alt / Üst", p, out_lbl, ev.get("cf"))
                            if p in (2.5, 3.5, 4.5, 5.5):
                                p_slug = str(p).replace(".", "_")
                                self._emit_record(rows, base_meta, f"football.corners.{hc_slug}_{p_slug}_korner_alt_ust", f"{hc_lbl} {p} Korner Alt / Üst", p, out_lbl, ev.get("cf"))
                    elif eg_gid == 1:
                        for ev in evs:
                            if ev.get("type") in (1, 2, 3):
                                out_lbl = {1: "Ev Sahibi", 2: "Eşit", 3: "Deplasman"}[ev["type"]]
                                self._emit_record(rows, base_meta, f"football.corners.{hc_slug}_en_cok_korner", f"{hc_lbl} En Çok Korner", None, out_lbl, ev.get("cf"))
                    elif eg_gid in (15, 62):
                        is_home = eg_gid == 15
                        over_t, under_t = (11, 12) if is_home else (13, 14)
                        side_slug = "ev_sahibi" if is_home else "deplasman"
                        side_lbl = "Ev Sahibi" if is_home else "Deplasman"
                        for ev in evs:
                            p = ev.get("parameter")
                            t = ev.get("type")
                            if p in (0.5, 1.0, 1.5, 2.0, 2.5) and t in (over_t, under_t):
                                is_int = float(p).is_integer()
                                p_disp = str(int(p)) if is_int else str(p)
                                p_slug = p_disp.replace(".", "_")
                                out_lbl = "Üst" if t == over_t else "Alt"
                                self._emit_record(rows, base_meta, f"football.corners.{side_slug}_{hc_slug}_korner_{p_slug}_alt_ust", f"{side_lbl} {hc_lbl} Korner {p_disp} Alt / Üst", p, out_lbl, ev.get("cf"))

            # D) YELLOW CARDS (Full Time, 1st Half, 2nd Half, 1X2, Handicap, Team Cards, First 15 Mins)
            elif game_type_id == 8 and period in (1, 2):
                hc_slug = "ilk_yari" if period == 1 else "ikinci_yari"
                hc_lbl = "İlk Yarı" if period == 1 else "İkinci Yarı"
                for eg in sg.get("eventGroups") or []:
                    if eg.get("groupId") == 17:
                        for ev in self._flatten_group_events(eg):
                            p = ev.get("parameter")
                            out_lbl = "Üst" if ev.get("type") == 9 else "Alt" if ev.get("type") == 10 else ""
                            if not out_lbl:
                                continue
                            if ev.get("isCenter") or p in (1.5, 2.5):
                                self._emit_record(rows, base_meta, f"football.cards.{hc_slug}_kart_alt_ust", f"{hc_lbl} Kart Alt / Üst", p, out_lbl, ev.get("cf"))
                            if p == 0.5:
                                self._emit_record(rows, base_meta, f"football.cards.{hc_slug}_kart_olur", f"{hc_lbl} Kart Olur", 0.5, "Olur" if ev.get("type") == 9 else "Olmaz", ev.get("cf"))
            elif game_type_id == 8 and not period:
                for eg in sg.get("eventGroups") or []:
                    gid = eg.get("groupId")
                    evs = self._flatten_group_events(eg)
                    if gid == 1:  # Most Cards 1X2
                        for ev in evs:
                            t = ev.get("type")
                            if t == 1:
                                self._emit_record(rows, base_meta, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", None, "Ev Sahibi", ev.get("cf"))
                                self._emit_record(rows, base_meta, "football.cards.ev_sahibi_daha_fazla_kart_gorur", "Ev Sahibi Daha Fazla Kart Görür", None, "Evet", ev.get("cf"))
                            elif t == 2:
                                self._emit_record(rows, base_meta, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", None, "Eşit", ev.get("cf"))
                            elif t == 3:
                                self._emit_record(rows, base_meta, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", None, "Deplasman", ev.get("cf"))
                                self._emit_record(rows, base_meta, "football.cards.deplasman_daha_fazla_kart_gorur", "Deplasman Daha Fazla Kart Görür", None, "Evet", ev.get("cf"))
                    elif gid == 2:  # Card Handicap
                        for ev in evs:
                            if ev.get("parameter") is not None and ev.get("type") in (7, 8):
                                p = ev.get("parameter")
                                out_lbl = f"1 ({p})" if ev.get("type") == 7 else f"2 ({p})"
                                self._emit_record(rows, base_meta, "football.cards.kart_handikap", "Kart Handikap", p, out_lbl, ev.get("cf"))
                    elif gid == 17:
                        for ev in evs:
                            p = ev.get("parameter")
                            if p in (2.5, 3.5, 4.5, 5.5):
                                p_slug = str(p).replace(".", "_")
                                mid = f"football.cards.{p_slug}_kart_alt_ust"
                                lbl = f"{p} Kart Alt / Üst"
                                out_lbl = "Üst" if ev.get("type") == 9 else "Alt" if ev.get("type") == 10 else ""
                                if out_lbl:
                                    self._emit_record(rows, base_meta, mid, lbl, p, out_lbl, ev.get("cf"), info="1xBet Kart derin market.")
                                if ev.get("isCenter") and out_lbl:
                                    self._emit_record(rows, base_meta, "football.cards.toplam_kart_alt_ust", "Toplam Kart Alt / Üst", p, out_lbl, ev.get("cf"))
                    elif gid == 15:
                        for ev in evs:
                            if ev.get("isCenter") and ev.get("type") in (11, 12):
                                out_lbl = "Üst" if ev.get("type") == 11 else "Alt"
                                self._emit_record(rows, base_meta, "football.cards.ev_sahibi_kart_alt_ust", "Ev Sahibi Kart Alt / Üst", ev.get("parameter"), out_lbl, ev.get("cf"))
                    elif gid == 62:
                        for ev in evs:
                            if ev.get("isCenter") and ev.get("type") in (13, 14):
                                out_lbl = "Üst" if ev.get("type") == 13 else "Alt"
                                self._emit_record(rows, base_meta, "football.cards.deplasman_kart_alt_ust", "Deplasman Kart Alt / Üst", ev.get("parameter"), out_lbl, ev.get("cf"))
                    elif gid == 2460:
                        for ev in evs:
                            ps = (ev.get("eventParams") or {}).get("params") or []
                            if ps == ["1", "15"] and ev.get("type") in (2860, 2861):
                                out_lbl = "Olur" if ev.get("type") == 2860 else "Olmaz"
                                self._emit_record(rows, base_meta, "football.cards.ilk_15_dakika_kart_olur", "İlk 15 Dakika Kart Olur", 15, out_lbl, ev.get("cf"), info="1xBet İlk 15 Dakika Kart alt marketi.")

            # E) Cards Special (Kartlar gameTypeId=10: Both Teams Card, 1X2 Cards, Total Cards)
            elif game_type_id == 10:
                for eg in sg.get("eventGroups") or []:
                    eg_gid = eg.get("groupId")
                    evs = self._flatten_group_events(eg)
                    if eg_gid == 9886:
                        for ev in evs:
                            if ev.get("type") == 11990 and ev.get("parameter") is None:
                                self._emit_record(rows, base_meta, "football.cards.her_iki_takim_da_kart_gorur", "Her İki Takım da Kart Görür", None, "Evet", ev.get("cf"), info="1xBet Her İki Takım da Kart Görür.")
                            elif ev.get("type") == 11991 and ev.get("parameter") is None:
                                self._emit_record(rows, base_meta, "football.cards.her_iki_takim_da_kart_gorur", "Her İki Takım da Kart Görür", None, "Hayır", ev.get("cf"))
                    elif eg_gid == 1:
                        for ev in evs:
                            t = ev.get("type")
                            if t == 1:
                                self._emit_record(rows, base_meta, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", None, "Ev Sahibi", ev.get("cf"))
                                self._emit_record(rows, base_meta, "football.cards.ev_sahibi_daha_fazla_kart_gorur", "Ev Sahibi Daha Fazla Kart Görür", None, "Evet", ev.get("cf"))
                            elif t == 2:
                                self._emit_record(rows, base_meta, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", None, "Eşit", ev.get("cf"))
                            elif t == 3:
                                self._emit_record(rows, base_meta, "football.cards.en_cok_kart_goren_takim", "En Çok Kart Gören Takım", None, "Deplasman", ev.get("cf"))
                                self._emit_record(rows, base_meta, "football.cards.deplasman_daha_fazla_kart_gorur", "Deplasman Daha Fazla Kart Görür", None, "Evet", ev.get("cf"))

            # F2) Deep Match Stats by exact BetB2B gameTypeId (Shots=95, SOT=12, Offsides=13, Fouls=14, Throw-ins=55)
            stat_by_tid = {
                95: ("sut", "Şut"),
                12: ("isabetli_sut", "İsabetli Şut"),
                14: ("faul", "Faul"),
                13: ("ofsayt", "Ofsayt"),
                55: ("tac", "Taç"),
            }
            stat_kind = stat_by_tid.get(game_type_id)
            if not stat_kind:
                sg_low = sg_name.lower()
                if "isabetli şut" in sg_low or "kaleyi bulan şut" in sg_low or "shots on target" in sg_low:
                    stat_kind = ("isabetli_sut", "İsabetli Şut")
                elif "şut" in sg_low or "shots" in sg_low:
                    stat_kind = ("sut", "Şut")
                elif "faul" in sg_low or "foul" in sg_low:
                    stat_kind = ("faul", "Faul")
                elif "ofsayt" in sg_low or "offside" in sg_low:
                    stat_kind = ("ofsayt", "Ofsayt")
                elif "taç" in sg_low or "throw" in sg_low:
                    stat_kind = ("tac", "Taç")

            if stat_kind and period in (None, 1, 2):
                k_slug, k_lbl = stat_kind
                p_prefix = "ilk_yari_" if period == 1 else ("ikinci_yari_" if period == 2 else "")
                p_lbl = "İlk Yarı " if period == 1 else ("İkinci Yarı " if period == 2 else "")
                for eg in sg.get("eventGroups") or []:
                    gid = eg.get("groupId")
                    evs = self._flatten_group_events(eg)
                    if gid not in (17, 15, 62):
                        continue
                    over_t, under_t, scope_slug, scope_lbl = {
                        17: (9, 10, "toplam", "Toplam"),
                        15: (11, 12, "ev_sahibi", "Ev Sahibi"),
                        62: (13, 14, "deplasman", "Deplasman"),
                    }[gid]
                    mid = f"football.stats.{p_prefix}{scope_slug}_{k_slug}_alt_ust"
                    lbl = f"{p_lbl}{scope_lbl} {k_lbl} Alt / Üst"
                    centers = [e for e in evs if e.get("isCenter") and e.get("parameter") is not None and e.get("type") in (over_t, under_t)]
                    if not centers:
                        valid = [e for e in evs if e.get("parameter") is not None and e.get("type") in (over_t, under_t) and 1.35 <= float(e.get("cf") or 0) <= 2.65]
                        if valid:
                            best_p = min(valid, key=lambda e: abs(float(e.get("cf") or 2.0) - 1.85)).get("parameter")
                            centers = [e for e in valid if e.get("parameter") == best_p]
                    for ev in centers:
                        out_lbl = "Üst" if ev.get("type") == over_t else "Alt"
                        self._emit_record(rows, base_meta, mid, lbl, ev.get("parameter"), out_lbl, ev.get("cf"), info=f"1xBet {lbl} derin alt marketi.")
                        if game_type_id == 14 and period == 1 and gid == 15:
                            self._emit_record(rows, base_meta, "football.stats.first_half_team1_fouls_ou", "İlk Yarı Ev Sahibi Faul Alt / Üst", ev.get("parameter"), out_lbl, ev.get("cf"))

            # G) Fast Events / First 5 Minutes (Hızlı etkinlikler gameTypeId=43)
            elif game_type_id == 43 or "Hızlı" in sg_name:
                for eg in sg.get("eventGroups") or []:
                    if eg.get("groupId") == 11527:
                        for ev in self._flatten_group_events(eg):
                            if ev.get("type") in (16537, 16538):
                                out_lbl = "Olur" if ev.get("type") == 16537 else "Olmaz"
                                self._emit_record(
                                    rows, base_meta,
                                    "football.corners.ilk_5_dakika_korner_olur_olmaz",
                                    "İlk 5 Dakika Korner Olur / Olmaz",
                                    5, out_lbl, ev.get("cf"),
                                    info="1xBet İlk 5 Dakika Hızlı Etkinlik."
                                )
        return rows

    def _parse_basketball_game(
        self,
        base_meta: Dict[str, Any],
        info_data: Dict[str, Any],
        ev_data: Dict[str, Any],
    ) -> List[Dict[str, Any]]:
        rows: List[Dict[str, Any]] = []
        sg_meta: Dict[int, Dict[str, Any]] = {}
        for sg in info_data.get("subGamesForMainGame") or []:
            if isinstance(sg, dict) and sg.get("id"):
                sg_meta[int(sg["id"])] = sg

        # 1. Main Basketball Markets
        for eg in ev_data.get("eventGroups") or []:
            gid = eg.get("groupId")
            evs = self._flatten_group_events(eg)
            if gid == 101:  # Match Winner incl. OT
                for ev in evs:
                    if ev.get("type") == 401:
                        self._emit_record(rows, base_meta, "basket.match_winner", "Maç Sonucu", None, "1", ev.get("cf"))
                    elif ev.get("type") == 402:
                        self._emit_record(rows, base_meta, "basket.match_winner", "Maç Sonucu", None, "2", ev.get("cf"))
            elif gid == 17:  # Total Points O/U (center + closest lines)
                centers = [e for e in evs if e.get("isCenter")]
                chosen_lines = {e.get("parameter") for e in centers if e.get("parameter") is not None}
                if not chosen_lines and evs:
                    mid_ev = evs[len(evs) // 2]
                    if mid_ev.get("parameter") is not None:
                        chosen_lines.add(mid_ev.get("parameter"))
                for ev in evs:
                    p = ev.get("parameter")
                    if p in chosen_lines and ev.get("type") in (9, 10):
                        out_lbl = "Üst" if ev.get("type") == 9 else "Alt"
                        self._emit_record(rows, base_meta, "basket.total_points_ou", "Toplam Sayı Alt / Üst", p, out_lbl, ev.get("cf"))
            elif gid == 15:  # Team 1 Points O/U
                for ev in evs:
                    if ev.get("isCenter") and ev.get("type") in (11, 12):
                        out_lbl = "Üst" if ev.get("type") == 11 else "Alt"
                        self._emit_record(rows, base_meta, "basket.team1_points_ou", "Takım 1 Toplam Sayı Alt / Üst", ev.get("parameter"), out_lbl, ev.get("cf"))
            elif gid == 62:  # Team 2 Points O/U
                for ev in evs:
                    if ev.get("isCenter") and ev.get("type") in (13, 14):
                        out_lbl = "Üst" if ev.get("type") == 13 else "Alt"
                        self._emit_record(rows, base_meta, "basket.team2_points_ou", "Takım 2 Toplam Sayı Alt / Üst", ev.get("parameter"), out_lbl, ev.get("cf"))
            elif gid == 2:  # Handicap
                for ev in evs:
                    if ev.get("isCenter") and ev.get("parameter") is not None:
                        p = ev.get("parameter")
                        if ev.get("type") == 7:
                            self._emit_record(rows, base_meta, "basket.team_handicap.takim_1_handikap", "Takım 1 Handikap", p, f"1 ({p})", ev.get("cf"))
                        elif ev.get("type") == 8:
                            self._emit_record(rows, base_meta, "basket.team_handicap.takim_2_handikap", "Takım 2 Handikap", p, f"2 ({p})", ev.get("cf"))
            elif gid == 14:  # Total Points Odd/Even
                for ev in evs:
                    t = ev.get("type")
                    if t in (182, 183):
                        self._emit_record(rows, base_meta, "basket.main.toplam_sayi_tek_cift", "Toplam Sayı Tek / Çift", None, "Çift" if t == 182 else "Tek", ev.get("cf"))
            elif gid == 60:  # Race to 5 / 10 / 15 / 20 / 25 / 30 Points
                for ev in evs:
                    p = ev.get("parameter")
                    if p in (5.0, 10.0, 15.0, 20.0, 25.0, 30.0) and ev.get("type") in (2172, 2173):
                        pts = int(p)
                        out_lbl = "Ev Sahibi" if ev.get("type") == 2172 else "Deplasman"
                        self._emit_record(
                            rows, base_meta,
                            f"basket.race.ilk_{pts}_sayiya_ulasan_takim",
                            f"İlk {pts} Sayıya Ulaşan Takım",
                            pts, out_lbl, ev.get("cf"),
                            info=f"1xBet İlk {pts} Sayı yarışı."
                        )

        # 2. Basketball Quarters (1Q-4Q) & Halves (1H-2H) Sub-Games
        q_meta_map = {
            1: ("ilk_ceyrek", "İlk Çeyrek"),
            2: ("ikinci_ceyrek", "2. Çeyrek"),
            3: ("ucuncu_ceyrek", "3. Çeyrek"),
            4: ("dorduncu_ceyrek", "4. Çeyrek"),
        }
        h_meta_map = {
            11: ("ilk_yari", "İlk Yarı"),
            12: ("ikinci_yari", "İkinci Yarı"),
        }
        for sg in ev_data.get("subGamesForMainGame") or []:
            sg_id = int(sg.get("id") or 0)
            meta = sg_meta.get(sg_id, {})
            period = meta.get("period")
            game_type_id = meta.get("gameTypeId")
            if game_type_id:
                continue
            if period in q_meta_map:
                q_slug, q_lbl = q_meta_map[period]
                for eg in sg.get("eventGroups") or []:
                    gid = eg.get("groupId")
                    evs = self._flatten_group_events(eg)
                    if gid == 1:
                        for ev in evs:
                            t = ev.get("type")
                            if t in (1, 3):
                                out_lbl = "1" if t == 1 else "2"
                                self._emit_record(rows, base_meta, f"basket.quarters.{q_slug}_sonucu", f"{q_lbl} Sonucu", None, out_lbl, ev.get("cf"), info=f"1xBet {q_lbl} marketi.")
                            elif t == 2 and period == 1:
                                self._emit_record(rows, base_meta, "basket.specials.ilk_ceyrek_beraberlik", "İlk Çeyrek Beraberlik", None, "X", ev.get("cf"))
                    elif gid == 17:
                        for ev in evs:
                            p = ev.get("parameter")
                            if ev.get("type") in (9, 10) and (ev.get("isCenter") or p in (35.5, 40.5, 45.5)):
                                out_lbl = "Üst" if ev.get("type") == 9 else "Alt"
                                self._emit_record(rows, base_meta, f"basket.quarters.{q_slug}_toplam_sayi", f"{q_lbl} Toplam Sayı", p, out_lbl, ev.get("cf"))
                    elif gid == 2:
                        for ev in evs:
                            if ev.get("isCenter") and ev.get("parameter") is not None and ev.get("type") in (7, 8):
                                out_lbl = f"1 ({ev['parameter']})" if ev.get("type") == 7 else f"2 ({ev['parameter']})"
                                self._emit_record(rows, base_meta, f"basket.quarters.{q_slug}_handikap", f"{q_lbl} Handikap", ev.get("parameter"), out_lbl, ev.get("cf"))
                    elif gid == 15:
                        for ev in evs:
                            if ev.get("isCenter") and ev.get("type") in (11, 12):
                                out_lbl = "Üst" if ev.get("type") == 11 else "Alt"
                                self._emit_record(rows, base_meta, f"basket.team_points.takim_1_{q_slug}_sayi_alt_ust", f"Takım 1 {q_lbl} Sayı Alt / Üst", ev.get("parameter"), out_lbl, ev.get("cf"))
                    elif gid == 62:
                        for ev in evs:
                            if ev.get("isCenter") and ev.get("type") in (13, 14):
                                out_lbl = "Üst" if ev.get("type") == 13 else "Alt"
                                self._emit_record(rows, base_meta, f"basket.team_points.takim_2_{q_slug}_sayi_alt_ust", f"Takım 2 {q_lbl} Sayı Alt / Üst", ev.get("parameter"), out_lbl, ev.get("cf"))
            elif period in h_meta_map:
                h_slug, h_lbl = h_meta_map[period]
                for eg in sg.get("eventGroups") or []:
                    gid = eg.get("groupId")
                    evs = self._flatten_group_events(eg)
                    if gid == 1:
                        for ev in evs:
                            t = ev.get("type")
                            if t in (1, 3):
                                out_lbl = "1" if t == 1 else "2"
                                self._emit_record(rows, base_meta, f"basket.main.{h_slug}_sonucu", f"{h_lbl} Sonucu", None, out_lbl, ev.get("cf"))
                            elif t == 2 and period == 11:
                                self._emit_record(rows, base_meta, "basket.specials.ilk_yari_beraberlik", "İlk Yarı Beraberlik", None, "X", ev.get("cf"))
                    elif gid == 17:
                        for ev in evs:
                            if ev.get("isCenter") and ev.get("type") in (9, 10):
                                out_lbl = "Üst" if ev.get("type") == 9 else "Alt"
                                self._emit_record(rows, base_meta, f"basket.main.{h_slug}_toplam_sayi", f"{h_lbl} Toplam Sayı", ev.get("parameter"), out_lbl, ev.get("cf"))
                    elif gid == 2:
                        for ev in evs:
                            if ev.get("isCenter") and ev.get("parameter") is not None and ev.get("type") in (7, 8):
                                out_lbl = f"1 ({ev['parameter']})" if ev.get("type") == 7 else f"2 ({ev['parameter']})"
                                self._emit_record(rows, base_meta, f"basket.main.{h_slug}_handikap", f"{h_lbl} Handikap", ev.get("parameter"), out_lbl, ev.get("cf"))
                    elif gid == 15:
                        for ev in evs:
                            p = ev.get("parameter")
                            if ev.get("type") in (11, 12) and (ev.get("isCenter") or (period == 11 and p in (35.5, 40.5, 45.5))):
                                out_lbl = "Üst" if ev.get("type") == 11 else "Alt"
                                self._emit_record(rows, base_meta, f"basket.team_points.takim_1_{h_slug}_sayi_alt_ust", f"Takım 1 {h_lbl} Sayı Alt / Üst", p, out_lbl, ev.get("cf"))
                    elif gid == 62:
                        for ev in evs:
                            p = ev.get("parameter")
                            if ev.get("type") in (13, 14) and (ev.get("isCenter") or (period == 11 and p in (35.5, 40.5, 45.5))):
                                out_lbl = "Üst" if ev.get("type") == 13 else "Alt"
                                self._emit_record(rows, base_meta, f"basket.team_points.takim_2_{h_slug}_sayi_alt_ust", f"Takım 2 {h_lbl} Sayı Alt / Üst", p, out_lbl, ev.get("cf"))
        return rows

    def _fetch_single_game_deep(
        self, base_url: str, gr: int, ref: int, fc: int, game: Dict[str, Any], updated_hm: str
    ) -> List[Dict[str, Any]]:
        gid = game["id"]
        sport = {1: "football", 3: "basketball", 4: "tennis", 6: "volleyball"}.get(int(game.get("sportId") or 1), "football")
        info_url = (
            f"{base_url}/service-api/main-line-feed/v3/gameInfo"
            f"?country={fc}&fcountry={fc}&gameId={gid}&gr={gr}&lng=tr&ref={ref}"
        )
        ev_url = (
            f"{base_url}/service-api/main-line-feed/v3/gameEvents"
            f"?cfView=3&countEvents=2500&country={fc}&fcountry={fc}&gameId={gid}"
            f"&gr={gr}&grMode=4&lng=tr&marketType=1&ref={ref}"
        )
        info_data = http_get_json(info_url, headers=self._api_headers, timeout=8.5) or {}
        ev_data = http_get_json(ev_url, headers=self._api_headers, timeout=9.5) or {}
        if not ev_data:
            return []

        home = (info_data.get("opponent1") or {}).get("fullName") or game["home"]
        away = (info_data.get("opponent2") or {}).get("fullName") or game["away"]
        league = (info_data.get("liga") or {}).get("name") or game["league"]
        start_ts = int(info_data.get("startTs") or game["startTs"])
        now_ts = int(time.time())
        if start_ts < now_ts - 7200:
            return []

        kickoff_iso = datetime.fromtimestamp(start_ts, tz=timezone.utc).isoformat()
        hours_left = round((start_ts - now_ts) / 3600.0, 1)
        match_title = f"{home} - {away}"
        slug = re.sub(r"[^a-z0-9]+", "-", f"{normalize_team_name(home)}-{normalize_team_name(away)}").strip("-")
        base_meta = {
            "matchId": f"xbet-{gid}-{slug[:40]}",
            "fixtureNorm": build_fixture_norm(home, away),
            "sport": sport,
            "league": league,
            "kickoff": kickoff_iso,
            "startsAt": kickoff_iso,
            "hoursLeft": hours_left,
            "match": match_title,
            "home": home,
            "away": away,
            "homeTeam": home,
            "awayTeam": away,
            "updatedAt": updated_hm,
        }
        if sport == "basketball":
            return self._parse_basketball_game(base_meta, info_data, ev_data)
        if sport in ("tennis", "volleyball"):
            return self._parse_two_way_game(base_meta, ev_data)
        return self._parse_football_game(base_meta, info_data, ev_data)

    def _parse_two_way_game(
        self,
        base_meta: Dict[str, Any],
        ev_data: Dict[str, Any],
    ) -> List[Dict[str, Any]]:
        rows: List[Dict[str, Any]] = []
        sp = base_meta["sport"]
        win_mid = f"{sp}.match_winner"
        tot_mid = "tennis.total_sets_ou" if sp == "tennis" else "volleyball.total_points_ou"
        tot_lbl = "Toplam Set Alt / Üst" if sp == "tennis" else "Toplam Sayı Alt / Üst"
        hcp_mid = "tennis.game_handicap" if sp == "tennis" else "volleyball.set_handicap"
        hcp_lbl = "Oyun Handikabı" if sp == "tennis" else "Set Handikabı"

        for eg in ev_data.get("eventGroups") or []:
            gid = eg.get("groupId")
            evs = self._flatten_group_events(eg)
            if gid in (101, 1):
                for ev in evs:
                    t = ev.get("type")
                    if t in (401, 1):
                        self._emit_record(rows, base_meta, win_mid, "Maç Kazananı", None, "1", ev.get("cf"))
                    elif t in (402, 3):
                        self._emit_record(rows, base_meta, win_mid, "Maç Kazananı", None, "2", ev.get("cf"))
            elif gid == 17:
                for ev in evs:
                    if ev.get("isCenter") and ev.get("parameter") is not None and ev.get("type") in (9, 10):
                        out_lbl = "Üst" if ev.get("type") == 9 else "Alt"
                        self._emit_record(rows, base_meta, tot_mid, tot_lbl, ev.get("parameter"), out_lbl, ev.get("cf"))
            elif gid == 2:
                for ev in evs:
                    if ev.get("isCenter") and ev.get("parameter") is not None and ev.get("type") in (7, 8):
                        p = ev.get("parameter")
                        out_lbl = f"1 ({p})" if ev.get("type") == 7 else f"2 ({p})"
                        self._emit_record(rows, base_meta, hcp_mid, hcp_lbl, p, out_lbl, ev.get("cf"))
        return rows

    def fetch_records(self) -> List[Dict[str, Any]]:
        base_url, gr, ref, fc = self._discover_mirror()
        fb_games = self._fetch_topgames_v3(base_url, gr, ref, fc, sport_id=1, count=self.max_football)
        if len(fb_games) < 6:
            ssr_fb = self._fetch_ssr_games(base_url, "football", sport_id=1)
            seen_ids = {g["id"] for g in fb_games}
            for g in ssr_fb:
                if g["id"] not in seen_ids:
                    fb_games.append(g)
                    seen_ids.add(g["id"])

        bk_games = self._fetch_topgames_v3(base_url, gr, ref, fc, sport_id=3, count=self.max_basketball)
        if len(bk_games) < 4:
            ssr_bk = self._fetch_ssr_games(base_url, "basketball", sport_id=3)
            seen_bk = {g["id"] for g in bk_games}
            for g in ssr_bk:
                if g["id"] not in seen_bk:
                    bk_games.append(g)
                    seen_bk.add(g["id"])

        tn_games = self._fetch_topgames_v3(base_url, gr, ref, fc, sport_id=4, count=self.max_tennis)
        vb_games = self._fetch_topgames_v3(base_url, gr, ref, fc, sport_id=6, count=self.max_volleyball)
        selected = (
            fb_games[: self.max_football]
            + bk_games[: self.max_basketball]
            + tn_games[: self.max_tennis]
            + vb_games[: self.max_volleyball]
        )
        if not selected:
            return []

        updated_hm = datetime.now().strftime("%H:%M")
        all_records: List[Dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=10) as pool:
            futures = [
                pool.submit(self._fetch_single_game_deep, base_url, gr, ref, fc, g, updated_hm)
                for g in selected
            ]
            for fut in as_completed(futures):
                try:
                    rows = fut.result()
                    if rows:
                        all_records.extend(rows)
                except Exception:
                    pass
        return all_records


if __name__ == "__main__":
    adapter = XBetAdapter(max_football=12, max_basketball=8)
    records = adapter.fetch_records()
    matches = {r["matchId"] for r in records}
    markets = {r["marketId"] for r in records}
    print(f"[XBetAdapter] Records: {len(records)} | Matches: {len(matches)} | Distinct Catalog Markets: {len(markets)}")
    for sample_mid in sorted(markets)[:20]:
        cnt = sum(1 for r in records if r["marketId"] == sample_mid)
        print(f"  - {sample_mid}: {cnt} odds")
