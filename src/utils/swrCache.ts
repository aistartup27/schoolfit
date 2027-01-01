/**
 * SWR-ready localStorage caching utility for SchoolFit NEIS/school API calls.
 * Key format: schoolfit_cache_{종류}_{학교코드}_{기간/학년반}
 */

export const CACHE_PREFIX = 'schoolfit_cache_';

export const SWR_TTL = {
  MEAL_MS: 6 * 60 * 60 * 1000, // 6 hours
  TIMETABLE_MS: 6 * 60 * 60 * 1000, // 6 hours
  SCHEDULE_MS: 24 * 60 * 60 * 1000, // 24 hours
  SEARCH_MS: 6 * 60 * 60 * 1000, // 6 hours
  NOTICE_MS: 30 * 60 * 1000, // 30 minutes
} as const;

export interface SwrCacheEntry<T> {
  data: T;
  timestamp: number;
  source?: 'neis' | 'school_web' | 'sample' | 'unavailable';
  meta?: Record<string, unknown>;
}

function sanitizeKeyPart(value: string | number | null | undefined): string {
  return String(value ?? 'all')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9가-힣._-]/g, '')
    .slice(0, 64) || 'all';
}

export function buildSchoolCacheKey(
  kind: 'meal' | 'timetable' | 'schedule' | 'exams' | 'search' | 'nearby' | 'notice',
  schoolCode: string,
  scope: string
): string {
  return `${CACHE_PREFIX}${kind}_${sanitizeKeyPart(schoolCode)}_${sanitizeKeyPart(scope)}`;
}

export function readSwrCache<T>(key: string): SwrCacheEntry<T> | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SwrCacheEntry<T>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.timestamp !== 'number' ||
      !('data' in parsed)
    ) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function isCacheFresh<T>(entry: SwrCacheEntry<T> | null, ttlMs: number): boolean {
  if (!entry) return false;
  return Date.now() - entry.timestamp < ttlMs;
}

function evictOldestCacheEntries(count = 12): void {
  try {
    const candidates: Array<{ key: string; timestamp: number }> = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(CACHE_PREFIX)) continue;
      let ts = 0;
      try {
        const parsed = JSON.parse(window.localStorage.getItem(k) || '{}') as { timestamp?: number };
        ts = typeof parsed.timestamp === 'number' ? parsed.timestamp : 0;
      } catch {
        ts = 0;
      }
      candidates.push({ key: k, timestamp: ts });
    }
    candidates.sort((a, b) => a.timestamp - b.timestamp);
    for (const item of candidates.slice(0, count)) {
      window.localStorage.removeItem(item.key);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function writeSwrCache<T>(
  key: string,
  data: T,
  source?: SwrCacheEntry<T>['source'],
  meta?: Record<string, unknown>
): void {
  const entry: SwrCacheEntry<T> = {
    data,
    timestamp: Date.now(),
    ...(source ? { source } : {}),
    ...(meta ? { meta } : {}),
  };
  const serialized = JSON.stringify(entry);
  try {
    window.localStorage.setItem(key, serialized);
  } catch {
    // QuotaExceededError fallback: evict oldest schoolfit_cache_* entries and retry once
    evictOldestCacheEntries(15);
    try {
      window.localStorage.setItem(key, serialized);
    } catch {
      // Silently skip caching if storage remains full or blocked
    }
  }
}

export function clearAllSchoolFitCaches(): number {
  let removed = 0;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      window.localStorage.removeItem(k);
      removed++;
    }
  } catch {
    return 0;
  }
  return removed;
}
