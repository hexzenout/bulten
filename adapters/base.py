"""
Modular Multi-Source Odds & Prediction Market Engine — Base Adapter & Catalog Mapper.
Loads assets/data/55-odds-terminal-catalog.json and generates the exact 646 deterministic
market IDs used by assets/js/55-odds-terminal.js so all source adapters map 1-to-1.
"""
from __future__ import annotations


import gzip
import json
import os
import re
import subprocess
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent
CATALOG_PATH = REPO_ROOT / "assets" / "data" / "55-odds-terminal-catalog.json"
SNAPSHOT_PATH = REPO_ROOT / "assets" / "data" / "odds-snapshot.json"

DEFAULT_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)


def normalize_text(value: Any) -> str:
    s = str(value or "").lower()
    for src, dst in [
        ("ı", "i"), ("i̇", "i"), ("ğ", "g"), ("ü", "u"),
        ("ş", "s"), ("ö", "o"), ("ç", "c"),
    ]:
        s = s.replace(src, dst)
    s = unicodedata.normalize("NFD", s)
    s = re.sub(r"[\u0300-\u036f]", "", s)
    s = re.sub(r"[’'`´]", "", s)
    s = re.sub(r"[()\[\]{}]", " ", s)
    s = re.sub(r"[\\/_–—-]+", " ", s)
    s = re.sub(r"[^a-z0-9.]+", " ", s)
    cleaned = re.sub(r"\s+", " ", s).strip()
    return TEAM_TR_EN_ALIASES.get(cleaned, cleaned)



TEAM_TR_EN_ALIASES: Dict[str, str] = {
    "almanya": "germany", "hirvatistan": "croatia", "fransa": "france", "isvec": "sweden",
    "ispanya": "spain", "yunanistan": "greece", "sirbistan": "serbia", "turkiye": "turkey",
    "italya": "italy", "hollanda": "netherlands", "polonya": "poland", "macaristan": "hungary",
    "slovenya": "slovenia", "finlandiya": "finland", "estonya": "estonia", "belcika": "belgium",
    "portekiz": "portugal", "ingiltere": "england", "iskocya": "scotland", "galler": "wales",
    "irlanda": "ireland", "kuzey irlanda": "northern ireland", "isvicre": "switzerland",
    "avusturya": "austria", "cekya": "czech republic", "cek cumhuriyeti": "czech republic",
    "danimarka": "denmark", "norvec": "norway", "ukrayna": "ukraine", "romanya": "romania",
    "bulgaristan": "bulgaria", "gurcistan": "georgia", "litvanya": "lithuania", "letonya": "latvia",
    "karadag": "montenegro", "bosna hersek": "bosnia and herzegovina",
    "bosnia herzegovina": "bosnia and herzegovina", "kuzey makedonya": "north macedonia",
    "arnavutluk": "albania", "izlanda": "iceland", "israil": "israel", "rusya": "russia",
    "brezilya": "brazil", "arjantin": "argentina", "abd": "usa", "amerika": "usa",
    "kanada": "canada", "meksika": "mexico", "avustralya": "australia", "yeni zelanda": "new zealand",
    "japonya": "japan", "guney kore": "south korea", "cin": "china", "filipinler": "philippines",
    "misir": "egypt", "nijerya": "nigeria", "tunus": "tunisia", "kamerun": "cameroon",
    "fas": "morocco", "cezayir": "algeria", "fildisi sahili": "ivory coast", "senegal": "senegal",
    "angola": "angola", "guney afrika": "south africa",
    "kizilyildiz": "crvena zvezda", "kizilyildiz belgrad": "crvena zvezda",
    "crvena zvezda meridianbet": "crvena zvezda", "partizan belgrad": "partizan",
    "bayern munih": "bayern munich", "olimpiakos": "olympiacos", "kopenhag": "copenhagen",
    "ea7 emporio armani milan": "olimpia milano", "armani milano": "olimpia milano",
    "virtus segafredo bologna": "virtus bologna", "ldlc asvel": "asvel",
    "as monaco basket": "monaco", "paris basketball": "paris",
}

def normalize_team_name(value: Any) -> str:
    s = normalize_text(value).replace(".", " ")
    s = re.sub(
        r"\b(fc|sk|fk|sc|ac|bc|bk|cf|cd|ud|sd|rc|afc|club|spor|kulubu|belediye|as|sv|vfb|tsg|rb)\b",
        " ",
        s,
    )
    return re.sub(r"\s+", " ", s).strip()


def build_fixture_norm(home: str, away: str) -> str:
    return f"{normalize_team_name(home)}|{normalize_team_name(away)}"


def http_get_text(url: str, headers: Optional[Dict[str, str]] = None, timeout: float = 8.5) -> Optional[str]:
    req_headers = {
        "User-Agent": DEFAULT_UA,
        "Accept": "application/json, text/plain, */*",
        "Accept-Encoding": "gzip",
    }
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            if raw[:2] == b"\x1f\x8b":
                raw = gzip.decompress(raw)
            return raw.decode("utf-8", errors="replace")
    except Exception:
        try:
            cmd = [
                "curl",
                "-sL",
                "--compressed",
                "--max-time",
                str(max(3, int(timeout))),
                "-H",
                f"User-Agent: {req_headers.get('User-Agent', DEFAULT_UA)}",
                "-H",
                f"Accept: {req_headers.get('Accept', 'application/json')}",
            ]
            for hk, hv in (headers or {}).items():
                if hk.lower() not in ("user-agent", "accept", "accept-encoding"):
                    cmd.extend(["-H", f"{hk}: {hv}"])
            cmd.append(url)
            out = subprocess.check_output(cmd, timeout=timeout + 2.5)
            return out.decode("utf-8", errors="replace")
        except Exception:
            return None


def http_get_json(url: str, headers: Optional[Dict[str, str]] = None, timeout: float = 8.5) -> Any:
    txt = http_get_text(url, headers=headers, timeout=timeout)
    if not txt:
        return None
    try:
        return json.loads(txt)
    except Exception:
        return None


def is_timestamp_expired(iso_or_ts: Any, grace_seconds: int = 0) -> bool:
    if iso_or_ts is None or iso_or_ts == "":
        return True
    now_ts = time.time()
    if isinstance(iso_or_ts, (int, float)):
        ts = float(iso_or_ts)
        if ts > 1e12:
            ts /= 1000.0
        return ts <= (now_ts - grace_seconds)
    s = str(iso_or_ts).strip()
    if not s:
        return True
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp() <= (now_ts - grace_seconds)
    except Exception:
        try:
            dt = parsedate_to_datetime(s)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.timestamp() <= (now_ts - grace_seconds)
        except Exception:
            return True


class CatalogMarketMapper:
    """Deterministic replica of 55-odds-terminal.js stableMarketId & alias resolver."""

    def __init__(self, catalog_path: Path = CATALOG_PATH) -> None:
        self.catalog_path = catalog_path
        self.by_id: Dict[str, Dict[str, Any]] = {}
        self.by_norm_label: Dict[Tuple[str, str], Dict[str, Any]] = {}
        self._load()

    @staticmethod
    def _market_slug(name: str) -> str:
        s = normalize_text(name).replace(" ", "_").replace(".", "_")
        s = re.sub(r"_+", "_", s).strip("_")
        return s or "market"

    @classmethod
    def _category_part(cls, cat: Dict[str, Any]) -> str:
        raw = re.sub(r"^v\d+_(football|basket)_?", "", str(cat.get("id") or cat.get("name") or "market"))
        return cls._market_slug(raw)

    @staticmethod
    def _infer_line(label: str) -> Optional[Any]:
        m = re.search(r"\b\d+(?:\.\d+)?\b", str(label or ""))
        if not m:
            return None
        v = float(m.group(0))
        return int(v) if v.is_integer() else v

    @staticmethod
    def _market_side(label: str) -> Optional[str]:
        n = normalize_text(label)
        if "ev sahibi" in n or "takim 1" in n:
            return "home"
        if "deplasman" in n or "takim 2" in n:
            return "away"
        if "her iki takim" in n:
            return "both_teams"
        return None

    @classmethod
    def _stable_market_id(cls, cat: Dict[str, Any], market: Dict[str, Any], idx: int) -> str:
        if market.get("id"):
            return str(market["id"])
        is_basket = cat.get("sport") == "basketball" or "basket" in str(cat.get("id", "")).lower()
        sport = "basket" if is_basket else "football"
        label = str(market.get("label") or market.get("name") or f"market_{idx}")
        norm = normalize_text(label)
        line = cls._infer_line(label)
        side = cls._market_side(label)

        if sport == "football" and "mac sonucu" in norm:
            return "football.result.full_time_1x2"
        if sport == "football" and "ilk yari" in norm and "ev sahibi" in norm and "faul" in norm and "alt ust" in norm:
            return "football.stats.first_half_team1_fouls_ou"
        if sport == "football" and "gol" in norm and "alt ust" in norm and line is not None and not side:
            return f"football.goals.total_{str(line).replace('.', '_')}_ou"
        if sport == "football" and "korner" in norm and "alt ust" in norm and line is not None:
            return f"football.corner.total_{str(line).replace('.', '_')}_ou"
        if sport == "basket" and norm == "mac sonucu":
            return "basket.match_winner"
        if sport == "basket" and "takim 1" in norm and "toplam sayi" in norm and "alt ust" in norm:
            return "basket.team1_points_ou"
        if sport == "basket" and "takim 2" in norm and "toplam sayi" in norm and "alt ust" in norm:
            return "basket.team2_points_ou"
        if sport == "basket" and "toplam sayi" in norm and "alt ust" in norm and not side:
            return "basket.total_points_ou"
        if sport == "basket" and "oyuncu sayi" in norm and "alt ust" in norm:
            return "basket.player_points_ou"
        return f"{sport}.{cls._category_part(cat)}.{cls._market_slug(label)}"

    def _load(self) -> None:
        if not self.catalog_path.exists():
            return
        data = json.loads(self.catalog_path.read_text(encoding="utf-8"))
        seen = set()
        for section, sport_name in [("footballCategories", "football"), ("basketballCategories", "basketball")]:
            for cat in data.get(section, []):
                cid = cat.get("id", "")
                cname = cat.get("name", "")
                for idx, m in enumerate(cat.get("markets", [])):
                    base_id = self._stable_market_id(cat, m, idx)
                    mid = base_id
                    suffix = 2
                    while mid in seen:
                        mid = f"{base_id}_{suffix}"
                        suffix += 1
                    seen.add(mid)
                    label = str(m.get("label") or m.get("name") or mid)
                    entry = {
                        "id": mid,
                        "label": label,
                        "categoryId": cid,
                        "categoryName": cname,
                        "sport": sport_name,
                        "line": m.get("line") if m.get("line") is not None else self._infer_line(label),
                    }
                    self.by_id[mid] = entry
                    self.by_norm_label[(sport_name, normalize_text(label))] = entry

    def resolve(self, market_id: str, fallback_label: str = "", sport: str = "football") -> Tuple[str, str]:
        if market_id in self.by_id:
            item = self.by_id[market_id]
            return item["id"], item["label"]
        key = (sport, normalize_text(fallback_label))
        if key in self.by_norm_label:
            item = self.by_norm_label[key]
            return item["id"], item["label"]
        return market_id, (fallback_label or market_id)


class BaseOddsAdapter(ABC):
    """Abstract base class for all modular sports & prediction market data adapters."""

    source_id: str = "unknown"
    source_name: str = "Unknown"
    source_type: str = "bookmaker"

    def __init__(self, mapper: Optional[CatalogMarketMapper] = None) -> None:
        self.mapper = mapper or CatalogMarketMapper()

    @abstractmethod
    def fetch_records(self) -> List[Dict[str, Any]]:
        """Fetch live normalized odds records mapped to catalog market IDs."""
        raise NotImplementedError
