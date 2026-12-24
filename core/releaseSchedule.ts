import { LnReaderDb, NovelRow } from './db';

/**
 * Smart update release-schedule prediction, following Android
 * src/services/updates/releaseSchedule.ts (ported from Mihon):
 * interval = median gap of recent distinct release days, clamped
 * [1, 28]; weekday patterns when 2-3 weekdays cover >= 80% of
 * releases; fetchInterval > 0 predicted, < 0 user-pinned days,
 * 0 = not computed; nextUpdate = local-day ISO of next check.
 * See understanding/plugins-reader/library-updates.md.
 */

const DAY_MS = 86_400_000;
export const MAX_INTERVAL = 28;

export const startOfLocalDay = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const dayNumber = (date: Date): number =>
  Math.round(startOfLocalDay(date).getTime() / DAY_MS);

const dateFromDayNumber = (day: number): Date => {
  const base = startOfLocalDay(new Date());
  return new Date(base.getTime() + (day - dayNumber(base)) * DAY_MS);
};

function parseReleaseDay(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return null;
  const day = dayNumber(date);
  if (day > dayNumber(new Date()) + 1) return null; // future dates ignored
  return day;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

export interface ScheduleEstimate {
  interval: number;
  nextUpdate: string; // ISO start of local day
  weekdays: number[] | null;
}

export function estimateSchedule(
  releaseDays: number[],
  totalChapters: number,
  today = dayNumber(new Date()),
): ScheduleEstimate {
  const distinct = [...new Set(releaseDays)].sort((a, b) => a - b);
  if (distinct.length < 3) {
    return {
      interval: 7,
      nextUpdate: dateFromDayNumber(today + 7).toISOString(),
      weekdays: null,
    };
  }
  const recent = distinct.slice(totalChapters <= 8 ? -3 : -10);
  const gaps: number[] = [];
  for (let i = 1; i < recent.length; i++) gaps.push(recent[i] - recent[i - 1]);
  const interval = Math.max(1, Math.min(MAX_INTERVAL, median(gaps) || 7));

  // Weekday pattern: 2-3 fixed weekdays covering >= 80% of releases.
  let weekdays: number[] | null = null;
  if (distinct.length >= 4) {
    const counts = new Map<number, number>();
    for (const day of distinct) {
      const weekday = dateFromDayNumber(day).getDay();
      counts.set(weekday, (counts.get(weekday) ?? 0) + 1);
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    for (const take of [2, 3]) {
      const top = sorted.slice(0, take);
      const covered = top.reduce((sum, [, count]) => sum + count, 0);
      if (top.length === take && covered / distinct.length >= 0.8) {
        weekdays = top.map(([weekday]) => weekday).sort();
        break;
      }
    }
  }

  const last = distinct[distinct.length - 1];
  let next: number;
  if (weekdays) {
    next = today + 1;
    while (!weekdays.includes(dateFromDayNumber(next).getDay())) next++;
    // If a release was expected today/tomorrow and none seen, check then.
    if (last < today && weekdays.includes(dateFromDayNumber(today).getDay())) {
      next = today;
    }
  } else {
    next = last + interval;
    while (next <= today) next += interval;
    // Late release: keep checking daily through the lateness window.
    const lateness = Math.min(
      Math.floor(interval / 2),
      Math.max(0, Math.max(...gaps) - interval),
    );
    if (last + interval <= today && today <= last + interval + lateness) {
      next = today;
    }
  }
  next = Math.min(next, today + MAX_INTERVAL);
  return {
    interval,
    nextUpdate: dateFromDayNumber(next).toISOString(),
    weekdays,
  };
}

export function novelReleaseDays(db: LnReaderDb, novelId: number): number[] {
  const rows = db.all<{ releaseTime: string | null; updatedTime: string | null }>(
    'SELECT releaseTime, updatedTime FROM Chapter WHERE novelId = ?',
    [novelId],
  );
  const fromRelease = rows
    .map(row => parseReleaseDay(row.releaseTime))
    .filter((day): day is number => day !== null);
  if (new Set(fromRelease).size >= 3) return fromRelease;
  return rows
    .map(row => parseReleaseDay(row.updatedTime))
    .filter((day): day is number => day !== null);
}

/** Recompute + store fetchInterval/nextUpdate for a novel. */
export function updateNovelSchedule(db: LnReaderDb, novelId: number): void {
  const novel = db.get<NovelRow & { fetchInterval: number }>(
    'SELECT * FROM Novel WHERE id = ?',
    [novelId],
  );
  if (!novel || novel.isLocal) return;
  const today = dayNumber(new Date());
  if (novel.fetchInterval < 0) {
    const interval = Math.min(MAX_INTERVAL, -novel.fetchInterval);
    db.run('UPDATE Novel SET nextUpdate = ? WHERE id = ?', [
      dateFromDayNumber(today + interval).toISOString(),
      novelId,
    ]);
    return;
  }
  const estimate = estimateSchedule(
    novelReleaseDays(db, novelId),
    novel.totalChapters ?? 0,
    today,
  );
  db.run('UPDATE Novel SET fetchInterval = ?, nextUpdate = ? WHERE id = ?', [
    estimate.interval,
    estimate.nextUpdate,
    novelId,
  ]);
}

export function setNovelFetchInterval(
  db: LnReaderDb,
  novelId: number,
  days: number,
): void {
  // days > 0 pins -days; 0 restores prediction (Android contract).
  db.run('UPDATE Novel SET fetchInterval = ?, nextUpdate = NULL WHERE id = ?', [
    days > 0 ? -Math.min(MAX_INTERVAL, days) : 0,
    novelId,
  ]);
  updateNovelSchedule(db, novelId);
}

/** Due = nextUpdate today/tomorrow or absent (Android isDueForUpdate). */
export function isDueForUpdate(
  novel: { nextUpdate: string | null },
  now = new Date(),
): boolean {
  if (!novel.nextUpdate) return true;
  const next = new Date(novel.nextUpdate);
  if (Number.isNaN(next.getTime())) return true;
  return dayNumber(next) <= dayNumber(now) + 1;
}

export interface SmartUpdateFilters {
  skipCompleted: boolean;
  skipUnstarted: boolean;
  skipWithUnread: boolean;
  skipNotDue: boolean;
}

export function filterSmartUpdateNovels<T extends NovelRow & { nextUpdate: string | null }>(
  novels: T[],
  filters: SmartUpdateFilters,
): { kept: T[]; skippedNotDue: number } {
  let skippedNotDue = 0;
  const kept = novels.filter(novel => {
    if (filters.skipCompleted && novel.status === 'Completed') return false;
    if (filters.skipUnstarted && !novel.lastReadAt) return false;
    if (filters.skipWithUnread && (novel.chaptersUnread ?? 0) > 0) return false;
    if (filters.skipNotDue && !isDueForUpdate(novel)) {
      skippedNotDue++;
      return false;
    }
    return true;
  });
  return { kept, skippedNotDue };
}

export function getUpcomingNovels(db: LnReaderDb) {
  const today = startOfLocalDay(new Date()).toISOString();
  // Ensure schedules exist for library novels that lack them.
  const missing = db.all<{ id: number }>(
    `SELECT id FROM Novel WHERE inLibrary = 1 AND (isLocal IS NULL OR isLocal = 0)
     AND (nextUpdate IS NULL OR fetchInterval = 0 OR fetchInterval IS NULL)`,
  );
  for (const row of missing) updateNovelSchedule(db, row.id);
  return db.all<NovelRow & { nextUpdate: string; fetchInterval: number }>(
    `SELECT * FROM Novel
     WHERE inLibrary = 1 AND (isLocal IS NULL OR isLocal = 0)
       AND nextUpdate >= ?
       AND (status IN ('Ongoing', 'Unknown', 'Publishing Finished') OR status IS NULL)
     ORDER BY nextUpdate, name COLLATE NOCASE`,
    [today],
  );
}
