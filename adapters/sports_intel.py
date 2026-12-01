"""
BULTEN Live Global & Turkish Sports Intelligence Engine (adapters/sports_intel.py).
Aggregates verified live public JSON/RSS feeds across Football, Basketball, Tennis & Volleyball:
  - ESPN Live NBA Injury Report (Out / Doubtful / Questionable)
  - ESPN Multi-League Soccer, Basketball & Tennis News APIs (22+ leagues)
  - Verified Turkish Sports Feeds (NTV Spor, Anadolu Ajansı, Ajansspor, Fotomaç,
    Eurohoops TR, BasketFaul, TrendBasket, Kort Dergisi, Voleybolun Sesi, Voleybol Plus, Voleybol Magazin)
  - Verified Global & Country-Level Feeds (BBC, Sky Sports, Guardian, Kicker, Marca,
    Gazzetta, SOS Fanta, RMC Sport, Sporza, TV2 NO, Aftonbladet, Weszło, iSport CZ,
    GSP Romania, Olé Argentina, ge.globo Brazil, KingFut, DZfoot, K League United,
    Sports.kz, Eurohoops, Sportando, Gigantes, Encestando, Ubitennis, VolleyNews IT, Web Vôlei)
Auto-classifies alerts (injury / suspension / lineup / coach / news) and cross-matches
against active BULTEN fixtures in odds-snapshot.json and v19_rapor.json.
"""
from __future__ import annotations


import html
import json
import re
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from adapters.base import (
    REPO_ROOT,
    SNAPSHOT_PATH,
    http_get_json,
    http_get_text,
    normalize_team_name,
    normalize_text,
)

INTEL_SNAPSHOT_PATH = REPO_ROOT / "assets" / "data" / "sports-intel-snapshot.json"
V19_RAPOR_PATH = REPO_ROOT / "v19_rapor.json"

# Verified 200 OK ESPN JSON News Endpoints
ESPN_NEWS_FEEDS: List[Dict[str, str]] = [
    {"id": "espn_soccer_all", "name": "ESPN Global Futbol", "sport": "football", "region": "Uluslararası", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/all/news?limit=12"},
    {"id": "espn_soccer_tur", "name": "ESPN Süper Lig", "sport": "football", "region": "Türkiye", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/tur.1/news?limit=8"},
    {"id": "espn_soccer_eng", "name": "ESPN Premier League", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/news?limit=8"},
    {"id": "espn_soccer_eng2", "name": "ESPN Championship", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.2/news?limit=6"},
    {"id": "espn_soccer_esp", "name": "ESPN La Liga", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/news?limit=8"},
    {"id": "espn_soccer_ita", "name": "ESPN Serie A", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/news?limit=8"},
    {"id": "espn_soccer_ger", "name": "ESPN Bundesliga", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/news?limit=8"},
    {"id": "espn_soccer_fra", "name": "ESPN Ligue 1", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/fra.1/news?limit=8"},
    {"id": "espn_soccer_ucl", "name": "ESPN Şampiyonlar Ligi", "sport": "football", "region": "Uluslararası", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/news?limit=8"},
    {"id": "espn_uel", "name": "ESPN Avrupa Ligi", "sport": "football", "region": "Uluslararası", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa/news?limit=6"},
    {"id": "espn_ned1", "name": "ESPN Eredivisie", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/ned.1/news?limit=6"},
    {"id": "espn_por1", "name": "ESPN Liga Portugal", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/por.1/news?limit=6"},
    {"id": "espn_bel1", "name": "ESPN Belçika Pro League", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/bel.1/news?limit=5"},
    {"id": "espn_sco1", "name": "ESPN İskoçya SPFL", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/sco.1/news?limit=5"},
    {"id": "espn_gre1", "name": "ESPN Yunanistan SL", "sport": "football", "region": "Balkanlar & Akdeniz", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/gre.1/news?limit=5"},
    {"id": "espn_bra1", "name": "ESPN Brezilya Série A", "sport": "football", "region": "Amerika", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/bra.1/news?limit=6"},
    {"id": "espn_arg1", "name": "ESPN Arjantin LPF", "sport": "football", "region": "Amerika", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/arg.1/news?limit=6"},
    {"id": "espn_mex1", "name": "ESPN Liga MX", "sport": "football", "region": "Amerika", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/mex.1/news?limit=6"},
    {"id": "espn_usa1", "name": "ESPN MLS", "sport": "football", "region": "Amerika", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/usa.1/news?limit=6"},
    {"id": "espn_ksa1", "name": "ESPN Saudi Pro League", "sport": "football", "region": "Asya & Orta Doğu", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/ksa.1/news?limit=5"},
    {"id": "espn_jpn1", "name": "ESPN J1 League", "sport": "football", "region": "Asya & Orta Doğu", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/jpn.1/news?limit=5"},
    {"id": "espn_aus1", "name": "ESPN A-League", "sport": "football", "region": "Afrika & Okyanusya", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/soccer/aus.1/news?limit=5"},
    {"id": "espn_nba_news", "name": "ESPN NBA", "sport": "basketball", "region": "Amerika", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/news?limit=10"},
    {"id": "espn_wnba_news", "name": "ESPN WNBA", "sport": "basketball", "region": "Amerika", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/basketball/wnba/news?limit=6"},
    {"id": "espn_ncaam_news", "name": "ESPN NCAA Basketbol", "sport": "basketball", "region": "Amerika", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/news?limit=8"},
    {"id": "espn_atp_news", "name": "ESPN ATP Tenis", "sport": "tennis", "region": "Uluslararası", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/tennis/atp/news?limit=8"},
    {"id": "espn_wta_news", "name": "ESPN WTA Tenis", "sport": "tennis", "region": "Uluslararası", "lang": "global", "url": "https://site.api.espn.com/apis/site/v2/sports/tennis/wta/news?limit=8"},
]

# Verified 200 OK XML/Atom RSS Feeds (Turkish + Global + Country-Level)
RSS_FEEDS: List[Dict[str, str]] = [
    # Turkish Sports Feeds
    {"id": "ntvspor_fut", "name": "NTV Spor Futbol", "sport": "football", "region": "Türkiye", "lang": "tr", "url": "https://www.ntvspor.net/rss/kategori/futbol", "limit": 12},
    {"id": "ntvspor_dunya", "name": "NTV Spor Dünya Futbolu", "sport": "football", "region": "Uluslararası", "lang": "tr", "url": "https://www.ntvspor.net/rss/kategori/dunyadan-futbol", "limit": 10},
    {"id": "aa_spor", "name": "Anadolu Ajansı Spor", "sport": "football", "region": "Türkiye", "lang": "tr", "url": "https://www.aa.com.tr/tr/rss/default?cat=spor", "limit": 12},
    {"id": "ajansspor", "name": "Ajansspor", "sport": "football", "region": "Türkiye", "lang": "tr", "url": "https://ajansspor.com/rss", "limit": 10},
    {"id": "fotomac", "name": "Fotomaç", "sport": "football", "region": "Türkiye", "lang": "tr", "url": "https://www.fotomac.com.tr/rss/anasayfa.xml", "limit": 8},
    {"id": "ntvspor_bsk", "name": "NTV Spor Basketbol", "sport": "basketball", "region": "Türkiye", "lang": "tr", "url": "https://www.ntvspor.net/rss/kategori/basketbol", "limit": 10},
    {"id": "eurohoops_tr", "name": "Eurohoops Türkiye", "sport": "basketball", "region": "Türkiye", "lang": "tr", "url": "https://www.eurohoops.net/tr/feed/", "limit": 12},
    {"id": "basketfaul", "name": "BasketFaul", "sport": "basketball", "region": "Türkiye", "lang": "tr", "url": "https://www.basketfaul.com.tr/rss", "limit": 10},
    {"id": "trendbasket", "name": "TrendBasket", "sport": "basketball", "region": "Türkiye", "lang": "tr", "url": "https://trendbasket.net/feed/", "limit": 8},
    {"id": "ntvspor_ten", "name": "NTV Spor Tenis", "sport": "tennis", "region": "Türkiye", "lang": "tr", "url": "https://www.ntvspor.net/rss/kategori/tenis", "limit": 8},
    {"id": "kortdergi", "name": "Kort Dergisi", "sport": "tennis", "region": "Türkiye", "lang": "tr", "url": "https://www.kortdergi.com/feed/", "limit": 8},
    {"id": "voleybolunsesi", "name": "Voleybolun Sesi", "sport": "volleyball", "region": "Türkiye", "lang": "tr", "url": "https://voleybolunsesi.com/feed/", "limit": 12},
    {"id": "voleybolplus", "name": "Voleybol Plus", "sport": "volleyball", "region": "Türkiye", "lang": "tr", "url": "https://www.voleybolplus.com/feed/", "limit": 10},
    {"id": "voleybolmag", "name": "Voleybol Magazin", "sport": "volleyball", "region": "Türkiye", "lang": "tr", "url": "https://www.voleybolmagazin.com/feed/", "limit": 8},
    {"id": "ntvspor_vol", "name": "NTV Spor Voleybol", "sport": "volleyball", "region": "Türkiye", "lang": "tr", "url": "https://www.ntvspor.net/rss/kategori/voleybol", "limit": 8},
    # Global & Country-Level Football Feeds
    {"id": "bbc_football", "name": "BBC Sport Football", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://feeds.bbci.co.uk/sport/football/rss.xml", "limit": 10},
    {"id": "skysports_fb", "name": "Sky Sports Football", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://www.skysports.com/rss/12040", "limit": 10},
    {"id": "guardian_fb", "name": "The Guardian Football", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://www.theguardian.com/football/rss", "limit": 8},
    {"id": "sosfanta_it", "name": "SOS Fanta (İtalya Sakat/11)", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://www.sosfanta.com/feed/", "limit": 12},
    {"id": "gazzetta_it", "name": "La Gazzetta (İtalya)", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://www.gazzetta.it/rss/calcio.xml", "limit": 8},
    {"id": "kicker_de", "name": "Kicker (Almanya)", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://newsfeed.kicker.de/news/aktuell", "limit": 8},
    {"id": "marca_es", "name": "Marca La Liga (İspanya)", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://e00-marca.uecdn.es/rss/futbol/primera-division.xml", "limit": 8},
    {"id": "rmc_fr", "name": "RMC Sport (Fransa)", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://rmcsport.bfmtv.com/rss/football/", "limit": 8},
    {"id": "bbc_champ", "name": "BBC Championship (İngiltere)", "sport": "football", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://feeds.bbci.co.uk/sport/football/championship/rss.xml", "limit": 7},
    {"id": "nu_nl", "name": "NU.nl Eredivisie (Hollanda)", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://www.nu.nl/rss/Voetbal", "limit": 7},
    {"id": "zerozero_pt", "name": "ZeroZero Liga Portugal (Portekiz)", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://www.zerozero.pt/rss/noticias.php", "limit": 7},
    {"id": "bbc_scotland", "name": "BBC Scotland (İskoçya)", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://feeds.bbci.co.uk/sport/scotland/rss.xml", "limit": 6},
    {"id": "sporza_be", "name": "Sporza (Belçika)", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://sporza.be/nl/categorie/voetbal.rss.xml", "limit": 6},
    {"id": "tv2_no", "name": "TV 2 Sport (Norveç)", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://www.tv2.no/rss/sport", "limit": 6},
    {"id": "aftonbladet_se", "name": "Sportbladet (İsveç)", "sport": "football", "region": "Batı & Kuzey Avrupa", "lang": "global", "url": "https://rss.aftonbladet.se/rss2/small/pages/sections/sportbladet/fotboll/", "limit": 6},
    {"id": "weszlo_pl", "name": "Weszło (Polonya)", "sport": "football", "region": "Orta & Doğu Avrupa", "lang": "global", "url": "https://weszlo.com/feed/", "limit": 6},
    {"id": "isport_cz", "name": "iSport (Çekya)", "sport": "football", "region": "Orta & Doğu Avrupa", "lang": "global", "url": "https://isport.blesk.cz/rss/fotbal", "limit": 6},
    {"id": "gsp_ro", "name": "GSP.ro (Romanya)", "sport": "football", "region": "Balkanlar & Akdeniz", "lang": "global", "url": "https://www.gsp.ro/rss.xml", "limit": 6},
    {"id": "sports_kz", "name": "Sports.kz (Kazakistan)", "sport": "football", "region": "Balkanlar & Akdeniz", "lang": "global", "url": "https://www.sports.kz/rss", "limit": 5},
    {"id": "ole_ar", "name": "Olé (Arjantin)", "sport": "football", "region": "Amerika", "lang": "global", "url": "https://www.ole.com.ar/rss/ultimas-noticias/", "limit": 7},
    {"id": "ge_br", "name": "ge.globo (Brezilya)", "sport": "football", "region": "Amerika", "lang": "global", "url": "https://ge.globo.com/rss/ge/futebol/", "limit": 7},
    {"id": "kingfut_eg", "name": "KingFut (Mısır & Afrika)", "sport": "football", "region": "Afrika & Okyanusya", "lang": "global", "url": "https://www.kingfut.com/feed/", "limit": 6},
    {"id": "dzfoot_dz", "name": "DZfoot (Cezayir)", "sport": "football", "region": "Afrika & Okyanusya", "lang": "global", "url": "https://www.dzfoot.com/feed/", "limit": 6},
    {"id": "kleagueutd_kr", "name": "K League United (Kore)", "sport": "football", "region": "Asya & Orta Doğu", "lang": "global", "url": "https://www.kleagueunited.com/feeds/posts/default?alt=rss", "limit": 5},
    # Global Basketball, Tennis & Volleyball Feeds
    {"id": "eurohoops", "name": "Eurohoops Global", "sport": "basketball", "region": "Uluslararası", "lang": "global", "url": "https://www.eurohoops.net/feed/", "limit": 10},
    {"id": "sportando", "name": "Sportando", "sport": "basketball", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://sportando.basketball/en/feed/", "limit": 8},
    {"id": "gigantes_es", "name": "Gigantes (İspanya ACB)", "sport": "basketball", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://www.gigantes.com/feed/", "limit": 6},
    {"id": "encestando_es", "name": "Encestando (ACB/EL)", "sport": "basketball", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://encestando.es/feed/", "limit": 6},
    {"id": "bbc_basketball", "name": "BBC Basketball", "sport": "basketball", "region": "Uluslararası", "lang": "global", "url": "https://feeds.bbci.co.uk/sport/basketball/rss.xml", "limit": 6},
    {"id": "bbc_tennis", "name": "BBC Sport Tennis", "sport": "tennis", "region": "Uluslararası", "lang": "global", "url": "https://feeds.bbci.co.uk/sport/tennis/rss.xml", "limit": 8},
    {"id": "ubitennis", "name": "Ubitennis (ATP/WTA)", "sport": "tennis", "region": "Uluslararası", "lang": "global", "url": "https://www.ubitennis.net/feed/", "limit": 8},
    {"id": "volleynews_it", "name": "VolleyNews (İtalya A1)", "sport": "volleyball", "region": "Avrupa Büyük 5", "lang": "global", "url": "https://www.volleynews.it/feed/", "limit": 8},
    {"id": "webvolei_br", "name": "Web Vôlei (Brezilya)", "sport": "volleyball", "region": "Amerika", "lang": "global", "url": "https://webvolei.com.br/feed/", "limit": 8},
]

_TAG_RE = re.compile(r"<[^>]+>")

_INJURY_KW = re.compile(
    r"\b(sakat|sakatl[ıi]k|sakatland[ıi]|ameliyat|kadro d[ıi][şs][ıi]|forma giyemeyecek|oynayamayacak|"
    r"eksik|y[ıi]rt[ıi]k|k[ıi]r[ıi]k|tedavi|dinlendirilecek|mr sonucu|sahadan uzak|"
    r"injur\w*|ruled out|sidelined|hamstring|acl|knee|ankle|groin|calf|concussion|surgery|fracture|"
    r"doubtful|questionable|day-to-day|withdraw\w*|pulled out|retires? from|out for|"
    r"infortun\w*|lesi[oó]n\w*|verletzt|bless[eé]|contus[aã]o|desfalque|baja por)\b",
    re.IGNORECASE,
)

_SUSP_KW = re.compile(
    r"\b(cezal[ıi]|pfdk|disiplin|k[ıi]rm[ıi]z[ıi] kart|sar[ıi] kart s[ıi]n[ıi]r|men cezas[ıi]|"
    r"suspend\w*|red card|ban(ned)?|disciplinary|squalific\w*|sanci[oó]n\w*|gesperrt|kart cezal)\b",
    re.IGNORECASE,
)

_LINEUP_KW = re.compile(
    r"\b(ilk 11|muhtemel 11|ilk be[şs]|kadrosu|rotasyon|yedek|kamp kadrosu|"
    r"starting xi|starting lineup|line-?up|team news|predicted xi|probable|squad list|rested|benched|"
    r"probabili formazioni|formazioni|aufstellung|escala[çc][aã]o|titular)\b",
    re.IGNORECASE,
)

_COACH_KW = re.compile(
    r"\b(teknik direkt[öo]r|istifa|g[öo]revden|ayr[ıi]l[ıi]k|yollar ayr[ıi]ld[ıi]|transfer|anla[şs]t[ıi]|"
    r"imza|kriz|sacked|fired|resigns?|appointed|new manager|head coach|trade[ds]?|waived|signs? for)\b",
    re.IGNORECASE,
)

_BASKET_DETECT = re.compile(r"\b(nba|euroleague|eurocup|basketbol|bsl|fiba|ncaa|wnba|acb|anadolu efes|fenerbah[çc]e beko|tbf|lakers|celtics|warriors)\b", re.IGNORECASE)
_TENNIS_DETECT = re.compile(r"\b(tenis|tennis|atp|wta|challenger|grand slam|wimbledon|roland garros|us open|australian open|djokovic|alcaraz|sinner|swiatek|sabalenka)\b", re.IGNORECASE)
_VOLLEY_DETECT = re.compile(r"\b(voleybol|volleyball|sultanlar ligi|efeler ligi|filenin sultanlar|vak[ıi]fbank|eczac[ıi]ba[şs][ıi]|plusliga|superlega|cev|vnl|tvf)\b", re.IGNORECASE)
_NON_CORE_SPORT = re.compile(
    r"\b(motogp|formula 1|f1|grand prix|nascar|rugby|cricket|kriket|snooker|golf|darts|boxing|boks|ufc|mma|"
    r"nfl|nhl|mlb|baseball|beyzbol|hockey|hokey|cycling|bisiklet|y[üu]zme|g[üu]re[şs]|halter|atletizm|"
    r"hentbol|handball|eskrim|ok[çc]uluk|b[ıi]lardo|satran[çc]|skiing|biathlon|alp disiplini)\b",
    re.IGNORECASE,
)

_AMBIGUOUS_SINGLE_NAMES = {
    "paris", "milan", "madrid", "london", "manchester", "inter", "united", "city", "real",
    "sport", "athletic", "atletico", "dinamo", "dynamo", "olympic", "racing", "sporting",
    "nacional", "union", "america", "central", "al", "san", "santa", "santo", "new", "st",
    "royal", "club", "youth", "women", "men", "port", "valencia", "roma", "lazio", "porto",
    "victoria", "aurora", "estrella", "olimpia", "libertad", "independiente", "argentina",
    "france", "germany", "spain", "italy", "england", "brazil", "turkey", "scotland",
}


def _clean_text(val: str) -> str:
    txt = html.unescape(str(val or ""))
    txt = _TAG_RE.sub(" ", txt)
    return re.sub(r"\s+", " ", txt).strip()


def _parse_iso(raw_date: str) -> str:
    s = str(raw_date or "").strip()
    if not s:
        return datetime.now(timezone.utc).isoformat(timespec="seconds")
    try:
        if s.endswith("Z"):
            dt = datetime.fromisoformat(s[:-1] + "+00:00")
        else:
            dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat(timespec="seconds")
    except Exception:
        try:
            dt = parsedate_to_datetime(s)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).isoformat(timespec="seconds")
        except Exception:
            return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _classify_item(title: str, summary: str, default_sport: str, feed_id: str) -> Tuple[str, str, str, int]:
    """Returns (sport, category, categoryLabelTr, priorityScore)."""
    blob = f"{title} {summary}"
    sport = default_sport
    # Auto-refine multi-sport feeds (AA Spor, Ajansspor, Fotomaç, TV2 NO)
    if feed_id in ("aa_spor", "ajansspor", "fotomac", "tv2_no", "sports_kz"):
        if _VOLLEY_DETECT.search(blob):
            sport = "volleyball"
        elif _TENNIS_DETECT.search(blob):
            sport = "tennis"
        elif _BASKET_DETECT.search(blob):
            sport = "basketball"

    if _INJURY_KW.search(blob):
        return sport, "injury", "Sakat / Eksik", 95
    if _SUSP_KW.search(blob):
        return sport, "suspension", "Cezalı / Disiplin", 92
    if _LINEUP_KW.search(blob):
        return sport, "lineup", "İlk 11 / Kadro", 88
    if _COACH_KW.search(blob):
        return sport, "coach", "Hoca / Kriz / Transfer", 78
    return sport, "news", "Haber / Analiz", 55


_TR_TRANS_CACHE: Dict[str, str] = {}

def _translate_to_tr(text: str) -> str:
    raw = (text or "").strip()
    if not raw:
        return ""
    if raw in _TR_TRANS_CACHE:
        return _TR_TRANS_CACHE[raw]
    try:
        import urllib.parse
        q = urllib.parse.quote(raw[:260])
        res = http_get_json(f"https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=tr&dt=t&q={q}", timeout=3.5)
        if isinstance(res, list) and res and isinstance(res[0], list):
            tr = "".join(str(seg[0]) for seg in res[0] if isinstance(seg, list) and seg and seg[0]).strip()
            if tr:
                _TR_TRANS_CACHE[raw] = tr
                return tr
    except Exception:
        pass
    _TR_TRANS_CACHE[raw] = raw
    return raw


def _fetch_espn_news(cfg: Dict[str, str]) -> List[Dict[str, Any]]:
    data = http_get_json(cfg["url"], timeout=5.5)
    if not isinstance(data, dict):
        return []
    out: List[Dict[str, Any]] = []
    for art in (data.get("articles") or [])[:10]:
        title = _clean_text(art.get("headline") or "")
        desc = _clean_text(art.get("description") or "")
        if not title:
            continue
        links = art.get("links") or {}
        web = links.get("web") or {}
        href = str(web.get("href") or "").strip()
        pub = _parse_iso(art.get("published") or art.get("lastModified") or "")
        sport, cat, cat_tr, prio = _classify_item(title, desc, cfg["sport"], cfg["id"])
        out.append({
            "id": f"{cfg['id']}:{art.get('id') or hash(title) & 0xFFFFFF}",
            "title": _translate_to_tr(title) if cfg.get("lang") != "tr" else title,
            "summary": (_translate_to_tr(desc[:220]) if cfg.get("lang") != "tr" else desc[:220]),
            "url": href,
            "publishedAt": pub,
            "sourceId": cfg["id"],
            "sourceName": cfg["name"],
            "sport": sport,
            "region": cfg["region"],
            "lang": cfg["lang"],
            "category": cat,
            "categoryLabel": cat_tr,
            "priority": prio,
        })
    return out


def _fetch_rss_feed(cfg: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = http_get_text(cfg["url"], timeout=6.0)
    if not raw or "<" not in raw:
        return []
    raw_clean = raw.lstrip("\ufeff \t\r\n")
    try:
        root = ET.fromstring(raw_clean)
    except Exception:
        return []

    items: List[Dict[str, Any]] = []
    limit = int(cfg.get("limit") or 8)

    # Handle both RSS <item> and Atom <entry>
    nodes = root.findall(".//item")
    is_atom = False
    if not nodes:
        nodes = root.findall(".//{http://www.w3.org/2005/Atom}entry")
        is_atom = True
    if not nodes:
        nodes = root.findall(".//entry")
        is_atom = True

    for idx, node in enumerate(nodes[:limit]):
        if is_atom:
            t_el = node.find("{http://www.w3.org/2005/Atom}title") or node.find("title")
            s_el = (
                node.find("{http://www.w3.org/2005/Atom}summary")
                or node.find("{http://www.w3.org/2005/Atom}content")
                or node.find("summary")
            )
            d_el = (
                node.find("{http://www.w3.org/2005/Atom}updated")
                or node.find("{http://www.w3.org/2005/Atom}published")
                or node.find("updated")
            )
            l_el = node.find("{http://www.w3.org/2005/Atom}link") or node.find("link")
            href = (l_el.attrib.get("href") if l_el is not None else "") or ""
        else:
            t_el = node.find("title")
            s_el = node.find("description")
            d_el = node.find("pubDate")
            if d_el is None:
                d_el = node.find("{http://purl.org/dc/elements/1.1/}date")
            l_el = node.find("link")
            href = (l_el.text or "").strip() if l_el is not None else ""

        title = _clean_text(t_el.text if t_el is not None else "")
        summary = _clean_text(s_el.text if s_el is not None else "")
        if not title or len(title) < 8:
            continue
        if cfg["id"] in ("aa_spor", "ajansspor", "fotomac", "tv2_no", "sports_kz", "kicker_de", "bbc_scotland") and _NON_CORE_SPORT.search(f"{title} {summary}"):
            continue
        pub = _parse_iso(d_el.text if d_el is not None else "")
        sport, cat, cat_tr, prio = _classify_item(title, summary, cfg["sport"], cfg["id"])
        items.append({
            "id": f"{cfg['id']}:{idx}:{abs(hash(title)) % 1000000}",
            "title": title,
            "summary": summary[:220],
            "url": href,
            "publishedAt": pub,
            "sourceId": cfg["id"],
            "sourceName": cfg["name"],
            "sport": sport,
            "region": cfg["region"],
            "lang": cfg["lang"],
            "category": cat,
            "categoryLabel": cat_tr,
            "priority": prio,
        })
    return items


def _fetch_nba_player_impact() -> Dict[str, Dict[str, float]]:
    """Single-call fetch of top 300 NBA players' real current-season MPG & PPG."""
    url = (
        "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/"
        "statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false"
        "&page=1&limit=300&sort=general.avgMinutes:desc"
    )
    data = http_get_json(url, timeout=6.5)
    if not isinstance(data, dict):
        return {}

    # Resolve exact indices of avgMinutes and avgPoints from top-level categories metadata
    min_idx, pts_idx = 1, 0
    for cat in (data.get("categories") or []):
        cname = str(cat.get("name") or "")
        names = cat.get("names") or []
        if cname == "general" and "avgMinutes" in names:
            min_idx = names.index("avgMinutes")
        elif cname == "offensive" and "avgPoints" in names:
            pts_idx = names.index("avgPoints")

    impact: Dict[str, Dict[str, float]] = {}
    for row in (data.get("athletes") or []):
        ath = row.get("athlete") or {}
        name = normalize_text(ath.get("displayName") or "")
        if not name:
            continue
        mpg, ppg = 0.0, 0.0
        for cat in (row.get("categories") or []):
            cname = str(cat.get("name") or "")
            vals = cat.get("totals") or cat.get("values") or []
            if cname == "general" and len(vals) > min_idx:
                try:
                    mpg = float(vals[min_idx])
                except Exception:
                    pass
            elif cname == "offensive" and len(vals) > pts_idx:
                try:
                    ppg = float(vals[pts_idx])
                except Exception:
                    pass
        impact[name] = {"mpg": round(mpg, 1), "ppg": round(ppg, 1)}
    return impact


def _fetch_nba_injuries() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Returns (structured_nba_injuries, high_impact_intel_feed_items)."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        inj_fut = pool.submit(
            http_get_json,
            "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries",
            None,
            6.5,
        )
        imp_fut = pool.submit(_fetch_nba_player_impact)
        data = inj_fut.result()
        impact_map = imp_fut.result() or {}

    if not isinstance(data, dict):
        return [], []
    status_tr_map = {
        "out": "OYNAMAYACAK (OUT)",
        "doubtful": "ŞÜPHELİ / ZOR (DOUBTFUL)",
        "questionable": "BELİRSİZ (GTD)",
        "day-to-day": "GÜNLÜK TAKİP (DTD)",
        "suspension": "CEZALI",
    }
    structured: List[Dict[str, Any]] = []
    feed_items: List[Dict[str, Any]] = []
    for team_obj in (data.get("injuries") or []):
        team_name = str(team_obj.get("displayName") or "").strip()
        if not team_name:
            continue
        for inj in (team_obj.get("injuries") or []):
            status_raw = str(inj.get("status") or "").strip()
            st_low = status_raw.lower()
            ath = inj.get("athlete") or {}
            player = str(ath.get("displayName") or "").strip()
            short_c = _clean_text(inj.get("shortComment") or inj.get("longComment") or "")
            if not player:
                continue
            href = ""
            for lk in (ath.get("links") or []):
                if lk.get("href"):
                    href = str(lk["href"])
                    break
            pub = _parse_iso(inj.get("date") or "")
            stats = impact_map.get(normalize_text(player)) or {"mpg": 0.0, "ppg": 0.0}
            mpg = float(stats["mpg"])
            ppg = float(stats["ppg"])

            # Classify real match impact so bench-end / G-League players NEVER spam alarms
            if ppg >= 15.0 or mpg >= 28.0:
                role = "star"
                role_tr = "Yıldız / İlk 5"
            elif ppg >= 9.0 or mpg >= 20.0:
                role = "rotation"
                role_tr = "Ana Rotasyon"
            else:
                role = "bench"
                role_tr = "Yedek / Rotasyon Dışı"

            sev = "high" if (st_low in ("out", "suspension") and role in ("star", "rotation")) else (
                "medium" if (st_low == "doubtful" and role in ("star", "rotation")) else "watch"
            )
            st_tr = status_tr_map.get(st_low, status_raw.upper())
            stat_tag = f"{ppg:.1f} sayı · {mpg:.1f} dk" if mpg > 0 else ""
            rec = {
                "team": team_name,
                "teamNorm": normalize_team_name(team_name),
                "player": player,
                "status": status_raw,
                "statusTr": st_tr,
                "severity": sev,
                "role": role,
                "roleTr": role_tr,
                "mpg": mpg,
                "ppg": ppg,
                "statTag": stat_tag,
                "comment": short_c[:200],
                "date": pub,
                "url": href or "https://www.espn.com/nba/injuries",
            }
            structured.append(rec)

            # ONLY promote Star & Main Rotation players (MPG >= 20 or PPG >= 9) to live alarms!
            if role in ("star", "rotation") and st_low in ("out", "doubtful", "suspension"):
                prio = 100 if (role == "star" and st_low in ("out", "suspension")) else (96 if role == "star" else 92)
                title_suffix = f" ({stat_tag})" if stat_tag else ""
                feed_items.append({
                    "id": f"nba_inj:{inj.get('id') or abs(hash(player + team_name)) % 1000000}",
                    "title": f"[NBA {st_tr}] {team_name} — {player}{title_suffix}",
                    "summary": short_c[:220],
                    "url": rec["url"],
                    "publishedAt": pub,
                    "sourceId": "espn_nba_inj",
                    "sourceName": f"ESPN NBA · {role_tr}",
                    "sport": "basketball",
                    "region": "Amerika",
                    "lang": "global",
                    "category": "suspension" if st_low == "suspension" else "injury",
                    "categoryLabel": "Cezalı / Disiplin" if st_low == "suspension" else "Sakat / Eksik",
                    "priority": prio,
                    "team": team_name,
                    "player": player,
                    "role": role,
                    "mpg": mpg,
                    "ppg": ppg,
                    "injuryStatus": st_tr,
                })
    # Sort structured: stars first, then main rotation, then bench; within tier by PPG desc
    role_rank = {"star": 0, "rotation": 1, "bench": 2}
    sev_rank = {"high": 0, "medium": 1, "watch": 2}
    structured.sort(key=lambda x: (role_rank.get(x["role"], 3), sev_rank.get(x["severity"], 3), -x["ppg"], -x["mpg"]))
    return structured, feed_items


def _load_active_fixtures() -> List[Dict[str, str]]:
    """Collect active fixtures & teams from odds-snapshot.json and v19_rapor.json."""
    fixtures: List[Dict[str, str]] = []
    seen = set()

    if SNAPSHOT_PATH.exists():
        try:
            snap = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
            for r in (snap.get("records") or []):
                if r.get("bookmaker") == "polymarket":
                    continue
                home = str(r.get("home") or "").strip()
                away = str(r.get("away") or "").strip()
                if not home or not away:
                    m = str(r.get("match") or "")
                    if " - " in m:
                        home, away = [x.strip() for x in m.split(" - ", 1)]
                if not home or not away:
                    continue
                key = (r.get("sport") or "football", normalize_team_name(home), normalize_team_name(away))
                if key in seen:
                    continue
                seen.add(key)
                fixtures.append({
                    "sport": str(r.get("sport") or "football"),
                    "match": f"{home} - {away}",
                    "league": str(r.get("league") or ""),
                    "home": home,
                    "away": away,
                    "homeNorm": key[1],
                    "awayNorm": key[2],
                })
        except Exception:
            pass

    if V19_RAPOR_PATH.exists():
        try:
            v19 = json.loads(V19_RAPOR_PATH.read_text(encoding="utf-8"))
            for row in (v19.get("veriler") or []):
                m = str(row.get("m") or "")
                if " - " not in m:
                    continue
                home, away = [x.strip() for x in m.split(" - ", 1)]
                sp = "basketball" if str(row.get("t") or "").lower().startswith("basket") else "football"
                key = (sp, normalize_team_name(home), normalize_team_name(away))
                if key in seen:
                    continue
                seen.add(key)
                fixtures.append({
                    "sport": sp,
                    "match": f"{home} - {away}",
                    "league": str(row.get("l") or ""),
                    "home": home,
                    "away": away,
                    "homeNorm": key[1],
                    "awayNorm": key[2],
                })
        except Exception:
            pass

    return fixtures


def _distinctive_phrase(team_norm: str) -> Optional[str]:
    """Return a strict, unambiguous team phrase safe for headline matching."""
    clean = re.sub(r"\b(jk|sk|fk|fc|sc|ac|bc|cf|cd|ud|sd|rc|afc|ec|ba|mg|sp|rj|rs|pr|w|u21|u23|u19)\b", " ", team_norm)
    clean = re.sub(r"\s+", " ", clean).strip()
    if not clean or len(clean) < 5:
        return None
    toks = clean.split()
    if len(toks) == 1:
        if toks[0] in _AMBIGUOUS_SINGLE_NAMES or len(toks[0]) < 6:
            return None
        return toks[0]
    # Keep full multi-word team name (e.g. "manchester city", "bayern munich", "crystal palace")
    return " ".join(toks[:3])


def _match_items_to_fixtures(
    items: List[Dict[str, Any]],
    nba_injuries: List[Dict[str, Any]],
    fixtures: List[Dict[str, str]],
) -> Dict[str, List[Dict[str, Any]]]:
    """Cross-matches live intelligence items & NBA injuries to active BULTEN teams."""
    team_index: Dict[str, List[Tuple[str, str, str, str, str]]] = {}
    for fx in fixtures:
        sp = fx["sport"]
        for tname, tnorm in ((fx["home"], fx["homeNorm"]), (fx["away"], fx["awayNorm"])):
            phrase = _distinctive_phrase(tnorm)
            if not phrase:
                continue
            team_index.setdefault(sp, []).append((phrase, tnorm, tname, fx["match"], fx["league"]))

    team_alerts: Dict[str, List[Dict[str, Any]]] = {}

    def push_team_alert(sport: str, tnorm: str, alert: Dict[str, Any]) -> None:
        key = f"{sport}:{tnorm}"
        arr = team_alerts.setdefault(key, [])
        if any(a["title"] == alert["title"] for a in arr):
            return
        if len(arr) < 3:
            arr.append(alert)

    # 1. Exact match for structured NBA injuries — ONLY Star & Main Rotation players!
    for inj in nba_injuries:
        if inj.get("role") not in ("star", "rotation") or inj["severity"] not in ("high", "medium"):
            continue
        tnorm = inj["teamNorm"]
        tag = f" · {inj['statTag']}" if inj.get("statTag") else ""
        push_team_alert("basketball", tnorm, {
            "category": "injury",
            "categoryLabel": inj["statusTr"],
            "title": f"{inj['player']} ({inj['roleTr']}{tag})",
            "summary": inj["comment"],
            "sourceName": "ESPN NBA Sakatlık",
            "url": inj["url"],
            "severity": inj["severity"],
        })

    # 2. Strict headline-first match for news/injury/suspension/lineup items
    for item in items:
        sp = item["sport"]
        candidates = team_index.get(sp) or []
        if not candidates:
            continue
        if item.get("team"):
            t_norm = normalize_team_name(item["team"]).replace("la clippers", "los angeles clippers")
            for _ph, fx_norm, fx_tname, fx_match, fx_league in candidates:
                fx_cmp = fx_norm.replace("la clippers", "los angeles clippers")
                if t_norm == fx_cmp:
                    item["matchedTeam"] = fx_tname
                    item["matchedFixture"] = fx_match
                    item["matchedLeague"] = fx_league
                    break
            continue

        norm_title = f" {normalize_text(item['title'])} "
        # Exclude transfer rumors, TV guides, recaps & ex-player stories from match-card red alerts
        is_noise_for_card = bool(re.search(
            r"\b(transfer rumors?|tv channel|kick-?off time|how to watch|ma[çc] sonucu|yaz[ıi]l[ıi] [öo]zet|"
            r"recap|highlights|ex-|former |violence|condemned|denies|eye move|on .* radar)\b",
            item["title"],
            re.IGNORECASE,
        ))
        has_headline_alert_kw = bool(
            _INJURY_KW.search(item["title"]) or _SUSP_KW.search(item["title"]) or _LINEUP_KW.search(item["title"])
        )
        for phrase, fx_norm, fx_tname, fx_match, fx_league in candidates:
            if f" {phrase} " in norm_title:
                item["matchedTeam"] = fx_tname
                item["matchedFixture"] = fx_match
                item["matchedLeague"] = fx_league
                if (
                    item["category"] in ("injury", "suspension", "lineup")
                    and has_headline_alert_kw
                    and not is_noise_for_card
                ):
                    push_team_alert(sp, fx_norm, {
                        "category": item["category"],
                        "categoryLabel": item["categoryLabel"],
                        "title": item["title"],
                        "summary": item.get("summary", "")[:160],
                        "sourceName": item["sourceName"],
                        "url": item["url"],
                        "severity": "high" if item["category"] in ("injury", "suspension") else "medium",
                    })
                break

    return team_alerts


class SportsIntelCollector:
    """Fetches, normalizes, classifies and persists live sports intelligence."""

    def collect(self) -> Dict[str, Any]:
        all_items: List[Dict[str, Any]] = []
        active_feeds: List[str] = []

        with ThreadPoolExecutor(max_workers=16) as pool:
            nba_fut = pool.submit(_fetch_nba_injuries)
            espn_futs = {pool.submit(_fetch_espn_news, cfg): cfg["id"] for cfg in ESPN_NEWS_FEEDS}
            rss_futs = {pool.submit(_fetch_rss_feed, cfg): cfg["id"] for cfg in RSS_FEEDS}

            try:
                nba_injuries, nba_feed_items = nba_fut.result(timeout=12)
                if nba_injuries:
                    active_feeds.append("espn_nba_inj")
                    all_items.extend(nba_feed_items[:45])
            except Exception:
                nba_injuries = []

            for fut, fid in espn_futs.items():
                try:
                    rows = fut.result(timeout=10)
                    if rows:
                        active_feeds.append(fid)
                        all_items.extend(rows)
                except Exception:
                    pass

            for fut, fid in rss_futs.items():
                try:
                    rows = fut.result(timeout=10)
                    if rows:
                        active_feeds.append(fid)
                        all_items.extend(rows)
                except Exception:
                    pass

        # Deduplicate by normalized title
        deduped: List[Dict[str, Any]] = []
        seen_titles = set()
        for it in all_items:
            tkey = normalize_text(it["title"])[:90]
            if not tkey or tkey in seen_titles:
                continue
            seen_titles.add(tkey)
            deduped.append(it)

        # Match against active fixtures
        fixtures = _load_active_fixtures()
        team_alerts = _match_items_to_fixtures(deduped, nba_injuries, fixtures)

        # Sort: matched alerts first, then injury/suspension/lineup priority, then newest
        deduped.sort(
            key=lambda x: (
                1 if x.get("matchedFixture") else 0,
                int(x.get("priority") or 50),
                str(x.get("publishedAt") or ""),
            ),
            reverse=True,
        )

        # Keep balanced coverage across all 4 sports AND guarantee rich Turkish + Global slices
        by_sport_lang_cap = {
            ("football", "tr"): 45,
            ("football", "global"): 95,
            ("basketball", "tr"): 30,
            ("basketball", "global"): 55,
            ("tennis", "tr"): 14,
            ("tennis", "global"): 24,
            ("volleyball", "tr"): 25,
            ("volleyball", "global"): 18,
        }
        selected: List[Dict[str, Any]] = []
        used_sl: Dict[Tuple[str, str], int] = {}
        used = {"football": 0, "basketball": 0, "tennis": 0, "volleyball": 0}
        for it in deduped:
            sp = it.get("sport") or "football"
            lg = it.get("lang") or "global"
            cap = by_sport_lang_cap.get((sp, lg), 20)
            if used_sl.get((sp, lg), 0) < cap:
                used_sl[(sp, lg)] = used_sl.get((sp, lg), 0) + 1
                used[sp] = used.get(sp, 0) + 1
                selected.append(it)

        counts_by_cat: Dict[str, int] = {}
        counts_by_lang: Dict[str, int] = {}
        matched_count = 0
        for it in selected:
            c = it.get("category") or "news"
            counts_by_cat[c] = counts_by_cat.get(c, 0) + 1
            lg = it.get("lang") or "global"
            counts_by_lang[lg] = counts_by_lang.get(lg, 0) + 1
            if it.get("matchedFixture"):
                matched_count += 1

        tr_tz = timezone(timedelta(hours=3))
        return {
            "version": "v1309-live-sports-intel",
            "generatedAt": datetime.now(tr_tz).isoformat(timespec="seconds"),
            "activeFeedsCount": len(set(active_feeds)),
            "activeFeeds": sorted(set(active_feeds)),
            "totalItems": len(selected),
            "nbaInjuriesCount": len(nba_injuries),
            "matchedAlertsCount": matched_count,
            "countsBySport": used,
            "countsByCategory": counts_by_cat,
            "countsByLang": counts_by_lang,
            "nbaInjuries": nba_injuries[:120],
            "teamAlerts": team_alerts,
            "items": selected,
        }

    def write_snapshot(self, output_path: Path = INTEL_SNAPSHOT_PATH) -> Dict[str, Any]:
        payload = self.collect()
        if payload["totalItems"] == 0 and output_path.exists():
            try:
                prev = json.loads(output_path.read_text(encoding="utf-8"))
                if prev.get("items"):
                    return prev
            except Exception:
                pass
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        return payload


def enrich_records_with_intel(records: List[Dict[str, Any]], intel_payload: Optional[Dict[str, Any]] = None) -> int:
    """Attach live team injury/suspension/lineup alerts onto odds-snapshot.json match records."""
    if intel_payload is None and INTEL_SNAPSHOT_PATH.exists():
        try:
            intel_payload = json.loads(INTEL_SNAPSHOT_PATH.read_text(encoding="utf-8"))
        except Exception:
            intel_payload = None
    if not intel_payload:
        return 0
    team_alerts = intel_payload.get("teamAlerts") or {}
    if not team_alerts:
        return 0

    enriched = 0
    for r in records:
        if r.get("bookmaker") == "polymarket":
            continue
        sp = str(r.get("sport") or "football")
        home_n = normalize_team_name(r.get("home") or "")
        away_n = normalize_team_name(r.get("away") or "")
        found: List[Dict[str, Any]] = []
        for tn in (home_n, away_n):
            if not tn:
                continue
            al = team_alerts.get(f"{sp}:{tn}")
            if al:
                found.extend(al[:1])
        if found:
            top = found[0]
            r["intelAlert"] = f"{top['categoryLabel']}: {top['title']}"[:120]
            r["intelCategory"] = top["category"]
            r["intelUrl"] = top.get("url") or ""
            r["intelSource"] = top.get("sourceName") or ""
            enriched += 1
    return enriched


if __name__ == "__main__":
    snap = SportsIntelCollector().write_snapshot()
    print(
        f"[SportsIntelCollector] Wrote {snap['totalItems']} items | "
        f"NBA Injuries: {snap['nbaInjuriesCount']} | Active Feeds: {snap['activeFeedsCount']} | "
        f"Matched Bulten Alerts: {snap['matchedAlertsCount']} | Sports: {snap['countsBySport']}"
    )


def _is_youth_football_match(home: str = "", away: str = "", league: str = "") -> bool:
    txt = f"{home} {away} {league}".lower()
    return bool(re.search(r"\b(u23|u21|u19|u18|u17|u16|sub-?23|sub-?21|sub-?19)\b", txt))
