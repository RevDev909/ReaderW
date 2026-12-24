import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { detectLockScreen, isLockParagraph, lockErrorMessage } =
  require('../dist-electron/core/lockDetect.js');

// Exact shape extracted from WTR-LAB chapter 83 in the 2026-12-24 test.
const LOCK_TEXT =
  '#83Chapter 83 Oh ho~ Finally, I don\'t have to copy skills by hand anymore! ' +
  'Chapter Locked AI TRANSLATION 3.87 tickets Balance: 0 tickets Unlock Chapter ' +
  'Batch Unlock Auto-unlock next chapters Unlocking makes this chapter available ' +
  'for all readers. Get free tickets by adding a Gemini API token.';

test('lockDetect: WTR-LAB ticket lock screen is detected with cost/balance', () => {
  const info = detectLockScreen(LOCK_TEXT);
  assert.equal(info.locked, true);
  assert.equal(info.cost, '3.87');
  assert.equal(info.balance, '0');
  assert.match(lockErrorMessage(info), /locked on the source site/);
  assert.equal(isLockParagraph(LOCK_TEXT), true);
});

test('lockDetect: real chapter text is not a lock screen', () => {
  const text =
    '"Because the monster isn\'t dead." These ominous words hung in the silence. ' +
    'Three pairs of eyes widened, staring right at Sunny.';
  assert.equal(detectLockScreen(text).locked, false);
  assert.equal(isLockParagraph(text), false);
});

test('lockDetect: waiting-for-translation is its own state', () => {
  const info = detectLockScreen('Chapter 84 — waiting for translation');
  assert.equal(info.locked, true);
  assert.equal(info.waitingTranslation, true);
  assert.match(lockErrorMessage(info), /waiting for translation/);
});
