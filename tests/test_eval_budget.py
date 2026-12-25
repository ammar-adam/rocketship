"""A run that hits the spend ceiling must stop, not report the pairs that got through."""
from __future__ import annotations

import pytest

from evals import arms, runner
from evals import config as C
from evals.budget import BudgetExceeded, BudgetGuard


def test_ceiling_stops_the_arm(monkeypatch, tmp_path):
    guard = BudgetGuard(0.0)

    def paid_arm(ticker, as_of, rank, total, seed):
        guard.reserve(1000, 1000)

    monkeypatch.setitem(arms.ARM_FNS, "full_debate", paid_arm)
    monkeypatch.setattr(C, "RAW_DIR", str(tmp_path))
    with pytest.raises(BudgetExceeded):
        runner.run_arm("full_debate", [{"ticker": "AAPL", "as_of_date": "2025-09-15"}],
                       {"2025-09-15": {"AAPL": 1}}, seed=1, workers=1, progress=False)
    assert not list(tmp_path.iterdir()), "a partial arm must not be written as a result"
