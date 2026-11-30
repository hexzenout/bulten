"""
BULTEN Multi-Source Data Engine Orchestrator (adapters/engine.py).

Runs XBetAdapter (main + deep sub-markets), IddaaAdapter, EspnReferenceAdapter,
and PolymarketAdapter concurrently, aligns cross-source matchIds, computes real
mathematical EV & barem gaps, strips expired contracts, and writes odds-snapshot.json.
"""
from __future__ import annotations


import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Set, Tuple

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from adapters.base import (
    SNAPSHOT_PATH,
    CatalogMarketMapper,
    is_timestamp_expired,
)
from adapters.espn_sharp import EspnReferenceAdapter
from adapters.iddaa import IddaaAdapter
from adapters.polymarket import PolymarketAdapter
from adapters.stake import StakeAdapter
from adapters.gamdom import GamdomAdapter
from adapters.stats_radar import StatsRadarEnricher
from adapters.sports_intel import SportsIntelCollector, enrich_records_with_intel
from adapters.nba_props import NbaPlayerPropsCollector
from adapters.xbet import XBetAdapter


def _tokens(norm_side: str) -> Set[str]:
    return {w for w in str(norm_side or "").split() if len(w) >= 3}


def _fixtures_match(norm_a: str, norm_b: str, sport_a: str, sport_b: str) -> bool:
    if sport_a != sport_b:
        return False
    if norm_a == norm_b and norm_a:
        return True
    parts_a = norm_a.split("|")
    parts_b = norm_b.split("|")
    if len(parts_a) != 2 or len(parts_b) != 2:
        return False
    ha, aa = _tokens(parts_a[0]), _tokens(parts_a[1])
    hb, ab = _tokens(parts_b[0]), _tokens(parts_b[1])
    if not ha or not aa or not hb or not ab:
        return False
    home_hit = bool(ha & hb) or parts_a[0] in parts_b[0] or parts_b[0] in parts_a[0]
    away_hit = bool(aa & ab) or parts_a[1] in parts_b[1] or parts_b[1] in parts_a[1]
    return home_hit and away_hit


import re
def _is_youth_record(r: dict) -> bool:
    if str(r.get('sport') or '').lower() in ('basketball', '3'):
        return False
    txt = f"{r.get('homeTeam') or r.get('home') or ''} {r.get('awayTeam') or r.get('away') or ''} {r.get('match') or ''} {r.get('league') or ''}"
    return bool(re.search(r'\b(u23|u21|u19|u18|u17|u16|sub-?23|sub-?21|sub-?19|reserves?|b team)\b', txt, re.I))


def _enrich_cross_book_edges(records: List[Dict[str, Any]], prev_snapshot_path: Path = SNAPSHOT_PATH) -> List[Dict[str, Any]]:
    prev_map: Dict[str, Dict[str, Any]] = {}
    if prev_snapshot_path.exists():
        try:
            old_data = json.loads(prev_snapshot_path.read_text(encoding="utf-8"))
            for pr in old_data.get("records", []):
                pk = f"{pr.get('bookmaker')}|{pr.get('matchId')}|{pr.get('marketId') or pr.get('market')}|{pr.get('line')}|{pr.get('outcome')}"
                prev_map[pk] = pr
        except Exception:
            pass

    def _norm_fixture(r: Dict[str, Any]) -> str:
        fn = str(r.get("fixtureNorm") or "").strip().lower()
        if fn:
            return fn
        h = str(r.get("homeTeam") or r.get("home") or "").strip().lower()
        a = str(r.get("awayTeam") or r.get("away") or "").strip().lower()
        return f"{h}|{a}" if h and a else str(r.get("matchId") or "")

    # 1. Geçmiş oran / düşüş (dropPct) takibi
    for r in records:
        pk = f"{r.get('bookmaker')}|{r.get('matchId')}|{r.get('marketId') or r.get('market')}|{r.get('line')}|{r.get('outcome')}"
        cur = float(r.get("current") or r.get("odds") or 0)
        prev = prev_map.get(pk)
        if prev and cur > 1.0:
            op = float(prev.get("opening") or prev.get("current") or cur)
            hist = list(prev.get("history") or [op])
            if not hist or abs(hist[-1] - cur) >= 0.01:
                hist.append(round(cur, 3))
            r["opening"] = round(op, 3)
            r["history"] = hist[-12:]
            if op > cur:
                r["dropPct"] = round(((op - cur) / op) * 100.0, 2)

    # 2. Aynı maç + aynı marketId + line + outcome için bürolar arası oran farkı (evPct)
    exact_groups: Dict[Tuple[str, str, Any, str], List[Dict[str, Any]]] = {}
    # 3. Aynı maç + aynı marketId ailesi için bürolar arası barem kayması (lineGap)
    family_groups: Dict[Tuple[str, str, str], List[Dict[str, Any]]] = {}

    for r in records:
        if r.get("bookmaker") == "polymarket":
            sp = str(r.get("sport") or "").lower()
            if sp not in ("football", "basketball", "futbol", "basketbol"):
                continue
            yp = float(r.get("yesPrice") or 0)
            if yp > 0.02 and not float(r.get("current") or r.get("odds") or 0):
                dec = round(1.0 / yp, 3)
                r["current"] = dec
                r["odds"] = dec
        fix = _norm_fixture(r)
        mid_raw = str(r.get("matchedMarketId") or r.get("marketId") or r.get("market") or "").strip().lower()
        mlab = str(r.get("marketLabel") or r.get("sourceMarketName") or "").strip().lower()
        if not mid_raw or mid_raw == "none" or not mlab or mlab == "none":
            continue
        scope = "1h" if any(k in f"{mid_raw} {mlab}" for k in ("1h", "first_half", "ilk_yari", "ilk yarı", "1. yarı")) else (
                "2h" if any(k in f"{mid_raw} {mlab}" for k in ("2h", "second_half", "ikinci_yari", "2. yarı")) else (
                "home" if any(k in f"{mid_raw} {mlab}" for k in ("home", "ev_sahibi", "ev sahibi")) else (
                "away" if any(k in f"{mid_raw} {mlab}" for k in ("away", "deplasman")) else "ft")))
        mid = f"{mid_raw}|{scope}"
        out = str(r.get("outcome") or r.get("selection") or "").strip().lower()
        line = r.get("line")
        exact_groups.setdefault((fix, mid, line, out), []).append(r)
        if line is not None:
            try:
                float(line)
                family_groups.setdefault((fix, mid, out), []).append(r)
            except (TypeError, ValueError):
                pass

    for grp in exact_groups.values():
        bks = {x.get("bookmaker") for x in grp}
        if len(bks) < 2:
            continue
        odds_vals = [float(x.get("current") or x.get("odds") or 0) for x in grp if float(x.get("current") or x.get("odds") or 0) > 1.0]
        if len(odds_vals) < 2:
            continue
        pin_vals = [float(x.get("current") or x.get("odds") or 0) for x in grp if x.get("bookmaker") == "pinnacle" and float(x.get("current") or x.get("odds") or 0) > 1.0]
        for r in grp:
            cur = float(r.get("current") or r.get("odds") or 0)
            if cur <= 1.0:
                continue
            others = [float(x.get("current") or x.get("odds") or 0) for x in grp if x.get("bookmaker") != r.get("bookmaker") and float(x.get("current") or x.get("odds") or 0) > 1.0]
            if not others:
                continue
            ref = pin_vals[0] if (pin_vals and r.get("bookmaker") != "pinnacle") else (sum(others) / len(others))
            if ref > 1.0:
                edge = ((cur / ref) - 1.0) * 100.0
                if 0 < edge <= 80.0 and edge > float(r.get("evPct") or 0):
                    r["evPct"] = round(edge, 2)
                r["referenceOdd"] = round(ref, 3)

    for grp in family_groups.values():
        bks = {x.get("bookmaker") for x in grp}
        if len(bks) < 2:
            continue
        lines = [float(x["line"]) for x in grp]
        min_l, max_l = min(lines), max(lines)
        gap = round(max_l - min_l, 2)
        if 1.0 <= gap <= 4.5:
            for r in grp:
                cur_l = float(r["line"])
                if cur_l in (min_l, max_l) and gap > float(r.get("lineGap") or 0):
                    r["lineGap"] = gap

    return records


class MultiSourceDataEngine:
    def __init__(self) -> None:
        self.mapper = CatalogMarketMapper()
        self.adapters = [
            XBetAdapter(mapper=self.mapper, max_football=18, max_basketball=10),
            IddaaAdapter(mapper=self.mapper),
            EspnReferenceAdapter(mapper=self.mapper),
            PolymarketAdapter(mapper=self.mapper),
            StakeAdapter(mapper=self.mapper),
            GamdomAdapter(mapper=self.mapper),
        ]

    def collect_all(self) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
        by_source: Dict[str, List[Dict[str, Any]]] = {}
        counts: Dict[str, int] = {}

        with ThreadPoolExecutor(max_workers=len(self.adapters)) as pool:
            futs = {pool.submit(ad.fetch_records): ad.source_id for ad in self.adapters}
            for fut in as_completed(futs):
                sid = futs[fut]
                try:
                    rows = fut.result() or []
                except Exception:
                    rows = []
                by_source[sid] = rows
                counts[sid] = len(rows)

        # Fallback: if a live bookmaker temporarily returned 0 due to rate-limit, preserve non-expired rows from existing snapshot
        if SNAPSHOT_PATH.exists():
            try:
                prev = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
                prev_rows = prev.get("records") or []
                for sid in ("stake", "gamdom", "1xbet", "iddaa"):
                    if not by_source.get(sid):
                        kept = [
                            r for r in prev_rows
                            if r.get("bookmaker") == sid
                            and (r.get("isLive") or not is_timestamp_expired(r.get("kickoff"), grace_seconds=7200))
                        ]
                        if kept:
                            by_source[sid] = kept
                            counts[sid] = len(kept)
            except Exception:
                pass

        # Align matchId across 1xBet, İddaa, Stake, Gamdom & Pinnacle so multi-site comparisons & EV work seamlessly
        canonical_fixtures: List[Tuple[str, str, str]] = []  # (fixtureNorm, sport, canonicalMatchId)
        sports_rows = (
            by_source.get("1xbet", [])
            + by_source.get("stake", [])
            + by_source.get("gamdom", [])
            + by_source.get("iddaa", [])
            + by_source.get("pinnacle", [])
        )

        for row in sports_rows:
            fn = str(row.get("fixtureNorm") or "")
            sp = str(row.get("sport") or "football")
            matched_cid = None
            for ex_fn, ex_sp, ex_cid in canonical_fixtures:
                if _fixtures_match(fn, ex_fn, sp, ex_sp):
                    matched_cid = ex_cid
                    break
            if matched_cid:
                row["matchId"] = matched_cid
            else:
                canonical_fixtures.append((fn, sp, row["matchId"]))

        # Compute EV vs sharp Pinnacle fairProb when available on same (matchId, marketId, outcome)
        sharp_lookup: Dict[Tuple[str, str, str], Dict[str, Any]] = {}
        sharp_lines: Dict[Tuple[str, str], float] = {}
        for r in by_source.get("pinnacle", []):
            if r.get("fairProb"):
                sharp_lookup[(r["matchId"], r["marketId"], r["outcome"])] = r
            if r.get("line") is not None:
                sharp_lines[(r["matchId"], r["marketId"])] = float(r["line"])

        for r in by_source.get("1xbet", []) + by_source.get("stake", []) + by_source.get("gamdom", []) + by_source.get("iddaa", []):
            ref = sharp_lookup.get((r["matchId"], r["marketId"], r["outcome"]))
            if ref and ref.get("fairProb"):
                fp = float(ref["fairProb"])
                r["referenceProb"] = fp
                r["referenceOdd"] = ref["current"]
                ev_pct = round((fp * float(r["current"]) - 1.0) * 100.0, 1)
                if ev_pct > 0:
                    r["evPct"] = ev_pct
                    if ev_pct >= 2.5 and not r.get("info"):
                        r["signalType"] = "Fiyat Hatası"
                        r["info"] = f"{r['bookmaker'].upper()} oranı ({r['current']}) keskin referansın ({ref['current']}) üzerinde kalmış!"
            ref_line = sharp_lines.get((r["matchId"], r["marketId"]))
            if ref_line is not None and r.get("line") is not None:
                gap = round(abs(float(r["line"]) - ref_line), 1)
                if gap >= 1.0:
                    r["lineGap"] = gap
                    r["signalType"] = "Barem Farkı"

        # Prioritize 1xBet deep/main records, Pinnacle sharp reference, cross-matched İddaa, and top upcoming İddaa
        matched_ids = {r["matchId"] for r in by_source.get("1xbet", []) + by_source.get("stake", []) + by_source.get("gamdom", []) + by_source.get("pinnacle", [])}
        iddaa_all = by_source.get("iddaa", [])
        iddaa_priority = [r for r in iddaa_all if r["matchId"] in matched_ids]
        iddaa_other = [r for r in iddaa_all if r["matchId"] not in matched_ids][:500]
        prioritized_sports = by_source.get("1xbet", []) + by_source.get("stake", []) + by_source.get("gamdom", []) + by_source.get("pinnacle", []) + iddaa_priority + iddaa_other

        # Statistical form, streak & deep-market line alerts (corners, cards, fouls, goals, quarters)
        try:
            StatsRadarEnricher().enrich_records(prioritized_sports)
        except Exception:
            pass

        # Live global & Turkish injury/suspension/squad intelligence enrichment + NBA player props
        try:
            intel_snap = SportsIntelCollector().write_snapshot()
            enrich_records_with_intel(prioritized_sports, intel_snap)
            NbaPlayerPropsCollector().write_snapshot()
        except Exception:
            pass

        # Filter out any expired records across all sources and deduplicate
        clean_records: List[Dict[str, Any]] = []
        seen_keys: Set[str] = set()
        for r in prioritized_sports + by_source.get("polymarket", []):
            exp_field = r.get("expiresAt") if r.get("bookmaker") == "polymarket" else r.get("kickoff")
            grace = -60 if r.get("bookmaker") == "polymarket" else 7200
            if not r.get("isLive") and exp_field and is_timestamp_expired(exp_field, grace_seconds=grace):
                continue
            dedup_key = f"{r.get('bookmaker')}|{r.get('matchId')}|{r.get('marketId') or r.get('market')}|{r.get('line')}|{r.get('outcome')}"
            if _is_youth_record(r) or dedup_key in seen_keys:
                continue
            seen_keys.add(dedup_key)
            clean_records.append(r)

        clean_records = _enrich_cross_book_edges(clean_records)
        return clean_records, counts

    def write_snapshot(self, output_path: Path = SNAPSHOT_PATH) -> Dict[str, Any]:
        records, counts = self.collect_all()
        if not records and output_path.exists():
            try:
                existing = json.loads(output_path.read_text(encoding="utf-8"))
                if existing.get("records"):
                    return existing
            except Exception:
                pass
        sport_matches = {
            r["matchId"] for r in records if r.get("bookmaker") != "polymarket"
        }
        tr_tz = timezone(timedelta(hours=3))
        payload = {
            "version": "v1308-live-multi-engine",
            "generatedAt": datetime.now(tr_tz).isoformat(timespec="seconds"),
            "mode": "live",
            "sourcesActive": [k for k, v in counts.items() if v > 0],
            "sourceCounts": counts,
            "matchesCount": len(sport_matches),
            "recordsCount": len(records),
            "records": records,
        }
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        return payload


if __name__ == "__main__":
    engine = MultiSourceDataEngine()
    snap = engine.write_snapshot()
    print(
        f"[MultiSourceDataEngine] Wrote {snap['recordsCount']} live records | "
        f"Matches: {snap['matchesCount']} | Sources: {snap['sourceCounts']}"
    )
