"""
The debate pipeline in backend/main.py, end to end against a fake LLM.

The failure cases matter most: a call that produced no opinion must count against
llm_health however it failed, or an outage reads as a healthy run of HOLDs.
"""
from __future__ import annotations

import asyncio
import importlib.util
import json
import os
import re
import threading

import httpx
import pytest

pytest.importorskip("fastapi")

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RUN = "20260101_000000"
TICKERS = [f"T{i:02d}" for i in range(12)]


@pytest.fixture
def main(monkeypatch, tmp_path):
    """A fresh backend/main.py writing to tmp_path, with a run ready to debate."""
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("DEEPSEEK_API_KEY", "k" * 30)
    monkeypatch.setenv("NEWS_API_KEY", "")
    spec = importlib.util.spec_from_file_location(
        "backend_main_under_test", os.path.join(REPO_ROOT, "backend", "main.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.write_artifact(RUN, "rocket_scores.json", json.dumps([
        {"ticker": t, "rocket_score": 90 - i, "sector": f"S{i % 4}"}
        for i, t in enumerate(TICKERS)
    ]))
    module.write_status(RUN, "debate_ready", {})
    yield module
    module.executor.shutdown(wait=True)


def fake_llm(monkeypatch, reply):
    """Route the pipeline's client to `async reply(ticker, is_judge) -> str`."""
    prompts = []

    async def handler(request):
        messages = json.loads(request.content)["messages"]
        user = messages[1]["content"]
        prompts.append(user)
        ticker = re.search(r'"ticker": "(\w+)"', user).group(1)
        content = await reply(ticker, "You are the Judge" in messages[0]["content"])
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    return prompts


GOOD = json.dumps({"verdict": "ENTER", "confidence": 70, "thesis": "t", "reasoning": "r"})


def load(main, name):
    return json.loads(main.read_artifact(RUN, name))


def test_results_follow_candidate_order_not_finish_order(main, monkeypatch):
    async def reply(ticker, is_judge):
        await asyncio.sleep(0.05 if ticker == TICKERS[0] else 0)
        return GOOD

    prompts = fake_llm(monkeypatch, reply)
    main.run_debate_pipeline(RUN)

    summary = load(main, "debate/debate_summary.json")
    assert list(summary["byTicker"]) == TICKERS
    assert summary["llm_health"] == {"calls": 60, "failures": 0, "failure_rate": 0.0}
    status = load(main, "status.json")
    assert (status["stage"], status["progress"]["done"]) == ("debate_ready", 12)
    assert len(prompts) == 60
    assert not any('"raw"' in p for p in prompts), "the judge must not get each memo twice"


@pytest.mark.parametrize("failure", ["not json", "timeout", "crash"])
def test_every_kind_of_dead_llm_aborts_the_run(main, monkeypatch, failure):
    async def reply(ticker, is_judge):
        if failure == "timeout":
            raise httpx.ReadTimeout("")  # str() is empty, as it is in real life
        return "not json" if failure == "not json" else GOOD

    fake_llm(monkeypatch, reply)
    if failure == "crash":
        async def boom(*a, **k):
            raise RuntimeError("boom")
        monkeypatch.setattr(main, "run_single_debate_with_news", boom)
    main.run_debate_pipeline(RUN)

    assert load(main, "status.json")["stage"] == "error"
    error = load(main, "debate/debate_error.json")
    assert (error["llm_calls"], error["llm_failures"]) == (60, 60)
    assert main.read_artifact(RUN, "final_buys.json") is None


def test_a_malformed_judge_field_fails_one_stock_not_the_run(main, monkeypatch):
    async def reply(ticker, is_judge):
        if is_judge and ticker == TICKERS[2]:
            return json.dumps({"verdict": "ENTER", "confidence": 70, "tags": {"AI": True}})
        return GOOD

    fake_llm(monkeypatch, reply)
    main.run_debate_pipeline(RUN)

    assert load(main, "status.json")["stage"] == "debate_ready"
    summary = load(main, "debate/debate_summary.json")
    assert list(summary["byTicker"]) == TICKERS
    assert summary["byTicker"][TICKERS[2]]["error"]
    assert summary["byTicker"][TICKERS[2]]["judge_verdict"] == "HOLD"


def test_skip_cancels_the_request_in_flight(main, monkeypatch):
    cancelled = []

    async def reply(ticker, is_judge):
        if ticker == TICKERS[3]:
            main.add_skipped(RUN, ticker)
            try:
                await asyncio.sleep(30)
            except asyncio.CancelledError:
                cancelled.append(ticker)
                raise
        return GOOD

    fake_llm(monkeypatch, reply)
    main.run_debate_pipeline(RUN)

    summary = load(main, "debate/debate_summary.json")
    assert len(cancelled) == 4
    assert summary["skipped"] == [TICKERS[3]]
    assert summary["byTicker"][TICKERS[3]]["skipped"] is True
    assert summary["llm_health"]["calls"] == 55


def test_missing_key_fails_without_inventing_memos(main, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "")
    main.run_debate_pipeline(RUN)
    status = load(main, "status.json")
    assert status["stage"] == "error"
    assert "DEEPSEEK_API_KEY" in status["errors"][0]
    assert not os.path.exists(os.path.join(main.RUNS_DIR, RUN, "debate"))


def test_second_start_does_not_launch_a_second_pipeline(main, monkeypatch):
    release, starts = threading.Event(), []

    def pipeline(run_id, extras):
        starts.append(run_id)
        release.wait(10)

    monkeypatch.setattr(main, "run_debate_pipeline", pipeline)
    first = asyncio.run(main.start_debate(RUN, main.DebateRequest()))
    second = asyncio.run(main.start_debate(RUN, main.DebateRequest()))
    release.set()
    main.executor.shutdown(wait=True)

    assert first["message"] == "Debate started"
    assert second == {"success": True, "message": "Debate already running"}
    assert starts == [RUN]
    assert not main._active_debates, "a finished run can be debated again"
