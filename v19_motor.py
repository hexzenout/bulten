import re

def _is_blocked_youth_football(item: dict) -> bool:
    t_val = str(item.get("t") or "").lower()
    if t_val in ("3", "basketball", "basketbol"):
        return False
    txt = f"{item.get('m') or ''} {item.get('l') or ''}"
    return bool(re.search(r"\b(u23|u21|u19|u18|u17|u16|sub-?23|sub-?21|sub-?19|reserves?|b team)\b", txt, re.I))

U23_YOUTH_RE = re.compile(r"\b(u23|u21|u19|u18|u17|u16|sub-?23|sub-?21|sub-?19|reserves?|b team)\b", re.I)
from adapters.base import normalize_team_name
import os
import json
import time
import urllib.request
import urllib.parse
try:
    import requests
except ImportError:
    class _ShimResp:
        def __init__(self, status, body):
            self.status_code = status
            self._body = body
            self.text = body
        def json(self):
            return json.loads(self._body)
    class _ShimReq:
        @staticmethod
        def get(url, headers=None, timeout=12, params=None):
            if params:
                url = url + ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
            req = urllib.request.Request(url, headers=headers or {})
            try:
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    return _ShimResp(r.status, r.read().decode("utf-8", errors="ignore"))
            except Exception:
                return _ShimResp(500, "{}")
    requests = _ShimReq()
from datetime import datetime, timedelta, timezone

# ============================================================
# V19 RADAR MOTOR - API KALKANI + AKILLI JSON MOTORU
# ============================================================

ODDS_API_POOL = [
    k.strip()
    for k in os.getenv("ODDS_KEYS", "").split(",")
    if k.strip()
]

OUTPUT_FILE = "v19_rapor.json"
TR_TIME_OFFSET = 3
REQUEST_DELAY = 0.6
REQUEST_TIMEOUT = 12

LIGLER = [
    {"k": "soccer_turkey_super_league", "n": "SÜPER LİG", "t": "futbol", "f": "tr", "c": "TÜRKİYE", "vip": 100},
    {"k": "soccer_turkey_1_lig", "n": "1. LİG", "t": "futbol", "f": "tr", "c": "TÜRKİYE", "vip": 85},
    {"k": "soccer_epl", "n": "PREMIER LEAGUE", "t": "futbol", "f": "gb-eng", "c": "İNGİLTERE", "vip": 99},
    {"k": "soccer_spain_la_liga", "n": "LA LIGA", "t": "futbol", "f": "es", "c": "İSPANYA", "vip": 98},
    {"k": "soccer_germany_bundesliga", "n": "BUNDESLIGA", "t": "futbol", "f": "de", "c": "ALMANYA", "vip": 97},
    {"k": "soccer_italy_serie_a", "n": "SERIE A", "t": "futbol", "f": "it", "c": "İTALYA", "vip": 96},
    {"k": "soccer_france_ligue_one", "n": "LIGUE 1", "t": "futbol", "f": "fr", "c": "FRANSA", "vip": 95},

    {"k": "soccer_uefa_champs_league", "n": "CHAMPIONS LEAGUE", "t": "futbol", "f": "eu", "c": "UEFA", "vip": 94},
    {"k": "soccer_uefa_europa_league", "n": "EUROPA LEAGUE", "t": "futbol", "f": "eu", "c": "UEFA", "vip": 93},
    {"k": "soccer_uefa_europa_conference_league", "n": "CONFERENCE LEAGUE", "t": "futbol", "f": "eu", "c": "UEFA", "vip": 92},

    {"k": "soccer_efl_champ", "n": "CHAMPIONSHIP", "t": "futbol", "f": "gb-eng", "c": "İNGİLTERE", "vip": 70},
    {"k": "soccer_netherlands_eredivisie", "n": "EREDIVISIE", "t": "futbol", "f": "nl", "c": "HOLLANDA", "vip": 69},
    {"k": "soccer_portugal_primeira_liga", "n": "PRIMEIRA LIGA", "t": "futbol", "f": "pt", "c": "PORTEKİZ", "vip": 68},
    {"k": "soccer_brazil_campeonato", "n": "BRAZIL SERIE A", "t": "futbol", "f": "br", "c": "BREZİLYA", "vip": 67},
    {"k": "soccer_argentina_primera_division", "n": "ARGENTINA PRIMERA", "t": "futbol", "f": "ar", "c": "ARJANTİN", "vip": 66},
    {"k": "soccer_usa_mls", "n": "MLS", "t": "futbol", "f": "us", "c": "AMERİKA", "vip": 65},

    {"k": "basketball_nba", "n": "NBA", "t": "basketbol", "f": "us", "c": "AMERİKA", "vip": 100},
    {"k": "basketball_euroleague", "n": "EUROLEAGUE", "t": "basketbol", "f": "eu", "c": "AVRUPA", "vip": 99},
    {"k": "basketball_wnba", "n": "WNBA", "t": "basketbol", "f": "us", "c": "AMERİKA", "vip": 90},
    {"k": "basketball_ncaab", "n": "NCAA", "t": "basketbol", "f": "us", "c": "AMERİKA", "vip": 80},
    {"k": "basketball_turkey_bsl", "n": "BSL", "t": "basketbol", "f": "tr", "c": "TÜRKİYE", "vip": 79},
    {"k": "basketball_turkey_kbsl", "n": "KBSL", "t": "basketbol", "f": "tr", "c": "TÜRKİYE", "vip": 78},
    {"k": "basketball_spain_liga_endesa", "n": "LIGA ACB", "t": "basketbol", "f": "es", "c": "İSPANYA", "vip": 78},
    {"k": "basketball_italy_lega_a", "n": "LEGA A", "t": "basketbol", "f": "it", "c": "İTALYA", "vip": 77},
    {"k": "basketball_france_lnb_pro_a", "n": "LNB PRO A", "t": "basketbol", "f": "fr", "c": "FRANSA", "vip": 76},
    {"k": "basketball_germany_bbl", "n": "BBL", "t": "basketbol", "f": "de", "c": "ALMANYA", "vip": 75},
    {"k": "basketball_eurocup", "n": "EUROCUP", "t": "basketbol", "f": "eu", "c": "AVRUPA", "vip": 74},
    {"k": "basketball_champions_league", "n": "BCL", "t": "basketbol", "f": "eu", "c": "AVRUPA", "vip": 73},
    {"k": "basketball_vtb_united_league", "n": "VTB", "t": "basketbol", "f": "ru", "c": "RUSYA", "vip": 72},
    {"k": "basketball_fiba", "n": "FIBA", "t": "basketbol", "f": "eu", "c": "AVRUPA", "vip": 82},
    {"k": "basketball_australia_nbl", "n": "NBL", "t": "basketbol", "f": "au", "c": "AVUSTRALYA", "vip": 76},
    {"k": "basketball_japan_bleague", "n": "B.LEAGUE", "t": "basketbol", "f": "jp", "c": "JAPONYA", "vip": 71},
    {"k": "basketball_taiwan_pleague", "n": "P.LEAGUE+", "t": "basketbol", "f": "tw", "c": "TAYVAN", "vip": 70},
    {"k": "basketball_philippines_pba", "n": "PBA", "t": "basketbol", "f": "ph", "c": "FİLİPİNLER", "vip": 69},
    {"k": "basketball_philippines_mpbl", "n": "MPBL", "t": "basketbol", "f": "ph", "c": "FİLİPİNLER", "vip": 68},
]


class V19Master:
    def __init__(self):
        self.key_index = 0
        self.results = []
        self.logs = []
        self.stats = {self.league_name(lig): 0 for lig in LIGLER}

    def log(self, msg):
        line = f"[{self.tr_now().strftime('%Y-%m-%d %H:%M:%S')}] {msg}"
        print(line)
        self.logs.append(line)

    def tr_now(self):
        return datetime.utcnow() + timedelta(hours=TR_TIME_OFFSET)

    def league_name(self, lig):
        return f"{lig['c']} - {lig['n']}"

    def load_old_json(self):
        if not os.path.exists(OUTPUT_FILE):
            return None

        try:
            with open(OUTPUT_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return None

    def current_key(self):
        if self.key_index >= len(ODDS_API_POOL):
            return None
        return ODDS_API_POOL[self.key_index]

    def fetch_league(self, lig_key):
        while self.key_index < len(ODDS_API_POOL):
            key = self.current_key()

            url = (
                f"https://api.the-odds-api.com/v4/sports/{lig_key}/odds/"
                f"?apiKey={key}&regions=eu&markets=h2h&oddsFormat=decimal"
            )

            try:
                response = requests.get(url, timeout=REQUEST_TIMEOUT)

                remaining = response.headers.get("x-requests-remaining", "?")
                used = response.headers.get("x-requests-used", "?")

                if response.status_code == 200:
                    self.log(f"OK {lig_key} | key#{self.key_index + 1} | remaining={remaining} used={used}")
                    return response.json()

                if response.status_code in [401, 403, 429]:
                    self.log(f"KEY LIMIT/AUTH {lig_key} | status={response.status_code} | key#{self.key_index + 1} değişiyor")
                    self.key_index += 1
                    continue

                self.log(f"API HATA {lig_key} | status={response.status_code} | body={response.text[:150]}")
                return []

            except requests.exceptions.Timeout:
                self.log(f"TIMEOUT {lig_key} | key#{self.key_index + 1}")
                return []

            except Exception as e:
                self.log(f"REQUEST ERROR {lig_key} | {str(e)}")
                return []

        self.log(f"TÜM API KEYLER TÜKENDİ | {lig_key}")
        return []

    def parse_match_time(self, commence_time):
        raw = commence_time.replace("Z", "")
        dt = datetime.strptime(raw, "%Y-%m-%dT%H:%M:%S")
        dt = dt + timedelta(hours=TR_TIME_OFFSET)
        return dt

    def normalize_match(self, lig, match):
        dt = self.parse_match_time(match["commence_time"])
        lig_full_name = self.league_name(lig)

        home = match.get("home_team", "").strip()
        away = match.get("away_team", "").strip()

        if not home or not away:
            return None

        return {
            "t": lig["t"],
            "l": lig_full_name,
            "f": lig["f"],
            "m": f"{home} - {away}",
            "dt": dt.strftime("%Y-%m-%d"),
            "tm": dt.strftime("%H:%M"),
            "vip": lig.get("vip", 0),
        }

    def build_warning_json(self, message):
        today = self.tr_now().strftime("%Y-%m-%d")
        return {
            "up": self.tr_now().strftime("%H:%M"),
            "mode": "warning",
            "veriler": [
                {
                    "t": "futbol",
                    "l": "SİSTEM UYARISI",
                    "f": "un",
                    "m": message,
                    "dt": today,
                    "tm": "00:00",
                    "vip": 0,
                }
            ],
            "sayac": {"SİSTEM UYARISI": 1},
            "logs": self.logs[-50:],
        }

    def sort_results(self):
        self.results.sort(
            key=lambda x: (
                x.get("dt", "9999-99-99"),
                x.get("tm", "99:99"),
                -int(x.get("vip", 0)),
                x.get("l", ""),
            )
        )

    def should_preserve_old_json(self):
        old = self.load_old_json()
        if not old:
            return False

        old_items = old.get("veriler", [])
        if not old_items:
            return False

        return True

    def save_json(self):
        self.results = [r for r in self.results if not _is_blocked_youth_football(r)]
        self.sort_results()

        if len(self.results) == 0:
            if self.should_preserve_old_json():
                self.log("YENİ VERİ BOŞ GELDİ | Eski v19_rapor.json korunuyor.")
                return False

            payload = self.build_warning_json("API VERİSİ BOŞ GELDİ")
        else:
            payload = {
                "up": self.tr_now().strftime("%H:%M"),
                "mode": "fixture",
                "veriler": self.results,
                "sayac": self.stats,
                "logs": self.logs[-80:],
            }

        old = self.load_old_json()

        if old:
            old_compare = {
                "veriler": old.get("veriler", []),
                "sayac": old.get("sayac", {}),
            }
            new_compare = {
                "veriler": payload.get("veriler", []),
                "sayac": payload.get("sayac", {}),
            }

            if old_compare == new_compare:
                self.log("DEĞİŞİKLİK YOK | JSON yeniden yazılmadı.")
                return False

        with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=4)

        self.log(f"JSON GÜNCELLENDİ | toplam maç: {len(self.results)}")
        return True

    def _norm_team_tokens(self, name):
        import unicodedata
        s = str(name or "").replace("İ", "i").replace("ı", "i").lower()
        for a, b in (("ğ", "g"), ("ü", "u"), ("ş", "s"), ("ö", "o"), ("ç", "c")):
            s = s.replace(a, b)
        s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode("ascii")
        out = []
        stop = {"sk", "fk", "fc", "bc", "sc", "ac", "as", "cf", "cd", "club", "sportif", "faaliyetler", "belediye", "belediyesi", "bld", "spor", "basketbol", "basketball", "k", "vs", "de", "la", "el"}
        aliases = {
            "man": "manchester", "utd": "united", "atl": "atletico", "atletico": "atletico",
            "wolves": "wolverhampton", "spurs": "tottenham", "kopenhag": "kobenhavn",
            "munih": "munich", "bayern": "bayern", "psg": "paris", "inter": "internazionale",
            "gladbach": "monchengladbach", "cologne": "koln", "brentford": "brentford", "leeds": "leeds",
            "ipswich": "ipswich", "villa": "villa", "alaves": "alaves", "malaga": "malaga"
        }
        cleaned = "".join(ch if ch.isalnum() else " " for ch in s)
        for tok in cleaned.split():
            tok = aliases.get(tok, tok)
            if len(tok) >= 7 and tok.endswith("spor"):
                tok = tok[:-4]
            if len(tok) >= 3 and tok not in stop:
                out.append(tok)
        return set(out)

    def _tm_mins(self, tm):
        try:
            hh, mm = str(tm or "00:00").split(":")[:2]
            return int(hh) * 60 + int(mm)
        except Exception:
            return 0

    def is_duplicate_in_results(self, lig_name, home, away, dt_str, tm_str):
        h_toks = self._norm_team_tokens(home)
        a_toks = self._norm_team_tokens(away)
        t_mins = self._tm_mins(tm_str)
        for ex in self.results:
            if ex.get("l") != lig_name or ex.get("dt") != dt_str:
                continue
            if abs(self._tm_mins(ex.get("tm")) - t_mins) > 90:
                continue
            ex_m = str(ex.get("m") or "")
            parts = ex_m.split(" - ", 1)
            if len(parts) != 2:
                continue
            eh_toks = self._norm_team_tokens(parts[0])
            ea_toks = self._norm_team_tokens(parts[1])
            h_match = bool(h_toks & eh_toks) or any(t1 in t2 or t2 in t1 for t1 in h_toks for t2 in eh_toks if len(t1) >= 5 and len(t2) >= 5)
            a_match = bool(a_toks & ea_toks) or any(t1 in t2 or t2 in t1 for t1 in a_toks for t2 in ea_toks if len(t1) >= 5 and len(t2) >= 5)
            if h_match and a_match:
                return True
        return False


    def dedupe_tr_en_matches(self):
        merged = {}
        order = []
        for it in self.results:
            if str(it.get('t')) == '1' and U23_YOUTH_RE.search(str(it.get('m') or '')):
                continue
            raw_m = str(it.get("m") or "")
            parts = re.split(r"\s+[–-]\s+", raw_m, maxsplit=1)
            if len(parts) == 2:
                h_norm = normalize_team_name(parts[0])
                a_norm = normalize_team_name(parts[1])
                key = (it.get("t"), it.get("dt"), h_norm, a_norm)
            else:
                key = (it.get("t"), it.get("dt"), normalize_team_name(raw_m))
            if key not in merged:
                merged[key] = it
                order.append(key)
            else:
                cur = merged[key]
                # Prefer Turkish display characters or richer metadata
                has_tr_new = any(c in raw_m for c in "çğıöşüÇĞİÖŞÜ")
                has_tr_cur = any(c in str(cur.get("m") or "") for c in "çğıöşüÇĞİÖŞÜ")
                if (has_tr_new and not has_tr_cur) or (it.get("vip", 0) > cur.get("vip", 0)):
                    merged[key] = it
        self.results = [merged[k] for k in order]
        self.stats = {self.league_name(lig): 0 for lig in LIGLER}
        for it in self.results:
            lg = it.get("l")
            if lg:
                self.stats[lg] = self.stats.get(lg, 0) + 1

    def dedupe_results(self):
        orig = list(self.results)
        self.results = []
        self.stats = {self.league_name(lig): 0 for lig in LIGLER}
        uefa_rename = {
            "AVRUPA - CHAMPIONS LEAGUE": "UEFA - CHAMPIONS LEAGUE",
            "AVRUPA - EUROPA LEAGUE": "UEFA - EUROPA LEAGUE",
            "AVRUPA - CONFERENCE LEAGUE": "UEFA - CONFERENCE LEAGUE",
        }
        non_uefa_clubs = ("zamalek", "esperance", "pyramids", "berkane", "petro atl", "al hilal", "colombe", "horoya", "wiliete", "club africain", "maghrib", "nouadhibou")
        for item in orig:
            if item.get("l") in uefa_rename:
                item["l"] = uefa_rename[item["l"]]
            m_low = str(item.get("m") or "").lower()
            if item.get("l") == "UEFA - CHAMPIONS LEAGUE" and any(c in m_low for c in non_uefa_clubs):
                continue
            if any(bad in m_low for bad in ("özel bahis", "haftalık bahis", "şampiyon", "gol kralı")):
                continue
            if item.get("t") == 1 and re.search(r"\b(u23|u21|u19|u18|u17|u16|sub-?23|sub-?21|sub-?19|reserves?|b team)\b", m_low):
                continue
            if item.get("l") not in ("TÜRKİYE - KBSL", "AMERİKA - WNBA"):
                if any(w in m_low for w in ("(k)", "(w)", "kadın", "women")):
                    continue
            parts = str(item.get("m") or "").split(" - ", 1)
            if len(parts) == 2 and self.is_duplicate_in_results(item.get("l"), parts[0], parts[1], item.get("dt"), item.get("tm")):
                continue
            self.results.append(item)
            l = item.get("l")
            if l:
                self.stats[l] = self.stats.get(l, 0) + 1

    def supplement_from_iddaa_and_espn(self):
        lig_by_name = {self.league_name(l): l for l in LIGLER}

        def add_match(lig_name, home, away, dt_str, tm_str, is_nesine=False):
            lig = lig_by_name.get(lig_name)
            if not lig or not home or not away:
                return
            joined = f"{home} {away}".lower()
            if any(bad in joined for bad in ("özel bahis", "haftalık bahis", "şampiyon", "gol kralı")):
                return
            if lig_name not in ("TÜRKİYE - KBSL", "AMERİKA - WNBA"):
                if any(w in joined for w in ("(k)", "(w)", "kadın", "women")):
                    return
            if self.is_duplicate_in_results(lig_name, home, away, dt_str, tm_str):
                return
            title = f"{home} - {away}"
            entry = {
                "t": lig["t"],
                "l": lig_name,
                "f": lig["f"],
                "m": title,
                "dt": dt_str,
                "tm": tm_str,
                "vip": lig["vip"],
            }
            if is_nesine:
                entry["nesine"] = 1
            self.results.append(entry)
            self.stats[lig_name] = self.stats.get(lig_name, 0) + 1

        # 0. Nesine official full bulletin (zero-key, quota-free, fastest & widest TR+Global coverage)
        NESINE_COMP_RULES = [
            ("türkiye süper lig", "TÜRKİYE - SÜPER LİG", 1),
            ("türkiye 1. lig", "TÜRKİYE - 1. LİG", 1),
            ("ingiltere premier", "İNGİLTERE - PREMIER LEAGUE", 1),
            ("ingiltere championship", "İNGİLTERE - CHAMPIONSHIP", 1),
            ("ispanya la liga", "İSPANYA - LA LIGA", 1),
            ("almanya bundesliga", "ALMANYA - BUNDESLIGA", 1),
            ("italya serie a", "İTALYA - SERIE A", 1),
            ("fransa ligue 1", "FRANSA - LIGUE 1", 1),
            ("hollanda eredivisie", "HOLLANDA - EREDIVISIE", 1),
            ("portekiz", "PORTEKİZ - PRIMEIRA LIGA", 1),
            ("brezilya serie a", "BREZİLYA - BRAZIL SERIE A", 1),
            ("arjantin premier", "ARJANTİN - ARGENTINA PRIMERA", 1),
            ("arjantin primera", "ARJANTİN - ARGENTINA PRIMERA", 1),
            ("arjantin profesyonel", "ARJANTİN - ARGENTINA PRIMERA", 1),
            ("abd mls", "AMERİKA - MLS", 1),
            ("abd major lig", "AMERİKA - MLS", 1),
            ("uefa şampiyonlar ligi", "UEFA - CHAMPIONS LEAGUE", 1),
            ("uefa avrupa ligi", "UEFA - EUROPA LEAGUE", 1),
            ("uefa konferans ligi", "UEFA - CONFERENCE LEAGUE", 1),
            ("avrupa konferans ligi", "UEFA - CONFERENCE LEAGUE", 1),
            ("nba", "AMERİKA - NBA", 2),
            ("abd kolej basketbol", "AMERİKA - NCAA", 2),
            ("euroleague", "AVRUPA - EUROLEAGUE", 2),
            ("türkiye basketbol süper", "TÜRKİYE - BSL", 2),
            ("türkiye sigorta basketbol", "TÜRKİYE - BSL", 2),
            ("türkiye kadınlar süper lig", "TÜRKİYE - KBSL", 2),
            ("kadınlar basketbol süper", "TÜRKİYE - KBSL", 2),
            ("ispanya acb", "İSPANYA - LIGA ACB", 2),
            ("ispanya basketbol ligi", "İSPANYA - LIGA ACB", 2),
            ("italya serie a", "İTALYA - LEGA A", 2),
            ("italya basketbol", "İTALYA - LEGA A", 2),
            ("fransa pro a", "FRANSA - LNB PRO A", 2),
            ("fransa lnb", "FRANSA - LNB PRO A", 2),
            ("almanya bbl", "ALMANYA - BBL", 2),
            ("eurocup", "AVRUPA - EUROCUP", 2),
            ("basketbol şampiyonlar ligi", "AVRUPA - BCL", 2),
            ("vtb", "RUSYA - VTB", 2),
            ("japonya b1", "JAPONYA - B.LEAGUE", 2),
            ("japonya b.league", "JAPONYA - B.LEAGUE", 2),
            ("avustralya nbl", "AVUSTRALYA - NBL", 2),
            ("tayvan p", "TAYVAN - P.LEAGUE+", 2),
            ("filipinler pba", "FİLİPİNLER - PBA", 2),
            ("filipinler mpbl", "FİLİPİNLER - MPBL", 2),
            ("fiba", "AVRUPA - FIBA", 2),
        ]
        try:
            nr = requests.get("https://cdnbulten.nesine.com/api/bulten/getprebultenfull", headers={"User-Agent": "Mozilla/5.0"}, timeout=15)
            if nr.status_code == 200:
                nj = nr.json()
                sg = nj.get("sg") or {}
                nsn = nj.get("nsn") or {}
                bc_ids = set()
                for bc in (nsn.get("nsnBroadcasts") or []):
                    if bc.get("W") or bc.get("M"):
                        if bc.get("E") is not None:
                            bc_ids.add(bc.get("E"))
                        if bc.get("NID") is not None:
                            bc_ids.add(bc.get("NID"))
                lmap = {x.get("LID"): x.get("N", "") for x in (sg.get("LA") or [])}
                self.nesine_stream_events = []
                for ev in (sg.get("EA") or []):
                    d_raw = str(ev.get("D") or "")
                    t_raw = str(ev.get("T") or "00:00")
                    parts = d_raw.split(".")
                    dt_str = f"{parts[2]}-{parts[1].zfill(2)}-{parts[0].zfill(2)}" if len(parts) == 3 else ""
                    is_nesine_stream = (ev.get("C") in bc_ids or ev.get("NID") in bc_ids)
                    if is_nesine_stream:
                        self.nesine_stream_events.append({
                            "home": ev.get("HN", ""),
                            "away": ev.get("AN", ""),
                            "dt": dt_str,
                            "tm": t_raw
                        })
                    ev_type = ev.get("TYPE")
                    if ev_type not in (1, 2):
                        continue
                    cname = lmap.get(ev.get("LC"), "")
                    clow = cname.lower()
                    if ("kadın" in clow and "türkiye kadınlar süper lig" not in clow and "kadınlar basketbol süper" not in clow) or "amatör" in clow:
                        continue
                    target_lig = None
                    for needle, lig_name, expected_st in NESINE_COMP_RULES:
                        if ev_type == expected_st and needle in clow:
                            target_lig = lig_name
                            break
                    if not target_lig or not dt_str:
                        continue
                    add_match(target_lig, ev.get("HN", ""), ev.get("AN", ""), dt_str, t_raw, is_nesine=is_nesine_stream)
        except Exception as e:
            self.log(f"NESINE FALLBACK HATASI | {e}")

        # 1. Iddaa official bulletin (zero-key, quota-free) covering ALL football & basketball leagues
        IDDAA_COMP_RULES = [
            ("türkiye süper lig", "TÜRKİYE - SÜPER LİG", 1),
            ("türkiye 1. lig", "TÜRKİYE - 1. LİG", 1),
            ("ingiltere premier", "İNGİLTERE - PREMIER LEAGUE", 1),
            ("ingiltere championship", "İNGİLTERE - CHAMPIONSHIP", 1),
            ("ispanya la liga", "İSPANYA - LA LIGA", 1),
            ("almanya bundesliga", "ALMANYA - BUNDESLIGA", 1),
            ("italya serie a", "İTALYA - SERIE A", 1),
            ("fransa ligue 1", "FRANSA - LIGUE 1", 1),
            ("hollanda eredivisie", "HOLLANDA - EREDIVISIE", 1),
            ("portekiz", "PORTEKİZ - PRIMEIRA LIGA", 1),
            ("brezilya serie a", "BREZİLYA - BRAZIL SERIE A", 1),
            ("arjantin premier", "ARJANTİN - ARGENTINA PRIMERA", 1),
            ("arjantin primera", "ARJANTİN - ARGENTINA PRIMERA", 1),
            ("arjantin profesyonel", "ARJANTİN - ARGENTINA PRIMERA", 1),
            ("abd mls", "AMERİKA - MLS", 1),
            ("uefa şampiyonlar ligi", "UEFA - CHAMPIONS LEAGUE", 1),
            ("uefa avrupa ligi", "UEFA - EUROPA LEAGUE", 1),
            ("uefa konferans ligi", "UEFA - CONFERENCE LEAGUE", 1),
            ("avrupa konferans ligi", "UEFA - CONFERENCE LEAGUE", 1),
            ("abd amerika basketbol", "AMERİKA - NBA", 2),
            ("abd kolej basketbol", "AMERİKA - NCAA", 2),
            ("euroleague", "AVRUPA - EUROLEAGUE", 2),
            ("türkiye basketbol süper", "TÜRKİYE - BSL", 2),
            ("türkiye sigorta basketbol", "TÜRKİYE - BSL", 2),
            ("kadınlar basketbol süper", "TÜRKİYE - KBSL", 2),
            ("kbsl", "TÜRKİYE - KBSL", 2),
            ("ispanya acb", "İSPANYA - LIGA ACB", 2),
            ("ispanya basketbol ligi", "İSPANYA - LIGA ACB", 2),
            ("italya serie a", "İTALYA - LEGA A", 2),
            ("italya basketbol", "İTALYA - LEGA A", 2),
            ("fransa pro a", "FRANSA - LNB PRO A", 2),
            ("fransa lnb", "FRANSA - LNB PRO A", 2),
            ("almanya bbl", "ALMANYA - BBL", 2),
            ("eurocup", "AVRUPA - EUROCUP", 2),
            ("basketbol şampiyonlar ligi", "AVRUPA - BCL", 2),
            ("vtb", "RUSYA - VTB", 2),
            ("japonya b1", "JAPONYA - B.LEAGUE", 2),
            ("japonya b.league", "JAPONYA - B.LEAGUE", 2),
            ("avustralya nbl", "AVUSTRALYA - NBL", 2),
            ("tayvan p", "TAYVAN - P.LEAGUE+", 2),
            ("filipinler pba", "FİLİPİNLER - PBA", 2),
            ("filipinler mpbl", "FİLİPİNLER - MPBL", 2),
            ("fiba", "AVRUPA - FIBA", 2),
        ]
        try:
            headers = {"User-Agent": "Mozilla/5.0"}
            cr = requests.get("https://sportsbookv2.iddaa.com/sportsbook/competitions", headers=headers, timeout=12)
            cmap = {c["i"]: c.get("n", "") for c in (cr.json().get("data") or [])} if cr.status_code == 200 else {}
            for st in (1, 2):
                er = requests.get(f"https://sportsbookv2.iddaa.com/sportsbook/events?st={st}&type=0&version=0", headers=headers, timeout=12)
                if er.status_code != 200:
                    continue
                for ev in (er.json().get("data") or {}).get("events") or []:
                    cname = cmap.get(ev.get("ci"), "")
                    clow = cname.lower()
                    if ("kadın" in clow and "kadınlar basketbol süper" not in clow and "kbsl" not in clow) or "amatör" in clow:
                        continue
                    target_lig = None
                    for needle, lig_name, expected_st in IDDAA_COMP_RULES:
                        if st == expected_st and needle in clow:
                            target_lig = lig_name
                            break
                    if not target_lig:
                        continue
                    ts = ev.get("d")
                    if not ts:
                        continue
                    dt_tr = datetime.fromtimestamp(int(ts), tz=timezone.utc) + timedelta(hours=TR_TIME_OFFSET)
                    add_match(target_lig, ev.get("hn", ""), ev.get("an", ""), dt_tr.strftime("%Y-%m-%d"), dt_tr.strftime("%H:%M"))
        except Exception as e:
            self.log(f"IDDAA FALLBACK HATASI | {e}")

        # 2. ESPN public scoreboard fallback (zero-key, quota-free) + foreign broadcast collector
        self.espn_broadcasts = []
        ESPN_FALLBACKS = [
            ("TÜRKİYE - SÜPER LİG", "https://site.api.espn.com/apis/site/v2/sports/soccer/tur.1/scoreboard"),
            ("İNGİLTERE - PREMIER LEAGUE", "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard"),
            ("İSPANYA - LA LIGA", "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard"),
            ("ALMANYA - BUNDESLIGA", "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard"),
            ("İTALYA - SERIE A", "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard"),
            ("FRANSA - LIGUE 1", "https://site.api.espn.com/apis/site/v2/sports/soccer/fra.1/scoreboard"),
            ("UEFA - CHAMPIONS LEAGUE", "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard"),
            ("UEFA - EUROPA LEAGUE", "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa/scoreboard"),
            ("UEFA - CONFERENCE LEAGUE", "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa.conf/scoreboard"),
            ("AMERİKA - NBA", "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"),
            ("AMERİKA - NCAA", "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard"),
            ("AVUSTRALYA - NBL", "https://site.api.espn.com/apis/site/v2/sports/basketball/nbl/scoreboard"),
            ("AMERİKA - WNBA", "https://site.api.espn.com/apis/site/v2/sports/basketball/wnba/scoreboard"),
        ]
        for lig_name, url in ESPN_FALLBACKS:
            try:
                r = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=10)
                if r.status_code != 200:
                    continue
                for ev in (r.json().get("events") or []):
                    comp = (ev.get("competitions") or [{}])[0]
                    competitors = comp.get("competitors") or []
                    home = next((c.get("team", {}).get("displayName") for c in competitors if c.get("homeAway") == "home"), "")
                    away = next((c.get("team", {}).get("displayName") for c in competitors if c.get("homeAway") == "away"), "")
                    date_iso = ev.get("date")
                    if not home or not away or not date_iso:
                        continue
                    dt_utc = datetime.fromisoformat(date_iso.replace("Z", "+00:00"))
                    dt_tr = dt_utc + timedelta(hours=TR_TIME_OFFSET)
                    dt_s = dt_tr.strftime("%Y-%m-%d")
                    bcs = comp.get("broadcasts") or []
                    bc_names = []
                    for b in bcs:
                        for nm in (b.get("names") or []):
                            if nm and nm not in bc_names:
                                bc_names.append(nm)
                    if bc_names:
                        self.espn_broadcasts.append({
                            "home": home, "away": away, "dt": dt_s, "tv": bc_names[0]
                        })
                    today_s = self.tr_now().strftime("%Y-%m-%d")
                    if self.stats.get(lig_name, 0) == 0 or dt_s == today_s:
                        add_match(lig_name, home, away, dt_s, dt_tr.strftime("%H:%M"))
            except Exception as e:
                self.log(f"ESPN FALLBACK HATASI | {lig_name} | {e}")

        # 3. Flashscore full daily fixture feed (Football + Basketball, today + next 2 days)
        # Covers finished, live, and upcoming matches across ALL leagues (KBSL, BSL, Süper Lig, 1. Lig, NBA, EuroLeague, etc.)
        FLASHSCORE_LEAGUE_EXACT = {
            (1, "turkey: super lig"): "TÜRKİYE - SÜPER LİG",
            (1, "turkey: 1. lig"): "TÜRKİYE - 1. LİG",
            (1, "england: premier league"): "İNGİLTERE - PREMIER LEAGUE",
            (1, "england: championship"): "İNGİLTERE - CHAMPIONSHIP",
            (1, "spain: laliga"): "İSPANYA - LA LIGA",
            (1, "germany: bundesliga"): "ALMANYA - BUNDESLIGA",
            (1, "italy: serie a"): "İTALYA - SERIE A",
            (1, "france: ligue 1"): "FRANSA - LIGUE 1",
            (1, "netherlands: eredivisie"): "HOLLANDA - EREDIVISIE",
            (1, "portugal: liga portugal"): "PORTEKİZ - PRIMEIRA LIGA",
            (1, "brazil: serie a"): "BREZİLYA - BRAZIL SERIE A",
            (1, "brazil: serie a betano"): "BREZİLYA - BRAZIL SERIE A",
            (1, "argentina: liga profesional"): "ARJANTİN - ARGENTINA PRIMERA",
            (1, "argentina: torneo betano"): "ARJANTİN - ARGENTINA PRIMERA",
            (1, "usa: mls"): "AMERİKA - MLS",
            (1, "europe: champions league"): "UEFA - CHAMPIONS LEAGUE",
            (1, "europe: europa league"): "UEFA - EUROPA LEAGUE",
            (1, "europe: conference league"): "UEFA - CONFERENCE LEAGUE",
            (3, "usa: nba"): "AMERİKA - NBA",
            (3, "usa: wnba"): "AMERİKA - WNBA",
            (3, "usa: ncaa"): "AMERİKA - NCAA",
            (3, "europe: euroleague"): "AVRUPA - EUROLEAGUE",
            (3, "europe: eurocup"): "AVRUPA - EUROCUP",
            (3, "europe: champions league"): "AVRUPA - BCL",
            (3, "turkey: super lig"): "TÜRKİYE - BSL",
            (3, "turkey: kbsl women"): "TÜRKİYE - KBSL",
            (3, "spain: acb"): "İSPANYA - LIGA ACB",
            (3, "italy: lega a"): "İTALYA - LEGA A",
            (3, "france: lnb"): "FRANSA - LNB PRO A",
            (3, "germany: bbl"): "ALMANYA - BBL",
            (3, "russia: vtb united league"): "RUSYA - VTB",
            (3, "australia: nbl"): "AVUSTRALYA - NBL",
            (3, "japan: b.league one"): "JAPONYA - B.LEAGUE",
            (3, "japan: b.league"): "JAPONYA - B.LEAGUE",
            (3, "taiwan: p.league+"): "TAYVAN - P.LEAGUE+",
            (3, "philippines: pba"): "FİLİPİNLER - PBA",
            (3, "philippines: mpbl"): "FİLİPİNLER - MPBL",
        }
        try:
            fs_hdr = {"User-Agent": "Mozilla/5.0", "x-fsign": "SW9D1eZo"}
            for sport_id in (1, 3):
                for day_off in (0, 1, 2):
                    fr = requests.get(f"https://global.flashscore.ninja/2/x/feed/f_{sport_id}_{day_off}_3_en_1", headers=fs_hdr, timeout=10)
                    if fr.status_code != 200 or len(fr.text) < 20:
                        continue
                    for seg in fr.text.split("~ZA÷")[1:]:
                        raw_l = seg.split("¬", 1)[0].strip()
                        base_l = raw_l.split(" - ", 1)[0].strip().lower()
                        target_lig = FLASHSCORE_LEAGUE_EXACT.get((sport_id, base_l))
                        if not target_lig and sport_id == 3 and "world cup" in base_l and "women" not in base_l:
                            target_lig = "AVRUPA - FIBA"
                        if not target_lig:
                            continue
                        for blk in seg.split("~AA÷")[1:]:
                            flds = {}
                            for part in blk.split("¬"):
                                if "÷" in part:
                                    k, v = part.split("÷", 1)
                                    flds[k] = v
                            hn = flds.get("AE", "").strip()
                            an = flds.get("AF", "").strip()
                            ad = flds.get("AD", "")
                            if not hn or not an or not ad.isdigit():
                                continue
                            dt_tr = datetime.fromtimestamp(int(ad), tz=timezone.utc) + timedelta(hours=TR_TIME_OFFSET)
                            add_match(target_lig, hn, an, dt_tr.strftime("%Y-%m-%d"), dt_tr.strftime("%H:%M"))
        except Exception as e:
            self.log(f"FLASHSCORE FIXTURE HATASI | {e}")

    def _is_youth_or_women_text(self, txt):
        low = f" {str(txt or '').lower()} "
        youth_markers = (" u19", " u20", " u21", " u23", " u18", " u17", " (u19)", " (u21)", " (u23)", " b ", " ii ", " rezerv", " paf ", " youth", " gelişim")
        women_markers = (" (k)", " (w)", " kadın", " kadin", " women", " bayan", " kbsl", " wnba")
        is_youth = any(m in low for m in youth_markers)
        is_women = any(m in low for m in women_markers)
        return is_youth, is_women

    def _normalize_tv_name(self, raw_name):
        s = str(raw_name or "").strip()
        if not s:
            return ""
        low = s.lower()
        blocked = (
            "yayın yok", "yayin yok", "yarıştayız", "yaristayiz", "gt world", "yaay",
            "fb tv", "fbtv", "gs tv", "gstv", "bjk tv", "bjktv", "ts tv", "tstv",
            "radyo", "radio", "digiturk", "d-smart", "idman tv", "idmantv", "cbc sport"
        )
        if any(b in low for b in blocked):
            return ""
        # Canonical Turkish & global channel names
        if "bein sports haber" in low:
            return "beIN Sports Haber"
        if "bein sports max 1" in low:
            return "beIN Sports Max 1"
        if "bein sports max 2" in low:
            return "beIN Sports Max 2"
        if "bein connect" in low:
            return "beIN Connect"
        for n in ("1", "2", "3", "4", "5"):
            if f"bein sports {n}" in low:
                return f"beIN Sports {n}"
        if "s sport plus" in low:
            return "S Sport Plus"
        if "s sport 2" in low:
            return "S Sport 2"
        if low in ("s sport", "s sport 1"):
            return "S Sport"
        if "trt spor yıldız" in low or "trt spor yildiz" in low:
            return "TRT Spor Yıldız"
        if "trt spor" in low:
            return "TRT Spor"
        if "trt avaz" in low:
            return "TRT Avaz"
        if "trt türk" in low or "trt turk" in low:
            return "TRT Türk"
        if low in ("trt 1", "trt1"):
            return "TRT 1"
        if "ht spor" in low:
            return "HT Spor"
        if "a spor" in low or "aspor" in low:
            return "A Spor"
        if low == "atv":
            return "ATV"
        if "tv8,5" in low or "tv8.5" in low or "tv 8.5" in low:
            return "TV8.5"
        if "tbf tv" in low:
            return "TBF TV Youtube"
        if "spor smart" in low or "smart spor" in low:
            if "2" in low:
                return "Spor Smart 2"
            return "Spor Smart"
        if "tivibu spor" in low:
            for n in ("1", "2", "3", "4"):
                if n in low:
                    return f"Tivibu Spor {n}"
            return "Tivibu Spor"
        if "exxen" in low:
            return "Exxen"
        if "tabii" in low:
            return "Tabii Spor"
        if "prime video" in low:
            return "Prime Video"
        if "idman tv" in low:
            return "Idman TV"
        if "cbc sport" in low:
            return "CBC Sport"
        return s

    def _match_pair_fuzzy(self, m_title, h2, a2, lig_name="", extra_txt=""):
        parts = str(m_title or "").split(" - ", 1)
        if len(parts) != 2:
            return False
        iy, iw = self._is_youth_or_women_text(f"{lig_name} {m_title}")
        cy, cw = self._is_youth_or_women_text(f"{h2} {a2} {extra_txt}")
        if iy != cy or (not iw and cw):
            return False
        h1, a1 = self._norm_team_tokens(parts[0]), self._norm_team_tokens(parts[1])
        ht, at = self._norm_team_tokens(h2), self._norm_team_tokens(a2)
        if not h1 or not a1 or not ht or not at:
            return False
        hm = bool(h1 & ht) or any(x in y or y in x for x in h1 for y in ht if len(x) >= 5 and len(y) >= 5)
        am = bool(a1 & at) or any(x in y or y in x for x in a1 for y in at if len(x) >= 5 and len(y) >= 5)
        return hm and am

    def enrich_tv_channels(self):
        import re as _re
        import datetime
        from concurrent.futures import ThreadPoolExecutor, as_completed
        headers = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"}

        # 0. sporekrani.com - Full Turkish sports TV schedule (Süper Lig, 1. Lig, Premier, La Liga, Serie A, BSL, KBSL, NBA, etc.)
        sporekrani_matches = []
        try:
            today = datetime.date.today()
            dates = [(today + datetime.timedelta(days=i)).strftime("%Y-%m-%d") for i in range(4)]
            for d_str in dates:
                url = f"https://www.sporekrani.com/home/day/{d_str}" if d_str != today.strftime("%Y-%m-%d") else "https://www.sporekrani.com/"
                try:
                    r = requests.get(url, headers=headers, timeout=8)
                    if r.status_code != 200:
                        continue
                    idx = r.text.find("window.__INITIAL_STATE__=")
                    if idx == -1:
                        continue
                    start_idx = idx + len("window.__INITIAL_STATE__=")
                    end_idx = r.text.find(";document.currentScript", start_idx)
                    raw = r.text[start_idx:end_idx].strip()
                    if raw.endswith(";"):
                        raw = raw[:-1]
                    common = json.loads(raw).get("common", {})
                    channels = common.get("eventChannels", {})
                    rows = common.get("eventRows", [])
                    for row in rows:
                        if row.get("sport_name") in ("Futbol", "Basketbol"):
                            ch_ids = row.get("channels", [])
                            ch_names = []
                            for cid in ch_ids:
                                nm = self._normalize_tv_name(channels.get(str(cid), {}).get("name", ""))
                                if nm and nm not in ch_names:
                                    ch_names.append(nm)
                            if not ch_names:
                                continue
                            dt_val = str(row.get("date_time", ""))
                            row_title = str(row.get("name") or "")
                            h_name = row.get("home_name") or (row_title.split(" - ")[0] if " - " in row_title else "")
                            a_name = row.get("away_name") or (row_title.split(" - ")[1] if " - " in row_title else "")
                            comp_txt = f"{row.get('tournament_name', '')} {row_title}"
                            sporekrani_matches.append({
                                "t": "futbol" if row.get("sport_name") == "Futbol" else "basketbol",
                                "home": h_name,
                                "away": a_name,
                                "extra": comp_txt,
                                "dt": dt_val[:10],
                                "tm": dt_val[11:16],
                                "tvs": ch_names[:4]
                            })
                except Exception:
                    pass
        except Exception as e:
            self.log(f"SPOREKRANI HATASI | {e}")

        # 0b. Flashscore official TV broadcast feed + today's live/final scores (Football + Basketball)
        flashscore_tur_tv = []
        flashscore_foreign_tv = []
        flashscore_scores = []
        try:
            fs_headers = dict(headers)
            fs_headers["x-fsign"] = "SW9D1eZo"
            preferred_foreign = (
                "prime video", "espn", "nba tv", "tnt sports", "sky sports",
                "dazn", "canal+", "disney+", "fiba tv", "euroleague tv",
                "cbs", "nbc", "abc", "movistar", "sport tv", "arena sport"
            )
            now_unix = int(time.time())

            def parse_fs_min(sport_id, ac, ao):
                if ac in ("3", "10", "11"):
                    return "MS"
                if ac == "38":
                    return "İY"
                if sport_id == 3:
                    return {"22": "1Ç", "23": "2Ç", "24": "3Ç", "25": "4Ç", "26": "UZ", "46": "UZ"}.get(ac, "CANLI")
                ao_i = int(ao) if str(ao or "").isdigit() else 0
                if ac == "12":
                    return f"{max(1, min(45, (now_unix - ao_i) // 60 + 1))}'" if ao_i > 0 else "1Y"
                if ac == "13":
                    return f"{max(46, min(90, (now_unix - ao_i) // 60 + 46))}'" if ao_i > 0 else "2Y"
                if ac in ("46", "47"):
                    return "UZ"
                return "CANLI"

            def fetch_fs_day(sport_day):
                sport_id, day_off = sport_day
                t_kind = "futbol" if sport_id == 1 else "basketbol"
                url = f"https://global.flashscore.ninja/2/x/feed/f_{sport_id}_{day_off}_3_en_1"
                tur_out, for_out, sc_out = [], [], []
                try:
                    fr = requests.get(url, headers=fs_headers, timeout=10)
                    if fr.status_code != 200 or len(fr.text) < 20:
                        return tur_out, for_out, sc_out
                    for blk in fr.text.split("~AA÷")[1:]:
                        flds = {}
                        for part in blk.split("¬"):
                            if "÷" in part:
                                k, v = part.split("÷", 1)
                                flds[k] = v
                        home_n = flds.get("AE", "").strip()
                        away_n = flds.get("AF", "").strip()
                        if not home_n or not away_n:
                            continue
                        ad_ts = flds.get("AD", "")
                        dt_s = ""
                        tm_s = ""
                        if ad_ts.isdigit():
                            dt_tr = datetime.datetime.fromtimestamp(int(ad_ts), tz=timezone.utc) + timedelta(hours=TR_TIME_OFFSET)
                            dt_s = dt_tr.strftime("%Y-%m-%d")
                            tm_s = dt_tr.strftime("%H:%M")
                        if day_off == 0 and flds.get("AB") in ("2", "3") and flds.get("AG") is not None and flds.get("AH") is not None:
                            st_val = "live" if flds.get("AB") == "2" else "ft"
                            mn_val = "MS" if st_val == "ft" else parse_fs_min(sport_id, flds.get("AC", ""), flds.get("AO", ""))
                            sc_out.append({
                                "t": t_kind, "home": home_n, "away": away_n, "dt": dt_s,
                                "sc": f"{flds.get('AG')} - {flds.get('AH')}", "st": st_val, "mn": mn_val
                            })
                        al_raw = flds.get("AL")
                        if not al_raw:
                            continue
                        try:
                            tv_list = (json.loads(al_raw).get("1") or [])
                        except Exception:
                            continue
                        if not tv_list:
                            continue
                        tur_names = []
                        for_names = []
                        for entry in tv_list:
                            bn = str(entry.get("BN") or "").strip()
                            if not bn:
                                continue
                            if "(Tur)" in bn:
                                clean = self._normalize_tv_name(_re.sub(r"\s*\(Tur\)\s*", "", bn).strip())
                                if clean and clean not in tur_names:
                                    tur_names.append(clean)
                            else:
                                if bn not in for_names:
                                    for_names.append(bn)
                        if tur_names:
                            tur_out.append({
                                "t": t_kind, "home": home_n, "away": away_n,
                                "dt": dt_s, "tm": tm_s, "tvs": tur_names[:4]
                            })
                        elif for_names:
                            chosen = ""
                            for pref in preferred_foreign:
                                for cand in for_names:
                                    if pref in cand.lower():
                                        chosen = cand
                                        break
                                if chosen:
                                    break
                            if not chosen:
                                chosen = for_names[0]
                            chosen_clean = self._normalize_tv_name(_re.sub(r"\s*\([A-Za-z]{2,4}\)\s*$", "", chosen).strip())
                            if chosen_clean:
                                for_out.append({
                                    "t": t_kind, "home": home_n, "away": away_n,
                                    "dt": dt_s, "tm": tm_s, "tv": chosen_clean
                                })
                except Exception:
                    pass
                return tur_out, for_out, sc_out

            fs_pairs = [(sp, d) for sp in (1, 3) for d in range(5)]
            with ThreadPoolExecutor(max_workers=6) as pool:
                for tur_res, for_res, sc_res in pool.map(fetch_fs_day, fs_pairs):
                    flashscore_tur_tv.extend(tur_res)
                    flashscore_foreign_tv.extend(for_res)
                    flashscore_scores.extend(sc_res)
            self.log(f"FLASHSCORE TV | TR: {len(flashscore_tur_tv)} | Yabancı: {len(flashscore_foreign_tv)} | Skor: {len(flashscore_scores)}")
        except Exception as e:
            self.log(f"FLASHSCORE TV HATASI | {e}")

        # 1. Mackolik Program + Match/Default.aspx "Tv Yayını"
        mackolik_tv_by_idx = {}
        try:
            pr = requests.get("https://arsiv.mackolik.com/Program/Program.aspx?st=1", headers=headers, timeout=12)
            if pr.status_code == 200:
                rows = _re.findall(r"popTeam\(\d+\)[^>]*>(.*?)<.*?popMatch\((\d+),.*?popTeam\(\d+\)[^>]*>(.*?)<", pr.text, _re.S)
                mk_rows = [
                    (_re.sub(r"<[^>]+>", "", h).strip(), mid, _re.sub(r"<[^>]+>", "", a).strip())
                    for h, mid, a in rows
                ]
                tasks = {}
                for idx, item in enumerate(self.results):
                    if item.get("t") != "futbol":
                        continue
                    for hs, mid, as_ in mk_rows:
                        if self._match_pair_fuzzy(item.get("m"), hs, as_):
                            tasks[idx] = mid
                            break

                def fetch_mk_tv(idx_mid):
                    idx, mid = idx_mid
                    try:
                        mr = requests.get(f"https://arsiv.mackolik.com/Match/Default.aspx?id={mid}", headers=headers, timeout=7)
                        if mr.status_code != 200:
                            return idx, ""
                        m = _re.search(r'title="Tv Yayını"[^>]*>(.*?)</div>', mr.text, _re.S | _re.I)
                        if not m:
                            return idx, ""
                        raw_tv = _re.sub(r"\s+", " ", _re.sub(r"<[^>]+>|&nbsp;", " ", m.group(1))).strip()
                        return idx, raw_tv
                    except Exception:
                        return idx, ""

                with ThreadPoolExecutor(max_workers=16) as pool:
                    sorted_pairs = sorted(tasks.items(), key=lambda kv: self.results[kv[0]].get("dt", "9999"))
                    futs = [pool.submit(fetch_mk_tv, pair) for pair in sorted_pairs[:200]]
                    for fut in as_completed(futs):
                        idx, raw_tv = fut.result()
                        if raw_tv:
                            mackolik_tv_by_idx[idx] = raw_tv
        except Exception as e:
            self.log(f"MACKOLIK TV HATASI | {e}")

        # 2. beIN SPORTS 1/2/3/4 official schedule
        tv_events = []
        bein_map = {
            "beinsports": "beIN SPORTS 1",
            "beinsports-2": "beIN SPORTS 2",
            "beinsports-3": "beIN SPORTS 3",
            "beinsports-4": "beIN SPORTS 4",
        }
        for slug, ch_label in bein_map.items():
            try:
                r = requests.get(f"https://www.beinsports.com.tr/yayin-akisi/{slug}", headers=headers, timeout=8)
                if r.status_code != 200:
                    continue
                m = _re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', r.text)
                if not m:
                    continue
                nd = json.loads(m.group(1))
                guides = (nd.get("props") or {}).get("pageProps", {}).get("data", {}).get("listTvGuides") or []
                for g in guides:
                    nm = str(g.get("name") or "")
                    if " - " not in nm:
                        continue
                    hp, ap = nm.split(" - ", 1)
                    ed = str(g.get("event_date") or "").split(" ")[0]
                    et = str(g.get("event_time") or "00:00:00")[:5]
                    ep = ed.split("/")
                    if len(ep) == 3:
                        dt_s = f"{ep[2]}-{ep[0].zfill(2)}-{ep[1].zfill(2)}"
                        tv_events.append({"home": hp, "away": ap, "dt": dt_s, "tm": et, "tv": ch_label})
            except Exception:
                pass

        # 3. S Sport / S Sport 2 official schedule
        try:
            r = requests.get("https://www.ssport.tv/yayin-akisi", headers=headers, timeout=8)
            if r.status_code == 200:
                txt = _re.sub(r"<[^>]+>", "\n", r.text)
                lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
                cur_ch = "S Sport"
                for i, ln in enumerate(lines):
                    low = ln.lower()
                    if low in ("s sport", "s sport 1"):
                        cur_ch = "S Sport"
                    elif low == "s sport 2":
                        cur_ch = "S Sport 2"
                    elif " - " in ln and len(ln) < 70 and not any(b in low for b in ("yayın", "hafta", "s sport", "turkiye")):
                        if any("canli" in lines[j].lower() or "canlı" in lines[j].lower() for j in range(max(0, i-3), i)):
                            hp, ap = ln.split(" - ", 1)
                            tv_events.append({"home": hp, "away": ap, "dt": "", "tm": "", "tv": cur_ch})
        except Exception:
            pass

        # 4. If nesine_stream_events wasn't populated yet, fetch from getprebultenfull (nsn.nsnBroadcasts ONLY)
        nesine_streams = getattr(self, "nesine_stream_events", [])
        if not nesine_streams:
            try:
                nr = requests.get("https://cdnbulten.nesine.com/api/bulten/getprebultenfull", headers={"User-Agent": "Mozilla/5.0"}, timeout=10)
                if nr.status_code == 200:
                    nj = nr.json()
                    sg = nj.get("sg") or {}
                    nsn = nj.get("nsn") or {}
                    bc_ids = set()
                    for bc in (nsn.get("nsnBroadcasts") or []):
                        if bc.get("W") or bc.get("M"):
                            if bc.get("E") is not None:
                                bc_ids.add(bc.get("E"))
                            if bc.get("NID") is not None:
                                bc_ids.add(bc.get("NID"))
                    for ev in (sg.get("EA") or []):
                        if ev.get("C") in bc_ids or ev.get("NID") in bc_ids:
                            d_raw = str(ev.get("D") or "")
                            t_raw = str(ev.get("T") or "00:00")
                            parts = d_raw.split(".")
                            dt_s = f"{parts[2]}-{parts[1].zfill(2)}-{parts[0].zfill(2)}" if len(parts) == 3 else ""
                            nesine_streams.append({
                                "home": ev.get("HN", ""),
                                "away": ev.get("AN", ""),
                                "dt": dt_s,
                                "tm": t_raw
                            })
                    self.nesine_stream_events = nesine_streams
            except Exception:
                pass

        # Multi-source cross-verified TV matching:
        # Collects Turkish TV candidates from Sporekrani, Flashscore (Tur), Mackolik, and beIN/S Sport official schedules.
        # Enforces strict date, kickoff time (±75 min), youth/women isolation, and league broadcast sanity.
        # Channels confirmed by 2+ sources rank highest!
        for idx, item in enumerate(self.results):
            lig_str = str(item.get("l") or "").upper()
            is_tr_league = any(k in lig_str for k in ("TÜRKİYE", "SÜPER LİG", "1. LİG", "KBSL", "BSL"))
            item_t = item.get("t")
            item_dt = item.get("dt")
            item_tm = item.get("tm")
            item_m = item.get("m")

            votes = {}       # channel_name -> set of source names
            first_order = {} # channel_name -> insertion order

            def add_vote(ch_raw, src):
                ch = self._normalize_tv_name(ch_raw)
                if not ch:
                    return
                if ch not in votes:
                    votes[ch] = set()
                    first_order[ch] = len(first_order)
                votes[ch].add(src)

            # Source 1: Sporekrani (strict date + time + youth/women)
            for se in sporekrani_matches:
                if se["t"] != item_t:
                    continue
                if se["dt"] and item_dt and se["dt"] != item_dt:
                    continue
                if se["tm"] and item_tm and abs(self._tm_mins(se["tm"]) - self._tm_mins(item_tm)) > 75:
                    continue
                if self._match_pair_fuzzy(item_m, se["home"], se["away"], lig_name=lig_str, extra_txt=se.get("extra", "")):
                    for ch in se["tvs"]:
                        add_vote(ch, "sporekrani")
                    break

            # Source 2: Flashscore Turkish (Tur) (strict date + time + youth/women)
            for fs in flashscore_tur_tv:
                if fs["t"] != item_t:
                    continue
                if fs["dt"] and item_dt and fs["dt"] != item_dt:
                    continue
                if fs["tm"] and item_tm and abs(self._tm_mins(fs["tm"]) - self._tm_mins(item_tm)) > 75:
                    continue
                if self._match_pair_fuzzy(item_m, fs["home"], fs["away"], lig_name=lig_str):
                    for ch in fs["tvs"]:
                        add_vote(ch, "flashscore")
                    break

            # Source 3: Mackolik TV
            mk_raw = mackolik_tv_by_idx.get(idx, "")
            if mk_raw:
                for ch in _re.split(r"[,/|]", mk_raw):
                    add_vote(ch, "mackolik")

            # Source 4: beIN / S Sport official schedules
            for te in tv_events:
                if te["dt"] and item_dt and te["dt"] != item_dt:
                    continue
                if te["tm"] and item_tm and abs(self._tm_mins(te["tm"]) - self._tm_mins(item_tm)) > 75:
                    continue
                if self._match_pair_fuzzy(item_m, te["home"], te["away"], lig_name=lig_str):
                    add_vote(te["tv"], "official")
                    break

            matched_tv = ""
            if votes:
                src_weight = {"official": 4, "sporekrani": 3, "mackolik": 2, "flashscore": 1}
                ranked = sorted(
                    votes.keys(),
                    key=lambda ch: (
                        -len(votes[ch]),
                        -max(src_weight.get(s, 0) for s in votes[ch]),
                        first_order[ch],
                    )
                )
                # Drop generic "beIN Connect" if a specific "beIN Sports X" is already confirmed
                has_specific_bein = any("bein sports " in c.lower() for c in ranked)
                if has_specific_bein:
                    ranked = [c for c in ranked if c.lower() != "bein connect"]
                matched_tv = ", ".join(ranked[:4])

            # Foreign TV fallback ONLY if no Turkish channel found and NOT a Turkish league
            if not matched_tv and not is_tr_league:
                for fs in flashscore_foreign_tv:
                    if fs["t"] != item_t:
                        continue
                    if fs["dt"] and item_dt and fs["dt"] != item_dt:
                        continue
                    if fs["tm"] and item_tm and abs(self._tm_mins(fs["tm"]) - self._tm_mins(item_tm)) > 75:
                        continue
                    if self._match_pair_fuzzy(item_m, fs["home"], fs["away"], lig_name=lig_str):
                        matched_tv = fs["tv"]
                        break
            if not matched_tv and not is_tr_league:
                for fb in getattr(self, "espn_broadcasts", []):
                    if fb["dt"] == item_dt and self._match_pair_fuzzy(item_m, fb["home"], fb["away"], lig_name=lig_str):
                        matched_tv = self._normalize_tv_name(fb["tv"])
                        break

            if matched_tv:
                item["tv"] = matched_tv
            elif "tv" in item:
                # Preserve verified TV channel for today's already-started/finished matches
                keep_old = (item_dt == self.tr_now().strftime("%Y-%m-%d")) and bool(self._normalize_tv_name(item.get("tv", "")))
                if not keep_old:
                    del item["tv"]

            # Nesine Live Broadcast Matching: ONLY set if match is in Nesine's official nsn.nsnBroadcasts list
            is_nsn = False
            for ne in nesine_streams:
                if ne["dt"] and item_dt and ne["dt"] != item_dt:
                    continue
                if self._match_pair_fuzzy(item_m, ne["home"], ne["away"], lig_name=lig_str):
                    is_nsn = True
                    break
            if is_nsn:
                item["nesine"] = 1
            elif "nesine" in item:
                del item["nesine"]

            # Live/Final score attachment from Flashscore today feed
            if flashscore_scores and item_dt == self.tr_now().strftime("%Y-%m-%d"):
                for fs_sc in flashscore_scores:
                    if fs_sc["t"] != item_t:
                        continue
                    if self._match_pair_fuzzy(item_m, fs_sc["home"], fs_sc["away"], lig_name=lig_str):
                        item["sc"] = fs_sc["sc"]
                        item["st"] = fs_sc["st"]
                        item["mn"] = fs_sc["mn"]
                        break

    def run(self):
        self.log("V19 RADAR MOTOR BAŞLADI")

        if not ODDS_API_POOL:
            self.log("ODDS_KEYS BULUNAMADI | Mevcut veriler + Iddaa/ESPN yedekleri çalıştırılıyor.")
            old = self.load_old_json()
            if old and isinstance(old.get("veriler"), list):
                self.results = list(old.get("veriler", []))
                for item in self.results:
                    l = item.get("l")
                    if l:
                        self.stats[l] = self.stats.get(l, 0) + 1
            self.dedupe_results()
            self.dedupe_tr_en_matches()
            self.supplement_from_iddaa_and_espn()
            self.dedupe_results()
            self.dedupe_tr_en_matches()
            self.enrich_tv_channels()
            self.save_json()
            return

        # Preserve today's already-started/finished matches from previous JSON so mid-day runs never drop them
        today_tr = self.tr_now().strftime("%Y-%m-%d")
        old_full = self.load_old_json()
        if old_full and isinstance(old_full.get("veriler"), list):
            for old_item in old_full.get("veriler", []):
                if old_item.get("dt") == today_tr and not _is_blocked_youth_football(old_item):
                    self.results.append(dict(old_item))

        for lig in LIGLER:
            lig_full_name = self.league_name(lig)
            self.log(f"LİG TARAMA BAŞLADI | {lig_full_name}")

            data = self.fetch_league(lig["k"])

            count = 0
            for item in data:
                try:
                    normalized = self.normalize_match(lig, item)
                    if normalized:
                        self.results.append(normalized)
                        self.stats[lig_full_name] += 1
                        count += 1
                except Exception as e:
                    self.log(f"MAÇ PARSE HATASI | {lig_full_name} | {str(e)}")
                    continue

            self.log(f"LİG TAMAMLANDI | {lig_full_name} | {count} maç")

            time.sleep(REQUEST_DELAY)

        self.supplement_from_iddaa_and_espn()
        self.dedupe_results()
        self.dedupe_tr_en_matches()
        self.enrich_tv_channels()
        self.save_json()
        self.log("V19 RADAR MOTOR BİTTİ")


if __name__ == "__main__":
    V19Master().run()
