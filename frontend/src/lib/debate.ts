/**
 * What backend/main.py writes to debate/<TICKER>.json, as far as the pages need it.
 */

export type Verdict = 'BUY' | 'HOLD' | 'SELL';

/**
 * The verdict to display. The judge answers ENTER/HOLD/EXIT and the backend
 * normalises that into `final`; everything the user sees says BUY/HOLD/SELL.
 */
export function displayVerdict(debate: {
  final?: { verdict?: string };
  judge?: { verdict?: string };
}): Verdict {
  const raw = (debate.final?.verdict || debate.judge?.verdict || 'HOLD').toUpperCase();
  if (raw === 'BUY' || raw === 'ENTER') return 'BUY';
  if (raw === 'SELL' || raw === 'EXIT' || raw === 'WAIT') return 'SELL';
  return 'HOLD';
}

export function verdictVariant(verdict: Verdict): 'buy' | 'hold' | 'sell' {
  return verdict.toLowerCase() as 'buy' | 'hold' | 'sell';
}

/** One entry of `cross_exam`, appended by POST /run/{id}/debate/{ticker}/cross-exam. */
export interface CrossExam {
  ts: string;
  from: 'bull' | 'bear';
  target: 'bull' | 'bear';
  /** The model's JSON; when it did not parse, `thesis` holds the start of the text. */
  payload: { critique?: string; thesis?: string };
}
