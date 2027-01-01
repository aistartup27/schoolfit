import {
  AcademicEvent,
  MealInfo,
  NearbySchoolsResult,
  NoticeDetailContent,
  NoticesResult,
  SchoolInfo,
  SchoolLevel,
  ServiceResult,
  WeeklyTimetable,
} from '../types/school';
import {
  getFallbackAcademicEvents,
  getFallbackMeals,
  getFallbackNotices,
  getFallbackTimetable,
  NATIONWIDE_SCHOOLS,
} from '../data/fallbackData';
import { getWeekDates, toDateString, toNeisDate } from '../utils/dateUtils';
import {
  buildSchoolCacheKey,
  clearAllSchoolFitCaches,
  isCacheFresh,
  readSwrCache,
  SWR_TTL,
  writeSwrCache,
} from '../utils/swrCache';

const REQUEST_TIMEOUT_MS = 6000;
const RETRY_DELAYS_MS = [1000, 2000, 2000]; // up to 3 automatic retries (1s -> 2s progressive backoff)

interface FetchWithRetryOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  retries?: number;
  retryDelaysMs?: number[];
}

class NonRetryableHttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP_${status}`);
    this.status = status;
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Common fetch utility with AbortController 6s timeout and automatic progressive retry.
 * - Retries network errors, timeouts, and HTTP 5xx up to 3 times (1s -> 2s).
 * - Immediately returns HTTP 200 responses including NEIS INFO-200 (empty data) without retrying.
 * - Never retries HTTP 4xx errors.
 */
export async function fetchWithRetry<T>(
  url: string,
  options?: FetchWithRetryOptions
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const maxRetries = options?.retries ?? 3;
  const delays = options?.retryDelaysMs ?? RETRY_DELAYS_MS;
  const externalSignal = options?.signal;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) {
          throw new NonRetryableHttpError(res.status);
        }
        throw new Error(`HTTP_${res.status}`);
      }
      const json = (await res.json()) as T;
      return json;
    } catch (err) {
      if (externalSignal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (err instanceof NonRetryableHttpError) {
        throw err;
      }
      lastError = timedOut ? new Error('TIMEOUT') : err;
      if (attempt < maxRetries) {
        const waitMs = delays[Math.min(attempt, delays.length - 1)] ?? 2000;
        await sleepWithAbort(waitMs, externalSignal);
      }
    } finally {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }
  throw lastError;
}

const inFlightRequests = new Map<string, Promise<unknown>>();

function dedupeInFlight<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = loader().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}

function toYearMonthKey(year: number, month1Based: number): string {
  return `${year}${String(month1Based).padStart(2, '0')}`;
}

export interface SwrOptions<T> {
  forceRefresh?: boolean;
  signal?: AbortSignal;
  onRevalidated?: (fresh: ServiceResult<T>) => void;
}

/**
 * Synchronous instant cache peek helpers (0ms render, no spinner).
 */
export function peekMonthMeals(
  school: SchoolInfo,
  year: number,
  month1Based: number
): ServiceResult<MealInfo[]> | null {
  const key = buildSchoolCacheKey('meal', school.schoolCode, toYearMonthKey(year, month1Based));
  const entry = readSwrCache<MealInfo[]>(key);
  if (!entry) return null;
  return {
    data: Array.isArray(entry.data) ? entry.data : [],
    source: entry.source === 'school_web' ? 'school_web' : 'neis',
    isStale: !isCacheFresh(entry, SWR_TTL.MEAL_MS),
    cachedAt: entry.timestamp,
  };
}

const NEIS_BROWSER_KEY = '0035bf854e5149fbaec37db2d281bb02';
const NEIS_DIRECT_BASE = 'https://open.neis.go.kr/hub';
const HOLIDAY_SUBJECT_RE =
  /^(?:신정|설날|설연휴|추석|추석연휴|삼일절|3\.1절|어린이날|현충일|광복절|개천절|한글날|성탄절|크리스마스|부처님오신날|석가탄신일|대체공휴일|임시공휴일|공휴일|재량휴업일?|토요휴업일?|개교기념일|겨울방학|여름방학|봄방학|학년말방학|휴업일|휴일)$/;

async function fetchDirectNeisTimetable(
  school: SchoolInfo,
  grade: number,
  classNum: number,
  weekDates: string[],
  signal?: AbortSignal
): Promise<WeeklyTimetable | null> {
  if (!/^[A-Z][0-9]{2}$/.test(school.atptCode) || !/^[0-9]{6,10}$/.test(school.schoolCode)) {
    return null;
  }
  const endpoint =
    school.level === '초등학교'
      ? 'elsTimetable'
      : school.level === '중학교'
        ? 'misTimetable'
        : 'hisTimetable';

  const fetchPage = async (pageIndex: number) => {
    const params = new URLSearchParams({
      KEY: NEIS_BROWSER_KEY,
      Type: 'json',
      pIndex: String(pageIndex),
      pSize: '100',
      ATPT_OFCDC_SC_CODE: school.atptCode,
      SD_SCHUL_CODE: school.schoolCode,
      GRADE: String(grade),
      CLASS_NM: String(classNum),
      TI_FROM_YMD: weekDates[0],
      TI_TO_YMD: weekDates[weekDates.length - 1],
    });
    const resp = await fetch(`${NEIS_DIRECT_BASE}/${endpoint}?${params.toString()}`, { signal });
    if (!resp.ok) throw new Error(`HTTP_${resp.status}`);
    return (await resp.json()) as Record<string, unknown>;
  };

  try {
    const json = await fetchPage(1);
    const tableNode = json?.[endpoint] as
      | Array<{ head?: Array<{ list_total_count?: number }>; row?: Record<string, string>[] }>
      | undefined;
    const rows = tableNode?.[1]?.row;
    const totalCount = Number(tableNode?.[0]?.head?.[0]?.list_total_count || 0);
    const resultCode = (json?.RESULT as { CODE?: string } | undefined)?.CODE;

    const days: WeeklyTimetable['days'] = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    const dayHolidays: Record<number, string> = {};
    let maxPeriod = 0;

    const appendRows = (list: Record<string, string>[]) => {
      for (const row of list) {
        const ymd = row.ALL_TI_YMD || '';
        if (ymd.length !== 8) continue;
        const d = new Date(
          Number(ymd.slice(0, 4)),
          Number(ymd.slice(4, 6)) - 1,
          Number(ymd.slice(6, 8))
        );
        const weekday = d.getDay();
        const period = parseInt(row.PERIO || '0', 10);
        if (weekday < 1 || weekday > 5 || period < 1 || period > 10) continue;
        const rawSubject = (row.ITRT_CNTNT || '')
          .replace(/^[-*\s]+/, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!rawSubject) continue;
        if (HOLIDAY_SUBJECT_RE.test(rawSubject)) {
          if (!dayHolidays[weekday]) dayHolidays[weekday] = rawSubject;
          continue;
        }
        maxPeriod = Math.max(maxPeriod, period);
        const existing = days[weekday].find((c) => c.period === period);
        if (!existing) {
          days[weekday].push({
            period,
            subject: rawSubject,
            room: row.CLRM_NM ? `${row.CLRM_NM}반` : `${grade}-${classNum} 교실`,
          });
        } else {
          const parts = existing.subject.split(' / ');
          if (!parts.includes(rawSubject) && parts.length < 3) {
            existing.subject = `${existing.subject} / ${rawSubject}`;
          }
        }
      }
    };

    if (Array.isArray(rows)) {
      appendRows(rows);
      if (totalCount > 100) {
        const extraPages = Math.min(3, Math.ceil(totalCount / 100));
        for (let p = 2; p <= extraPages; p++) {
          try {
            const nextJson = await fetchPage(p);
            const nextNode = nextJson?.[endpoint] as
              | Array<{ row?: Record<string, string>[] }>
              | undefined;
            if (Array.isArray(nextNode?.[1]?.row)) {
              appendRows(nextNode[1].row);
            }
          } catch {
            break;
          }
        }
      }
    } else if (resultCode !== 'INFO-200') {
      return null;
    }

    Object.keys(days).forEach((k) => {
      days[Number(k)].sort((a, b) => a.period - b.period);
      if (days[Number(k)].length > 0 && dayHolidays[Number(k)]) {
        delete dayHolidays[Number(k)];
      }
    });

    return {
      days,
      ...(Object.keys(dayHolidays).length > 0 ? { dayHolidays } : {}),
      maxPeriod,
      source: 'neis',
      isPartialWithoutKey: false,
    };
  } catch {
    return null;
  }
}

export function peekWeeklyTimetable(
  school: SchoolInfo,
  grade: number,
  classNum: number,
  baseDate: Date
): ServiceResult<WeeklyTimetable> | null {
  const weekStart = toNeisDate(getWeekDates(baseDate)[0]);
  const key = buildSchoolCacheKey('timetable', school.schoolCode, `v4-${grade}-${classNum}-${weekStart}`);
  const entry = readSwrCache<WeeklyTimetable>(key);
  if (!entry?.data || entry.data.isPartialWithoutKey) return null;
  return {
    data: entry.data,
    source: entry.source === 'school_web' ? 'school_web' : 'neis',
    isStale: !isCacheFresh(entry, SWR_TTL.TIMETABLE_MS),
    cachedAt: entry.timestamp,
  };
}

export function peekAcademicSchedule(
  school: SchoolInfo,
  year: number,
  month1Based: number,
  grade?: number
): ServiceResult<AcademicEvent[]> | null {
  const scope = `${toYearMonthKey(year, month1Based)}-${grade ?? 'all'}`;
  const key = buildSchoolCacheKey('schedule', school.schoolCode, scope);
  const entry = readSwrCache<AcademicEvent[]>(key);
  if (!entry) return null;
  return {
    data: Array.isArray(entry.data) ? entry.data : [],
    source: entry.source === 'school_web' ? 'school_web' : 'neis',
    isStale: !isCacheFresh(entry, SWR_TTL.SCHEDULE_MS),
    cachedAt: entry.timestamp,
  };
}

export function peekUpcomingExams(
  school: SchoolInfo,
  grade: number,
  fromDate: Date = new Date()
): ServiceResult<AcademicEvent[]> | null {
  const scope = `${grade}-${toYearMonthKey(fromDate.getFullYear(), fromDate.getMonth() + 1)}`;
  const key = buildSchoolCacheKey('exams', school.schoolCode, scope);
  const entry = readSwrCache<AcademicEvent[]>(key);
  if (!entry) return null;
  return {
    data: Array.isArray(entry.data) ? entry.data : [],
    source: entry.source === 'school_web' ? 'school_web' : 'neis',
    isStale: !isCacheFresh(entry, SWR_TTL.SCHEDULE_MS),
    cachedAt: entry.timestamp,
  };
}

/**
 * 전국 초·중·고등학교 초고속 검색 (SWR localStorage 캐싱)
 */
export async function searchSchools(
  query: string,
  levelFilter?: SchoolLevel | '전체',
  signal?: AbortSignal,
  regionFilter?: string | null
): Promise<ServiceResult<SchoolInfo[]>> {
  const trimmed = query.trim();
  const compact = trimmed.replace(/\s+/g, '');
  const normalizedLevel = levelFilter && levelFilter !== '전체' ? levelFilter : '전체';
  const normalizedRegion = (regionFilter || '').trim();
  const cacheKey = buildSchoolCacheKey(
    'search',
    normalizedRegion || 'KR',
    `${normalizedLevel}-${trimmed.toLowerCase() || 'default'}`
  );

  const cached = readSwrCache<SchoolInfo[]>(cacheKey);
  const runFetch = async (): Promise<ServiceResult<SchoolInfo[]>> => {
    const params = new URLSearchParams({ q: trimmed });
    if (normalizedLevel !== '전체') params.set('level', normalizedLevel);
    if (normalizedRegion) params.set('region', normalizedRegion);

    const res = await fetchWithRetry<{ data: SchoolInfo[]; source: 'neis' }>(
      `/api/neis/schools?${params.toString()}`,
      { timeoutMs: REQUEST_TIMEOUT_MS, retries: 1, signal }
    );
    const list = Array.isArray(res.data) ? res.data : [];
    writeSwrCache(cacheKey, list, 'neis');
    return { data: list, source: 'neis', isStale: false, cachedAt: Date.now() };
  };

  if (cached && isCacheFresh(cached, SWR_TTL.SEARCH_MS)) {
    return {
      data: cached.data,
      source: 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
    };
  }

  if (cached) {
    // SWR: return cached immediately and silently revalidate
    void runFetch().catch(() => {});
    return {
      data: cached.data,
      source: 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
    };
  }

  try {
    return await runFetch();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const fallback = NATIONWIDE_SCHOOLS.filter((s) => {
      const matchesLevel = !levelFilter || levelFilter === '전체' || s.level === levelFilter;
      const matchesRegion = !normalizedRegion || s.region === normalizedRegion;
      if (!matchesLevel || !matchesRegion) return false;
      if (!compact) return true;
      return (
        s.schoolName.replace(/\s+/g, '').includes(compact) ||
        s.region.includes(compact) ||
        s.address.replace(/\s+/g, '').includes(compact)
      );
    });
    return {
      data: compact || normalizedRegion ? fallback : fallback.slice(0, 3),
      source: 'sample',
      isStale: false,
    };
  }
}

/**
 * 현재 위치 기반 주변 학교 조회 (SWR localStorage 캐싱)
 */
export async function fetchNearbySchools(
  lat: number,
  lon: number,
  levelFilter?: SchoolLevel | '전체',
  signal?: AbortSignal,
  regionFilter?: string | null
): Promise<NearbySchoolsResult> {
  const normalizedLevel = levelFilter && levelFilter !== '전체' ? levelFilter : '전체';
  const normalizedRegion = (regionFilter || '').trim();
  const cacheKey = buildSchoolCacheKey(
    'nearby',
    normalizedRegion || 'KR',
    `${lat.toFixed(2)}_${lon.toFixed(2)}_${normalizedLevel}`
  );

  const cached = readSwrCache<NearbySchoolsResult>(cacheKey);
  const runFetch = async (): Promise<NearbySchoolsResult> => {
    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      limit: '5',
    });
    if (normalizedLevel !== '전체') params.set('level', normalizedLevel);
    if (normalizedRegion) params.set('region', normalizedRegion);

    const res = await fetchWithRetry<NearbySchoolsResult>(
      `/api/neis/nearby-schools?${params.toString()}`,
      { timeoutMs: REQUEST_TIMEOUT_MS, retries: 1, signal }
    );
    const result: NearbySchoolsResult = {
      data: (res.data || []).slice(0, 5),
      locationLabel: res.locationLabel || '현재 위치 주변',
      isOutsideKorea: res.isOutsideKorea,
      source: 'neis',
      isStale: false,
    };
    if (result.data.length > 0) {
      writeSwrCache(cacheKey, result, 'neis');
    }
    return result;
  };

  if (cached && isCacheFresh(cached, SWR_TTL.SEARCH_MS)) {
    return { ...cached.data, isStale: false };
  }

  try {
    return await runFetch();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (cached) {
      return { ...cached.data, isStale: true };
    }
    const fallback = NATIONWIDE_SCHOOLS.filter(
      (s) =>
        (!levelFilter || levelFilter === '전체' || s.level === levelFilter) &&
        (!normalizedRegion || s.region === normalizedRegion)
    ).slice(0, 5);
    return {
      data: fallback,
      locationLabel: normalizedRegion ? `${normalizedRegion} 추천 학교` : '추천 학교',
      source: 'sample',
      isStale: false,
    };
  }
}

export async function fetchApproxLocation(signal?: AbortSignal): Promise<{
  lat: number;
  lon: number;
  city: string;
  isKorea: boolean;
} | null> {
  try {
    return await fetchWithRetry<{
      lat: number;
      lon: number;
      city: string;
      isKorea: boolean;
    }>('/api/location/approx', { timeoutMs: 5000, retries: 0, signal });
  } catch {
    return null;
  }
}

/**
 * 월 단위 급식 일괄 조회 (MLSV_FROM_YMD ~ MLSV_TO_YMD) + SWR localStorage 캐싱 (TTL 6시간)
 */
export async function fetchMonthMeals(
  school: SchoolInfo,
  year: number,
  month1Based: number,
  homepageUrl?: string,
  options?: SwrOptions<MealInfo[]>
): Promise<ServiceResult<MealInfo[]>> {
  const ym = toYearMonthKey(year, month1Based);
  const cacheKey = buildSchoolCacheKey('meal', school.schoolCode, ym);
  const cached = options?.forceRefresh ? null : readSwrCache<MealInfo[]>(cacheKey);
  const lastKnownCache = readSwrCache<MealInfo[]>(cacheKey);

  const fetchFresh = async (): Promise<ServiceResult<MealInfo[]>> =>
    dedupeInFlight(cacheKey, async () => {
      const params = new URLSearchParams({
        atptCode: school.atptCode,
        schoolCode: school.schoolCode,
        schoolName: school.schoolName,
        year: String(year),
        month: String(month1Based),
      });
      if (homepageUrl?.trim()) params.set('homepageUrl', homepageUrl.trim());
      if (options?.forceRefresh) params.set('refresh', '1');

      const res = await fetchWithRetry<{
        data: MealInfo[];
        source: 'neis' | 'school_web';
        code?: string;
      }>(`/api/neis/meals-month?${params.toString()}`, {
        timeoutMs: REQUEST_TIMEOUT_MS,
        retries: 3,
        signal: options?.signal,
      });

      const list = Array.isArray(res.data) ? res.data : [];
      const src: 'neis' | 'school_web' = res.source === 'school_web' ? 'school_web' : 'neis';
      writeSwrCache(cacheKey, list, src, res.code ? { code: res.code } : undefined);
      return {
        data: list,
        source: src,
        isStale: false,
        cachedAt: Date.now(),
        code: res.code,
      };
    });

  // 1) Fresh cache -> immediate return, zero network request
  if (cached && isCacheFresh(cached, SWR_TTL.MEAL_MS)) {
    return {
      data: Array.isArray(cached.data) ? cached.data : [],
      source: cached.source === 'school_web' ? 'school_web' : 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
      code: typeof cached.meta?.code === 'string' ? cached.meta.code : undefined,
    };
  }

  // 2) Expired cache -> SWR: return stale cache instantly and revalidate silently in background
  if (cached) {
    void fetchFresh()
      .then((fresh) => {
        options?.onRevalidated?.(fresh);
      })
      .catch(() => {
        options?.onRevalidated?.({
          data: Array.isArray(cached.data) ? cached.data : [],
          source: cached.source === 'school_web' ? 'school_web' : 'neis',
          isStale: true,
          cachedAt: cached.timestamp,
        });
      });

    return {
      data: Array.isArray(cached.data) ? cached.data : [],
      source: cached.source === 'school_web' ? 'school_web' : 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
    };
  }

  // 3) No fresh cache (or forced refresh) -> fetch with timeout + 3x retry
  try {
    return await fetchFresh();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    // 1st fallback priority: last successful localStorage cache (isStale: true)
    if (lastKnownCache) {
      return {
        data: Array.isArray(lastKnownCache.data) ? lastKnownCache.data : [],
        source: lastKnownCache.source === 'school_web' ? 'school_web' : 'neis',
        isStale: true,
        cachedAt: lastKnownCache.timestamp,
      };
    }
    // 2nd fallback priority: sample fallback only when no cache exists at all
    return {
      data: [],
      source: 'sample',
      isStale: false,
    };
  }
}

/**
 * 일별 급식 조회 (월 단위 캐시에서 즉시 슬라이스, 캐시 미존재 시 월 전체 1회 조회)
 */
export async function fetchMeals(
  school: SchoolInfo,
  date: Date,
  homepageUrl?: string,
  options?: SwrOptions<MealInfo[]>
): Promise<ServiceResult<MealInfo[]>> {
  const iso = toDateString(date);
  const year = date.getFullYear();
  const month = date.getMonth() + 1;

  const monthRes = await fetchMonthMeals(school, year, month, homepageUrl, {
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    onRevalidated: options?.onRevalidated
      ? (freshMonth) => {
          if (freshMonth.source === 'sample') {
            options.onRevalidated?.({
              data: getFallbackMeals(school, date),
              source: 'sample',
              isStale: false,
            });
            return;
          }
          options.onRevalidated?.({
            ...freshMonth,
            data: freshMonth.data.filter((m) => m.date === iso),
          });
        }
      : undefined,
  });

  if (monthRes.source === 'sample') {
    return {
      data: getFallbackMeals(school, date),
      source: 'sample',
      isStale: false,
    };
  }

  return {
    ...monthRes,
    data: monthRes.data.filter((m) => m.date === iso),
  };
}

/**
 * 실시간 주간 시간표 조회 + SWR localStorage 캐싱 (TTL 6시간)
 */
export async function fetchWeeklyTimetable(
  school: SchoolInfo,
  grade: number,
  classNum: number,
  baseDate: Date,
  options?: SwrOptions<WeeklyTimetable>
): Promise<ServiceResult<WeeklyTimetable>> {
  const weekDates = getWeekDates(baseDate)
    .slice(0, 5)
    .map((d) => toNeisDate(d));
  const weekStart = weekDates[0];
  const cacheKey = buildSchoolCacheKey(
    'timetable',
    school.schoolCode,
    `v4-${grade}-${classNum}-${weekStart}`
  );
  const rawCached = options?.forceRefresh ? null : readSwrCache<WeeklyTimetable>(cacheKey);
  const cached = rawCached?.data?.isPartialWithoutKey ? null : rawCached;
  const lastKnownCache = readSwrCache<WeeklyTimetable>(cacheKey);

  const fetchFresh = async (): Promise<ServiceResult<WeeklyTimetable>> =>
    dedupeInFlight(cacheKey, async () => {
      // 1) Try backend proxy first
      try {
        const params = new URLSearchParams({
          level: school.level,
          atptCode: school.atptCode,
          schoolCode: school.schoolCode,
          schoolName: school.schoolName,
          grade: String(grade),
          classNum: String(classNum),
          dates: weekDates.join(','),
        });
        if (options?.forceRefresh) {
          params.set('refresh', '1');
        }

        const res = await fetchWithRetry<{
          data: WeeklyTimetable;
          source: 'neis';
          code?: string;
        }>(`/api/neis/timetable?${params.toString()}`, {
          timeoutMs: REQUEST_TIMEOUT_MS,
          retries: 1,
          signal: options?.signal,
        });

        if (res?.data && !res.data.isPartialWithoutKey && res.data.maxPeriod > 0) {
          writeSwrCache(cacheKey, res.data, 'neis');
          return {
            data: { ...res.data, isStale: false },
            source: 'neis',
            isStale: false,
            cachedAt: Date.now(),
            code: res.code,
          };
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
        // Backend proxy unavailable (e.g. overseas server blocked by NEIS) -> fall back to direct browser NEIS fetch
      }

      // 2) Direct browser -> NEIS fetch (open.neis.go.kr supports CORS *, fast & reliable from Korea)
      const directData = await fetchDirectNeisTimetable(
        school,
        grade,
        classNum,
        weekDates,
        options?.signal
      );
      if (directData) {
        writeSwrCache(cacheKey, directData, 'neis');
        return {
          data: { ...directData, isStale: false },
          source: 'neis',
          isStale: false,
          cachedAt: Date.now(),
        };
      }

      throw new Error('EMPTY_TIMETABLE');
    });

  if (cached && isCacheFresh(cached, SWR_TTL.TIMETABLE_MS)) {
    return {
      data: { ...cached.data, isStale: false },
      source: 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
    };
  }

  if (cached) {
    void fetchFresh()
      .then((fresh) => {
        options?.onRevalidated?.(fresh);
      })
      .catch(() => {
        options?.onRevalidated?.({
          data: { ...cached.data, isStale: true },
          source: 'neis',
          isStale: true,
          cachedAt: cached.timestamp,
        });
      });

    return {
      data: { ...cached.data, isStale: false },
      source: 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
    };
  }

  try {
    return await fetchFresh();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (lastKnownCache?.data) {
      return {
        data: { ...lastKnownCache.data, isStale: true },
        source: 'neis',
        isStale: true,
        cachedAt: lastKnownCache.timestamp,
      };
    }
    return {
      data: getFallbackTimetable(school.level, grade, classNum),
      source: 'sample',
      isStale: false,
    };
  }
}

/**
 * 실시간 월별 학사일정 조회 + SWR localStorage 캐싱 (TTL 24시간)
 */
export async function fetchAcademicSchedule(
  school: SchoolInfo,
  year: number,
  month: number,
  grade?: number,
  options?: SwrOptions<AcademicEvent[]>
): Promise<ServiceResult<AcademicEvent[]>> {
  const scope = `${toYearMonthKey(year, month)}-${grade ?? 'all'}`;
  const cacheKey = buildSchoolCacheKey('schedule', school.schoolCode, scope);
  const cached = options?.forceRefresh ? null : readSwrCache<AcademicEvent[]>(cacheKey);
  const lastKnownCache = readSwrCache<AcademicEvent[]>(cacheKey);

  const fetchFresh = async (): Promise<ServiceResult<AcademicEvent[]>> =>
    dedupeInFlight(cacheKey, async () => {
      const params = new URLSearchParams({
        atptCode: school.atptCode,
        schoolCode: school.schoolCode,
        schoolName: school.schoolName,
        year: String(year),
        month: String(month),
      });
      if (grade) params.set('grade', String(grade));

      const res = await fetchWithRetry<{
        data: AcademicEvent[];
        source: 'neis' | 'school_web';
        code?: string;
      }>(`/api/neis/schedule?${params.toString()}`, {
        timeoutMs: REQUEST_TIMEOUT_MS,
        retries: 3,
        signal: options?.signal,
      });

      const list = Array.isArray(res.data) ? res.data : [];
      const src: 'neis' | 'school_web' = res.source === 'school_web' ? 'school_web' : 'neis';
      writeSwrCache(cacheKey, list, src);
      return {
        data: list,
        source: src,
        isStale: false,
        cachedAt: Date.now(),
        code: res.code,
      };
    });

  if (cached && isCacheFresh(cached, SWR_TTL.SCHEDULE_MS)) {
    return {
      data: Array.isArray(cached.data) ? cached.data : [],
      source: cached.source === 'school_web' ? 'school_web' : 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
    };
  }

  if (cached) {
    void fetchFresh()
      .then((fresh) => {
        options?.onRevalidated?.(fresh);
      })
      .catch(() => {
        options?.onRevalidated?.({
          data: Array.isArray(cached.data) ? cached.data : [],
          source: cached.source === 'school_web' ? 'school_web' : 'neis',
          isStale: true,
          cachedAt: cached.timestamp,
        });
      });

    return {
      data: Array.isArray(cached.data) ? cached.data : [],
      source: cached.source === 'school_web' ? 'school_web' : 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
    };
  }

  try {
    return await fetchFresh();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (lastKnownCache) {
      return {
        data: Array.isArray(lastKnownCache.data) ? lastKnownCache.data : [],
        source: lastKnownCache.source === 'school_web' ? 'school_web' : 'neis',
        isStale: true,
        cachedAt: lastKnownCache.timestamp,
      };
    }
    return {
      data: getFallbackAcademicEvents(year, month),
      source: 'sample',
      isStale: false,
    };
  }
}

/**
 * 향후 4개월 내 학교 공식 시험 일정 자동 조회 + SWR localStorage 캐싱 (TTL 24시간)
 */
export async function fetchUpcomingExams(
  school: SchoolInfo,
  grade: number,
  fromDate: Date = new Date(),
  options?: SwrOptions<AcademicEvent[]>
): Promise<ServiceResult<AcademicEvent[]>> {
  const scope = `${grade}-${toYearMonthKey(fromDate.getFullYear(), fromDate.getMonth() + 1)}`;
  const cacheKey = buildSchoolCacheKey('exams', school.schoolCode, scope);
  const cached = options?.forceRefresh ? null : readSwrCache<AcademicEvent[]>(cacheKey);
  const lastKnownCache = readSwrCache<AcademicEvent[]>(cacheKey);

  const fetchFresh = async (): Promise<ServiceResult<AcademicEvent[]>> =>
    dedupeInFlight(cacheKey, async () => {
      const params = new URLSearchParams({
        atptCode: school.atptCode,
        schoolCode: school.schoolCode,
        schoolName: school.schoolName,
        grade: String(grade),
        fromDate: toNeisDate(fromDate),
      });

      const res = await fetchWithRetry<{
        data: AcademicEvent[];
        source: 'neis' | 'school_web';
        code?: string;
      }>(`/api/neis/upcoming-exams?${params.toString()}`, {
        timeoutMs: REQUEST_TIMEOUT_MS,
        retries: 3,
        signal: options?.signal,
      });

      const list = Array.isArray(res.data) ? res.data : [];
      const src: 'neis' | 'school_web' = res.source === 'school_web' ? 'school_web' : 'neis';
      writeSwrCache(cacheKey, list, src);
      return {
        data: list,
        source: src,
        isStale: false,
        cachedAt: Date.now(),
        code: res.code,
      };
    });

  if (cached && isCacheFresh(cached, SWR_TTL.SCHEDULE_MS)) {
    return {
      data: Array.isArray(cached.data) ? cached.data : [],
      source: cached.source === 'school_web' ? 'school_web' : 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
    };
  }

  if (cached) {
    void fetchFresh()
      .then((fresh) => {
        options?.onRevalidated?.(fresh);
      })
      .catch(() => {
        options?.onRevalidated?.({
          data: Array.isArray(cached.data) ? cached.data : [],
          source: cached.source === 'school_web' ? 'school_web' : 'neis',
          isStale: true,
          cachedAt: cached.timestamp,
        });
      });

    return {
      data: Array.isArray(cached.data) ? cached.data : [],
      source: cached.source === 'school_web' ? 'school_web' : 'neis',
      isStale: false,
      cachedAt: cached.timestamp,
    };
  }

  try {
    return await fetchFresh();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (lastKnownCache) {
      return {
        data: Array.isArray(lastKnownCache.data) ? lastKnownCache.data : [],
        source: lastKnownCache.source === 'school_web' ? 'school_web' : 'neis',
        isStale: true,
        cachedAt: lastKnownCache.timestamp,
      };
    }
    return {
      data: [],
      source: 'sample',
      isStale: false,
    };
  }
}

/**
 * 학교 공식 홈페이지 실시간 공지사항 & 가정통신문 조회 + SWR localStorage 캐싱
 */
export async function fetchNotices(
  school: SchoolInfo,
  options?: {
    from?: string;
    to?: string;
    homepageUrl?: string;
    signal?: AbortSignal;
    bypassCache?: boolean;
    revalidateOnMount?: boolean;
    onRevalidated?: (fresh: NoticesResult) => void;
  }
): Promise<NoticesResult> {
  const now = new Date();
  const formatYmd = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  const defaultTo = formatYmd(now);
  const defaultFrom = formatYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30));

  const from = options?.from || defaultFrom;
  const to = options?.to || defaultTo;
  const customUrl = (options?.homepageUrl || '').trim();
  const cacheKey = buildSchoolCacheKey(
    'notice',
    school.schoolCode,
    `${from}-${to}${customUrl ? '-c' : ''}`
  );

  const cached = options?.bypassCache ? null : readSwrCache<NoticesResult>(cacheKey);
  const lastKnownCache = readSwrCache<NoticesResult>(cacheKey);

  const fetchFresh = async (forceServerRefresh: boolean): Promise<NoticesResult> => {
    const params = new URLSearchParams({
      schoolName: school.schoolName,
      atptCode: school.atptCode,
      schoolCode: school.schoolCode,
      from,
      to,
    });
    if (customUrl) params.set('homepageUrl', customUrl);
    if (forceServerRefresh) params.set('refresh', '1');

    const res = await fetchWithRetry<NoticesResult>(`/api/neis/notices?${params.toString()}`, {
      timeoutMs: 10000,
      retries: 2,
      signal: options?.signal,
    });

    if (res && res.source === 'school_web') {
      const result: NoticesResult = {
        data: Array.isArray(res.data) ? res.data : [],
        source: 'school_web',
        homepageUrl: res.homepageUrl || null,
        from: res.from || from,
        to: res.to || to,
        totalAvailable: res.totalAvailable ?? res.data?.length ?? 0,
        latestDate: res.latestDate || null,
        isStale: false,
      };
      writeSwrCache(cacheKey, result, 'school_web');
      return result;
    }

    if (lastKnownCache?.data && lastKnownCache.data.source === 'school_web') {
      return { ...lastKnownCache.data, isStale: true };
    }

    return {
      data: [],
      source: 'unavailable',
      homepageUrl: res?.homepageUrl || null,
      from,
      to,
      totalAvailable: 0,
      latestDate: null,
      isStale: false,
    };
  };

  if (
    cached &&
    cached.data.source === 'school_web' &&
    isCacheFresh(cached, SWR_TTL.NOTICE_MS)
  ) {
    // Automatically revalidate in the background on initial mount so users always see latest notices
    if (options?.revalidateOnMount && options?.onRevalidated) {
      void fetchFresh(false)
        .then((fresh) => {
          if (fresh.source === 'school_web') {
            options.onRevalidated?.(fresh);
          }
        })
        .catch(() => {
          // Keep cached data silently on background error
        });
    }
    return { ...cached.data, isStale: false };
  }

  try {
    return await fetchFresh(Boolean(options?.bypassCache));
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (lastKnownCache?.data && lastKnownCache.data.source === 'school_web') {
      return { ...lastKnownCache.data, isStale: true };
    }
    return {
      data: [],
      source: 'unavailable',
      homepageUrl: null,
      from,
      to,
      totalAvailable: 0,
      latestDate: null,
      isStale: false,
    };
  }
}

export async function fetchNoticeDetail(
  url: string,
  signal?: AbortSignal
): Promise<NoticeDetailContent | null> {
  if (!url) return null;
  try {
    const params = new URLSearchParams({ url });
    const res = await fetchWithRetry<NoticeDetailContent>(
      `/api/neis/notice-detail?${params.toString()}`,
      { timeoutMs: 8000, retries: 1, signal }
    );
    return res || null;
  } catch {
    return null;
  }
}

export function clearAllApiCache(): number {
  inFlightRequests.clear();
  return clearAllSchoolFitCaches();
}

export const schoolService = {
  searchSchools,
  fetchNearbySchools,
  fetchApproxLocation,
  fetchMonthMeals,
  fetchMeals,
  fetchWeeklyTimetable,
  fetchAcademicSchedule,
  fetchUpcomingExams,
  fetchNotices,
  fetchNoticeDetail,
  peekMonthMeals,
  peekWeeklyTimetable,
  peekAcademicSchedule,
  peekUpcomingExams,
  clearAllApiCache,
};
