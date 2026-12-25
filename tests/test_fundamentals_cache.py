"""One yfinance `.info` read per ticker per day, shared by sector and quality."""
from __future__ import annotations

import pytest

from src import data_fetcher
from src.rocket_score import compute_quality_score
from src.universe import get_sector


@pytest.fixture
def yahoo(monkeypatch, tmp_path):
    """Stub yf.Ticker; returns the list of tickers read and the reply to give."""
    reads, reply = [], {"sector": "Energy", "operatingMargins": 0.35}

    class Ticker:
        def __init__(self, ticker):
            self.ticker = ticker

        @property
        def info(self):
            reads.append(self.ticker)
            if isinstance(reply.get("raise"), Exception):
                raise reply["raise"]
            return dict(reply)

    monkeypatch.setattr(data_fetcher.yf, "Ticker", Ticker)
    monkeypatch.setattr(data_fetcher, "CACHE_DIR", str(tmp_path / "cache"))
    return reads, reply


def test_sector_and_quality_share_one_read(yahoo):
    reads, _ = yahoo
    assert get_sector("XOM") == "Energy"
    _, details = compute_quality_score("XOM", {})
    assert details["raw_metrics"]["operating_margin"] == 35.0
    assert reads == ["XOM"]


def test_a_failed_read_is_not_cached(yahoo):
    reads, reply = yahoo
    reply["raise"] = RuntimeError("rate limited")
    assert get_sector("XOM") == "Unknown"
    del reply["raise"]
    assert get_sector("XOM") == "Energy"
    assert reads == ["XOM", "XOM"]


def test_prune_keeps_only_todays_files(yahoo, tmp_path):
    get_sector("XOM")
    stale = tmp_path / "cache" / "XOM_252d_2020-01-01.pkl"
    stale.write_bytes(b"")
    data_fetcher.prune_cache()
    assert not stale.exists()
    assert len(list((tmp_path / "cache").iterdir())) == 1
