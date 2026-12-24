/**
 * Detection for source-site lock / paywall / sign-in screens that the
 * rendered-page fallback can extract instead of real chapter text
 * (e.g. WTR-LAB ticket locks). Presenting that text as a chapter is
 * wrong twice: the reader shows site chrome as content, and the short
 * fake chapter auto-marks itself read at 100% progress.
 */

const LOCK_PATTERNS: RegExp[] = [
  /chapter locked/i,
  /unlock chapter/i,
  /batch unlock/i,
  /auto-unlock/i,
  /balance:\s*[\d.]+\s*tickets?/i,
  /[\d.]+\s*tickets?\s*balance/i,
  /get free tickets/i,
  /unlocking makes this chapter available/i,
  /sign in to (read|continue|unlock)/i,
  /log ?in to (read|continue|unlock)/i,
  /this chapter is (locked|paid|premium)/i,
  /waiting for translation/i,
  /translation (is )?(being prepared|in progress|not ready)/i,
];

export interface LockInfo {
  locked: boolean;
  /** Ticket cost / balance when the lock screen states them. */
  cost?: string;
  balance?: string;
  waitingTranslation: boolean;
}

export function detectLockScreen(text: string): LockInfo {
  const waitingTranslation =
    /waiting for translation|translation (is )?(being prepared|in progress|not ready)/i.test(text);
  const locked = LOCK_PATTERNS.some(p => p.test(text));
  const cost = text.match(/([\d.]+)\s*tickets?\b/i)?.[1];
  const balance = text.match(/balance:\s*([\d.]+)\s*tickets?/i)?.[1];
  return { locked, cost, balance, waitingTranslation };
}

/** Paragraphs that are lock-screen chrome, not chapter content. */
export function isLockParagraph(paragraph: string): boolean {
  return LOCK_PATTERNS.some(p => p.test(paragraph));
}

export function lockErrorMessage(info: LockInfo): string {
  if (info.waitingTranslation) {
    return 'This chapter is still waiting for translation on the source site.';
  }
  const parts = ['This chapter is locked on the source site'];
  if (info.cost) parts.push(`(${info.cost} tickets${info.balance ? `, your balance: ${info.balance}` : ''})`);
  parts.push(
    '— unlock it on the site, or switch the plugin\u2019s Preferred translation to Web in Browse \u2192 Plugins \u2192 Settings.',
  );
  return parts.join(' ');
}
