"""
BULTEN Modular Multi-Source Odds & Prediction Market Data Engine.
"""

from .base import BaseOddsAdapter, CatalogMarketMapper
from .xbet import XBetAdapter
from .iddaa import IddaaAdapter
from .espn_sharp import EspnReferenceAdapter
from .polymarket import PolymarketAdapter
from .stake import StakeAdapter
from .gamdom import GamdomAdapter

ADAPTER_REGISTRY = {
    "1xbet": XBetAdapter,
    "iddaa": IddaaAdapter,
    "pinnacle": EspnReferenceAdapter,
    "polymarket": PolymarketAdapter,
    "stake": StakeAdapter,
    "gamdom": GamdomAdapter,
}

__all__ = [
    "ADAPTER_REGISTRY",
    "BaseOddsAdapter",
    "CatalogMarketMapper",
    "XBetAdapter",
    "IddaaAdapter",
    "EspnReferenceAdapter",
    "PolymarketAdapter",
    "StakeAdapter",
    "GamdomAdapter",
]
