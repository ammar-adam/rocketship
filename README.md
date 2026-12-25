# RocketShip

A multi-agent LLM stock screener, and a harness that measures whether any of it works.

[**Live**](https://rocketshipstocks.vercel.app) · Python / FastAPI / Fly.io · Next.js 16 / TypeScript / Vercel · DeepSeek · CVXPY

The pipeline is real: it screens ~493 S&P 500 names, runs four analyst agents and a
judge over the top candidates, and sizes a portfolio with a convex optimiser. The
reason this repo exists is the second half. Every stage is scored against realised
forward returns, and the results are published whether or not they flatter the product.

They mostly do not.

---

## The finding

| Question | Answer | Evidence |
|---|---|---|
| Does the deterministic screen rank forward returns? | **No** | rank IC +0.026, CI [-0.096, +0.146] |
| Does the 5-agent debate beat one LLM call? | **No** | paired delta -0.027, CI [-0.079, +0.024] |
| Does the debate add anything beyond the score it is handed? | **No** | incremental rho -0.016, CI [-0.053, +0.024] |
| Does the optimiser beat dividing by N? | **No** | +0.02%, CI [-0.80%, +0.94%] |
| Can a correctly specified screen rank returns? | **Yes** | momentum vs RocketScore, paired delta **+0.057, CI [+0.024, +0.092]** |

Labels are realised 1-month and 3-month total returns, excess of SPY. Intervals are
cluster bootstraps resampling as-of dates, not tickers, because names within a date are
cross-correlated. Arm comparisons share one resample plan, so every difference interval
is paired.

Total LLM spend to establish all of the above, across a pilot and two full runs:
**$5.30**.

The last row is the point. The first four say the shipped pipeline does not beat a free
baseline. The fifth says the diagnosis was right about *why*, and that the fix separates
from noise on 19,051 stock-dates.

---

## Rebuild the screen yourself

The eval is not a static report. [`/evals`](https://rocketshipstocks.vercel.app/evals)
ships the factor panel to the browser as quantised typed arrays (328 KB, max error
0.016 z) and recomputes the whole thing client-side: seven factor weights on sliders,
Spearman via Pearson-on-ranks, a bootstrap over 36 per-date ICs, deciles and the realised
top-10 - live, on every drag.

Drag momentum to 100% and the IC goes to +0.081. Spread the weight evenly over all seven
and it collapses to +0.013. That is the "adding factors diluted the one that works"
result, as something you do rather than something you read.

---

## The pipeline under test

**1. Screen.** ~493 S&P 500 names (ex-MAG7), OHLCV via yfinance with caching, ten
technical indicators per stock, into a locked composite:

```
RocketScore = 0.45*technical + 0.25*volume + 0.20*quality + 0.10*macro   (+ tag bonus, max 2)
```

**2. Debate.** 30 candidates - 23 top-ranked, 5 edge cases at ranks 24-28, 2
best-of-worst from the bottom quartile. Bull, Bear, Regime and Value each write a memo
against the metrics and NewsAPI context, in parallel; a Judge reads all four plus the
underlying data and returns ENTER / HOLD / EXIT with a confidence and what would change
its mind.

**3. Construct.** Position limits force an 8-12 name book under a 6-per-sector cap, then
CVXPY sets weights under concentration and sector constraints against a shrinkage
covariance estimate.

Artifacts land in `runs/{timestamp}/`: `rocket_scores.json`, `debate_selection.json`,
`debate/{TICKER}.json`, `final_buys.json`, `portfolio.json`, `status.json`. The frontend
is a thin proxy over the FastAPI backend on Fly; artifacts live on the Fly volume.

---

## Method

`evals/` measures the pipeline stage by stage. Not LLM-as-judge: the labels are prices.

```bash
make eval        # everything -> results/
make selftest    # validate the harness itself, no API calls
make news-audit  # re-check the product's news source for now-anchored calls
```

Three stages, because "does it work" is three different questions.

| Stage | Question | Sample | LLM cost |
|---|---|---|---|
| **A** | Does the RocketScore screen rank forward returns? | 600 pairs, 12 monthly dates | $0 |
| **A2** | Does a correctly specified screen? | 19,051 pairs, 533 tickers, 36 dates | $0 |
| **B** | Does the debate beat one call, and beat the screen? | 600 pairs, 12 dates, 3 seeds | $3.44 |
| **C** | Does portfolio construction beat equal weight? | 12 monthly dates | $0 |

**As-of discipline.** The harness takes an explicit as-of date, requests news ending
strictly before it, re-verifies every `publishedAt`, truncates prices at the as-of
session, and raises `LeakError` rather than proceeding.

**Caching.** Every LLM call is keyed on
`sha256(model + system + user + temperature + max_tokens + seed)` and cached to disk, so
a pilot run is a strict prefix of the full run and nothing is ever paid for twice.

---

## Stage A: the screen shows no detectable ranking signal

| Score | 1M rank corr (95% CI) | 3M rank corr (95% CI) |
|---|---|---|
| **rocket_score** | +0.026 [-0.096, +0.146] | +0.013 [-0.070, +0.101] |
| technical | +0.018 [-0.103, +0.135] | +0.006 [-0.074, +0.087] |
| volume | +0.048 [-0.033, +0.130] | +0.035 [-0.038, +0.109] |
| macro | +0.028 [-0.085, +0.131] | +0.004 [-0.134, +0.126] |

Every interval straddles zero. Top-decile excess return is +2.29% [-0.89%, +5.64%] at
1M: a positive point estimate consistent with zero.

Two things fell out of it.

**The advertised weights are not the effective weights.** A component with no
cross-sectional variance cannot move a ranking whatever weight it carries:

| Component | Advertised | Actually moves the ranking |
|---|---:|---:|
| technical | 45% | **75.4%** |
| volume | 25% | 20.1% |
| quality | 20% | **0.0%** |
| macro | 10% | 4.5% |

Quality is 0% because the eval pins it to neutral: `compute_quality_score` reads
*current* fundamentals from yfinance whatever the as-of date, so it cannot be backtested
honestly at all. The locked 45/25/20/10 is effectively ~75/20/0/5.

**The tag bonus does nothing.** Effect on rank correlation: -0.000, CI [-0.007, +0.007].
Not "we cannot tell" - a tight interval around zero.

---

## Stage A2: a correctly specified screen does rank returns, and beats the shipped one

Stage A measured the shipped screen on 50 mega-caps over 12 dates and found nothing. The
diagnosis was that the universe, the signals and the sample were all wrong. This tests
that diagnosis on **19,051 pairs, 533 tickers, 36 monthly as-of dates** - 32x the sample -
with sector-neutral z-scores instead of hand-set absolute thresholds.

Head to head, identical pairs, 3M excess of SPY:

| Score | Rank IC (95% CI) |
|---|---|
| RocketScore (shipped) | +0.0237 [-0.0223, +0.0679] |
| **12-1 momentum, sector-neutral** | **+0.0805 [+0.0434, +0.1185]** |
| **momentum minus RocketScore (paired)** | **+0.0568 [+0.0244, +0.0920]** |

The paired difference **excludes zero**. A single, well-known, correctly constructed
factor beats the entire hand-tuned four-component RocketScore on the same 19,051 pairs.
That is the first positive result in this project, and it is held to the same standard as
every null.

**Two findings worth more than the headline.**

*The simplest thing wins.* A fitted seven-factor walk-forward model scores +0.0418
[-0.0082, +0.0920] - worse than the single momentum factor, and not significant. Naively
averaging all seven is worse still (+0.0135). Adding factors diluted the one that works.
The fitting is not the value; the correct specification of one signal is.

*Momentum is not a disguised sector bet.* Sector-neutralising the z-scores barely moves
it (+0.0964 raw, +0.0805 sector-neutral). It survives being demeaned within sector, which
is the check that usually kills this kind of result.

**Out of sample, purged.** 3-month labels on a monthly grid overlap, so training on a
date whose outcome window overlaps the test date leaks the answer. The walk-forward
purges 3 dates around each test date. Top-decile minus bottom-decile:
**+0.0670 [+0.0174, +0.1175]** over 3 months, still separating, with 51% turnover per
rebalance and a cost drag of ~26bp at 25bp round-trip.

---

## Stage B: the debate does not beat a single call, or the screen

600 pairs, 12 monthly as-of dates, 3 seeds, **7,200 real API calls, $3.44**, zero
failures. Every comparison is paired.

| Arm | 1M | 3M | $/decision | latency |
|---|---|---|---:|---:|
| `full_debate` | -0.010 +/- 0.016 | -0.001 +/- 0.005 | $0.00253 | 12.7s |
| `single_call` | +0.017 +/- 0.018 | +0.001 +/- 0.004 | $0.00036 | 5.1s |
| `rank_by_rocket_score` | +0.026 | +0.013 | **$0** | 0s |
| `random` (8 seeds) | +0.003 +/- 0.040 | +0.007 +/- 0.033 | **$0** | 0s |

Paired differences - nothing separates:

| Comparison | 1M | 3M |
|---|---|---|
| debate minus single call | -0.027 [-0.079, +0.024] | -0.003 [-0.067, +0.057] |
| debate minus screen | -0.034 [-0.099, +0.033] | -0.013 [-0.066, +0.040] |
| debate minus random | -0.011 [-0.104, +0.093] | -0.007 [-0.074, +0.061] |

**Incremental information - the headline.** Residualise the arm's score on the
`rocket_score` it was handed, then correlate the residual with forward excess return.
`total = via_screen + incremental`.

| Arm | horizon | total | via screen | **new information** |
|---|---|---|---|---|
| `full_debate` | 1M | -0.002 | +0.021 | **-0.028 [-0.072, +0.018]** |
| `full_debate` | 3M | -0.003 | +0.011 | **-0.016 [-0.053, +0.024]** |
| `single_call` | 1M | +0.022 | +0.025 | **-0.004 [-0.048, +0.035]** |
| `single_call` | 3M | +0.002 | +0.015 | **-0.013 [-0.073, +0.039]** |
| `rank_by_rocket_score` | both | = via screen | = total | **0.000 exactly** |

**Tripling the dates is what settled it.** On the original 4 dates, `full_debate`'s 3M
incremental information was **+0.041 [-0.018, +0.100]** - the single estimate in the
whole suite that looked close to separating. On 12 dates it is **-0.016**. The sign
flipped, exactly as the screen's own estimate had flipped between 4 dates and 12 in Stage
A. Four dates was not enough to conclude anything, and the harness demonstrated that on
itself before anyone drew a conclusion from it.

**The probabilities carry no information.** Brier at 3M: `full_debate` 0.252,
`single_call` 0.252 - identical, and against exactly 0.250 for always answering "50%".
`random` scores 0.336, so the metric does discriminate; these two arms simply sit on the
no-information baseline.

**Top-5 hit rate at 3M:** `rank_by_rocket_score` 50.0%, `full_debate` 46.1%,
`single_call` 46.1%, `random` 42.9%. The free arm wins.

### Does the debate earn its cost?

**No.** It costs **7.0x** a single call per decision and **2.5x** the latency, and no
metric separates it from the single call, from the deterministic screen, or from random.
Its incremental information beyond the score it is handed is indistinguishable from zero,
with a negative point estimate at both horizons.

The honest reading is not "the debate is worthless" but "it is not measurably better, and
the burden of proof was on it". Three caveats that cut both ways:

- **Twelve as-of dates is still few**, and this project has already shown twice what that
  does to an estimate.
- **The screen it builds on has no signal either** (Stage A), so the debate is being asked
  to add value on top of noise, over 50 mega-caps where edge is hard to find by
  construction.
- **Training-data contamination biases every arm upward**, not down. These are ceilings.

---

## Stage C: the optimiser is worth ~2bp over dividing by N

Same basket (top 12 by RocketScore), covariance fitted only on data ending at the as-of
date, evaluated on realised forward returns.

| Comparison | 1M | 3M |
|---|---|---|
| optimiser minus equal weight | +0.02% [-0.80%, +0.94%] | +0.16% [-1.29%, +1.44%] |
| optimiser minus SPY | +1.01% [-0.75%, +2.39%] | +0.64% [-2.84%, +3.51%] |

CVXPY, a shrinkage covariance estimator, sector caps and position limits deliver nothing
measurable over 1/N on the same names.

**The shipped backtest is inflated by roughly 40%.** `compute_backtest` replays the same
trailing window the selection *and* the covariance both came from. Its framing gives
Sharpe +2.12 [+1.78, +2.55]; the honest forward Sharpe on the same weights is +1.48
[+0.92, +2.07]. The gap is consistent across all four weighting schemes.

**The risk term does nothing at the shipped lambda.** Sweeping `risk_lambda` from 0 to
256, max weight stays pinned at the 0.12 cap from lambda 0 through 4, with 6-7 of 12
names at the cap; HHI moves 0.1125 -> 0.1103 across the whole sweep, against 0.0833 for
equal weight. The return term is O(0.5) and the annualised variance term is O(0.004), so
at lambda=1 the solution is a corner: max weight on the top scores until the caps bind.
It is a constrained ranking, not an optimisation.

Two constraint bugs, both found by running the code, both now fixed and pinned by tests:

- **The constraint set was infeasible at 8 positions.** 6 names allowed in one sector, a
  0.35 sector cap, 0.12 max weight and `sum(w) >= 0.95` give a maximum attainable sum of
  0.59. The solver returned `infeasible` and the code silently fell back to equal weight:
  a structurally different result, with no backtest, and no warning. Observed live as a
  12% cap producing a 25.5% position. The cap now yields by the minimum amount that admits
  a solution, and reports the relaxation.
- **The fallback then breached the cap it had just enforced**, scaling the offending
  sector to 0.35 and then renormalising everything to sum to 1, taking it back to
  **0.4116**.

---

## What was wrong with the debate itself

**Correction to an earlier claim in this repo's history.** Commits `6b5b110` and `917befe`
assert that the debate had been dead in production for five weeks because `deepseek-chat`
was retired on 2026-07-24. **That is wrong.** The alias was announced for retirement, but
verified on 2026-08-29 by a live call it still resolves, mapping to `deepseek-v4-flash` in
non-thinking mode. The debate was working. The claim came from secondary sources rather
than from a test, and the test should have come first.

What survives that correction, and why the change was still right:

**The `thinking` trap is real, and measured.** V4 enables reasoning by default, and
reasoning tokens bill as output - the dominant cost line:

| call | reasoning tokens | output tokens |
|---|---:|---:|
| `deepseek-chat`, no thinking param | 0 | 9 |
| `deepseek-v4-flash`, **no** thinking param | **64** | **64** |
| `deepseek-v4-flash`, `thinking: disabled` | 0 | 9 |

Renaming the model without disabling thinking - the obvious migration - would have
silently multiplied output cost and changed the behaviour the prompts were tuned against.
Pinning the model is only safe *because* thinking is pinned with it.

**The laundering failure mode is real, just latent.** If the LLM fails wholesale, every
agent error degrades to a synthetic `HOLD` with confidence 50, the buy list comes back
empty, the forced-buy floor promotes HOLDs sorted by `(-confidence, -rocket_score)`, and
with every confidence identical that sort collapses to rocket_score. `final_buys.json`
becomes the top 8 of the deterministic screen, presented as the output of a five-agent
debate, with no visible error. That path was never exercised, but nothing prevented it. A
health gate now aborts the run instead, and `test_selection.py` pins the collapse so it
cannot return quietly.

Three further changes, each committed separately so the eval can attribute them: the
agents now receive the raw metrics they never saw (~96 tokens of aggregate scores before),
the judge sees the underlying data rather than only the memos, and the prompts no longer
prescribe a verdict or a confidence band.

---

## What I do not believe yet, and why

On the one positive result:

- **Survivorship bias, and it bites momentum hardest.** The universe is *current* index
  membership. Companies delisted or acquired over the window are absent, and the survivors
  are disproportionately the ones that went up - which is exactly what momentum measures.
  This is the single biggest threat to the result and it cannot be fixed without
  point-in-time membership data.
- **One regime.** 36 months spanning a recovery and a bull market. Momentum is well
  documented to work in trending markets and to crash hard on reversals. This sample
  contains no such reversal.
- **The IC is suspiciously large.** Published cross-sectional momentum ICs sit around
  0.02-0.05. Getting 0.08 is more consistent with the two biases above than with having
  found something new.
- **Large-cap only.** The small/mid-cap extension in `docs/ROADMAP.md` is untested.

Leaks that are **not** closed, affecting every stage:

- **Fundamentals are not point-in-time.** Quality is pinned to neutral, removing 20% of
  RocketScore's weight. Identical across arms, so comparisons hold; absolute scores do not
  match production.
- **`data/macro_trends.json` was written with hindsight** and applied unchanged to every
  as-of date. Its `"Materials"` and `"Consumer Discretionary"` entries can never fire at
  all, because yfinance emits `"Basic Materials"` and `"Consumer Cyclical"`.
- **The model's training data postdates every as-of date.** Cannot be fixed, only bounded
  by choosing recent dates. Every absolute number here is an optimistic ceiling; arm-vs-arm
  comparison is the more trustworthy read.

The honest claim is not "I built a profitable strategy". It is: **a conventional factor,
correctly specified, measurably outranks the shipped screen on the same data, and I can
name the three biases that would most likely explain it away.**

Full method and caveats: [`evals/README.md`](evals/README.md).

---

## Run it

```bash
pip install -r requirements.txt
cd frontend && npm install
# .env: DEEPSEEK_API_KEY, NEWS_API_KEY
python run.py          # full pipeline, CLI
make selftest          # validate the eval harness, no API calls
pytest                 # hermetic suite: no network, no clock, no cwd dependence
```

**Deployed.** Frontend on Vercel with root directory `frontend`; backend on Fly with
`fly deploy -c backend/fly.toml` from the repo root. Full steps in
[QUICKSTART.md](QUICKSTART.md).

| Variable | Where | Required | Purpose |
|---|---|---|---|
| `DEEPSEEK_API_KEY` | backend + frontend | yes | LLM debate engine |
| `NEWS_API_KEY` | backend + frontend | yes | news context for agents |
| `PY_BACKEND_URL` | frontend (Vercel) | yes | Fly backend URL |
| `BLOB_READ_WRITE_TOKEN` | frontend (Vercel) | optional | persistent storage |

---

## Repo map

| Path | What |
|---|---|
| `src/` | screening: universe, data fetching, signals, `rocket_score.py`, `selection.py`, `optimizer.py` |
| `backend/main.py` | FastAPI: the one live debate implementation, plus run orchestration |
| `evals/` | the harness: `stages/`, `factors.py`, `stats.py`, `build_wide.py`, `export_lab.py` |
| `frontend/` | Next.js 16 App Router, CSS Modules over a token layer; `/evals` is the interactive lab |
| `tests/` | hermetic pytest suite, including a pyflakes gate for undefined names |
| `results/` | committed outputs: `summary.md`, `stage_{a,a2,c}.json` (`raw/` is generated, not committed) |
| `docs/ROADMAP.md` | what is not built: live prediction log, PIT fundamentals, LLM text features |

---

*Research tool, built to be argued with. Not investment advice.*
