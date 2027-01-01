import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const NEIS_BASE = 'https://open.neis.go.kr/hub';
const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const PHOTON_BASE = 'https://photon.komoot.io/api';
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const FETCH_TIMEOUT_MS = 12000;
const NEIS_CIRCUIT_COOLDOWN_MS = 30_000; // 30 seconds
let neisStatus: 'unknown' | 'up' | 'down' = 'unknown';
let neisBlockedUntil = 0;
let neisProbeInFlight: Promise<void> | null = null;

function markNeisUp(): void {
  neisStatus = 'up';
  neisBlockedUntil = 0;
}

function markNeisFailed(): void {
  neisStatus = 'down';
  neisBlockedUntil = Date.now() + NEIS_CIRCUIT_COOLDOWN_MS;
}

function isNeisHealthy(): boolean {
  // Allow first cold-start request when status is 'unknown' so production Cloud Run uses NEIS immediately
  if (neisStatus === 'unknown' || neisStatus === 'up') {
    return true;
  }
  if (Date.now() >= neisBlockedUntil && !neisProbeInFlight) {
    void probeNeisHealth();
  }
  return false;
}

async function probeNeisHealth(): Promise<void> {
  if (neisProbeInFlight) return neisProbeInFlight;
  neisProbeInFlight = (async () => {
    try {
      const apiKey = getEffectiveNeisKey();
      const params = new URLSearchParams({
        Type: 'json',
        pIndex: '1',
        pSize: '1',
        SCHUL_NM: '서울',
      });
      if (apiKey) params.set('KEY', apiKey);
      const json = await fetchJsonWithTimeout(
        `${NEIS_BASE}/schoolInfo?${params.toString()}`,
        undefined,
        9000,
        0
      );
      if (Array.isArray(json?.schoolInfo?.[1]?.row) && json.schoolInfo[1].row.length > 0) {
        markNeisUp();
      } else {
        markNeisFailed();
      }
    } catch {
      markNeisFailed();
    } finally {
      neisProbeInFlight = null;
    }
  })();
  return neisProbeInFlight;
}

const ACCOUNTS_DATA_DIR = path.resolve(__dirname, 'data');
const ACCOUNTS_DATA_FILE = path.join(ACCOUNTS_DATA_DIR, 'custom-accounts.json');
const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() ||
  (process.env.GOOGLE_SCRIPT_SECRET?.trim()
    ? crypto
        .createHmac('sha256', process.env.GOOGLE_SCRIPT_SECRET.trim())
        .update('schoolfit-session-v1')
        .digest('hex')
    : crypto.randomBytes(32).toString('hex'));
const SESSION_COOKIE_NAME = 'sf_session';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const CUSTOM_USERNAME_REGEX = /^[a-zA-Z0-9가-힣_-]{2,20}$/;

const GOOGLE_SCRIPT_ALLOWLIST =
  /^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]{20,160}\/exec$/;

// ============================================================================
// Bounded TTL + Singleflight Cache (coalesces 500+ concurrent identical requests)
// ============================================================================

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  staleUntil: number;
}

class TtlSingleflightCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;
  private readonly staleGraceMs: number;

  constructor(maxEntries = 3000, staleGraceMs = 2 * 60 * 60 * 1000) {
    this.maxEntries = maxEntries;
    this.staleGraceMs = staleGraceMs;
  }

  private set(key: string, value: unknown, ttlMs: number) {
    const now = Date.now();
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: now + ttlMs,
      staleUntil: now + ttlMs + this.staleGraceMs,
    });
  }

  async getOrLoad<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    shouldCache?: (value: T) => boolean
  ): Promise<T> {
    const now = Date.now();
    const cached = this.store.get(key) as CacheEntry<T> | undefined;
    if (cached && now < cached.expiresAt) {
      return cached.value;
    }

    const existingPromise = this.inflight.get(key) as Promise<T> | undefined;
    if (existingPromise) {
      return existingPromise;
    }

    const promise = (async () => {
      try {
        const fresh = await loader();
        if (!shouldCache || shouldCache(fresh)) {
          this.set(key, fresh, ttlMs);
        }
        return fresh;
      } catch (err) {
        if (cached && now < cached.staleUntil) {
          return cached.value;
        }
        throw err;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, promise);
    return promise;
  }
}

const neisCache = new TtlSingleflightCache(3000, 2 * 60 * 60 * 1000);
const CACHE_TTL_SCHOOLS_MS = 60 * 60 * 1000; // 1 hour
const CACHE_TTL_NEARBY_MS = 60 * 60 * 1000; // 1 hour
const CACHE_TTL_GEOIP_MS = 30 * 60 * 1000; // 30 minutes
const CACHE_TTL_MEALS_MS = 30 * 60 * 1000; // 30 minutes
const CACHE_TTL_TIMETABLE_MS = 30 * 60 * 1000; // 30 minutes
const CACHE_TTL_SCHEDULE_MS = 6 * 60 * 60 * 1000; // 6 hours

type SchoolLevel = '초등학교' | '중학교' | '고등학교';

interface VerifiedSchool {
  atptCode: string;
  atptName: string;
  schoolCode: string;
  schoolName: string;
  level: SchoolLevel;
  address: string;
  region: string;
  distanceKm?: number;
}

// 100% NEIS-verified fallback schools (used only if location is denied or outside Korea)
const VERIFIED_DEFAULT_SCHOOLS: VerifiedSchool[] = [
  {
    atptCode: 'B10',
    atptName: '서울특별시교육청',
    schoolCode: '7091375',
    schoolName: '서울대도초등학교',
    level: '초등학교',
    address: '서울특별시 강남구 선릉로 209',
    region: '서울',
  },
  {
    atptCode: 'B10',
    atptName: '서울특별시교육청',
    schoolCode: '7091434',
    schoolName: '서초중학교',
    level: '중학교',
    address: '서울특별시 서초구 반포대로13길 48',
    region: '서울',
  },
  {
    atptCode: 'B10',
    atptName: '서울특별시교육청',
    schoolCode: '7010059',
    schoolName: '경기고등학교',
    level: '고등학교',
    address: '서울특별시 강남구 영동대로 643',
    region: '서울',
  },
];

async function fetchJsonWithTimeout(
  url: string,
  headers?: Record<string, string>,
  timeoutMs = FETCH_TIMEOUT_MS,
  retries = 0
) {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        ...(headers ? { headers } : {}),
      });
      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }
      return await res.json();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 250));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

const NOMINATIM_HEADERS = {
  'User-Agent': 'SchoolFit/1.0',
  Accept: 'application/json',
};

const NON_K12_KEYWORDS = [
  '대학교',
  '대학원',
  '유치원',
  '어린이집',
  '연수원',
  '학원',
  '자동차',
  '운전',
  '직업전문',
  '평생교육',
  '방과후',
  '교습소',
];

function inferSchoolLevel(kindName: string, schoolName: string): SchoolLevel | null {
  const cleanName = (schoolName || '').trim();
  if (!cleanName) return null;
  if (NON_K12_KEYWORDS.some((kw) => cleanName.includes(kw))) return null;
  if (kindName.includes('초등') || cleanName.includes('초등학교')) return '초등학교';
  if (kindName.includes('고등') || cleanName.includes('고등학교')) return '고등학교';
  if (kindName.includes('중학교') || cleanName.includes('중학교')) return '중학교';
  return null;
}

const REGION_TO_ATPT: Record<string, { atptCode: string; atptName: string }> = {
  서울: { atptCode: 'B10', atptName: '서울특별시교육청' },
  부산: { atptCode: 'C10', atptName: '부산광역시교육청' },
  대구: { atptCode: 'D10', atptName: '대구광역시교육청' },
  인천: { atptCode: 'E10', atptName: '인천광역시교육청' },
  광주: { atptCode: 'F10', atptName: '광주광역시교육청' },
  대전: { atptCode: 'G10', atptName: '대전광역시교육청' },
  울산: { atptCode: 'H10', atptName: '울산광역시교육청' },
  세종: { atptCode: 'I10', atptName: '세종특별자치시교육청' },
  경기: { atptCode: 'J10', atptName: '경기도교육청' },
  강원: { atptCode: 'K10', atptName: '강원특별자치도교육청' },
  충북: { atptCode: 'M10', atptName: '충청북도교육청' },
  충남: { atptCode: 'N10', atptName: '충청남도교육청' },
  전북: { atptCode: 'P10', atptName: '전북특별자치도교육청' },
  전남: { atptCode: 'Q10', atptName: '전라남도교육청' },
  경북: { atptCode: 'R10', atptName: '경상북도교육청' },
  경남: { atptCode: 'S10', atptName: '경상남도교육청' },
  제주: { atptCode: 'T10', atptName: '제주특별자치도교육청' },
};

const CITY_TO_REGION_ENTRIES: Array<[string, string]> = [
  ['수원', '경기'],
  ['성남', '경기'],
  ['용인', '경기'],
  ['화성', '경기'],
  ['고양', '경기'],
  ['부천', '경기'],
  ['안양', '경기'],
  ['안산', '경기'],
  ['남양주', '경기'],
  ['평택', '경기'],
  ['파주', '경기'],
  ['김포', '경기'],
  ['의정부', '경기'],
  ['광명', '경기'],
  ['시흥', '경기'],
  ['하남', '경기'],
  ['군포', '경기'],
  ['오산', '경기'],
  ['이천', '경기'],
  ['안성', '경기'],
  ['구리', '경기'],
  ['포천', '경기'],
  ['양주', '경기'],
  ['과천', '경기'],
  ['의왕', '경기'],
  ['여주', '경기'],
  ['동두천', '경기'],
  ['양평', '경기'],
  ['가평', '경기'],
  ['연천', '경기'],
  ['춘천', '강원'],
  ['원주', '강원'],
  ['강릉', '강원'],
  ['속초', '강원'],
  ['동해', '강원'],
  ['삼척', '강원'],
  ['태백', '강원'],
  ['청주', '충북'],
  ['충주', '충북'],
  ['제천', '충북'],
  ['천안', '충남'],
  ['아산', '충남'],
  ['서산', '충남'],
  ['당진', '충남'],
  ['공주', '충남'],
  ['논산', '충남'],
  ['보령', '충남'],
  ['전주', '전북'],
  ['익산', '전북'],
  ['군산', '전북'],
  ['정읍', '전북'],
  ['남원', '전북'],
  ['김제', '전북'],
  ['여수', '전남'],
  ['순천', '전남'],
  ['목포', '전남'],
  ['광양', '전남'],
  ['나주', '전남'],
  ['포항', '경북'],
  ['구미', '경북'],
  ['경주', '경북'],
  ['경산', '경북'],
  ['안동', '경북'],
  ['김천', '경북'],
  ['영주', '경북'],
  ['영천', '경북'],
  ['상주', '경북'],
  ['창원', '경남'],
  ['김해', '경남'],
  ['진주', '경남'],
  ['양산', '경남'],
  ['거제', '경남'],
  ['통영', '경남'],
  ['사천', '경남'],
  ['밀양', '경남'],
  ['서귀포', '제주'],
];

function extractRegion(rawName: string): string {
  const s = (rawName || '').trim();
  if (!s) return '';
  if (s.includes('서울')) return '서울';
  if (s.includes('부산')) return '부산';
  if (s.includes('대구')) return '대구';
  if (s.includes('인천')) return '인천';
  if (s.includes('광주광역시') || s.startsWith('광주')) return '광주';
  if (s.includes('대전')) return '대전';
  if (s.includes('울산')) return '울산';
  if (s.includes('세종')) return '세종';
  if (s.includes('경기')) return '경기';
  if (s.includes('강원')) return '강원';
  if (s.includes('충청북') || s.includes('충북')) return '충북';
  if (s.includes('충청남') || s.includes('충남')) return '충남';
  if (s.includes('전라북') || s.includes('전북')) return '전북';
  if (s.includes('전라남') || s.includes('전남')) return '전남';
  if (s.includes('경상북') || s.includes('경북')) return '경북';
  if (s.includes('경상남') || s.includes('경남')) return '경남';
  if (s.includes('제주')) return '제주';
  for (const [city, region] of CITY_TO_REGION_ENTRIES) {
    if (s.includes(city)) return region;
  }
  return '';
}

function getAtptForRegion(region: string): { atptCode: string; atptName: string; region: string } {
  const key = region && REGION_TO_ATPT[region] ? region : '서울';
  return { ...REGION_TO_ATPT[key], region: region || '전국' };
}

function expandKoreanSchoolQuery(compactQuery: string): string {
  const replacements: Array<[RegExp, string]> = [
    [/사대부고$/, '사범대학부설고'],
    [/사대부중$/, '사범대학부설중'],
    [/사대부초$/, '사범대학부설초'],
    [/외고$/, '외국어고'],
    [/과고$/, '과학고'],
    [/예고$/, '예술고'],
    [/체고$/, '체육고'],
    [/여고$/, '여자고'],
    [/여중$/, '여자중'],
    [/남고$/, '남자고'],
    [/남중$/, '남자중'],
    [/공고$/, '공업고'],
    [/상고$/, '상업고'],
  ];
  for (const [pattern, target] of replacements) {
    if (pattern.test(compactQuery)) {
      return compactQuery.replace(pattern, target);
    }
  }
  return compactQuery;
}

function expandKoreanSchoolQueryFull(compactQuery: string): string {
  const base = expandKoreanSchoolQuery(compactQuery);
  if (base.endsWith('초등학교') || base.endsWith('중학교') || base.endsWith('고등학교')) {
    return base;
  }
  if (base.endsWith('초') && base.length >= 2) return `${base}등학교`;
  if (base.endsWith('중') && base.length >= 2) return `${base}학교`;
  if (base.endsWith('고') && base.length >= 2) return `${base}등학교`;
  return base;
}

function inferQueryPreferredLevel(compactQuery: string): SchoolLevel | null {
  if (compactQuery.endsWith('초등학교') || compactQuery.endsWith('초')) return '초등학교';
  if (compactQuery.endsWith('중학교') || compactQuery.endsWith('중')) return '중학교';
  if (compactQuery.endsWith('고등학교') || compactQuery.endsWith('고')) return '고등학교';
  return null;
}

function extractSchoolStem(compactQuery: string): string {
  const stripped = compactQuery.replace(/(초등학교|중학교|고등학교|초|중|고)$/, '');
  return stripped.length >= 2 ? stripped : compactQuery;
}

function escapeOverpassRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\"]/g, '');
}

function buildOsmSchoolEntry(params: {
  name: string;
  level: SchoolLevel;
  regionHint?: string;
  address?: string;
  osmId?: string | number;
  distanceKm?: number;
}): VerifiedSchool {
  const cleanName = params.name.trim().replace(/\s+/g, ' ');
  const verifiedMatch = VERIFIED_DEFAULT_SCHOOLS.find((s) => s.schoolName === cleanName);
  if (verifiedMatch) {
    return {
      ...verifiedMatch,
      ...(params.distanceKm !== undefined
        ? { distanceKm: Math.round(params.distanceKm * 10) / 10 }
        : {}),
    };
  }
  const detectedRegion =
    extractRegion(params.regionHint || '') ||
    extractRegion(params.address || '') ||
    extractRegion(cleanName);
  const atpt = getAtptForRegion(detectedRegion);
  const fallbackHash = crypto
    .createHash('sha1')
    .update(`${cleanName}:${detectedRegion}`)
    .digest('hex')
    .slice(0, 8);
  return {
    atptCode: atpt.atptCode,
    atptName: atpt.atptName,
    schoolCode: params.osmId ? `OSM_${String(params.osmId)}` : `OSM_${fallbackHash}`,
    schoolName: cleanName,
    level: params.level,
    address: (params.address || '').trim() || `${atpt.region} 지역`,
    region: detectedRegion || '전국',
    ...(params.distanceKm !== undefined
      ? { distanceKm: Math.round(params.distanceKm * 10) / 10 }
      : {}),
  };
}

// ============================================================================
// In-Memory Nationwide Korean School Index (11,478 schools — <2ms search & nearby)
// ============================================================================

const KR_SCHOOLS_INDEX_FILE = path.resolve(__dirname, 'server-data', 'kr-schools.json');
const LEVEL_BY_IDX: readonly SchoolLevel[] = ['초등학교', '중학교', '고등학교'];
const KOREAN_CHOSUNG = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
  'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
] as const;

interface IndexedSchool {
  school: VerifiedSchool;
  nameLower: string;
  addrLower: string;
  regionLower: string;
  chosung: string;
  lat: number;
  lon: number;
}

type RawSchoolTuple = [string, number, string, string, number, number, number];

let nationwideSchoolIndex: IndexedSchool[] = [];

function extractKoreanChosung(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const idx = Math.floor((code - 0xac00) / 588);
      out += KOREAN_CHOSUNG[idx] || '';
    } else if ((code >= 0x3131 && code <= 0x314e) || (code >= 0x30 && code <= 0x39)) {
      out += text[i];
    }
  }
  return out;
}

function isChosungOnlyQuery(q: string): boolean {
  return /^[ㄱ-ㅎ]{2,}$/.test(q);
}

function loadNationwideSchoolIndexSync(): void {
  const verifiedByName = new Map<string, VerifiedSchool>();
  for (const v of VERIFIED_DEFAULT_SCHOOLS) {
    verifiedByName.set(v.schoolName, v);
  }

  const loaded: IndexedSchool[] = [];
  const seenNames = new Set<string>();

  try {
    if (fs.existsSync(KR_SCHOOLS_INDEX_FILE)) {
      const raw = fs.readFileSync(KR_SCHOOLS_INDEX_FILE, 'utf8');
      const tuples = JSON.parse(raw) as RawSchoolTuple[];
      if (Array.isArray(tuples)) {
        for (const t of tuples) {
          if (!Array.isArray(t) || t.length < 7) continue;
          const [schoolName, levelIdx, region, address, lat, lon, osmId] = t;
          const level = LEVEL_BY_IDX[levelIdx];
          if (!schoolName || !level || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          if (/^\(구\)|폐교|분교터|폐지/.test(schoolName)) continue;

          const verified = verifiedByName.get(schoolName);
          const atpt = getAtptForRegion(region);
          const school: VerifiedSchool = verified
            ? { ...verified }
            : {
                atptCode: atpt.atptCode,
                atptName: atpt.atptName,
                schoolCode: `OSM_${String(osmId)}`,
                schoolName,
                level,
                address: address || `${region} 지역`,
                region: region || '전국',
              };

          seenNames.add(school.schoolName);
          loaded.push({
            school,
            nameLower: school.schoolName.toLowerCase(),
            addrLower: school.address.toLowerCase(),
            regionLower: school.region.toLowerCase(),
            chosung: extractKoreanChosung(school.schoolName),
            lat,
            lon,
          });
        }
      }
    }
  } catch {
    // Keep going with VERIFIED_DEFAULT_SCHOOLS fallback
  }

  for (const v of VERIFIED_DEFAULT_SCHOOLS) {
    if (!seenNames.has(v.schoolName)) {
      loaded.push({
        school: v,
        nameLower: v.schoolName.toLowerCase(),
        addrLower: v.address.toLowerCase(),
        regionLower: v.region.toLowerCase(),
        chosung: extractKoreanChosung(v.schoolName),
        lat: 37.5169,
        lon: 127.0559,
      });
    }
  }

  nationwideSchoolIndex = loaded;
}

const VALID_REGIONS = new Set<string>(Object.keys(REGION_TO_ATPT));

function normalizeValidRegion(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (VALID_REGIONS.has(trimmed)) return trimmed;
  const extracted = extractRegion(trimmed);
  return VALID_REGIONS.has(extracted) ? extracted : '';
}

function searchLocalSchoolIndex(rawQ: string, level: string, regionFilter = ''): VerifiedSchool[] {
  if (nationwideSchoolIndex.length === 0) return [];

  const tokens = rawQ
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const compactQ = tokens.join('');
  const validRegion = normalizeValidRegion(regionFilter);

  // When a specific region is chosen with empty query, return real schools strictly from that region!
  if (compactQ.length === 0) {
    if (!validRegion) return [];
    const regionHits: VerifiedSchool[] = [];
    const seen = new Set<string>();
    const verifiedFirst: VerifiedSchool[] = [];
    const regular: VerifiedSchool[] = [];
    for (let i = 0; i < nationwideSchoolIndex.length; i++) {
      const s = nationwideSchoolIndex[i].school;
      if (s.region !== validRegion) continue;
      if (level !== '전체' && s.level !== level) continue;
      const key = `${s.schoolName}:${s.region}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!s.schoolCode.startsWith('OSM_')) {
        verifiedFirst.push(s);
      } else {
        regular.push(s);
      }
    }
    regular.sort((a, b) => a.schoolName.localeCompare(b.schoolName, 'ko'));
    for (const s of verifiedFirst) {
      regionHits.push(s);
      if (regionHits.length >= 30) break;
    }
    for (const s of regular) {
      if (regionHits.length >= 30) break;
      regionHits.push(s);
    }
    return regionHits;
  }

  // Allow 1-character queries when narrowed to a region; require >= 2 chars nationwide
  if (!validRegion && compactQ.length < 2) return [];

  const isChosung = validRegion ? /^[ㄱ-ㅎ]+$/.test(compactQ) : isChosungOnlyQuery(compactQ);
  const fullExpanded = expandKoreanSchoolQueryFull(compactQ).toLowerCase();
  const shortExpanded = expandKoreanSchoolQuery(compactQ).toLowerCase();
  const lowerCompact = compactQ.toLowerCase();
  const stem = extractSchoolStem(compactQ).toLowerCase();
  const preferredLevel = inferQueryPreferredLevel(compactQ);

  // Multi-word query support (e.g. "부산 해운대", "서울 경기고", "수원 매탄초")
  const multiTokens =
    tokens.length >= 2
      ? tokens.map((tok, idx) => {
          const lower = tok.toLowerCase();
          if (idx === tokens.length - 1) {
            return {
              raw: lower,
              full: expandKoreanSchoolQueryFull(tok).toLowerCase(),
              stem: extractSchoolStem(tok).toLowerCase(),
              prefLevel: inferQueryPreferredLevel(tok),
              isChosung: isChosungOnlyQuery(tok),
            };
          }
          return {
            raw: lower,
            full: lower,
            stem: lower,
            prefLevel: null as SchoolLevel | null,
            isChosung: isChosungOnlyQuery(tok),
          };
        })
      : null;

  const scored: Array<{ school: VerifiedSchool; score: number }> = [];

  for (let i = 0; i < nationwideSchoolIndex.length; i++) {
    const item = nationwideSchoolIndex[i];
    if (validRegion && item.school.region !== validRegion) continue;
    if (level !== '전체' && item.school.level !== level) continue;

    let score = -1;

    if (multiTokens) {
      let allMatch = true;
      let lastMatchesName = false;
      let exactLastName = false;

      for (let t = 0; t < multiTokens.length; t++) {
        const tk = multiTokens[t];
        const isLast = t === multiTokens.length - 1;
        const matchesName =
          item.nameLower.includes(tk.full) ||
          item.nameLower.includes(tk.raw) ||
          (tk.isChosung && item.chosung.includes(tk.raw)) ||
          (tk.stem.length >= 2 &&
            item.nameLower.includes(tk.stem) &&
            (!tk.prefLevel || item.school.level === tk.prefLevel));
        const matchesLocation =
          item.regionLower.includes(tk.raw) || item.addrLower.includes(tk.raw);

        if (!matchesName && !matchesLocation) {
          allMatch = false;
          break;
        }
        if (isLast && matchesName) {
          lastMatchesName = true;
          if (item.nameLower === tk.full || item.nameLower.endsWith(tk.full)) {
            exactLastName = true;
          }
        }
      }

      if (allMatch) {
        score = exactLastName ? 0 : lastMatchesName ? 1 : 4;
      }
    } else if (isChosung) {
      if (item.chosung.startsWith(compactQ)) {
        score = 1;
      } else if (item.chosung.includes(compactQ)) {
        score = 3;
      }
    } else {
      const nm = item.nameLower;
      if (nm === fullExpanded || nm === lowerCompact) {
        score = 0;
      } else if (nm.endsWith(fullExpanded)) {
        score = 1;
      } else if (nm.startsWith(fullExpanded) || nm.startsWith(shortExpanded) || nm.startsWith(lowerCompact)) {
        score = 2;
      } else if (nm.includes(fullExpanded) || nm.includes(shortExpanded) || nm.includes(lowerCompact)) {
        score = 3;
      } else if (
        stem.length >= 2 &&
        nm.includes(stem) &&
        (!preferredLevel || item.school.level === preferredLevel)
      ) {
        score = 4;
      } else if (
        (!preferredLevel || item.school.level === preferredLevel) &&
        (item.addrLower.includes(stem) || item.regionLower === stem)
      ) {
        score = 5;
      }
    }

    if (score >= 0) {
      scored.push({ school: item.school, score });
    }
  }

  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const aVerified = !a.school.schoolCode.startsWith('OSM_') ? 0 : 1;
    const bVerified = !b.school.schoolCode.startsWith('OSM_') ? 0 : 1;
    if (aVerified !== bVerified) return aVerified - bVerified;
    return a.school.schoolName.length - b.school.schoolName.length;
  });

  const out: VerifiedSchool[] = [];
  const seen = new Set<string>();
  const maxResults = validRegion ? 30 : 25;
  for (const entry of scored) {
    const key = `${entry.school.schoolName}:${entry.school.region}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(entry.school);
      if (out.length >= maxResults) break;
    }
  }
  return out;
}

function findNearbyInLocalIndex(
  lat: number,
  lon: number,
  level: string,
  limit: number,
  regionFilter = ''
): VerifiedSchool[] {
  if (nationwideSchoolIndex.length === 0) return [];
  const validRegion = normalizeValidRegion(regionFilter);

  const scanWithMargin = (dLat: number, dLon: number): Array<{ school: VerifiedSchool; dist: number }> => {
    const hits: Array<{ school: VerifiedSchool; dist: number }> = [];
    for (let i = 0; i < nationwideSchoolIndex.length; i++) {
      const item = nationwideSchoolIndex[i];
      if (validRegion && item.school.region !== validRegion) continue;
      if (level !== '전체' && item.school.level !== level) continue;
      if (dLat > 0 && (Math.abs(item.lat - lat) > dLat || Math.abs(item.lon - lon) > dLon)) {
        continue;
      }
      const dist = haversineKm(lat, lon, item.lat, item.lon);
      hits.push({ school: item.school, dist });
    }
    return hits;
  };

  let hits = scanWithMargin(0.18, 0.22); // ~20km box (scans fast, catches dense areas)
  if (hits.length < limit * 2) {
    hits = scanWithMargin(0.6, 0.75); // ~70km box (rural / island fallback)
  }
  if (hits.length < limit) {
    hits = scanWithMargin(0, 0); // nationwide scan (still <2ms for 11k rows)
  }

  hits.sort((a, b) => a.dist - b.dist);

  const out: VerifiedSchool[] = [];
  const seen = new Set<string>();
  for (const h of hits) {
    const key = `${h.school.schoolName}:${h.school.region}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({
        ...h.school,
        distanceKm: Math.round(h.dist * 10) / 10,
      });
      if (out.length >= limit) break;
    }
  }
  return out;
}

function shortenKoreanProvince(token: string): string {
  const map: Record<string, string> = {
    서울특별시: '서울',
    부산광역시: '부산',
    대구광역시: '대구',
    인천광역시: '인천',
    광주광역시: '광주',
    대전광역시: '대전',
    울산광역시: '울산',
    세종특별자치시: '세종',
    경기도: '경기',
    강원특별자치도: '강원',
    강원도: '강원',
    충청북도: '충북',
    충청남도: '충남',
    전북특별자치도: '전북',
    전라북도: '전북',
    전라남도: '전남',
    경상북도: '경북',
    경상남도: '경남',
    제주특별자치도: '제주',
  };
  return map[token] || token.replace(/(특별시|광역시|특별자치시|특별자치도)$/, '');
}

function deriveAreaLabelFromSchool(school?: VerifiedSchool): string {
  if (!school) return '현재 위치 주변';
  const region = school.region && school.region !== '전국' ? school.region : '';
  const tokens = (school.address || '').split(/\s+/).filter(Boolean);
  const shortParts: string[] = [];
  if (region) shortParts.push(region);

  for (const tok of tokens) {
    const cleaned = shortenKoreanProvince(tok);
    if (!cleaned || cleaned === region) continue;
    // Skip road names / numbers so we only show administrative 시/군/구/동
    if (/(로|길)\d*$/.test(cleaned) || /^\d/.test(cleaned)) continue;
    if (/(시|군|구|읍|면|동)$/.test(cleaned) && !shortParts.includes(cleaned)) {
      shortParts.push(cleaned);
    }
    if (shortParts.length >= 2) break;
  }
  if (shortParts.length > 0) {
    return `${shortParts.join(' ')} 주변`;
  }
  return '현재 위치 주변';
}

// ============================================================================
// Live Official Korean School Notices Engine (Real Dates + Custom Date Range)
// ============================================================================

const KR_SCHOOL_WEBSITES_FILE = path.resolve(__dirname, 'server-data', 'kr-school-websites.json');
const schoolWebsitesMap = new Map<string, string>();

const DISCOVERED_HOMEPAGES_FILE = path.join(ACCOUNTS_DATA_DIR, 'discovered-homepages.json');
const discoveredHomepagesCache = new Map<string, string>();
let discoveredFlushTimer: ReturnType<typeof setTimeout> | null = null;

function loadSchoolWebsitesSync(): void {
  try {
    if (fs.existsSync(KR_SCHOOL_WEBSITES_FILE)) {
      const raw = fs.readFileSync(KR_SCHOOL_WEBSITES_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof k === 'string' && typeof v === 'string' && v.startsWith('http')) {
            schoolWebsitesMap.set(k.replace(/\s+/g, ''), v);
          }
        }
      }
    }
  } catch {
    // Non-fatal
  }
  try {
    if (fs.existsSync(DISCOVERED_HOMEPAGES_FILE)) {
      const saved = JSON.parse(fs.readFileSync(DISCOVERED_HOMEPAGES_FILE, 'utf8')) as Record<
        string,
        string
      >;
      for (const [k, v] of Object.entries(saved)) {
        if (k && typeof v === 'string' && validateSchoolHomepageUrl(v)) {
          const clean = k.replace(/\s+/g, '');
          discoveredHomepagesCache.set(clean, v);
          if (!schoolWebsitesMap.has(clean)) {
            schoolWebsitesMap.set(clean, v);
          }
        }
      }
    }
  } catch {
    // Non-fatal
  }
}

function saveDiscoveredHomepage(cleanSchoolName: string, url: string): void {
  discoveredHomepagesCache.set(cleanSchoolName, url);
  schoolWebsitesMap.set(cleanSchoolName, url);
  if (discoveredFlushTimer) return;
  discoveredFlushTimer = setTimeout(() => {
    discoveredFlushTimer = null;
    try {
      fs.mkdirSync(ACCOUNTS_DATA_DIR, { recursive: true });
      const obj: Record<string, string> = {};
      for (const [k, v] of discoveredHomepagesCache.entries()) {
        obj[k] = v;
      }
      fs.writeFileSync(DISCOVERED_HOMEPAGES_FILE, JSON.stringify(obj), 'utf8');
    } catch {
      // Ignore write error on read-only FS
    }
  }, 1500);
}

function validateSchoolHomepageUrl(rawUrl: string): URL | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed.length > 300) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.port && u.port !== '80' && u.port !== '443') return null;
    const host = u.hostname.toLowerCase();
    // Block localhost, IPs, internal hostnames (SSRF protection)
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
      host.includes(':')
    ) {
      return null;
    }
    const allowedSuffixes = [
      '.kr',
      '.busanedu.net',
      '.gyo6.net',
      '.org',
      '.net',
    ];
    if (!allowedSuffixes.some((sfx) => host.endsWith(sfx))) {
      return null;
    }
    return u;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&middot;/gi, '·')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&rsquo;/gi, '’')
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&hellip;/gi, '…')
    .replace(/&bull;/gi, '•')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 65535 ? String.fromCharCode(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code >= 32 && code <= 65535 ? String.fromCharCode(code) : '';
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeKoreanNoticeDate(raw: string): string | null {
  const m4 = raw.match(/(20[1-3]\d)[.\-/](\d{1,2})[.\-/](\d{1,2})/);
  if (m4) {
    const y = Number(m4[1]);
    const mo = Number(m4[2]);
    const d = Number(m4[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  // Support 2-digit year format used by provincial school CMSes (e.g. "26.12.30" on school.cbe.go.kr)
  const m2 = raw.match(/(?:^|[^\d])([1-3]\d)[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[^\d]|$)/);
  if (m2) {
    const y = 2000 + Number(m2[1]);
    const mo = Number(m2[2]);
    const d = Number(m2[3]);
    if (y >= 2015 && y <= 2039 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

function detectSubmissionAndDeadline(
  title: string,
  postedDate: string
): { requiresSubmission: boolean; deadline?: string } {
  const hasSubKeyword = /(신청|제출|접수|동의서|회신|설문|수강신청|참가서|원서|모집)/.test(title);
  if (!hasSubKeyword) {
    return { requiresSubmission: false };
  }
  const postedYear = Number(postedDate.slice(0, 4)) || new Date().getFullYear();
  const postedMonth = Number(postedDate.slice(5, 7)) || 1;

  // Match patterns like "~ 2027.1.5", "~1.5", "2027.1.1.~1.5.", "12.31까지"
  const fullRangeEnd = title.match(/~\s*(20[2-3]\d)[.\-/](\d{1,2})[.\-/](\d{1,2})/);
  if (fullRangeEnd) {
    const d = normalizeKoreanNoticeDate(`${fullRangeEnd[1]}-${fullRangeEnd[2]}-${fullRangeEnd[3]}`);
    if (d) return { requiresSubmission: true, deadline: d };
  }
  const shortRangeEnd = title.match(/~\s*(\d{1,2})[.\-/](\d{1,2})/);
  if (shortRangeEnd) {
    const m = Number(shortRangeEnd[1]);
    const day = Number(shortRangeEnd[2]);
    if (m >= 1 && m <= 12 && day >= 1 && day <= 31) {
      const yr = m < postedMonth - 6 ? postedYear + 1 : postedYear;
      return {
        requiresSubmission: true,
        deadline: `${yr}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
  }
  const untilMatch = title.match(/(\d{1,2})[.\-/월]\s*(\d{1,2})일?\s*까지/);
  if (untilMatch) {
    const m = Number(untilMatch[1]);
    const day = Number(untilMatch[2]);
    if (m >= 1 && m <= 12 && day >= 1 && day <= 31) {
      const yr = m < postedMonth - 6 ? postedYear + 1 : postedYear;
      return {
        requiresSubmission: true,
        deadline: `${yr}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
  }
  return { requiresSubmission: false };
}

interface LiveNoticeItem {
  id: string;
  type: '공지사항' | '가정통신문';
  title: string;
  isImportant: boolean;
  requiresSubmission?: boolean;
  deadline?: string;
  summary: string;
  content: string;
  date: string;
  author: string;
  target?: string;
  sourceUrl?: string;
}

const SCHOOL_BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
};

async function fetchSchoolHtmlWithTimeout(
  url: string,
  options?: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }
): Promise<{ html: string; finalUrl: string; cookies: string } | null> {
  const safeUrl = validateSchoolHomepageUrl(url);
  if (!safeUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 5500);
  try {
    const resp = await fetch(safeUrl.href, {
      method: options?.method ?? 'GET',
      headers: { ...SCHOOL_BROWSER_HEADERS, ...(options?.headers || {}) },
      body: options?.body,
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    if (!validateSchoolHomepageUrl(resp.url)) return null;
    const html = await resp.text();
    const setCookies =
      typeof resp.headers.getSetCookie === 'function'
        ? resp.headers.getSetCookie()
        : resp.headers.get('set-cookie')
          ? [resp.headers.get('set-cookie') as string]
          : [];
    const cookies = setCookies
      .map((c) => c.split(';')[0].trim())
      .filter(Boolean)
      .join('; ');
    return { html, finalUrl: resp.url, cookies };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function resolveRelativeUrl(baseUrl: string, href: string): string | null {
  try {
    const cleanHref = href
      .replace(/&amp;/gi, '&')
      .replace(/&#38;/g, '&')
      .trim();
    const resolved = new URL(cleanHref, baseUrl);
    return validateSchoolHomepageUrl(resolved.href) ? resolved.href : null;
  } catch {
    return null;
  }
}

function parseTableNoticeRows(
  html: string,
  type: '공지사항' | '가정통신문',
  boardUrl: string,
  schoolName: string
): LiveNoticeItem[] {
  const items: LiveNoticeItem[] = [];
  const trMatches = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];

  for (const tr of trMatches) {
    const rowHtml = tr[1];
    if (/<th\b/i.test(rowHtml)) continue;
    const tdMatches = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tdMatches.length < 3) continue;

    const cells = tdMatches.map((td) => decodeHtmlEntities(td));
    const joined = cells.join(' ');
    if (joined.includes('조회된 내용이 없습니다') || joined.includes('등록된 게시물이 없습니다')) {
      continue;
    }

    // Find date cell (YYYY-MM-DD or YYYY.MM.DD)
    let dateStr: string | null = null;
    let dateCellIdx = -1;
    for (let i = cells.length - 1; i >= 0; i--) {
      const normalized = normalizeKoreanNoticeDate(cells[i]);
      if (normalized) {
        dateStr = normalized;
        dateCellIdx = i;
        break;
      }
    }
    if (!dateStr) continue;

    const firstCell = cells[0] || '';
    const isPinned =
      /공지|필독|중요|알림/.test(firstCell) || /class=["'][^"']*notice[^"']*["']/i.test(rowHtml);

    // Find title cell (longest text cell or cell with <a>)
    let titleCellIdx = -1;
    let title = '';
    for (let i = 0; i < tdMatches.length; i++) {
      if (i === dateCellIdx) continue;
      if (/<a\b/i.test(tdMatches[i])) {
        const aMatch = tdMatches[i].match(/<a[^>]*>([\s\S]*?)<\/a>/i);
        const candidate = decodeHtmlEntities(aMatch ? aMatch[1] : tdMatches[i])
          .replace(/^새글\s*/, '')
          .replace(/\s*새글$/, '')
          .trim();
        if (candidate.length >= 2 && candidate.length > title.length) {
          title = candidate;
          titleCellIdx = i;
        }
      }
    }
    if (!title) {
      for (let i = 1; i < cells.length; i++) {
        if (i === dateCellIdx) continue;
        if (cells[i].length > title.length) {
          title = cells[i];
          titleCellIdx = i;
        }
      }
    }
    if (title.length < 2) continue;

    // Extract author (typically between title and date)
    let author = `${schoolName} 행정실`;
    for (let i = titleCellIdx + 1; i < dateCellIdx; i++) {
      const c = cells[i];
      if (c && c.length >= 1 && c.length <= 20 && !/^\d+$/.test(c)) {
        author = c;
        break;
      }
    }

    // Extract direct href if available (non-javascript)
    let itemUrl = boardUrl;
    if (titleCellIdx >= 0) {
      const hrefMatch = tdMatches[titleCellIdx].match(/<a[^>]+href=["']([^"']+)["']/i);
      if (hrefMatch && hrefMatch[1] && !hrefMatch[1].startsWith('javascript') && hrefMatch[1] !== '#') {
        itemUrl = resolveRelativeUrl(boardUrl, hrefMatch[1]) || boardUrl;
      }
    }

    const { requiresSubmission, deadline } = detectSubmissionAndDeadline(title, dateStr);
    const idHash = crypto
      .createHash('sha1')
      .update(`${schoolName}:${type}:${dateStr}:${title}`)
      .digest('hex')
      .slice(0, 12);

    items.push({
      id: `live-${idHash}`,
      type,
      title,
      isImportant: isPinned || /(필독|긴급|정기고사|중간고사|기말고사|수능|입학)/.test(title),
      requiresSubmission,
      ...(deadline ? { deadline } : {}),
      summary: `${schoolName} 공식 홈페이지 ${type} (${dateStr} 등록)`,
      content: `${schoolName} 공식 홈페이지 ${type} 게시판에 ${dateStr} 등록된 실제 공지입니다.\n\n제목: ${title}\n작성자: ${author}\n등록일: ${dateStr}\n\n자세한 본문 내용과 첨부파일은 아래 '학교 홈페이지 원문 보기' 버튼을 통해 공식 게시판에서 바로 확인하실 수 있어요.`,
      date: dateStr,
      author,
      target: '전학년',
      sourceUrl: itemUrl,
    });
  }

  return items;
}

function parseDggbHomepageBoxes(
  html: string,
  baseUrl: string,
  schoolName: string
): LiveNoticeItem[] {
  const items: LiveNoticeItem[] = [];
  const boxMatches = [...html.matchAll(/<div[^>]+class=["'][^"']*index_board_box[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*(?=<div|<\/div|<script)/gi)];
  const sections =
    boxMatches.length > 0
      ? boxMatches.map((m) => m[1])
      : [...html.matchAll(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>([\s\S]{0,6000}?<\/ul>)/gi)].map(
          (m) => `<h3>${m[1]}</h3>${m[2]}`
        );

  for (const sec of sections) {
    const headingMatch = sec.match(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/i);
    const heading = decodeHtmlEntities(headingMatch ? headingMatch[1] : '');
    let type: '공지사항' | '가정통신문' | null = null;
    if (heading.includes('가정통신')) type = '가정통신문';
    else if (heading.includes('공지') || heading.includes('알림')) type = '공지사항';
    if (!type) continue;

    const liMatches = [...sec.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)];
    for (const li of liMatches) {
      const liHtml = li[1];
      const dateStr = normalizeKoreanNoticeDate(liHtml);
      if (!dateStr) continue;
      const aMatch = liHtml.match(/<a[^>]*>([\s\S]*?)<\/a>/i);
      const title = decodeHtmlEntities(aMatch ? aMatch[1] : '')
        .replace(/20[1-3]\d[.\-/]\d{1,2}[.\-/]\d{1,2}/g, '')
        .trim();
      if (title.length < 2) continue;

      const { requiresSubmission, deadline } = detectSubmissionAndDeadline(title, dateStr);
      const idHash = crypto
        .createHash('sha1')
        .update(`${schoolName}:${type}:${dateStr}:${title}`)
        .digest('hex')
        .slice(0, 12);

      items.push({
        id: `live-${idHash}`,
        type,
        title,
        isImportant: /(필독|긴급|정기고사|중간고사|기말고사|수능|입학)/.test(title),
        requiresSubmission,
        ...(deadline ? { deadline } : {}),
        summary: `${schoolName} 공식 홈페이지 ${type} (${dateStr} 등록)`,
        content: `${schoolName} 공식 홈페이지 ${type} 게시판에 ${dateStr} 등록된 실제 공지입니다.\n\n제목: ${title}\n등록일: ${dateStr}\n\n자세한 본문과 첨부파일은 학교 공식 홈페이지에서 확인하실 수 있어요.`,
        date: dateStr,
        author: `${schoolName}`,
        target: '전학년',
        sourceUrl: baseUrl,
      });
    }
  }

  return items;
}

const SCHOOL_SITE_HOST_EXCLUDE =
  /(?:^|\.)(?:moe|neis|schoolinfo|sen|ice|dge|gen|pen|gne|gwe|jje|use|cbe|cne|jne|jbe|goe|gbe|kw|naver|kakao|daum|google|youtube|facebook|instagram|wikipedia|namu\.wiki|ebsi|jinhak|uway|kice|keris|edu4mc|career|edunet)\.(?:go\.kr|kr|com|net|org|wiki)$/i;

function isLikelySchoolWebsiteHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^www\./, '');
  if (SCHOOL_SITE_HOST_EXCLUDE.test(h)) return false;
  if (
    /\.(?:es|ms|hs)\.kr$/.test(h) ||
    /\.(?:djsch|cnees|cnems|cnehs|caees|caems|caehs|jne|jbedu|icehs|icems|icees|sjedues|sjedums|sjeduhs|busanedu|gyo6|pen|dge|gen|use|cbe|gwe|gne|jje)\.(?:kr|net)$/.test(
      h
    ) ||
    /\.goe[a-z]{0,4}\.kr$/.test(h)
  ) {
    return true;
  }
  return false;
}

function getSchoolMatchTokens(schoolName: string): string[] {
  const clean = schoolName.replace(/\s+/g, '');
  const tokens = [clean];
  const short = clean
    .replace(/초등학교$/, '초')
    .replace(/중학교$/, '중')
    .replace(/고등학교$/, '고');
  if (short !== clean) tokens.push(short);
  const stem = clean.replace(/(초등학교|중학교|고등학교|외국어고등학교|과학고등학교)$/, '');
  if (stem.length >= 2) tokens.push(stem);
  return tokens;
}

const REGION_DOMAIN_HINTS: Record<string, RegExp> = {
  서울: /\.sen\./i,
  경기: /\.goe[a-z]*\.kr/i,
  인천: /\.ice(?:es|ms|hs)\.kr/i,
  부산: /(?:busanedu\.net|\.pen\.)/i,
  대구: /\.dge\./i,
  광주: /\.gen\./i,
  대전: /\.djsch\.kr/i,
  울산: /\.use\./i,
  세종: /\.sjed(?:u|ues|ums|uhs)\./i,
  강원: /\.gwe\./i,
  충북: /\.cbe\./i,
  충남: /\.(?:cnees|cnems|cnehs|caees|caems|caehs)\.kr/i,
  전북: /\.jbedu\.kr/i,
  전남: /\.jne\.kr/i,
  경북: /\.gyo6\.net/i,
  경남: /\.gne\./i,
  제주: /\.jje\./i,
};

async function fetchResolvedSchoolHomepage(
  homepageUrl: string,
  timeoutMs = 6000
): Promise<{ html: string; finalUrl: string } | null> {
  const firstPage = await fetchSchoolHtmlWithTimeout(homepageUrl, { timeoutMs });
  if (!firstPage) return null;

  let html = firstPage.html;
  let baseUrl = firstPage.finalUrl;

  for (let hop = 0; hop < 3; hop++) {
    // 1) Follow JS location.href / location.replace or meta refresh redirects
    if (html.length < 10000) {
      const jsRedir = html.match(
        /(?:(?:window|document)\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']|(?:window\.)?location\.replace\(\s*["']([^"']+)["']\s*\)/i
      );
      const metaRedir = html.match(/http-equiv=["']refresh["'][^>]+url=([^"'\s>]+)/i);
      const nextHref = jsRedir?.[1] || jsRedir?.[2] || metaRedir?.[1];
      if (nextHref && !/^#/.test(nextHref)) {
        const nextUrl = resolveRelativeUrl(baseUrl, nextHref);
        if (nextUrl && nextUrl !== baseUrl) {
          const redirected =
            (await fetchSchoolHtmlWithTimeout(nextUrl, { timeoutMs })) ||
            (await fetchSchoolHtmlWithTimeout(nextUrl, { timeoutMs: timeoutMs + 2500 }));
          if (redirected) {
            html = redirected.html;
            baseUrl = redirected.finalUrl;
            continue;
          }
        }
      }
    }

    // 2) Follow intro landing pages (e.g. hana.hs.kr/html/intro_2026.html -> ../main.do)
    const hasBoardNav = /공지사항|가정통신문|식단|급식전체보기|급식\s*전체보기/.test(html);
    if (!hasBoardNav && html.length < 35000) {
      const linkMatches = [
        ...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]{1,120}?)<\/a>/gi),
      ];
      const introTarget = linkMatches
        .map((m) => ({
          href: m[1].trim(),
          text: decodeHtmlEntities(m[2]),
        }))
        .find(
          (l) =>
            l.href &&
            !l.href.startsWith('javascript') &&
            !l.href.startsWith('#') &&
            (/(?:대표\s*)?홈페이지\s*바로가기|메인\s*바로가기/.test(l.text) ||
              /(?:\/main\.do|\/index\.do)$/i.test(l.href))
        );
      if (introTarget) {
        const nextUrl = resolveRelativeUrl(baseUrl, introTarget.href);
        if (nextUrl && nextUrl !== baseUrl) {
          const entered = await fetchSchoolHtmlWithTimeout(nextUrl, { timeoutMs });
          if (entered) {
            html = entered.html;
            baseUrl = entered.finalUrl;
            continue;
          }
        }
      }
    }
    break;
  }

  return { html, finalUrl: baseUrl };
}

async function discoverSchoolHomepageUrl(
  schoolName: string,
  regionHint = ''
): Promise<string | null> {
  const cleanName = schoolName.replace(/\s+/g, '').trim();
  if (cleanName.length < 3) return null;

  return neisCache.getOrLoad<string | null>(
    `discover-home:v3:${regionHint || 'all'}:${cleanName}`,
    24 * 60 * 60 * 1000,
    async () => {
      const query = regionHint ? `${regionHint} ${cleanName}` : cleanName;
      const searchUrl = `https://search.naver.com/search.naver?query=${encodeURIComponent(query)}`;
      let searchHtml = '';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(searchUrl, {
          headers: SCHOOL_BROWSER_HEADERS,
          redirect: 'follow',
          signal: controller.signal,
        });
        if (!resp.ok) return null;
        searchHtml = await resp.text();
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
      if (!searchHtml) return null;

      const rawMatches = [
        ...searchHtml.matchAll(/https?:\/\/[a-zA-Z0-9.-]+\.(?:kr|net)/gi),
      ].map((m) => m[0].toLowerCase());

      const uniqueOrigins: string[] = [];
      const seenHosts = new Set<string>();
      for (const raw of rawMatches) {
        const validated = validateSchoolHomepageUrl(raw);
        if (!validated) continue;
        if (!isLikelySchoolWebsiteHost(validated.hostname)) continue;
        const normHost = validated.hostname.toLowerCase().replace(/^www\./, '');
        if (seenHosts.has(normHost)) continue;
        seenHosts.add(normHost);
        uniqueOrigins.push(`${validated.protocol}//${validated.hostname}/`);
      }

      const regionRegex = regionHint ? REGION_DOMAIN_HINTS[regionHint] : undefined;
      if (regionRegex) {
        uniqueOrigins.sort((a, b) => {
          const am = regionRegex.test(a) ? 0 : 1;
          const bm = regionRegex.test(b) ? 0 : 1;
          return am - bm;
        });
      }

      const tokens = getSchoolMatchTokens(cleanName);
      const primaryToken = tokens[0];
      const levelMatch = cleanName.match(/(초등학교|중학교|고등학교)$/)?.[1] || '';

      const candidates = uniqueOrigins.slice(0, 6);
      for (const origin of candidates) {
        const httpsOrigin = origin.replace(/^http:\/\//i, 'https://');
        const page =
          (await fetchResolvedSchoolHomepage(httpsOrigin, 3800)) ||
          (origin !== httpsOrigin ? await fetchResolvedSchoolHomepage(origin, 3800) : null);
        if (!page?.html) continue;
        // Skip empty maintenance/temp pages
        if (/tempPageView\.do/i.test(page.finalUrl)) continue;

        const titleText = decodeHtmlEntities(
          page.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || ''
        ).replace(/\s+/g, '');
        const headSnippet = decodeHtmlEntities(page.html.slice(0, 6000)).replace(/\s+/g, '');

        const hasExactName =
          titleText.includes(primaryToken) ||
          (tokens[1] && titleText.includes(tokens[1])) ||
          (headSnippet.includes(primaryToken) && (!levelMatch || headSnippet.includes(levelMatch)));

        if (hasExactName) {
          saveDiscoveredHomepage(cleanName, page.finalUrl);
          return page.finalUrl;
        }
      }

      return null;
    },
    (val) => Boolean(val)
  );
}

async function resolveSchoolHomepageUrl(
  schoolName: string,
  atptCode = '',
  schoolCode = '',
  customHomepageRaw = ''
): Promise<string | null> {
  const cleanKeyName = schoolName.replace(/\s+/g, '').trim();
  const validatedCustom = customHomepageRaw
    ? validateSchoolHomepageUrl(customHomepageRaw)?.href || null
    : null;
  if (validatedCustom) return validatedCustom;

  const indexed = schoolWebsitesMap.get(cleanKeyName);
  if (indexed) return indexed;

  const discovered = discoveredHomepagesCache.get(cleanKeyName);
  if (discovered) return discovered;

  // Try official NEIS HMPG_ADRES when reachable (even when atptCode & schoolCode are already known)
  if (isNeisHealthy()) {
    const apiKey = getEffectiveNeisKey();
    const hasCodes = /^[A-Z][0-9]{2}$/.test(atptCode) && /^[0-9]{6,10}$/.test(schoolCode);
    if (hasCodes) {
      const hmpgKey = `neis-hmpg:v1:${atptCode}:${schoolCode}`;
      const neisHomepage = await neisCache.getOrLoad<string | null>(
        hmpgKey,
        30 * 24 * 60 * 60 * 1000,
        async () => {
          try {
            const params = new URLSearchParams({
              Type: 'json',
              pIndex: '1',
              pSize: '5',
              ATPT_OFCDC_SC_CODE: atptCode,
              SD_SCHUL_CODE: schoolCode,
            });
            if (apiKey) params.set('KEY', apiKey);
            const json = await fetchJsonWithTimeout(`${NEIS_BASE}/schoolInfo?${params.toString()}`);
            const row = json?.schoolInfo?.[1]?.row?.[0];
            const rawHmpg = typeof row?.HMPG_ADRES === 'string' ? row.HMPG_ADRES.trim() : '';
            const validated = rawHmpg ? validateSchoolHomepageUrl(rawHmpg)?.href || null : null;
            return validated;
          } catch {
            return null;
          }
        },
        (val) => Boolean(val)
      );
      if (neisHomepage) {
        saveDiscoveredHomepage(cleanKeyName, neisHomepage);
        return neisHomepage;
      }
    } else {
      const resolved = await resolveOfficialNeisSchool(
        atptCode,
        schoolCode,
        schoolName,
        apiKey
      );
      if (resolved?.homepageUrl) {
        saveDiscoveredHomepage(cleanKeyName, resolved.homepageUrl);
        return resolved.homepageUrl;
      }
    }
  }

  // Fallback: auto-discover & title-verify official school homepage URL nationwide
  const regionHint =
    Object.entries(REGION_TO_ATPT).find(([, info]) => info.atptCode === atptCode)?.[0] || '';
  return discoverSchoolHomepageUrl(schoolName, regionHint);
}

async function fetchLiveSchoolNotices(
  homepageUrl: string,
  schoolName: string,
  fromDate: string,
  toDate: string
): Promise<{ allFetched: LiveNoticeItem[]; filtered: LiveNoticeItem[]; resolvedHomepage: string }> {
  const resolvedPage = await fetchResolvedSchoolHomepage(homepageUrl, 5500);
  if (!resolvedPage) {
    return { allFetched: [], filtered: [], resolvedHomepage: homepageUrl };
  }

  const html = resolvedPage.html;
  const baseUrl = resolvedPage.finalUrl;

  const allItems: LiveNoticeItem[] = [];

  // Extract all menu links for 공지사항 and 가정통신문
  const allLinks = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]{1,160}?)<\/a>/gi)]
    .map((m) => ({
      href: m[1].trim(),
      text: decodeHtmlEntities(m[2]),
    }))
    .filter((l) => l.href && !l.href.startsWith('javascript') && !l.href.startsWith('#'));

  const pickBestBoardLink = (kind: '공지사항' | '가정통신문'): string | null => {
    const candidates = allLinks.filter((l) => {
      if (kind === '공지사항') {
        return (
          (l.text === '공지사항' || l.text.includes('공지사항') || l.text === '학교공지') &&
          !/(신입생|채용|입찰|행정|도서관|급식)/.test(l.text)
        );
      }
      return (
        (l.text === '가정통신문' || l.text.includes('가정통신문')) &&
        !/(교육청|보건|급식|외부)/.test(l.text)
      );
    });
    const exact = candidates.find((c) => c.text === kind) || candidates[0];
    if (!exact) {
      // Relax filter if strict match missed (e.g. "가정통신문(학교)")
      const relaxed = allLinks.find((l) =>
        kind === '공지사항' ? l.text.includes('공지사항') : l.text.includes('가정통신문')
      );
      return relaxed ? resolveRelativeUrl(baseUrl, relaxed.href) : null;
    }
    return resolveRelativeUrl(baseUrl, exact.href);
  };

  const noticeBoardUrl = pickBestBoardLink('공지사항');
  const letterBoardUrl = pickBestBoardLink('가정통신문');

  // Helper: scrape a single board (supports BOTH DGGB subMenu.do AJAX and standard selectNttList.do / HTML tables)
  const scrapeBoard = async (boardUrl: string, type: '공지사항' | '가정통신문'): Promise<LiveNoticeItem[]> => {
    const page1 = await fetchSchoolHtmlWithTimeout(boardUrl, { timeoutMs: 5500 });
    if (!page1) return [];

    // Strategy A: Seoul / DGGB CMS (subMenu.do -> selectBoardListAjax.do with session cookie)
    if (page1.html.includes('selectBoardListAjax.do')) {
      const bbsIdMatch = page1.html.match(/name=["']bbsId["'][^>]*value=["']([^"']+)["']/i);
      const bbsTyMatch = page1.html.match(/name=["']bbsTyCode["'][^>]*value=["']([^"']+)["']/i);
      const bbsId = bbsIdMatch?.[1];
      const bbsTyCode = bbsTyMatch?.[1] || (type === '가정통신문' ? 'dliv' : 'notice');
      if (bbsId && page1.cookies) {
        const ajaxUrl = resolveRelativeUrl(page1.finalUrl, '/dggb/module/board/selectBoardListAjax.do');
        if (ajaxUrl) {
          const collected: LiveNoticeItem[] = [];
          for (let pageIdx = 1; pageIdx <= 5; pageIdx++) {
            const ajaxRes = await fetchSchoolHtmlWithTimeout(ajaxUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-Requested-With': 'XMLHttpRequest',
                Referer: page1.finalUrl,
                Cookie: page1.cookies,
              },
              body: `bbsId=${encodeURIComponent(bbsId)}&bbsTyCode=${encodeURIComponent(
                bbsTyCode
              )}&customRecordCountPerPage=20&pageIndex=${pageIdx}`,
              timeoutMs: 4500,
            });
            if (!ajaxRes) break;
            const rows = parseTableNoticeRows(ajaxRes.html, type, page1.finalUrl, schoolName);
            if (rows.length === 0) break;
            collected.push(...rows);
            // Stop paging once non-pinned notices are older than fromDate
            const regularDates = rows.filter((r) => !r.isImportant).map((r) => r.date).sort();
            if (regularDates.length > 0 && regularDates[0] < fromDate) break;
          }
          if (collected.length > 0) return collected;
        }
      }
    }

    // Strategy B: Standard HTML table board (selectNttList.do & nationwide school CMS)
    const collected: LiveNoticeItem[] = [];
    const page1Rows = parseTableNoticeRows(page1.html, type, page1.finalUrl, schoolName);
    collected.push(...page1Rows);

    const oldestPage1 = page1Rows.filter((r) => !r.isImportant).map((r) => r.date).sort()[0];
    if (page1Rows.length >= 5 && (!oldestPage1 || oldestPage1 >= fromDate)) {
      // Detect CMS-specific page-2 link (e.g. list.do?s_idx=2, selectNttList.do?currPage=2, ?pageIndex=2)
      let detectedPage2Url: string | null = null;
      let detectedParamName: string | null = null;
      const page2LinkMatch = page1.html.match(
        /<a[^>]+href=["']([^"']+[?&](s_idx|currPage|pageIndex|page|cPage)=2(?:&[^"']*)?)["'][^>]*>\s*2\s*<\/a>/i
      );
      if (page2LinkMatch) {
        detectedPage2Url = resolveRelativeUrl(page1.finalUrl, page2LinkMatch[1]);
        detectedParamName = page2LinkMatch[2];
      }

      const defaultPageParam = page1.finalUrl.includes('selectNttList.do') ? 'currPage' : 'pageIndex';
      for (let pageIdx = 2; pageIdx <= 5; pageIdx++) {
        try {
          const nextU = new URL(detectedPage2Url || page1.finalUrl);
          nextU.searchParams.set(detectedParamName || defaultPageParam, String(pageIdx));
          const nextRes = await fetchSchoolHtmlWithTimeout(nextU.href, { timeoutMs: 4000 });
          if (!nextRes) break;
          const nextRows = parseTableNoticeRows(nextRes.html, type, page1.finalUrl, schoolName);
          if (nextRows.length === 0) break;
          // Guard against CMS ignoring page param and returning identical rows
          const prevIds = new Set(collected.map((x) => x.id));
          const freshRows = nextRows.filter((r) => !prevIds.has(r.id));
          if (freshRows.length === 0) break;
          collected.push(...freshRows);
          const oldest = freshRows.filter((r) => !r.isImportant).map((r) => r.date).sort()[0];
          if (oldest && oldest < fromDate) break;
        } catch {
          break;
        }
      }
    }
    return collected;
  };

  const boardJobs: Array<Promise<LiveNoticeItem[]>> = [];
  if (noticeBoardUrl) boardJobs.push(scrapeBoard(noticeBoardUrl, '공지사항'));
  if (letterBoardUrl && letterBoardUrl !== noticeBoardUrl) {
    boardJobs.push(scrapeBoard(letterBoardUrl, '가정통신문'));
  }

  if (boardJobs.length > 0) {
    const settled = await Promise.all(boardJobs);
    for (const list of settled) {
      allItems.push(...list);
    }
  }

  // Fallback to homepage board widgets (e.g. DGGB index_board_box) if board scraping returned empty
  if (allItems.length === 0) {
    allItems.push(...parseDggbHomepageBoxes(html, baseUrl, schoolName));
  }

  // Deduplicate by (type, date, title)
  const dedupedMap = new Map<string, LiveNoticeItem>();
  for (const item of allItems) {
    const key = `${item.type}:${item.date}:${item.title}`;
    if (!dedupedMap.has(key)) {
      dedupedMap.set(key, item);
    }
  }

  const allFetched = Array.from(dedupedMap.values()).sort((a, b) => b.date.localeCompare(a.date));
  const filtered = allFetched.filter((item) => item.date >= fromDate && item.date <= toDate);

  return { allFetched, filtered, resolvedHomepage: baseUrl };
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    state?: string;
    county?: string;
    city?: string;
    district?: string;
    locality?: string;
    street?: string;
    housenumber?: string;
  };
}

function formatPhotonAddress(props: NonNullable<PhotonFeature['properties']>): string {
  const parts = [
    props.state,
    props.city || props.county,
    props.district,
    props.locality,
    props.street,
    props.housenumber,
  ].filter((p): p is string => Boolean(p && p.trim()));
  const unique: string[] = [];
  for (const p of parts) {
    const trimmed = p.trim();
    if (!unique.includes(trimmed)) unique.push(trimmed);
  }
  return unique.join(' ');
}

async function searchSchoolsViaPhoton(
  term: string,
  level: string
): Promise<VerifiedSchool[]> {
  try {
    const url = `${PHOTON_BASE}/?q=${encodeURIComponent(
      term
    )}&osm_tag=amenity:school&bbox=124.5,33.0,131.0,38.7&limit=25`;
    const json = (await fetchJsonWithTimeout(url, NOMINATIM_HEADERS, 4500, 0)) as {
      features?: PhotonFeature[];
    };
    const features = Array.isArray(json?.features) ? json.features : [];
    const results: VerifiedSchool[] = [];
    for (const f of features) {
      const props = f.properties;
      if (!props?.name) continue;
      const cleanName = props.name.replace(/\s+/g, '').trim();
      const inferred = inferSchoolLevel('', cleanName);
      if (!inferred) continue;
      if (level !== '전체' && inferred !== level) continue;
      const regionText = [props.state, props.city, props.county, props.district]
        .filter(Boolean)
        .join(' ');
      const addr = formatPhotonAddress(props);
      results.push(
        buildOsmSchoolEntry({
          name: cleanName,
          level: inferred,
          regionHint: regionText,
          address: addr,
          osmId: props.osm_id,
        })
      );
    }
    return results;
  } catch {
    return [];
  }
}

async function searchSchoolsViaOverpass(
  regexTerm: string,
  level: string
): Promise<VerifiedSchool[]> {
  const safeTerm = escapeOverpassRegex(regexTerm);
  if (safeTerm.length < 2) return [];
  try {
    const query = `[out:json][timeout:5];(nwr["amenity"="school"]["name"~"${safeTerm}"](33.0,124.5,38.7,131.0););out center tags 25;`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Accept: 'application/json',
        'User-Agent': 'SchoolFit/1.0',
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const json = (await resp.json()) as {
      elements?: Array<{
        id?: number;
        tags?: Record<string, string>;
      }>;
    };
    const elements = Array.isArray(json.elements) ? json.elements : [];
    const results: VerifiedSchool[] = [];
    for (const el of elements) {
      const tags = el.tags || {};
      const cleanName = (tags['name:ko'] || tags.name || '').replace(/\s+/g, '').trim();
      const inferred = inferSchoolLevel('', cleanName);
      if (!inferred) continue;
      if (level !== '전체' && inferred !== level) continue;
      const addrParts = [
        tags['addr:province'],
        tags['addr:city'],
        tags['addr:district'],
        tags['addr:subdistrict'],
        tags['addr:street'],
        tags['addr:housenumber'],
      ].filter(Boolean);
      const addr = tags['addr:full'] || addrParts.join(' ');
      results.push(
        buildOsmSchoolEntry({
          name: cleanName,
          level: inferred,
          regionHint: `${tags['addr:province'] || ''} ${tags['addr:city'] || ''} ${addr}`,
          address: addr,
          osmId: el.id,
        })
      );
    }
    return results;
  } catch {
    return [];
  }
}

async function searchSchoolsViaNominatim(
  term: string,
  level: string
): Promise<VerifiedSchool[]> {
  try {
    const url = `${NOMINATIM_BASE}/search?format=jsonv2&addressdetails=1&countrycodes=kr&accept-language=ko&limit=15&q=${encodeURIComponent(
      term
    )}`;
    const list = (await fetchJsonWithTimeout(url, NOMINATIM_HEADERS, 4500, 0)) as Array<{
      osm_id?: number;
      name?: string;
      type?: string;
      display_name?: string;
      address?: Record<string, string>;
    }>;
    if (!Array.isArray(list)) return [];
    const results: VerifiedSchool[] = [];
    for (const item of list) {
      if (item.type && item.type !== 'school' && item.type !== 'yes') continue;
      const cleanName = (item.name || '').replace(/\s+/g, '').trim();
      const inferred = inferSchoolLevel('', cleanName);
      if (!inferred) continue;
      if (level !== '전체' && inferred !== level) continue;
      const a = item.address || {};
      const regionText = [a.province, a.state, a.city, a.county].filter(Boolean).join(' ');
      const addr = [
        a.province || a.state,
        a.city || a.county,
        a.borough || a.city_district,
        a.suburb || a.quarter || a.town,
        a.road,
      ]
        .filter(Boolean)
        .join(' ');
      results.push(
        buildOsmSchoolEntry({
          name: cleanName,
          level: inferred,
          regionHint: regionText,
          address: addr,
          osmId: item.osm_id,
        })
      );
    }
    return results;
  } catch {
    return [];
  }
}

async function queryNearbySchoolsViaPhoton(
  lat: number,
  lon: number,
  level: string
): Promise<Array<{ name: string; level: SchoolLevel; distanceKm: number; address: string; regionHint: string; osmId?: number }>> {
  const searchTerm = level !== '전체' ? level : '학교';
  const dLat = 0.045;
  const dLon = 0.055;
  try {
    const url = `${PHOTON_BASE}/?q=${encodeURIComponent(
      searchTerm
    )}&osm_tag=amenity:school&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&bbox=${(
      lon - dLon
    ).toFixed(4)},${(lat - dLat).toFixed(4)},${(lon + dLon).toFixed(4)},${(lat + dLat).toFixed(
      4
    )}&limit=30`;
    const json = (await fetchJsonWithTimeout(url, NOMINATIM_HEADERS, 4500, 0)) as {
      features?: PhotonFeature[];
    };
    const features = Array.isArray(json?.features) ? json.features : [];
    const items: Array<{
      name: string;
      level: SchoolLevel;
      distanceKm: number;
      address: string;
      regionHint: string;
      osmId?: number;
    }> = [];
    for (const f of features) {
      const props = f.properties;
      const coords = f.geometry?.coordinates;
      if (!props?.name || !coords || coords.length < 2) continue;
      const [itemLon, itemLat] = coords;
      if (!Number.isFinite(itemLat) || !Number.isFinite(itemLon)) continue;
      const cleanName = props.name.replace(/\s+/g, '').trim();
      const inferred = inferSchoolLevel('', cleanName);
      if (!inferred) continue;
      if (level !== '전체' && inferred !== level) continue;
      items.push({
        name: cleanName,
        level: inferred,
        distanceKm: haversineKm(lat, lon, itemLat, itemLon),
        address: formatPhotonAddress(props),
        regionHint: [props.state, props.city, props.county, props.district]
          .filter(Boolean)
          .join(' '),
        osmId: props.osm_id,
      });
    }
    return items.sort((a, b) => a.distanceKm - b.distanceKm);
  } catch {
    return [];
  }
}

const DEFAULT_NEIS_API_KEY = '0035bf854e5149fbaec37db2d281bb02';

function getEffectiveNeisKey(): string {
  const envKey = process.env.NEIS_API_KEY?.trim().replace(/^["']+|["']+$/g, '').trim();
  if (envKey && /^[a-zA-Z0-9_-]{8,64}$/.test(envKey)) {
    return envKey;
  }
  return DEFAULT_NEIS_API_KEY;
}

interface ResolvedNeisSchool {
  atptCode: string;
  schoolCode: string;
  homepageUrl?: string;
}

async function resolveOfficialNeisSchool(
  atptCode: string,
  schoolCode: string,
  schoolName: string,
  apiKey: string
): Promise<ResolvedNeisSchool | null> {
  if (/^[A-Z][0-9]{2}$/.test(atptCode) && /^[0-9]{6,10}$/.test(schoolCode)) {
    return { atptCode, schoolCode };
  }

  const cleanName = schoolName.replace(/\s+/g, '').trim();
  if (!cleanName) return null;

  const verified = VERIFIED_DEFAULT_SCHOOLS.find(
    (s) =>
      s.schoolName.replace(/\s+/g, '') === cleanName &&
      (!atptCode || s.atptCode === atptCode)
  );
  if (verified && /^[0-9]{6,10}$/.test(verified.schoolCode)) {
    return { atptCode: verified.atptCode, schoolCode: verified.schoolCode };
  }

  const resolveKey = `neis-resolve:v1:${atptCode || 'all'}:${cleanName}`;
  const cached = await neisCache.getOrLoad<ResolvedNeisSchool | null>(
    resolveKey,
    30 * 24 * 60 * 60 * 1000,
    async () => {
      if (!isNeisHealthy()) return null;
      try {
        const params = new URLSearchParams({
          Type: 'json',
          pIndex: '1',
          pSize: '5',
          SCHUL_NM: schoolName.trim(),
        });
        if (apiKey) params.set('KEY', apiKey);
        if (/^[A-Z][0-9]{2}$/.test(atptCode)) {
          params.set('ATPT_OFCDC_SC_CODE', atptCode);
        }
        const json = await fetchJsonWithTimeout(
          `${NEIS_BASE}/schoolInfo?${params.toString()}`,
          undefined,
          3000,
          0
        );
        const rows = json?.schoolInfo?.[1]?.row;
        if (!Array.isArray(rows) || rows.length === 0) return null;

        const exact =
          rows.find(
            (r: Record<string, string>) =>
              String(r.SCHUL_NM || '').replace(/\s+/g, '') === cleanName
          ) || rows[0];
        const foundAtpt = String(exact?.ATPT_OFCDC_SC_CODE || '').trim();
        const foundCode = String(exact?.SD_SCHUL_CODE || '').trim();
        if (!/^[A-Z][0-9]{2}$/.test(foundAtpt) || !/^[0-9]{6,10}$/.test(foundCode)) {
          return null;
        }

        let foundHomepage: string | undefined;
        if (exact?.HMPG_ADRES) {
          const parsedUrl = validateSchoolHomepageUrl(String(exact.HMPG_ADRES));
          if (parsedUrl) {
            foundHomepage = parsedUrl.href;
            schoolWebsitesMap.set(cleanName, foundHomepage);
          }
        }

        return {
          atptCode: foundAtpt,
          schoolCode: foundCode,
          homepageUrl: foundHomepage,
        };
      } catch {
        markNeisFailed();
        return null;
      }
    },
    (val) => val !== null
  );

  return cached;
}

interface ScrapedMealInfo {
  date: string;
  mealCode: '1' | '2' | '3';
  mealType: '조식' | '중식' | '석식';
  dishes: Array<{ name: string; allergyCodes: number[] }>;
  calories: string;
  nutrition?: string;
  origin?: string;
}

function parseMealDishLines(rawBlock: string): Array<{ name: string; allergyCodes: number[] }> {
  const normalized = rawBlock
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:p|div|li|tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    // Split inline allergy-delimited menus like "잔치국수(1.5.6) 닭강정(5.6.15)"
    .replace(/(\([0-9.\s]+\))\s+(?=[가-힣*@#])/g, '$1\n');

  let rawLines = normalized
    .split(/[\nㆍ·•]+/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0 && !/^(상세보기|급식|중식|조식|석식)$/.test(l));

  // Seoul DGGB detail popups often put all dishes on a single space-separated line with no allergy parens
  if (rawLines.length === 1 && !/\([0-9.\s]+\)/.test(rawLines[0])) {
    const tokens = rawLines[0].split(/\s+/).filter(Boolean);
    if (tokens.length >= 3 && tokens.every((t) => t.length >= 2 && /[가-힣]/.test(t))) {
      rawLines = tokens;
    }
  }

  return rawLines
    .map((line) => parseNeisDishLine(line))
    .filter((d) => d.name.length > 0);
}

function mealCodeFromLabel(label: string): { code: '1' | '2' | '3'; type: '조식' | '중식' | '석식' } {
  if (/조식|아침/.test(label)) return { code: '1', type: '조식' };
  if (/석식|저녁/.test(label)) return { code: '3', type: '석식' };
  return { code: '2', type: '중식' };
}

function parseFoodMenuViewAllDates(html: string): ScrapedMealInfo[] {
  const tables = html.match(/<table[^>]*>[\s\S]*?<\/table>/gi) || [];
  const mealTable = tables.find(
    (t) => /주간식단|20\d{2}-\d{2}-\d{2}/.test(t) && /중식|조식|석식|Kcal|kcal/.test(t)
  );
  if (!mealTable) return [];

  const headerRowMatch = mealTable.match(/<thead[^>]*>[\s\S]*?<\/thead>/i);
  const headerCells = headerRowMatch
    ? [...headerRowMatch[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) =>
        decodeHtmlEntities(m[1])
      )
    : [];

  const dateCols: Array<{ idx: number; iso: string }> = [];
  for (let i = 0; i < headerCells.length; i++) {
    const dm = headerCells[i].match(/(20\d{2}-\d{2}-\d{2})/);
    if (dm) dateCols.push({ idx: i, iso: dm[1] });
  }
  if (dateCols.length === 0) return [];

  const tbodyMatch = mealTable.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  if (!tbodyMatch) return [];

  const rows = [...tbodyMatch[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const results: ScrapedMealInfo[] = [];

  for (const row of rows) {
    const cells = [...row[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) => m[1]);
    if (cells.length === 0) continue;
    const labelText = decodeHtmlEntities(cells[0]);
    const { code, type } = mealCodeFromLabel(labelText);

    for (const col of dateCols) {
      if (cells.length <= col.idx) continue;
      const cellHtml = cells[col.idx];
      const textOnly = decodeHtmlEntities(cellHtml);
      if (!textOnly || textOnly.length < 3) continue;

      const kcalMatch = cellHtml.match(/([0-9]+(?:\.[0-9]+)?\s*[Kk]cal)/);
      const calories = kcalMatch ? kcalMatch[1].replace(/\s+/g, ' ').trim() : '';

      const paragraphs = [...cellHtml.matchAll(/<p([^>]*)>([\s\S]*?)<\/p>/gi)]
        .filter((p) => !/btn_style|fm_tit_p/i.test(p[1]))
        .map((p) => p[2].trim())
        .filter((p) => p.length > 0);
      const menuHtml = paragraphs.join('\n') || cellHtml.replace(/<a[\s\S]*?<\/a>/gi, '');
      const dishes = parseMealDishLines(menuHtml).filter(
        (d) => !/^[0-9]+(?:\.[0-9]+)?\s*[Kk]cal$/i.test(d.name)
      );
      if (dishes.length === 0) continue;

      results.push({
        date: col.iso,
        mealCode: code,
        mealType: type,
        dishes,
        calories,
      });
    }
  }

  return results.sort((a, b) =>
    a.date === b.date ? Number(a.mealCode) - Number(b.mealCode) : a.date.localeCompare(b.date)
  );
}

function parseFoodMenuViewHtml(html: string, targetIsoDate: string): ScrapedMealInfo[] {
  return parseFoodMenuViewAllDates(html).filter((m) => m.date === targetIsoDate);
}

async function fetchDggbMealsForMonth(
  calendarPageUrl: string,
  year: number,
  month: number
): Promise<ScrapedMealInfo[]> {
  const mm = String(month).padStart(2, '0');
  const maxDay = new Date(year, month, 0).getDate();
  const sep = calendarPageUrl.includes('?') ? '&' : '?';
  const monthUrl = `${calendarPageUrl}${sep}srhMlsvYear=${encodeURIComponent(String(year))}&srhMlsvMonth=${encodeURIComponent(mm)}`;

  const calHtml = await neisCache.getOrLoad<string>(
    `dggb-meal-cal:v1:${calendarPageUrl}:${year}-${mm}`,
    CACHE_TTL_MEALS_MS,
    async () => {
      const res = await fetchSchoolHtmlWithTimeout(monthUrl, { timeoutMs: 8500 });
      return res?.html || '';
    },
    (val) => val.length > 500
  );
  if (!calHtml) return [];

  const cells = [...calHtml.matchAll(/<td([^>]*)>((?:(?!<\/td>)[\s\S])*?)<\/td>/gi)];
  const entries: Array<{ iso: string; id: string; label: string }> = [];
  const seenIds = new Set<string>();

  for (const cell of cells) {
    const attrs = cell[1] || '';
    const inner = cell[2] || '';
    if (/other|off|prev|next|empty/i.test(attrs)) continue;
    if (!inner.includes('fnDetail(')) continue;

    const dayLead = decodeHtmlEntities(inner.split(/<ul|<a/i)[0] || '');
    const dayMatch = dayLead.match(/\b([1-9]|[12]\d|3[01])\b/);
    if (!dayMatch) continue;
    const dayNum = Number(dayMatch[1]);
    if (dayNum < 1 || dayNum > maxDay) continue;
    const iso = `${year}-${mm}-${String(dayNum).padStart(2, '0')}`;

    const details = [
      ...inner.matchAll(/fnDetail\(\s*['"]([0-9]+)['"][^)]*\)[^>]*>([\s\S]{0,100}?)<\/a>/gi),
    ];
    for (const d of details) {
      if (seenIds.has(d[1])) continue;
      seenIds.add(d[1]);
      entries.push({ iso, id: d[1], label: decodeHtmlEntities(d[2]) });
    }
  }

  if (entries.length === 0) return [];

  const capped = entries.slice(0, 40);
  const parsed: ScrapedMealInfo[] = [];
  const batchSize = 8;

  for (let i = 0; i < capped.length; i += batchSize) {
    const batch = capped.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (entry): Promise<ScrapedMealInfo | null> => {
        const popupUrl = resolveRelativeUrl(
          calendarPageUrl,
          `/dggb/module/mlsv/selectMlsvDetailPopup.do?mlsvId=${encodeURIComponent(entry.id)}`
        );
        if (!popupUrl) return null;
        const popup = await fetchSchoolHtmlWithTimeout(popupUrl, { timeoutMs: 4500 });
        if (!popup?.html) return null;

        const extractRow = (thLabel: string): string => {
          const re = new RegExp(
            `<th[^>]*>\\s*${thLabel}\\s*<\\/th>\\s*<td[^>]*>([\\s\\S]*?)<\\/td>`,
            'i'
          );
          return popup.html.match(re)?.[1] || '';
        };

        const mealLabel = decodeHtmlEntities(extractRow('급식') || entry.label);
        const menuRaw = extractRow('식단');
        const kcalRaw = decodeHtmlEntities(extractRow('칼로리'));
        const dishes = parseMealDishLines(menuRaw);
        if (dishes.length === 0) return null;

        const { code, type } = mealCodeFromLabel(mealLabel);
        return {
          date: entry.iso,
          mealCode: code,
          mealType: type,
          dishes,
          calories: kcalRaw,
        };
      })
    );
    for (const item of batchResults) {
      if (item) parsed.push(item);
    }
  }

  return parsed.sort((a, b) =>
    a.date === b.date ? Number(a.mealCode) - Number(b.mealCode) : a.date.localeCompare(b.date)
  );
}

async function fetchDggbMealsForDate(
  calendarPageUrl: string,
  targetIsoDate: string
): Promise<ScrapedMealInfo[]> {
  const year = targetIsoDate.slice(0, 4);
  const month = targetIsoDate.slice(5, 7);
  const dayNum = Number(targetIsoDate.slice(8, 10));
  const sep = calendarPageUrl.includes('?') ? '&' : '?';
  const monthUrl = `${calendarPageUrl}${sep}srhMlsvYear=${encodeURIComponent(year)}&srhMlsvMonth=${encodeURIComponent(month)}`;

  const calHtml = await neisCache.getOrLoad<string>(
    `dggb-meal-cal:v1:${calendarPageUrl}:${year}-${month}`,
    CACHE_TTL_MEALS_MS,
    async () => {
      const res = await fetchSchoolHtmlWithTimeout(monthUrl, { timeoutMs: 5500 });
      return res?.html || '';
    },
    (val) => val.length > 500
  );
  if (!calHtml) return [];

  // Find calendar cell for target day containing fnDetail('mlsvId', ...)
  const cells = [...calHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)];
  const matchedIds: Array<{ id: string; label: string }> = [];
  for (const cell of cells) {
    const inner = cell[1];
    if (!inner.includes('fnDetail(')) continue;
    const dayLead = decodeHtmlEntities(inner.split(/<ul|<a/i)[0] || '');
    const dayMatch = dayLead.match(/\b([1-9]|[12]\d|3[01])\b/);
    if (!dayMatch || Number(dayMatch[1]) !== dayNum) continue;

    const details = [
      ...inner.matchAll(/fnDetail\(\s*['"]([0-9]+)['"][^)]*\)[^>]*>([\s\S]{0,100}?)<\/a>/gi),
    ];
    for (const d of details) {
      matchedIds.push({ id: d[1], label: decodeHtmlEntities(d[2]) });
    }
    break;
  }

  if (matchedIds.length === 0) return [];

  const parsed: ScrapedMealInfo[] = [];
  for (const entry of matchedIds.slice(0, 3)) {
    const popupUrl = resolveRelativeUrl(
      calendarPageUrl,
      `/dggb/module/mlsv/selectMlsvDetailPopup.do?mlsvId=${encodeURIComponent(entry.id)}`
    );
    if (!popupUrl) continue;
    const popup = await fetchSchoolHtmlWithTimeout(popupUrl, { timeoutMs: 4500 });
    if (!popup?.html) continue;

    const extractRow = (thLabel: string): string => {
      const re = new RegExp(
        `<th[^>]*>\\s*${thLabel}\\s*<\\/th>\\s*<td[^>]*>([\\s\\S]*?)<\\/td>`,
        'i'
      );
      return popup.html.match(re)?.[1] || '';
    };

    const mealLabel = decodeHtmlEntities(extractRow('급식') || entry.label);
    const menuRaw = extractRow('식단');
    const kcalRaw = decodeHtmlEntities(extractRow('칼로리'));
    const dishes = parseMealDishLines(menuRaw);
    if (dishes.length === 0) continue;

    const { code, type } = mealCodeFromLabel(mealLabel);
    parsed.push({
      date: targetIsoDate,
      mealCode: code,
      mealType: type,
      dishes,
      calories: kcalRaw,
    });
  }

  return parsed.sort((a, b) => Number(a.mealCode) - Number(b.mealCode));
}

async function tryFetchMealsFromCandidateUrl(
  mealPageUrl: string,
  targetIso: string
): Promise<ScrapedMealInfo[] | null> {
  // Type A: Gyeonggi / standard selectFoodMenuView.do weekly calendar
  if (/selectFoodMenuView\.do/i.test(mealPageUrl)) {
    const sep = mealPageUrl.includes('?') ? '&' : '?';
    const weekUrl = `${mealPageUrl}${sep}schDt=${encodeURIComponent(targetIso)}`;
    const weekHtml = await fetchSchoolHtmlWithTimeout(weekUrl, { timeoutMs: 5500 });
    if (!weekHtml?.html) return null;
    return parseFoodMenuViewHtml(weekHtml.html, targetIso);
  }

  // Type B: Seoul DGGB subMenu.do -> selectMlsvDetailPopup.do
  const subPage = await fetchSchoolHtmlWithTimeout(mealPageUrl, { timeoutMs: 5500 });
  if (!subPage?.html) return null;
  if (subPage.html.includes('selectMlsvDetailPopup') || subPage.html.includes('srhMlsvYear')) {
    return fetchDggbMealsForDate(subPage.finalUrl, targetIso);
  }
  if (subPage.html.includes('selectFoodMenuView.do')) {
    const nested = subPage.html.match(/href=["']([^"']*selectFoodMenuView\.do[^"']*)["']/i)?.[1];
    if (nested) {
      const nextUrl = resolveRelativeUrl(subPage.finalUrl, nested);
      if (nextUrl) {
        const sep = nextUrl.includes('?') ? '&' : '?';
        const weekHtml = await fetchSchoolHtmlWithTimeout(
          `${nextUrl}${sep}schDt=${encodeURIComponent(targetIso)}`,
          { timeoutMs: 5500 }
        );
        if (weekHtml?.html) return parseFoodMenuViewHtml(weekHtml.html, targetIso);
      }
    }
  }
  // Check if subPage itself already renders a weekly food menu table
  const directParsed = parseFoodMenuViewHtml(subPage.html, targetIso);
  if (directParsed.length > 0) return directParsed;

  return null;
}

const resolvedMealUrlCache = new Map<string, { url: string; expiresAt: number }>();

async function fetchLiveSchoolMealsFromHomepage(
  homepageUrl: string,
  schoolName: string,
  neisDate: string
): Promise<ScrapedMealInfo[] | null> {
  const targetIso = `${neisDate.slice(0, 4)}-${neisDate.slice(4, 6)}-${neisDate.slice(6, 8)}`;
  const cleanName = schoolName.replace(/\s+/g, '');
  const mealUrlKey = `${cleanName}:${homepageUrl}`;

  const cachedEntry = resolvedMealUrlCache.get(mealUrlKey);
  if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
    const res = await tryFetchMealsFromCandidateUrl(cachedEntry.url, targetIso);
    if (res !== null) return res;
  }

  const candidateUrls = await neisCache.getOrLoad<string[]>(
    `school-meal-candidates:v2:${mealUrlKey}`,
    24 * 60 * 60 * 1000,
    async () => {
      const home = await fetchResolvedSchoolHomepage(homepageUrl, 5000);
      if (!home) return [];
      const html = home.html;
      const baseUrl = home.finalUrl;

      const links = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]{1,160}?)<\/a>/gi)]
        .map((m) => ({
          href: m[1].trim(),
          text: decodeHtmlEntities(m[2]),
        }))
        .filter((l) => l.href && !l.href.startsWith('javascript') && !l.href.startsWith('#'));

      const excluded = /급식비|보건|위원회|소식|자료실|알림판|신청서|게시판|만족도|공지|모니터링/;
      const scored: Array<{ url: string; score: number }> = [];
      const seen = new Set<string>();

      for (const l of links) {
        if (excluded.test(l.text)) continue;
        let score = 0;
        if (/selectFoodMenuView\.do/i.test(l.href)) score = 100;
        else if (/급식\s*전체보기|오늘의\s*(?:급식|식단)|급식\s*메뉴|식단표|월간\s*식단/.test(l.text)) score = 90;
        else if (/식단안내|오늘의\s*밥상|학교급식/.test(l.text)) score = 75;
        else if (/급식안내/.test(l.text)) score = 60;
        else if (/식단|급식/.test(l.text)) score = 45;
        if (score === 0) continue;

        const abs = resolveRelativeUrl(baseUrl, l.href);
        if (!abs || seen.has(abs)) continue;
        seen.add(abs);
        scored.push({ url: abs, score });
      }

      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, 4).map((s) => s.url);
    },
    (val) => val.length > 0
  );

  for (const url of candidateUrls) {
    const res = await tryFetchMealsFromCandidateUrl(url, targetIso);
    if (res !== null) {
      if (resolvedMealUrlCache.size >= 500) {
        const oldest = resolvedMealUrlCache.keys().next().value;
        if (oldest !== undefined) resolvedMealUrlCache.delete(oldest);
      }
      resolvedMealUrlCache.set(mealUrlKey, { url, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
      return res;
    }
  }

  return null;
}

async function tryFetchMonthMealsFromCandidateUrl(
  mealPageUrl: string,
  year: number,
  month: number
): Promise<ScrapedMealInfo[] | null> {
  const mm = String(month).padStart(2, '0');
  const monthPrefix = `${year}-${mm}-`;
  const lastDay = new Date(year, month, 0).getDate();

  const getWeekStartDates = (): string[] => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (let d = 1; d <= lastDay; d += 7) {
      const iso = `${year}-${mm}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
      if (!seen.has(iso)) {
        seen.add(iso);
        list.push(iso);
      }
    }
    const lastIso = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
    if (!seen.has(lastIso)) list.push(lastIso);
    return list;
  };

  const fetchWeeklyTablesForMonth = async (baseUrl: string): Promise<ScrapedMealInfo[] | null> => {
    const sep = baseUrl.includes('?') ? '&' : '?';
    const dates = getWeekStartDates();
    const pages = await Promise.all(
      dates.map((dt) =>
        fetchSchoolHtmlWithTimeout(`${baseUrl}${sep}schDt=${encodeURIComponent(dt)}`, {
          timeoutMs: 5500,
        })
      )
    );
    const validPages = pages.filter((p): p is NonNullable<typeof p> => Boolean(p?.html));
    if (validPages.length === 0) return null;

    const map = new Map<string, ScrapedMealInfo>();
    for (const p of validPages) {
      for (const m of parseFoodMenuViewAllDates(p.html)) {
        if (m.date.startsWith(monthPrefix)) {
          map.set(`${m.date}:${m.mealCode}`, m);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.date === b.date ? Number(a.mealCode) - Number(b.mealCode) : a.date.localeCompare(b.date)
    );
  };

  // Type A: Gyeonggi / standard selectFoodMenuView.do weekly calendar
  if (/selectFoodMenuView\.do/i.test(mealPageUrl)) {
    return fetchWeeklyTablesForMonth(mealPageUrl);
  }

  // Type B: Seoul DGGB subMenu.do -> single monthly calendar + popup batch
  const subPage = await fetchSchoolHtmlWithTimeout(mealPageUrl, { timeoutMs: 8500 });
  if (!subPage?.html) return null;
  if (subPage.html.includes('selectMlsvDetailPopup') || subPage.html.includes('srhMlsvYear')) {
    return fetchDggbMealsForMonth(subPage.finalUrl, year, month);
  }
  if (subPage.html.includes('selectFoodMenuView.do')) {
    const nested = subPage.html.match(/href=["']([^"']*selectFoodMenuView\.do[^"']*)["']/i)?.[1];
    if (nested) {
      const nextUrl = resolveRelativeUrl(subPage.finalUrl, nested);
      if (nextUrl) return fetchWeeklyTablesForMonth(nextUrl);
    }
  }
  const directAll = parseFoodMenuViewAllDates(subPage.html).filter((m) =>
    m.date.startsWith(monthPrefix)
  );
  if (directAll.length > 0) return directAll;

  return null;
}

async function fetchLiveSchoolMonthMealsFromHomepage(
  homepageUrl: string,
  schoolName: string,
  year: number,
  month: number
): Promise<ScrapedMealInfo[] | null> {
  const cleanName = schoolName.replace(/\s+/g, '');
  const mealUrlKey = `${cleanName}:${homepageUrl}`;

  const cachedEntry = resolvedMealUrlCache.get(mealUrlKey);
  if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
    const res = await tryFetchMonthMealsFromCandidateUrl(cachedEntry.url, year, month);
    if (res !== null) return res;
  }

  const candidateUrls = await neisCache.getOrLoad<string[]>(
    `school-meal-candidates:v2:${mealUrlKey}`,
    24 * 60 * 60 * 1000,
    async () => {
      const home = await fetchResolvedSchoolHomepage(homepageUrl, 5000);
      if (!home) return [];
      const links = [
        ...home.html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]{1,160}?)<\/a>/gi),
      ]
        .map((m) => ({
          href: m[1].trim(),
          text: decodeHtmlEntities(m[2]),
        }))
        .filter((l) => l.href && !l.href.startsWith('javascript') && !l.href.startsWith('#'));

      const excluded = /급식비|보건|위원회|소식|자료실|알림판|신청서|게시판|만족도|공지|모니터링/;
      const scored: Array<{ url: string; score: number }> = [];
      const seen = new Set<string>();

      for (const l of links) {
        if (excluded.test(l.text)) continue;
        let score = 0;
        if (/selectFoodMenuView\.do/i.test(l.href)) score = 100;
        else if (/급식\s*전체보기|오늘의\s*(?:급식|식단)|급식\s*메뉴|식단표|월간\s*식단/.test(l.text)) score = 90;
        else if (/식단안내|오늘의\s*밥상|학교급식/.test(l.text)) score = 75;
        else if (/급식안내/.test(l.text)) score = 60;
        else if (/식단|급식/.test(l.text)) score = 45;
        if (score === 0) continue;

        const abs = resolveRelativeUrl(home.finalUrl, l.href);
        if (!abs || seen.has(abs)) continue;
        seen.add(abs);
        scored.push({ url: abs, score });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, 4).map((s) => s.url);
    },
    (val) => val.length > 0
  );

  for (const url of candidateUrls) {
    const res = await tryFetchMonthMealsFromCandidateUrl(url, year, month);
    if (res !== null) {
      if (resolvedMealUrlCache.size >= 500) {
        const oldest = resolvedMealUrlCache.keys().next().value;
        if (oldest !== undefined) resolvedMealUrlCache.delete(oldest);
      }
      resolvedMealUrlCache.set(mealUrlKey, { url, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
      return res;
    }
  }

  return null;
}

interface ScrapedAcademicEvent {
  id: string;
  date: string;
  title: string;
  category: '시험' | '행사' | '휴업' | '학사';
  grades?: number[];
  matchesGrade: boolean;
  description?: string;
}

function splitScheduleTitlesOutsideParens(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      const cleaned = current.trim();
      if (cleaned) parts.push(cleaned);
      current = '';
    } else {
      current += ch;
    }
  }
  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
}

function parseScheduleGradesFromTitle(title: string): number[] | undefined {
  const found = new Set<number>();
  const parenMatches = title.matchAll(/\(([1-6](?:\s*[,·ㆍ/]\s*[1-6])*)\)/g);
  for (const m of parenMatches) {
    for (const d of m[1].matchAll(/[1-6]/g)) {
      found.add(Number(d[0]));
    }
  }
  const gradeMatches = title.matchAll(/([1-6](?:\s*[,·ㆍ/]\s*[1-6])*)\s*학년/g);
  for (const m of gradeMatches) {
    for (const d of m[1].matchAll(/[1-6]/g)) {
      found.add(Number(d[0]));
    }
  }
  return found.size > 0 ? Array.from(found).sort((a, b) => a - b) : undefined;
}

async function fetchLiveSchoolScheduleFromHomepage(
  homepageUrl: string,
  schoolName: string,
  year: number,
  month: number,
  userGrade: number | null,
  classifyCategory: (title: string, sbtr: string) => '시험' | '행사' | '휴업' | '학사'
): Promise<ScrapedAcademicEvent[] | null> {
  const cleanName = schoolName.replace(/\s+/g, '');
  const scheduleCandidates = await neisCache.getOrLoad<string[]>(
    `school-sched-candidates:v1:${cleanName}:${homepageUrl}`,
    24 * 60 * 60 * 1000,
    async () => {
      const home = await fetchResolvedSchoolHomepage(homepageUrl, 5000);
      if (!home) return [];
      const links = [
        ...home.html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]{1,160}?)<\/a>/gi),
      ]
        .map((m) => ({
          href: m[1].trim(),
          text: decodeHtmlEntities(m[2]),
        }))
        .filter((l) => l.href && !l.href.startsWith('javascript') && !l.href.startsWith('#'));

      const excluded = /시험범위|게시판|자료실|계획서|공지|알림판|방과후|상담/;
      const scored: Array<{ url: string; score: number }> = [];
      const seen = new Set<string>();

      for (const l of links) {
        if (excluded.test(l.text)) continue;
        let score = 0;
        if (/연간\s*학사\s*일정|월간\s*학사\s*일정|학사\s*일정\s*전체보기/.test(l.text)) score = 100;
        else if (/학사\s*일정|학사력/.test(l.text)) score = 90;
        else if (/학교\s*일정|월중\s*행사/.test(l.text)) score = 70;
        else if (/schdul/i.test(l.href)) score = 60;
        if (score === 0) continue;

        const abs = resolveRelativeUrl(home.finalUrl, l.href);
        if (!abs || seen.has(abs)) continue;
        seen.add(abs);
        scored.push({ url: abs, score });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, 3).map((s) => s.url);
    },
    (val) => val.length > 0
  );

  if (scheduleCandidates.length === 0) return null;

  const mm = String(month).padStart(2, '0');
  const maxDay = new Date(year, month, 0).getDate();

  for (const baseUrl of scheduleCandidates) {
    const sep = baseUrl.includes('?') ? '&' : '?';
    const monthUrl = `${baseUrl}${sep}srhSchdulYear=${encodeURIComponent(String(year))}&srhSchdulMonth=${encodeURIComponent(mm)}`;

    const calHtml = await neisCache.getOrLoad<string>(
      `school-sched-html:v1:${cleanName}:${baseUrl}:${year}-${mm}`,
      CACHE_TTL_SCHEDULE_MS,
      async () => {
        const res = await fetchSchoolHtmlWithTimeout(monthUrl, { timeoutMs: 5500 });
        return res?.html || '';
      },
      (val) => val.length > 500
    );
    if (!calHtml || !/srhSchdulYear|학사일정|fnDetail\(/.test(calHtml)) continue;

    // Non-crossing <td> regex prevents merging adjacent calendar cells
    const cellMatches = [
      ...calHtml.matchAll(/<td([^>]*)>((?:(?!<\/td>)[\s\S])*?)<\/td>/gi),
    ];
    const events: ScrapedAcademicEvent[] = [];
    const seen = new Set<string>();

    for (const cm of cellMatches) {
      const attrs = cm[1] || '';
      const inner = cm[2] || '';
      if (/other|off|prev|next|empty/i.test(attrs)) continue;
      if (!inner.includes('fnDetail(') && !/class=["'][^"']*sch/i.test(inner)) continue;

      const dayLead = decodeHtmlEntities(inner.split(/<ul|<div[^>]*class=["'][^"']*(?:list|evt|sch)|<a/i)[0] || '');
      const dayMatch = dayLead.match(/\b([1-9]|[12]\d|3[01])\b/);
      if (!dayMatch) continue;
      const dayNum = Number(dayMatch[1]);
      if (dayNum < 1 || dayNum > maxDay) continue;

      const dateStr = `${year}-${mm}-${String(dayNum).padStart(2, '0')}`;
      const detailLinks = [
        ...inner.matchAll(/fnDetail\(\s*['"][^'"]*['"][^)]*\)[^>]*>([\s\S]{1,220}?)<\/a>/gi),
      ];

      for (const dl of detailLinks) {
        const rawText = decodeHtmlEntities(dl[1]).replace(/\s+/g, ' ').trim();
        if (!rawText) continue;
        const titles = splitScheduleTitlesOutsideParens(rawText);
        for (const title of titles) {
          if (!title || title === '토요휴업일' || title.length > 80) continue;
          const dedupKey = `${dateStr}:${title}`;
          if (seen.has(dedupKey)) continue;
          seen.add(dedupKey);
          const grades = parseScheduleGradesFromTitle(title);
          const matchesGrade = !userGrade || !grades || grades.includes(userGrade);
          events.push({
            id: `web-evt-${dateStr}-${events.length}`,
            date: dateStr,
            title,
            category: classifyCategory(title, ''),
            grades,
            matchesGrade,
          });
        }
      }
    }

    if (events.length > 0 || /srhSchdulYear/.test(calHtml)) {
      events.sort((a, b) => a.date.localeCompare(b.date));
      return events;
    }
  }

  return null;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseNeisDishLine(rawLine: string): { name: string; allergyCodes: number[] } {
  const cleaned = rawLine.trim();
  const allergyCodes: number[] = [];
  const match = cleaned.match(/\(([0-9.\s]+)\)\s*$/);
  let name = cleaned;

  if (match) {
    name = cleaned.replace(match[0], '').trim();
    match[1]
      .split('.')
      .map((n) => parseInt(n.trim(), 10))
      .filter((n) => !Number.isNaN(n) && n >= 1 && n <= 19)
      .forEach((code) => {
        if (!allergyCodes.includes(code)) allergyCodes.push(code);
      });
  }

  name = name.replace(/^[*@#\s]+/, '').replace(/[*@#]+$/g, '').trim();
  return { name, allergyCodes };
}

function mapNeisSchoolRow(r: Record<string, string>): VerifiedSchool | null {
  const level = inferSchoolLevel(r.SCHUL_KND_SC_NM || '', r.SCHUL_NM || '');
  if (!level) return null;
  return {
    atptCode: r.ATPT_OFCDC_SC_CODE,
    atptName: r.ATPT_OFCDC_SC_NM,
    schoolCode: r.SD_SCHUL_CODE,
    schoolName: r.SCHUL_NM,
    level,
    address: r.ORG_RDNMA || r.ORG_RDNDA || r.ATPT_OFCDC_SC_NM,
    region: extractRegion(r.ATPT_OFCDC_SC_NM || ''),
  };
}

async function queryNeisSchoolByName(
  schoolName: string,
  apiKey: string,
  pageSize = 5,
  timeoutMs = 4500,
  retries = 0
): Promise<VerifiedSchool[]> {
  const params = new URLSearchParams({
    Type: 'json',
    pIndex: '1',
    pSize: String(pageSize),
    SCHUL_NM: schoolName,
  });
  if (apiKey) params.set('KEY', apiKey);

  const json = await fetchJsonWithTimeout(
    `${NEIS_BASE}/schoolInfo?${params.toString()}`,
    undefined,
    timeoutMs,
    retries
  );
  const rows = json?.schoolInfo?.[1]?.row;
  if (!Array.isArray(rows)) return [];
  return rows.map(mapNeisSchoolRow).filter((x): x is VerifiedSchool => x !== null);
}

function isInSouthKorea(lat: number, lon: number): boolean {
  return lat >= 33.0 && lat <= 38.7 && lon >= 124.5 && lon <= 132.0;
}

// ============================================================================
// Custom Account Auth (ID + Name + 4-digit Numeric PIN) & Sync Store
// ============================================================================

interface CustomSyncState {
  settings: Record<string, unknown> | null;
  todos: unknown[];
  customDDays: unknown[];
  updatedAt: string;
}

interface StoredCustomAccount {
  uid: string;
  username: string;
  normalizedUsername: string;
  displayName: string;
  pinSalt: string;
  pinHash: string;
  createdAt: string;
  syncState: CustomSyncState;
}

interface CustomAccountsFile {
  accounts: Record<string, StoredCustomAccount>;
}

const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const LOGIN_MAX_ATTEMPTS = 8;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_LOGIN_ATTEMPT_ENTRIES = 10000;

function pruneLoginAttempts(now = Date.now()) {
  if (loginAttempts.size < 1000) return;
  for (const [k, v] of loginAttempts.entries()) {
    if (now > v.resetAt) loginAttempts.delete(k);
  }
  while (loginAttempts.size > MAX_LOGIN_ATTEMPT_ENTRIES) {
    const oldest = loginAttempts.keys().next().value;
    if (oldest === undefined) break;
    loginAttempts.delete(oldest);
  }
}

function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : typeof xff === 'string' ? xff.split(',')[0] : '';
  const candidate = (raw || req.socket.remoteAddress || '').trim().replace(/^::ffff:/, '');
  if (/^[0-9a-fA-F:.]{3,45}$/.test(candidate)) {
    return candidate;
  }
  return 'unknown';
}

function isPrivateIp(ip: string): boolean {
  return (
    !ip ||
    ip === 'unknown' ||
    ip === '::1' ||
    ip.startsWith('127.') ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(ip)
  );
}

function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    if (entry) loginAttempts.delete(key);
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedLogin(key: string): void {
  const now = Date.now();
  pruneLoginAttempts(now);
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginAttempts(key: string): void {
  loginAttempts.delete(key);
}

function scryptAsync(pin: string, saltHex: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(pin, saltHex, 64, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

async function hashPin(pin: string, saltHex?: string): Promise<{ salt: string; hash: string }> {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(pin, salt);
  return { salt, hash: derived.toString('hex') };
}

async function verifyPin(pin: string, saltHex: string, storedHashHex: string): Promise<boolean> {
  try {
    const derived = await scryptAsync(pin, saltHex);
    const stored = Buffer.from(storedHashHex, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

function signSessionToken(uid: string, normalizedUsername: string): string {
  const payloadObj = {
    uid,
    u: normalizedUsername,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifySessionToken(token: string): { uid: string; u: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (expectedSig.length !== providedSig.length) return null;
  if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      uid?: string;
      u?: string;
      exp?: number;
    };
    if (!parsed.uid || !parsed.u || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return { uid: parsed.uid, u: parsed.u };
  } catch {
    return null;
  }
}

// In-memory account store + debounced async atomic disk persistence
const accountsStore: CustomAccountsFile = { accounts: {} };
let diskFlushTimer: NodeJS.Timeout | null = null;
let diskFlushInFlight: Promise<void> | null = null;
let diskDirty = false;

function loadAccountsFromDiskSync(): void {
  try {
    if (!fs.existsSync(ACCOUNTS_DATA_FILE)) return;
    const raw = fs.readFileSync(ACCOUNTS_DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as CustomAccountsFile;
    if (parsed && typeof parsed.accounts === 'object' && parsed.accounts !== null) {
      for (const [k, acc] of Object.entries(parsed.accounts)) {
        if (isValidStoredAccount(acc)) {
          accountsStore.accounts[k] = acc;
        }
      }
    }
  } catch {
    // Fallback to empty store
  }
}

function isValidStoredAccount(val: unknown): val is StoredCustomAccount {
  if (!val || typeof val !== 'object') return false;
  const a = val as Partial<StoredCustomAccount>;
  return (
    typeof a.uid === 'string' &&
    a.uid.length > 0 &&
    typeof a.username === 'string' &&
    typeof a.normalizedUsername === 'string' &&
    typeof a.displayName === 'string' &&
    typeof a.pinSalt === 'string' &&
    a.pinSalt.length >= 16 &&
    typeof a.pinHash === 'string' &&
    a.pinHash.length >= 64 &&
    typeof a.createdAt === 'string' &&
    Boolean(a.syncState && typeof a.syncState === 'object')
  );
}

async function flushAccountsToDiskNow(): Promise<void> {
  if (diskFlushTimer) {
    clearTimeout(diskFlushTimer);
    diskFlushTimer = null;
  }
  if (!diskDirty && !diskFlushInFlight) return;

  const runFlush = async () => {
    while (diskDirty) {
      diskDirty = false;
      const snapshot = JSON.stringify(accountsStore);
      await fs.promises.mkdir(ACCOUNTS_DATA_DIR, { recursive: true });
      const tmpFile = `${ACCOUNTS_DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmpFile, snapshot, { encoding: 'utf8', mode: 0o600 });
      await fs.promises.rename(tmpFile, ACCOUNTS_DATA_FILE);
    }
  };

  if (diskFlushInFlight) {
    await diskFlushInFlight;
    if (diskDirty) {
      await flushAccountsToDiskNow();
    }
    return;
  }

  diskFlushInFlight = runFlush().catch(() => {
    // Keep server healthy even if local disk is read-only
  }).finally(() => {
    diskFlushInFlight = null;
  });
  await diskFlushInFlight;
}

function scheduleDiskFlush(): void {
  diskDirty = true;
  if (diskFlushTimer) return;
  diskFlushTimer = setTimeout(() => {
    diskFlushTimer = null;
    void flushAccountsToDiskNow();
  }, 350);
}

function getValidatedGoogleScriptUrl(): string | null {
  const url = process.env.GOOGLE_SCRIPT_URL?.trim() || '';
  if (url && GOOGLE_SCRIPT_ALLOWLIST.test(url)) {
    return url;
  }
  return null;
}

function getGoogleScriptSecret(): string {
  return process.env.GOOGLE_SCRIPT_SECRET?.trim() || '';
}

// ============================================================================
// Batched Google Apps Script Sync Queue (respects 30-concurrent-exec quota!)
// Coalesces 500 concurrent users into ~1 batched POST every 2 seconds.
// ============================================================================

const pendingScriptQueue = new Map<string, { account: StoredCustomAccount; retries: number }>();
let scriptFlushTimer: NodeJS.Timeout | null = null;
let scriptFlushInFlight: Promise<void> | null = null;
const SCRIPT_BATCH_SIZE = 50;
const SCRIPT_FLUSH_INTERVAL_MS = 2000;
const SCRIPT_MAX_RETRIES = 2;

async function postToGoogleAppsScript(
  payload: Record<string, unknown>,
  timeoutMs = 15000
): Promise<Record<string, unknown> | null> {
  const scriptUrl = getValidatedGoogleScriptUrl();
  if (!scriptUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const secret = getGoogleScriptSecret();
    const res = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(secret ? { secret, ...payload } : payload),
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return null;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function flushGoogleScriptQueueNow(): Promise<void> {
  if (scriptFlushTimer) {
    clearTimeout(scriptFlushTimer);
    scriptFlushTimer = null;
  }
  if (!getValidatedGoogleScriptUrl() || pendingScriptQueue.size === 0) return;

  if (scriptFlushInFlight) {
    await scriptFlushInFlight;
    return;
  }

  scriptFlushInFlight = (async () => {
    while (pendingScriptQueue.size > 0) {
      const batchEntries = Array.from(pendingScriptQueue.entries()).slice(0, SCRIPT_BATCH_SIZE);
      for (const [key] of batchEntries) {
        pendingScriptQueue.delete(key);
      }

      const accountsPayload = batchEntries.map(([, item]) => ({
        normalizedUsername: item.account.normalizedUsername,
        uid: item.account.uid,
        username: item.account.username,
        displayName: item.account.displayName,
        pinSalt: item.account.pinSalt,
        pinHash: item.account.pinHash,
        createdAt: item.account.createdAt,
        updatedAt: item.account.syncState.updatedAt || item.account.createdAt,
        syncState: item.account.syncState,
      }));

      const resp = await postToGoogleAppsScript({
        action: 'batchSync',
        accounts: accountsPayload,
      });

      if (!resp || resp.ok !== true) {
        for (const [key, item] of batchEntries) {
          if (item.retries < SCRIPT_MAX_RETRIES && !pendingScriptQueue.has(key)) {
            pendingScriptQueue.set(key, { account: item.account, retries: item.retries + 1 });
          }
        }
        break;
      }
    }
  })().finally(() => {
    scriptFlushInFlight = null;
    if (pendingScriptQueue.size > 0 && !scriptFlushTimer) {
      scriptFlushTimer = setTimeout(() => {
        scriptFlushTimer = null;
        void flushGoogleScriptQueueNow();
      }, SCRIPT_FLUSH_INTERVAL_MS * 2);
    }
  });

  await scriptFlushInFlight;
}

function enqueueGoogleScriptSync(account: StoredCustomAccount): void {
  if (!getValidatedGoogleScriptUrl()) return;
  const cloned: StoredCustomAccount = {
    ...account,
    syncState: {
      settings: account.syncState.settings,
      todos: account.syncState.todos,
      customDDays: account.syncState.customDDays,
      updatedAt: account.syncState.updatedAt,
    },
  };
  pendingScriptQueue.set(account.normalizedUsername, { account: cloned, retries: 0 });

  if (pendingScriptQueue.size >= SCRIPT_BATCH_SIZE) {
    void flushGoogleScriptQueueNow();
    return;
  }

  if (!scriptFlushTimer) {
    scriptFlushTimer = setTimeout(() => {
      scriptFlushTimer = null;
      void flushGoogleScriptQueueNow();
    }, SCRIPT_FLUSH_INTERVAL_MS);
  }
}

async function hydrateAccountsFromGoogleScript(): Promise<void> {
  if (!getValidatedGoogleScriptUrl()) return;
  const resp = await postToGoogleAppsScript({ action: 'loadAll' }, 15000);
  if (!resp || resp.ok !== true || !Array.isArray(resp.accounts)) return;

  let mergedCount = 0;
  for (const raw of resp.accounts) {
    if (!isValidStoredAccount(raw)) continue;
    const local = accountsStore.accounts[raw.normalizedUsername];
    const remoteUpdated = raw.syncState.updatedAt || raw.createdAt;
    const localUpdated = local ? local.syncState.updatedAt || local.createdAt : '';
    if (!local || remoteUpdated > localUpdated) {
      accountsStore.accounts[raw.normalizedUsername] = raw;
      mergedCount += 1;
    }
  }
  if (mergedCount > 0) {
    scheduleDiskFlush();
  }
}

const remoteLookupCache = new TtlSingleflightCache(2000, 0);

async function fetchRemoteAccountByUsername(
  normalizedUsername: string
): Promise<StoredCustomAccount | null> {
  if (!getValidatedGoogleScriptUrl()) return null;
  return remoteLookupCache.getOrLoad(`remote_acc:${normalizedUsername}`, 10_000, async () => {
    const resp = await postToGoogleAppsScript(
      { action: 'getAccount', normalizedUsername },
      8000
    );
    if (resp && resp.ok === true && isValidStoredAccount(resp.account)) {
      accountsStore.accounts[normalizedUsername] = resp.account;
      scheduleDiskFlush();
      return resp.account;
    }
    return null;
  });
}

function toPublicAuthUser(acc: StoredCustomAccount) {
  return {
    uid: acc.uid,
    username: acc.username,
    displayName: acc.displayName,
    email: `@${acc.username}`,
    photoInitial: acc.displayName.charAt(0) || acc.username.charAt(0).toUpperCase(),
    provider: 'custom' as const,
    lastSyncedAt: acc.syncState.updatedAt || acc.createdAt,
  };
}

interface AuthedRequest extends Request {
  customAuth?: { uid: string; normalizedUsername: string; viaCookie: boolean };
}

function isHttpsRequest(req: Request): boolean {
  const fwdProto = req.headers['x-forwarded-proto'];
  if (typeof fwdProto === 'string' && fwdProto.split(',')[0].trim() === 'https') {
    return true;
  }
  return Boolean(req.secure);
}

function parseSessionCookie(req: Request): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  const parts = raw.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const val = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(TOKEN_TTL_MS / 1000);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const attrs = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function verifyCsrfForCookieMutation(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'SchoolFit') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = (
      (typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0].trim()
        : '') ||
      req.headers.host ||
      ''
    ).toLowerCase();
    return Boolean(expectedHost) && originHost === expectedHost;
  } catch {
    return false;
  }
}

function requireCustomAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  let token = '';
  let viaCookie = false;

  if (header.startsWith('Bearer ')) {
    token = header.slice(7).trim();
  } else {
    const cookieToken = parseSessionCookie(req);
    if (cookieToken) {
      token = cookieToken;
      viaCookie = true;
    }
  }

  if (!token) {
    return res.status(401).json({ error: 'UNAUTHORIZED' });
  }

  const verified = verifySessionToken(token);
  if (!verified) {
    if (viaCookie) clearSessionCookie(req, res);
    return res.status(401).json({ error: 'INVALID_OR_EXPIRED_TOKEN' });
  }

  const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
  if (viaCookie && isMutation && !verifyCsrfForCookieMutation(req)) {
    return res.status(403).json({ error: 'CSRF_CHECK_FAILED' });
  }

  req.customAuth = { uid: verified.uid, normalizedUsername: verified.u, viaCookie };
  return next();
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // 1. Live Nationwide School Search (NEIS primary with circuit breaker + Photon/Overpass/Nominatim live fallback)
  app.get('/api/neis/schools', async (req, res) => {
    try {
      const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 50) : '';
      const compactQ = rawQ.replace(/\s+/g, '');
      const level =
        typeof req.query.level === 'string' &&
        ['전체', '초등학교', '중학교', '고등학교'].includes(req.query.level)
          ? req.query.level
          : '전체';
      const region = normalizeValidRegion(req.query.region);
      const apiKey = getEffectiveNeisKey();

      if (!region && compactQ.length < 2) {
        const filtered = VERIFIED_DEFAULT_SCHOOLS.filter(
          (s) => level === '전체' || s.level === level
        );
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
        return res.json({ data: filtered.slice(0, 5), source: 'neis' });
      }

      if (region && compactQ.length === 0) {
        const regionList = searchLocalSchoolIndex('', level, region);
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
        return res.json({ data: regionList, source: 'neis' });
      }

      const fetchNeisPages = async (term: string): Promise<VerifiedSchool[]> => {
        const fetchOnePage = async (pIndex: number, pSize: number) => {
          const params = new URLSearchParams({
            Type: 'json',
            pIndex: String(pIndex),
            pSize: String(pSize),
            SCHUL_NM: term,
          });
          if (apiKey) params.set('KEY', apiKey);
          if (level !== '전체') {
            params.set('SCHUL_KND_SC_NM', level);
          }
          if (region && REGION_TO_ATPT[region]) {
            params.set('ATPT_OFCDC_SC_CODE', REGION_TO_ATPT[region].atptCode);
          }
          const json = await fetchJsonWithTimeout(
            `${NEIS_BASE}/schoolInfo?${params.toString()}`,
            undefined,
            4000,
            0
          );
          const rows = json?.schoolInfo?.[1]?.row;
          return Array.isArray(rows)
            ? rows
                .map(mapNeisSchoolRow)
                .filter((x): x is VerifiedSchool => x !== null)
                .filter((s) => level === '전체' || s.level === level)
                .filter((s) => !region || s.region === region)
            : [];
        };

        if (apiKey) {
          return fetchOnePage(1, 30);
        }

        const pages = await Promise.all([
          fetchOnePage(1, 5),
          fetchOnePage(2, 5).catch(() => [] as VerifiedSchool[]),
          fetchOnePage(3, 5).catch(() => [] as VerifiedSchool[]),
        ]);
        const deduped: VerifiedSchool[] = [];
        const seen = new Set<string>();
        for (const school of pages.flat()) {
          const key = `${school.atptCode}-${school.schoolCode}`;
          if (!seen.has(key)) {
            seen.add(key);
            deduped.push(school);
          }
        }
        return deduped;
      };

      const fullExpanded = expandKoreanSchoolQueryFull(compactQ);
      const shortExpanded = expandKoreanSchoolQuery(compactQ);
      const stem = extractSchoolStem(compactQ);
      const preferredLevel = inferQueryPreferredLevel(compactQ);

      const cacheKey = `schools:v4:${region || 'all'}:${level}:${rawQ.replace(/\s+/g, ' ').toLowerCase()}:${apiKey ? 'k' : 'nk'}`;
      const mapped = await neisCache.getOrLoad(
        cacheKey,
        CACHE_TTL_SCHOOLS_MS,
        async () => {
          // 1) Instant in-memory nationwide school index (~1-2ms for 11,478 Korean schools)
          let results: VerifiedSchool[] = searchLocalSchoolIndex(rawQ, level, region);
          let usedNeis = false;

          // 2) If background probe confirmed official NEIS is reachable, enrich/prefer official NEIS rows with a tight 1.2s cap
          if (isNeisHealthy()) {
            try {
              const neisPromise = (async () => {
                let rows = await fetchNeisPages(compactQ);
                if (rows.length === 0 && shortExpanded !== compactQ) {
                  rows = await fetchNeisPages(shortExpanded);
                }
                if (rows.length === 0 && fullExpanded !== shortExpanded) {
                  rows = await fetchNeisPages(fullExpanded);
                }
                return rows;
              })();
              const neisRows = await Promise.race<VerifiedSchool[] | null>([
                neisPromise,
                new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
              ]);
              if (neisRows && neisRows.length > 0) {
                results = neisRows;
                usedNeis = true;
              }
            } catch {
              markNeisFailed();
            }
          }

          // 3) Live OSM fallback ONLY when the 11,478-school index returned 0 matches (e.g. brand-new school)
          if (results.length === 0) {
            const photonResults = await searchSchoolsViaPhoton(fullExpanded, level);
            const combined: VerifiedSchool[] = [...photonResults];

            const lowerFull = fullExpanded.toLowerCase();
            const lowerCompact = compactQ.toLowerCase();
            const lowerStem = stem.toLowerCase();

            const hasStrongPhotonHit = photonResults.some((s) => {
              const nm = s.schoolName.toLowerCase();
              return nm === lowerFull || nm.endsWith(lowerFull) || nm.includes(lowerFull);
            });

            if (!hasStrongPhotonHit || combined.length < 3) {
              const overpassTerm = fullExpanded.length >= 2 ? fullExpanded : compactQ;
              const overpassHits = await searchSchoolsViaOverpass(overpassTerm, level);
              combined.push(...overpassHits);

              if (combined.length === 0 && stem !== fullExpanded && stem.length >= 2) {
                const stemHits = await searchSchoolsViaOverpass(stem, level);
                combined.push(...stemHits);
              }

              if (combined.length === 0) {
                const nomHits = await searchSchoolsViaNominatim(fullExpanded, level);
                combined.push(...nomHits);
              }
            }

            const filtered = combined.filter((s) => {
              const nm = s.schoolName.toLowerCase();
              const addr = `${s.region} ${s.address}`.toLowerCase();
              if (nm.includes(lowerFull) || nm.includes(lowerCompact)) return true;
              if (lowerStem.length >= 2 && nm.includes(lowerStem)) {
                return !preferredLevel || s.level === preferredLevel;
              }
              if (lowerStem.length >= 2 && addr.includes(lowerStem)) {
                return !preferredLevel || s.level === preferredLevel;
              }
              return false;
            });

            const dedupMap = new Map<string, VerifiedSchool>();
            for (const s of filtered) {
              const key = `${s.schoolName}:${s.region}`;
              const existing = dedupMap.get(key);
              if (!existing || s.address.length > existing.address.length) {
                dedupMap.set(key, s);
              }
            }
            results = Array.from(dedupMap.values());
          }

          if (usedNeis) {
            const lowerFull = fullExpanded.toLowerCase();
            const lowerCompact = compactQ.toLowerCase();
            const scoreSchool = (s: VerifiedSchool): number => {
              const nm = s.schoolName.toLowerCase();
              if (nm === lowerFull || nm === lowerCompact) return 0;
              if (nm.endsWith(lowerFull)) return 1;
              if (nm.startsWith(lowerFull) || nm.startsWith(lowerCompact)) return 2;
              if (nm.includes(lowerFull) || nm.includes(lowerCompact)) return 3;
              if (preferredLevel && s.level === preferredLevel) return 4;
              return 5;
            };

            results.sort((a, b) => {
              const sa = scoreSchool(a);
              const sb = scoreSchool(b);
              if (sa !== sb) return sa - sb;
              return a.schoolName.length - b.schoolName.length;
            });
          }

          if (region) {
            results = results.filter((s) => s.region === region);
          }

          return {
            data: results.slice(0, region ? 30 : 25),
            source: 'neis' as const,
          };
        },
        (val) => val.data.length > 0
      );

      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
      return res.json(mapped);
    } catch {
      return res.status(502).json({ error: 'NEIS_SCHOOL_FETCH_FAILED', data: [] });
    }
  });

  // 2. Foreground Location-based Nearby Real Schools (Overpass + Photon + Nominatim + optional NEIS enrich)
  app.get('/api/neis/nearby-schools', async (req, res) => {
    try {
      const lat = Number(req.query.lat);
      const lon = Number(req.query.lon);
      const level =
        typeof req.query.level === 'string' &&
        ['전체', '초등학교', '중학교', '고등학교'].includes(req.query.level)
          ? req.query.level
          : '전체';
      const region = normalizeValidRegion(req.query.region);
      const limit = Math.min(Math.max(Number(req.query.limit) || 5, 1), 15);
      const apiKey = getEffectiveNeisKey();

      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180
      ) {
        return res.status(400).json({ error: 'INVALID_COORDINATES' });
      }

      if (!isInSouthKorea(lat, lon)) {
        const filtered = VERIFIED_DEFAULT_SCHOOLS.filter(
          (s) => (level === '전체' || s.level === level) && (!region || s.region === region)
        );
        return res.json({
          data: filtered.slice(0, limit),
          locationLabel: '대한민국 외 위치 · 추천 학교',
          isOutsideKorea: true,
          source: 'neis',
        });
      }

      // Grid-round coordinates to ~100m so 500 students in the same area share one cached lookup
      const nearbyCacheKey = `nearby:v4:${lat.toFixed(3)}:${lon.toFixed(3)}:${region || 'all'}:${level}:${limit}:${apiKey ? 'k' : 'nk'}`;
      const payload = await neisCache.getOrLoad(
        nearbyCacheKey,
        CACHE_TTL_NEARBY_MS,
        async () => {
          // Cached reverse-geocode label helper (24h TTL, singleflight across level switches)
          const revGeoKey = `revgeo:v1:${lat.toFixed(3)}:${lon.toFixed(3)}`;
          const fetchRevGeo = () =>
            neisCache.getOrLoad(
              revGeoKey,
              24 * 60 * 60 * 1000,
              async () => {
                const revUrl = `${NOMINATIM_BASE}/reverse?format=jsonv2&lat=${encodeURIComponent(
                  lat.toFixed(5)
                )}&lon=${encodeURIComponent(lon.toFixed(5))}&accept-language=ko`;
                const rev = await fetchJsonWithTimeout(revUrl, NOMINATIM_HEADERS, 2500, 0);
                const addr = rev?.address || {};
                const province = addr.province || addr.state || '';
                const city = addr.city || addr.county || '';
                const gu = addr.borough || addr.city_district || '';
                const dong = addr.suburb || addr.quarter || addr.neighbourhood || addr.town || '';
                const shortCity = shortenKoreanProvince(city || province);
                const parts = [shortCity, gu, dong].filter(Boolean);
                const regionHint = extractRegion(`${province} ${city}`);
                return {
                  label: parts.length > 0 ? parts.slice(0, 3).join(' ') : '',
                  fullAddressPrefix: [province, city, gu, dong].filter(Boolean).join(' '),
                  regionHint,
                  dongHint: dong.replace(/(제?\d+동|동|읍|면)$/, ''),
                  guHint: (gu || city).replace(/(구|군|시)$/, ''),
                };
              },
              (v) => Boolean(v.label)
            );

          // 0) Instant in-memory Haversine lookup across all 11,478 Korean schools (~1ms!)
          const localNearby = findNearbyInLocalIndex(lat, lon, level, limit, region);
          if (localNearby.length > 0) {
            // Race cached/fast Nominatim reverse geocode with a 550ms cap so nearby NEVER stalls
            let revLabel = '';
            try {
              const rev = await Promise.race([
                fetchRevGeo().catch(() => null),
                new Promise<null>((resolve) => setTimeout(() => resolve(null), 550)),
              ]);
              if (rev && rev.label) {
                revLabel = rev.label;
              }
            } catch {
              // Fall back to derived neighborhood label from closest school
            }
            return {
              data: localNearby,
              locationLabel: revLabel || deriveAreaLabelFromSchool(localNearby[0]),
              isOutsideKorea: false,
              source: 'neis' as const,
              usedFallback: false,
            };
          }

          // 1) Deep fallback: Reverse geocode neighborhood label & Overpass nearby search in parallel
          const reversePromise = fetchRevGeo()
            .then((r) => ({ ...r, label: r.label || '현재 위치 주변' }))
            .catch(() => ({
              label: '현재 위치 주변',
              fullAddressPrefix: '',
              regionHint: '',
              dongHint: '',
              guHint: '',
            }));

          interface NearbyCandidate {
            name: string;
            level: SchoolLevel;
            distanceKm: number;
            address: string;
            regionHint: string;
            osmId?: number;
          }

          const queryOverpassSchools = async (radiusMeters: number) => {
            const started = Date.now();
            try {
              const query = `[out:json][timeout:4];(nwr["amenity"="school"]["name"~"초등학교|중학교|고등학교"](around:${radiusMeters},${lat.toFixed(
                5
              )},${lon.toFixed(5)}););out center tags 35;`;
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), 4500);
              const resp = await fetch(OVERPASS_URL, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                  Accept: 'application/json',
                  'User-Agent': 'SchoolFit/1.0',
                },
                body: `data=${encodeURIComponent(query)}`,
                signal: controller.signal,
              });
              clearTimeout(timer);
              if (!resp.ok) {
                return { ok: false, elapsed: Date.now() - started, items: [] as NearbyCandidate[] };
              }
              const json = (await resp.json()) as {
                elements?: Array<{
                  id?: number;
                  lat?: number;
                  lon?: number;
                  center?: { lat?: number; lon?: number };
                  tags?: Record<string, string>;
                }>;
              };
              const elements = Array.isArray(json.elements) ? json.elements : [];
              const items: NearbyCandidate[] = elements
                .map((el): NearbyCandidate | null => {
                  const tags = el.tags || {};
                  const name = (tags['name:ko'] || tags.name || '').replace(/\s+/g, '').trim();
                  const itemLat = el.lat ?? el.center?.lat;
                  const itemLon = el.lon ?? el.center?.lon;
                  if (!name || !Number.isFinite(itemLat) || !Number.isFinite(itemLon)) return null;
                  const inferred = inferSchoolLevel('', name);
                  if (!inferred) return null;
                  if (level !== '전체' && inferred !== level) return null;
                  const addrParts = [
                    tags['addr:province'],
                    tags['addr:city'],
                    tags['addr:district'],
                    tags['addr:subdistrict'],
                    tags['addr:street'],
                    tags['addr:housenumber'],
                  ].filter(Boolean);
                  const addr = tags['addr:full'] || addrParts.join(' ');
                  return {
                    name,
                    level: inferred,
                    distanceKm: haversineKm(lat, lon, itemLat!, itemLon!),
                    address: addr,
                    regionHint: `${tags['addr:province'] || ''} ${tags['addr:city'] || ''} ${addr}`,
                    osmId: el.id,
                  };
                })
                .filter((x): x is NearbyCandidate => x !== null)
                .sort((a, b) => a.distanceKm - b.distanceKm);
              return { ok: true, elapsed: Date.now() - started, items };
            } catch {
              return { ok: false, elapsed: Date.now() - started, items: [] as NearbyCandidate[] };
            }
          };

          const [revInfo, initialRes] = await Promise.all([
            reversePromise,
            queryOverpassSchools(2500),
          ]);

          let candidates: NearbyCandidate[] = initialRes.items;

          // Widen Overpass radius if Overpass responded fast with few schools
          if (initialRes.ok && candidates.length < limit && initialRes.elapsed < 3000) {
            const widerRes = await queryOverpassSchools(6500);
            if (widerRes.items.length > candidates.length) {
              candidates = widerRes.items;
            }
          }

          // Fallback to Photon bbox nearby query if Overpass was rate-limited or returned too few schools
          if (candidates.length < limit) {
            const photonNearby = await queryNearbySchoolsViaPhoton(lat, lon, level);
            candidates = [...candidates, ...photonNearby].sort(
              (a, b) => a.distanceKm - b.distanceKm
            );
          }

          // Deduplicate candidates by normalized school name (keep closest & richest address)
          const uniqueMap = new Map<string, NearbyCandidate>();
          for (const c of candidates) {
            const existing = uniqueMap.get(c.name);
            if (!existing) {
              uniqueMap.set(c.name, c);
            } else {
              if (!existing.address && c.address) {
                existing.address = c.address;
                existing.regionHint = c.regionHint || existing.regionHint;
              }
              if (c.distanceKm < existing.distanceKm) {
                existing.distanceKm = c.distanceKm;
              }
            }
          }
          const uniqueCandidates = Array.from(uniqueMap.values())
            .sort((a, b) => a.distanceKm - b.distanceKm)
            .slice(0, Math.max(limit + 2, 6));

          // Enrich with official NEIS codes when NEIS is reachable, WITHOUT discarding real nearby OSM schools if NEIS fails!
          const neisAllowed = isNeisHealthy();
          const resolvedResults = await Promise.all(
            uniqueCandidates.map(async (c): Promise<VerifiedSchool> => {
              if (neisAllowed && isNeisHealthy()) {
                try {
                  const neisMatches = await queryNeisSchoolByName(c.name, apiKey, 5, 3000, 0);
                  const exact =
                    neisMatches.find(
                      (m) =>
                        m.schoolName === c.name &&
                        (!revInfo.regionHint || m.region === revInfo.regionHint)
                    ) ||
                    neisMatches.find((m) => m.schoolName === c.name) ||
                    neisMatches.find(
                      (m) => !revInfo.regionHint || m.region === revInfo.regionHint
                    ) ||
                    neisMatches[0];
                  if (exact) {
                    return {
                      ...exact,
                      distanceKm: Math.round(c.distanceKm * 10) / 10,
                    };
                  }
                } catch {
                  markNeisFailed();
                }
              }

              // Always preserve the real nearby school discovered via Overpass/Photon!
              return buildOsmSchoolEntry({
                name: c.name,
                level: c.level,
                regionHint: c.regionHint || revInfo.regionHint || revInfo.fullAddressPrefix,
                address: c.address || `${revInfo.label} 주변`,
                osmId: c.osmId,
                distanceKm: c.distanceKm,
              });
            })
          );

          const nearbySchools: VerifiedSchool[] = [];
          const seenKeys = new Set<string>();
          for (const school of resolvedResults) {
            const key = `${school.schoolName}:${school.region}`;
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              nearbySchools.push(school);
            }
            if (nearbySchools.length >= limit) break;
          }

          if (nearbySchools.length > 0) {
            return {
              data: nearbySchools,
              locationLabel: revInfo.label,
              isOutsideKorea: false,
              source: 'neis' as const,
              usedFallback: false,
            };
          }

          const fallbackFiltered = VERIFIED_DEFAULT_SCHOOLS.filter(
            (s) => level === '전체' || s.level === level
          );
          return {
            data: fallbackFiltered.slice(0, limit),
            locationLabel: revInfo.label,
            isOutsideKorea: false,
            source: 'neis' as const,
            usedFallback: true,
          };
        },
        (val) => !val.usedFallback
      );

      res.setHeader(
        'Cache-Control',
        payload.usedFallback ? 'no-store' : 'public, max-age=300, stale-while-revalidate=600'
      );
      return res.json({
        data: payload.data,
        locationLabel: payload.locationLabel,
        isOutsideKorea: payload.isOutsideKorea,
        source: payload.source,
      });
    } catch {
      return res.status(502).json({
        error: 'NEARBY_LOOKUP_FAILED',
        data: VERIFIED_DEFAULT_SCHOOLS.slice(0, 3),
        locationLabel: '추천 학교',
      });
    }
  });

  // 2a. Real Official School Notices & Home Letters with Custom Date Period (/api/neis/notices)
  app.get('/api/neis/notices', async (req, res) => {
    try {
      const schoolName =
        typeof req.query.schoolName === 'string'
          ? req.query.schoolName.trim().slice(0, 60)
          : '';
      const atptCode =
        typeof req.query.atptCode === 'string' ? req.query.atptCode.trim().slice(0, 10) : '';
      const schoolCode =
        typeof req.query.schoolCode === 'string' ? req.query.schoolCode.trim().slice(0, 20) : '';
      const customHomepageRaw =
        typeof req.query.homepageUrl === 'string' ? req.query.homepageUrl.trim().slice(0, 300) : '';

      if (!schoolName) {
        return res.status(400).json({ error: 'SCHOOL_NAME_REQUIRED', data: [] });
      }

      const today = new Date();
      const formatYmd = (d: Date) => {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${dd}`;
      };
      const defaultTo = formatYmd(today);
      const defaultFromDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
      const defaultFrom = formatYmd(defaultFromDate);

      const dateRe = /^\d{4}-\d{2}-\d{2}$/;
      const rawFrom =
        typeof req.query.from === 'string' && dateRe.test(req.query.from)
          ? req.query.from
          : defaultFrom;
      const rawTo =
        typeof req.query.to === 'string' && dateRe.test(req.query.to) ? req.query.to : defaultTo;

      const fromDate = rawFrom <= rawTo ? rawFrom : rawTo;
      const toDate = rawFrom <= rawTo ? rawTo : rawFrom;

      const cleanKeyName = schoolName.replace(/\s+/g, '');
      const bypassCache = req.query.refresh === '1';

      const homepageUrl = await resolveSchoolHomepageUrl(
        schoolName,
        atptCode,
        schoolCode,
        customHomepageRaw
      );

      if (!homepageUrl) {
        return res.json({
          data: [],
          source: 'unavailable',
          homepageUrl: null,
          from: fromDate,
          to: toDate,
          totalAvailable: 0,
        });
      }

      const loadNotices = async () => {
        const scraped = await fetchLiveSchoolNotices(homepageUrl!, schoolName, fromDate, toDate);
        return {
          data: scraped.filtered,
          source: scraped.allFetched.length > 0 ? ('school_web' as const) : ('unavailable' as const),
          homepageUrl: scraped.resolvedHomepage,
          from: fromDate,
          to: toDate,
          totalAvailable: scraped.allFetched.length,
          latestDate: scraped.allFetched[0]?.date || null,
        };
      };

      const noticeCacheKey = `notices:v1:${cleanKeyName}:${homepageUrl}:${fromDate}:${toDate}`;
      const payload = bypassCache
        ? await loadNotices()
        : await neisCache.getOrLoad(
            noticeCacheKey,
            10 * 60 * 1000, // 10-minute cache
            loadNotices,
            (val) => val.source === 'school_web'
          );

      res.setHeader('Cache-Control', bypassCache ? 'no-store' : 'public, max-age=180, stale-while-revalidate=300');
      return res.json(payload);
    } catch {
      return res.status(502).json({
        error: 'NOTICE_FETCH_FAILED',
        data: [],
        source: 'unavailable',
      });
    }
  });

  // 2a-2. Live Official School Notice Detail (Body Text + Attachments)
  app.get('/api/neis/notice-detail', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim().slice(0, 500) : '';
      const safeUrl = validateSchoolHomepageUrl(rawUrl);
      if (!safeUrl) {
        return res.status(400).json({ error: 'INVALID_NOTICE_URL' });
      }

      const detailCacheKey = `notice-detail:v1:${safeUrl.href}`;
      const detail = await neisCache.getOrLoad(
        detailCacheKey,
        15 * 60 * 1000,
        async () => {
          const page = await fetchSchoolHtmlWithTimeout(safeUrl.href, { timeoutMs: 6500 });
          if (!page) {
            return { bodyText: '', attachments: [] as Array<{ name: string; url: string }>, sourceUrl: safeUrl.href };
          }

          const html = page.html;
          const baseUrl = page.finalUrl;

          // Extract attachment links
          const attachmentsMap = new Map<string, { name: string; url: string }>();
          const linkMatches = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]{1,220}?)<\/a>/gi)];
          for (const m of linkMatches) {
            const href = m[1].trim();
            if (!href || href.startsWith('#') || href.startsWith('javascript')) continue;
            const rawText = decodeHtmlEntities(m[2]).replace(/\s+/g, ' ').trim();
            const isFileUrl =
              /(?:fileDown|download|atchFile|FileDown|file\/down|\/file\/)/i.test(href) ||
              /\.(?:pdf|hwp|hwpx|doc|docx|xls|xlsx|ppt|pptx|zip|png|jpe?g)(?:$|\?)/i.test(href);
            const isFileText = /\.(?:pdf|hwp|hwpx|doc|docx|xls|xlsx|ppt|pptx|zip|png|jpe?g)\b/i.test(rawText);
            if (!isFileUrl && !isFileText) continue;
            if (/미리보기|바로보기/.test(rawText) && !isFileText) continue;

            const resolved = resolveRelativeUrl(baseUrl, href);
            if (!resolved) continue;
            const cleanName = rawText.replace(/\s*\[?\s*\d+(?:\.\d+)?\s*(?:KB|MB|B|Bytes?)\s*\]?\s*$/i, '').trim() || '첨부파일';
            if (!attachmentsMap.has(resolved)) {
              attachmentsMap.set(resolved, { name: cleanName.slice(0, 100), url: resolved });
            }
          }

          // Extract main body HTML from common Korean school CMS containers
          const cleanedHtml = html
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<!--[\s\S]*?-->/g, '');

          const bodyPatterns: RegExp[] = [
            /<div[^>]+class=["'][^"']*(?:usm-view-content|board_view_con|bbs_view_con|view_con|view_cont|bd_view_cont|ntt_cn|board-view-body|board_txt|bbs_content|view_content|article_body)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
            /<td[^>]+class=["'][^"']*(?:view_con|ntt_cn|content|board_txt|bbs_con)[^"']*["'][^>]*>([\s\S]*?)<\/td>/i,
            /<article[^>]*>([\s\S]*?)<\/article>/i,
          ];

          let bodyHtml = '';
          for (const pat of bodyPatterns) {
            const match = cleanedHtml.match(pat);
            if (match && match[1] && decodeHtmlEntities(match[1]).length >= 15) {
              bodyHtml = match[1];
              break;
            }
          }

          const htmlToReadableText = (fragment: string): string => {
            const withBreaks = fragment
              .replace(/<br\s*\/?>/gi, '\n')
              .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n');
            const lines = withBreaks
              .split('\n')
              .map((line) => decodeHtmlEntities(line))
              .filter((line) => line.length > 0);
            const deduped: string[] = [];
            for (const line of lines) {
              if (deduped[deduped.length - 1] !== line) {
                deduped.push(line);
              }
            }
            return deduped.join('\n').slice(0, 4000);
          };

          const bodyText = bodyHtml ? htmlToReadableText(bodyHtml) : '';

          return {
            bodyText,
            attachments: Array.from(attachmentsMap.values()).slice(0, 12),
            sourceUrl: baseUrl,
          };
        },
        (val) => Boolean(val.bodyText || val.attachments.length > 0)
      );

      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
      return res.json(detail);
    } catch {
      return res.status(502).json({ error: 'NOTICE_DETAIL_FETCH_FAILED', bodyText: '', attachments: [] });
    }
  });

  // 2a-3. Safe Inline File Preview Proxy for School Notice Attachments (PDF / Images)
  app.get('/api/neis/file-proxy', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim().slice(0, 500) : '';
      const rawName = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 120) : '';
      const safeUrl = validateSchoolHomepageUrl(rawUrl);
      if (!safeUrl) {
        return res.status(400).json({ error: 'INVALID_FILE_URL' });
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const upstream = await fetch(safeUrl.href, {
          headers: SCHOOL_BROWSER_HEADERS,
          redirect: 'follow',
          signal: controller.signal,
        });
        if (!upstream.ok || !validateSchoolHomepageUrl(upstream.url)) {
          return res.status(502).json({ error: 'FILE_FETCH_FAILED' });
        }

        const contentLength = Number(upstream.headers.get('content-length') || 0);
        if (contentLength > 15 * 1024 * 1024) {
          return res.status(413).json({ error: 'FILE_TOO_LARGE' });
        }

        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.length > 15 * 1024 * 1024) {
          return res.status(413).json({ error: 'FILE_TOO_LARGE' });
        }

        const lowerName = (rawName || safeUrl.pathname).toLowerCase();
        let contentType = upstream.headers.get('content-type') || 'application/octet-stream';
        if (contentType.includes('octet-stream') || contentType.includes('text/plain')) {
          if (lowerName.endsWith('.pdf')) contentType = 'application/pdf';
          else if (lowerName.endsWith('.png')) contentType = 'image/png';
          else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) contentType = 'image/jpeg';
          else if (lowerName.endsWith('.webp')) contentType = 'image/webp';
          else if (lowerName.endsWith('.gif')) contentType = 'image/gif';
        }

        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'public, max-age=600');
        return res.send(buf);
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return res.status(502).json({ error: 'FILE_PREVIEW_FAILED' });
    }
  });

  // 2b. Approximate IP-based Location Fallback (singleflight cached per IP, dual provider fallback)
  app.get('/api/location/approx', async (req, res) => {
    try {
      const ip = getClientIp(req);
      const cacheKey = `geoip:${isPrivateIp(ip) ? 'self' : ip}`;
      const result = await neisCache.getOrLoad(cacheKey, CACHE_TTL_GEOIP_MS, async () => {
        // Primary: geojs.io
        try {
          const geoUrl = isPrivateIp(ip)
            ? 'https://get.geojs.io/v1/ip/geo.json'
            : `https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`;
          const geo = (await fetchJsonWithTimeout(geoUrl, NOMINATIM_HEADERS, 3500, 0)) as {
            latitude?: string;
            longitude?: string;
            city?: string;
            country_code?: string;
          };
          const lat = Number(geo.latitude);
          const lon = Number(geo.longitude);
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            return {
              lat,
              lon,
              city: typeof geo.city === 'string' ? geo.city : '',
              isKorea: geo.country_code === 'KR' || isInSouthKorea(lat, lon),
            };
          }
        } catch {
          // Try secondary IP geolocation provider
        }

        // Secondary: ipwho.is
        const whoUrl = isPrivateIp(ip)
          ? 'https://ipwho.is/'
          : `https://ipwho.is/${encodeURIComponent(ip)}`;
        const who = (await fetchJsonWithTimeout(whoUrl, NOMINATIM_HEADERS, 3500, 0)) as {
          success?: boolean;
          latitude?: number;
          longitude?: number;
          city?: string;
          country_code?: string;
        };
        const lat = Number(who.latitude);
        const lon = Number(who.longitude);
        if (who.success === false || !Number.isFinite(lat) || !Number.isFinite(lon)) {
          throw new Error('GEO_UNAVAILABLE');
        }
        return {
          lat,
          lon,
          city: typeof who.city === 'string' ? who.city : '',
          isKorea: who.country_code === 'KR' || isInSouthKorea(lat, lon),
        };
      });
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.json(result);
    } catch (err) {
      if (err instanceof Error && err.message === 'GEO_UNAVAILABLE') {
        return res.status(404).json({ error: 'GEO_UNAVAILABLE' });
      }
      return res.status(502).json({ error: 'GEO_LOOKUP_FAILED' });
    }
  });

  // ============================================================================
  // Custom Account Auth (ID + Name + 4-digit PIN) & Cloud Sync API
  // ============================================================================

  app.post('/api/custom-auth/register', async (req, res) => {
    try {
      const usernameRaw = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const nameRaw = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const pinRaw = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';

      if (!CUSTOM_USERNAME_REGEX.test(usernameRaw)) {
        return res.status(400).json({
          error: '아이디는 한글, 영문, 숫자, -, _ 조합 2~20자로 입력해 주세요.',
        });
      }
      if (nameRaw.length < 1 || nameRaw.length > 20) {
        return res.status(400).json({
          error: '이름은 1~20자 이내로 입력해 주세요.',
        });
      }
      if (!/^[0-9]{4}$/.test(pinRaw)) {
        return res.status(400).json({
          error: '비밀번호는 숫자 4자리로 입력해 주세요.',
        });
      }

      const normalizedUsername = usernameRaw.toLowerCase();
      if (accountsStore.accounts[normalizedUsername]) {
        return res.status(409).json({
          error: '이미 사용 중인 아이디예요. 다른 아이디를 입력해 주세요.',
        });
      }

      // Check Google Apps Script if configured to prevent cross-instance duplicate usernames
      const remoteExisting = await fetchRemoteAccountByUsername(normalizedUsername);
      if (remoteExisting) {
        return res.status(409).json({
          error: '이미 사용 중인 아이디예요. 다른 아이디를 입력해 주세요.',
        });
      }

      const { salt, hash } = await hashPin(pinRaw);

      // Re-check after async scrypt in case two identical registrations raced
      if (accountsStore.accounts[normalizedUsername]) {
        return res.status(409).json({
          error: '이미 사용 중인 아이디예요. 다른 아이디를 입력해 주세요.',
        });
      }

      const now = new Date().toISOString();
      const uid = `custom_${crypto.randomBytes(12).toString('hex')}`;
      const account: StoredCustomAccount = {
        uid,
        username: usernameRaw,
        normalizedUsername,
        displayName: nameRaw,
        pinSalt: salt,
        pinHash: hash,
        createdAt: now,
        syncState: {
          settings: null,
          todos: [],
          customDDays: [],
          updatedAt: now,
        },
      };

      accountsStore.accounts[normalizedUsername] = account;
      scheduleDiskFlush();
      enqueueGoogleScriptSync(account);
      void flushGoogleScriptQueueNow();

      const token = signSessionToken(account.uid, normalizedUsername);
      setSessionCookie(req, res, token);
      return res.status(201).json({
        token,
        user: toPublicAuthUser(account),
      });
    } catch {
      return res.status(500).json({ error: '회원가입 처리 중 오류가 발생했어요.' });
    }
  });

  app.post('/api/custom-auth/login', async (req, res) => {
    try {
      const usernameRaw = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const pinRaw = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';

      if (!CUSTOM_USERNAME_REGEX.test(usernameRaw) || !/^[0-9]{4}$/.test(pinRaw)) {
        return res.status(400).json({
          error: '아이디와 숫자 4자리 비밀번호를 정확히 입력해 주세요.',
        });
      }

      const normalizedUsername = usernameRaw.toLowerCase();
      const rateKey = `${getClientIp(req)}:${normalizedUsername}`;
      const rateCheck = checkLoginRateLimit(rateKey);
      if (!rateCheck.allowed) {
        return res.status(429).json({
          error: `로그인 시도가 너무 많아요. ${Math.ceil(rateCheck.retryAfterSec / 60)}분 후 다시 시도해 주세요.`,
        });
      }

      let account: StoredCustomAccount | undefined = accountsStore.accounts[normalizedUsername];
      if (!account) {
        account = (await fetchRemoteAccountByUsername(normalizedUsername)) || undefined;
      }

      const isPinValid = account
        ? await verifyPin(pinRaw, account.pinSalt, account.pinHash)
        : false;
      if (!account || !isPinValid) {
        recordFailedLogin(rateKey);
        return res.status(401).json({
          error: '아이디 또는 4자리 비밀번호가 올바르지 않아요.',
        });
      }

      clearLoginAttempts(rateKey);
      const token = signSessionToken(account.uid, normalizedUsername);
      setSessionCookie(req, res, token);
      return res.json({
        token,
        user: toPublicAuthUser(account),
      });
    } catch {
      return res.status(500).json({ error: '로그인 처리 중 오류가 발생했어요.' });
    }
  });

  app.post('/api/custom-auth/logout', (req, res) => {
    if (!verifyCsrfForCookieMutation(req) && !req.headers.authorization?.startsWith('Bearer ')) {
      return res.status(403).json({ error: 'CSRF_CHECK_FAILED' });
    }
    clearSessionCookie(req, res);
    return res.json({ ok: true });
  });

  app.get('/api/custom-auth/me', requireCustomAuth, async (req: AuthedRequest, res) => {
    const normalized = req.customAuth?.normalizedUsername || '';
    let account: StoredCustomAccount | undefined = accountsStore.accounts[normalized];
    if (!account && normalized) {
      account = (await fetchRemoteAccountByUsername(normalized)) || undefined;
    }
    if (!account || account.uid !== req.customAuth?.uid) {
      clearSessionCookie(req, res);
      return res.status(401).json({ error: 'ACCOUNT_NOT_FOUND' });
    }
    const refreshedToken = signSessionToken(account.uid, normalized);
    setSessionCookie(req, res, refreshedToken);
    return res.json({ token: refreshedToken, user: toPublicAuthUser(account) });
  });

  app.get('/api/custom-sync/state', requireCustomAuth, async (req: AuthedRequest, res) => {
    const normalized = req.customAuth?.normalizedUsername || '';
    let account: StoredCustomAccount | undefined = accountsStore.accounts[normalized];
    if (!account && normalized) {
      account = (await fetchRemoteAccountByUsername(normalized)) || undefined;
    }
    if (!account || account.uid !== req.customAuth?.uid) {
      return res.status(401).json({ error: 'ACCOUNT_NOT_FOUND' });
    }
    return res.json({
      settings: account.syncState.settings,
      todos: account.syncState.todos,
      customDDays: account.syncState.customDDays,
      updatedAt: account.syncState.updatedAt,
    });
  });

  app.put('/api/custom-sync/state', requireCustomAuth, async (req: AuthedRequest, res) => {
    try {
      const normalized = req.customAuth?.normalizedUsername || '';
      let account: StoredCustomAccount | undefined = accountsStore.accounts[normalized];
      if (!account && normalized) {
        account = (await fetchRemoteAccountByUsername(normalized)) || undefined;
      }
      if (!account || account.uid !== req.customAuth?.uid) {
        return res.status(401).json({ error: 'ACCOUNT_NOT_FOUND' });
      }

      const rawSettings =
        req.body?.settings && typeof req.body.settings === 'object'
          ? (req.body.settings as Record<string, unknown>)
          : null;
      const rawTodos = Array.isArray(req.body?.todos) ? req.body.todos.slice(0, 200) : [];
      const rawDDays = Array.isArray(req.body?.customDDays)
        ? req.body.customDDays.slice(0, 50)
        : [];
      const now = new Date().toISOString();

      account.syncState = {
        settings: rawSettings,
        todos: rawTodos,
        customDDays: rawDDays,
        updatedAt: now,
      };
      accountsStore.accounts[account.normalizedUsername] = account;
      scheduleDiskFlush();
      enqueueGoogleScriptSync(account);

      return res.json({ updatedAt: now });
    } catch {
      return res.status(500).json({ error: 'SYNC_SAVE_FAILED' });
    }
  });

  // 3. Live NEIS Daily Meals with Official School Homepage Fallback (singleflight cached)
  app.get('/api/neis/meals', async (req, res) => {
    try {
      const atptCodeRaw = typeof req.query.atptCode === 'string' ? req.query.atptCode.trim() : '';
      const schoolCodeRaw =
        typeof req.query.schoolCode === 'string' ? req.query.schoolCode.trim() : '';
      const schoolName =
        typeof req.query.schoolName === 'string'
          ? req.query.schoolName.trim().slice(0, 60)
          : '';
      const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
      const apiKey = getEffectiveNeisKey();

      const hasValidNeisCode =
        /^[A-Z][0-9]{2}$/.test(atptCodeRaw) && /^[0-9]{6,10}$/.test(schoolCodeRaw);
      if (!/^[0-9]{8}$/.test(date) || (!hasValidNeisCode && !schoolName)) {
        return res.status(400).json({ error: 'INVALID_PARAMS' });
      }

      const cleanKeyName = schoolName.replace(/\s+/g, '');
      const cacheKey = `meals:v2:${atptCodeRaw}:${schoolCodeRaw}:${cleanKeyName}:${date}:${apiKey ? 'k' : 'nk'}`;
      const result = await neisCache.getOrLoad<{
        data: ScrapedMealInfo[];
        source: 'neis' | 'school_web';
      } | null>(
        cacheKey,
        CACHE_TTL_MEALS_MS,
        async () => {
          // 1) Try official NEIS API when reachable
          if (isNeisHealthy()) {
            const resolved = await resolveOfficialNeisSchool(
              atptCodeRaw,
              schoolCodeRaw,
              schoolName,
              apiKey
            );
            if (resolved) {
              try {
                const params = new URLSearchParams({
                  Type: 'json',
                  pIndex: '1',
                  pSize: '5',
                  ATPT_OFCDC_SC_CODE: resolved.atptCode,
                  SD_SCHUL_CODE: resolved.schoolCode,
                  MLSV_YMD: date,
                });
                if (apiKey) params.set('KEY', apiKey);

                const json = await fetchJsonWithTimeout(
                  `${NEIS_BASE}/mealServiceDietInfo?${params.toString()}`,
                  undefined,
                  4000,
                  0
                );
                const rows = json?.mealServiceDietInfo?.[1]?.row;
                if (Array.isArray(rows) && rows.length > 0) {
                  markNeisUp();
                  const list: ScrapedMealInfo[] = rows.map((row: Record<string, string>) => {
                    const mealCode = (row.MMEAL_SC_CODE || '2') as '1' | '2' | '3';
                    const mealType = mealCode === '1' ? '조식' : mealCode === '3' ? '석식' : '중식';
                    const dishes = String(row.DDISH_NM || '')
                      .split(/<br\s*\/?>/i)
                      .map(parseNeisDishLine)
                      .filter((d) => d.name.length > 0);
                    return {
                      date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`,
                      mealCode,
                      mealType,
                      dishes,
                      calories: row.CAL_INFO || '',
                      nutrition: row.NTR_INFO ? row.NTR_INFO.replace(/<br\s*\/?>/gi, ' · ') : undefined,
                      origin: row.ORPLC_INFO ? row.ORPLC_INFO.replace(/<br\s*\/?>/gi, ' · ') : undefined,
                    };
                  });
                  list.sort((a, b) => Number(a.mealCode) - Number(b.mealCode));
                  return { data: list, source: 'neis' as const };
                }
                // Authoritative NEIS response with no meal (weekend / holiday)
                const code = json?.RESULT?.CODE;
                if (code === 'INFO-200') {
                  markNeisUp();
                  return { data: [], source: 'neis' as const, code: 'INFO-200' as const };
                }
              } catch {
                markNeisFailed();
              }
            }
          }

          // 2) Live school official homepage fallback (works even when open.neis.go.kr is blocked)
          const customHomepageRaw =
            typeof req.query.homepageUrl === 'string' ? req.query.homepageUrl.trim().slice(0, 300) : '';
          const homepageUrl = await resolveSchoolHomepageUrl(
            schoolName,
            atptCodeRaw,
            schoolCodeRaw,
            customHomepageRaw
          );
          if (homepageUrl) {
            const scraped = await fetchLiveSchoolMealsFromHomepage(homepageUrl, schoolName, date);
            if (scraped !== null) {
              return { data: scraped, source: 'school_web' as const };
            }
          }

          return null;
        },
        (val) => val !== null
      );

      if (!result) {
        return res.status(502).json({ error: 'NEIS_MEAL_FETCH_FAILED' });
      }

      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
      return res.json(result);
    } catch {
      return res.status(502).json({ error: 'NEIS_MEAL_FETCH_FAILED' });
    }
  });

  // 3b. Live NEIS Monthly Bulk Meals (MLSV_FROM_YMD ~ MLSV_TO_YMD) with Official School Homepage Bulk Fallback
  app.get('/api/neis/meals-month', async (req, res) => {
    try {
      const atptCodeRaw = typeof req.query.atptCode === 'string' ? req.query.atptCode.trim() : '';
      const schoolCodeRaw =
        typeof req.query.schoolCode === 'string' ? req.query.schoolCode.trim() : '';
      const schoolName =
        typeof req.query.schoolName === 'string'
          ? req.query.schoolName.trim().slice(0, 60)
          : '';
      const year = Number(req.query.year);
      const month = Number(req.query.month);
      const forceRefresh = req.query.refresh === '1';
      const apiKey = getEffectiveNeisKey();

      const hasValidNeisCode =
        /^[A-Z][0-9]{2}$/.test(atptCodeRaw) && /^[0-9]{6,10}$/.test(schoolCodeRaw);
      if (
        (!hasValidNeisCode && !schoolName) ||
        !Number.isInteger(year) ||
        year < 2020 ||
        year > 2035 ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
      ) {
        return res.status(400).json({ error: 'INVALID_PARAMS' });
      }

      const mm = String(month).padStart(2, '0');
      const lastDay = new Date(year, month, 0).getDate();
      const fromYmd = `${year}${mm}01`;
      const toYmd = `${year}${mm}${String(lastDay).padStart(2, '0')}`;
      const cleanKeyName = schoolName.replace(/\s+/g, '');

      const loader = async (): Promise<{
        data: ScrapedMealInfo[];
        source: 'neis' | 'school_web';
        year: number;
        month: number;
        code?: string;
      } | null> => {
        // 1) Official NEIS monthly bulk request (MLSV_FROM_YMD ~ MLSV_TO_YMD)
        if (isNeisHealthy()) {
          const resolved = await resolveOfficialNeisSchool(
            atptCodeRaw,
            schoolCodeRaw,
            schoolName,
            apiKey
          );
          if (resolved) {
            try {
              const params = new URLSearchParams({
                Type: 'json',
                pIndex: '1',
                pSize: '100',
                ATPT_OFCDC_SC_CODE: resolved.atptCode,
                SD_SCHUL_CODE: resolved.schoolCode,
                MLSV_FROM_YMD: fromYmd,
                MLSV_TO_YMD: toYmd,
              });
              if (apiKey) params.set('KEY', apiKey);

              const json = await fetchJsonWithTimeout(
                `${NEIS_BASE}/mealServiceDietInfo?${params.toString()}`,
                undefined,
                5000,
                0
              );
              const rows = json?.mealServiceDietInfo?.[1]?.row;
              if (Array.isArray(rows) && rows.length > 0) {
                markNeisUp();
                const list: ScrapedMealInfo[] = rows
                  .filter((r: Record<string, string>) => (r.MLSV_YMD || '').length === 8)
                  .map((row: Record<string, string>) => {
                    const ymd = row.MLSV_YMD;
                    const mealCode = (row.MMEAL_SC_CODE || '2') as '1' | '2' | '3';
                    const mealType = mealCode === '1' ? '조식' : mealCode === '3' ? '석식' : '중식';
                    const dishes = String(row.DDISH_NM || '')
                      .split(/<br\s*\/?>/i)
                      .map(parseNeisDishLine)
                      .filter((d) => d.name.length > 0);
                    return {
                      date: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`,
                      mealCode,
                      mealType,
                      dishes,
                      calories: row.CAL_INFO || '',
                      nutrition: row.NTR_INFO
                        ? row.NTR_INFO.replace(/<br\s*\/?>/gi, ' · ')
                        : undefined,
                      origin: row.ORPLC_INFO
                        ? row.ORPLC_INFO.replace(/<br\s*\/?>/gi, ' · ')
                        : undefined,
                    };
                  });
                list.sort((a, b) =>
                  a.date === b.date
                    ? Number(a.mealCode) - Number(b.mealCode)
                    : a.date.localeCompare(b.date)
                );
                return { data: list, source: 'neis', year, month };
              }
              const code = json?.RESULT?.CODE;
              if (code === 'INFO-200') {
                markNeisUp();
                return { data: [], source: 'neis', year, month, code: 'INFO-200' };
              }
            } catch {
              markNeisFailed();
            }
          }
        }

        // 2) Live school official homepage monthly bulk fallback
        const customHomepageRaw =
          typeof req.query.homepageUrl === 'string' ? req.query.homepageUrl.trim().slice(0, 300) : '';
        const homepageUrl = await resolveSchoolHomepageUrl(
          schoolName,
          atptCodeRaw,
          schoolCodeRaw,
          customHomepageRaw
        );
        if (homepageUrl) {
          const scraped = await fetchLiveSchoolMonthMealsFromHomepage(
            homepageUrl,
            schoolName,
            year,
            month
          );
          if (scraped !== null) {
            return {
              data: scraped,
              source: 'school_web',
              year,
              month,
              ...(scraped.length === 0 ? { code: 'INFO-200' } : {}),
            };
          }
        }

        return null;
      };

      const cacheKey = `meals-month:v1:${atptCodeRaw}:${schoolCodeRaw}:${cleanKeyName}:${year}-${mm}:${apiKey ? 'k' : 'nk'}`;
      const result = forceRefresh
        ? await loader()
        : await neisCache.getOrLoad(cacheKey, CACHE_TTL_MEALS_MS, loader, (val) => val !== null);

      if (!result) {
        return res.status(502).json({ error: 'NEIS_MEAL_FETCH_FAILED' });
      }

      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800');
      return res.json(result);
    } catch {
      return res.status(502).json({ error: 'NEIS_MEAL_FETCH_FAILED' });
    }
  });

  // 4. Live NEIS Weekly Timetable (singleflight cached)
  app.get('/api/neis/timetable', async (req, res) => {
    try {
      const level = typeof req.query.level === 'string' ? req.query.level.trim() : '';
      const atptCodeRaw = typeof req.query.atptCode === 'string' ? req.query.atptCode.trim() : '';
      const schoolCodeRaw =
        typeof req.query.schoolCode === 'string' ? req.query.schoolCode.trim() : '';
      const schoolName =
        typeof req.query.schoolName === 'string'
          ? req.query.schoolName.trim().slice(0, 60)
          : '';
      const grade = Number(req.query.grade);
      const classNum = Number(req.query.classNum);
      const weekDatesRaw =
        typeof req.query.dates === 'string' ? req.query.dates.split(',').slice(0, 5) : [];
      const apiKey = getEffectiveNeisKey();

      const hasValidNeisCode =
        /^[A-Z][0-9]{2}$/.test(atptCodeRaw) && /^[0-9]{6,10}$/.test(schoolCodeRaw);
      if (
        !['초등학교', '중학교', '고등학교'].includes(level) ||
        (!hasValidNeisCode && !schoolName) ||
        !Number.isInteger(grade) ||
        grade < 1 ||
        grade > 6 ||
        !Number.isInteger(classNum) ||
        classNum < 1 ||
        classNum > 30 ||
        weekDatesRaw.length === 0 ||
        !weekDatesRaw.every((d) => /^[0-9]{8}$/.test(d))
      ) {
        return res.status(400).json({ error: 'INVALID_PARAMS' });
      }

      if (!isNeisHealthy()) {
        return res.status(502).json({ error: 'NEIS_UNAVAILABLE' });
      }

      const resolved = await resolveOfficialNeisSchool(
        atptCodeRaw,
        schoolCodeRaw,
        schoolName,
        apiKey
      );
      if (!resolved) {
        return res.status(502).json({ error: 'NEIS_SCHOOL_CODE_UNRESOLVED' });
      }
      const { atptCode, schoolCode } = resolved;

      const cacheKey = `tt:v3:${level}:${atptCode}:${schoolCode}:${grade}:${classNum}:${weekDatesRaw.join(',')}:${apiKey ? 'k' : 'nk'}`;
      const bypassCache = req.query.refresh === '1';

      const loadTimetable = async () => {
        const endpoint =
          level === '초등학교'
            ? 'elsTimetable'
            : level === '중학교'
              ? 'misTimetable'
              : 'hisTimetable';

        const HOLIDAY_SUBJECT_RE =
          /^(?:신정|설날|설연휴|추석|추석연휴|삼일절|3\.1절|어린이날|현충일|광복절|개천절|한글날|성탄절|크리스마스|부처님오신날|석가탄신일|대체공휴일|임시공휴일|공휴일|재량휴업일?|토요휴업일?|개교기념일|겨울방학|여름방학|봄방학|학년말방학|휴업일|휴일)$/;

        const days: Record<number, Array<{ period: number; subject: string; room?: string }>> = {
          1: [],
          2: [],
          3: [],
          4: [],
          5: [],
        };
        const dayHolidays: Record<number, string> = {};
        let maxPeriod = 0;

        const appendRows = (rows: Record<string, string>[]) => {
          for (const row of rows) {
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

            // Separate holiday/non-class placeholders (e.g. "신정", "재량휴업일") from actual classes
            if (HOLIDAY_SUBJECT_RE.test(rawSubject)) {
              if (!dayHolidays[weekday]) {
                dayHolidays[weekday] = rawSubject;
              }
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
              // Merge distinct elective subjects on the same period (common in high schools)
              const parts = existing.subject.split(' / ');
              if (!parts.includes(rawSubject) && parts.length < 3) {
                existing.subject = `${existing.subject} / ${rawSubject}`;
              }
            }
          }
        };

        const fetchKeylessFullWeek = async () => {
          // Without API key, NEIS limits pSize=5 per request.
          // 1) Fetch each weekday (Mon-Fri) -> gets periods 1-5
          // 2) Fetch weekly PERIO=6, 7, 8 -> gets all 6th, 7th, 8th periods (including 창체!) across Mon-Fri
          const weekdayJobs = weekDatesRaw.map(async (ymd) => {
            try {
              const params = new URLSearchParams({
                Type: 'json',
                pIndex: '1',
                pSize: '5',
                ATPT_OFCDC_SC_CODE: atptCode,
                SD_SCHUL_CODE: schoolCode,
                GRADE: String(grade),
                CLASS_NM: String(classNum),
                ALL_TI_YMD: ymd,
              });
              const json = await fetchJsonWithTimeout(
                `${NEIS_BASE}/${endpoint}?${params.toString()}`
              );
              const rows = json?.[endpoint]?.[1]?.row;
              return Array.isArray(rows) ? rows : [];
            } catch {
              return [];
            }
          });

          const latePeriodJobs = [6, 7, 8].map(async (perio) => {
            try {
              const params = new URLSearchParams({
                Type: 'json',
                pIndex: '1',
                pSize: '5',
                ATPT_OFCDC_SC_CODE: atptCode,
                SD_SCHUL_CODE: schoolCode,
                GRADE: String(grade),
                CLASS_NM: String(classNum),
                TI_FROM_YMD: weekDatesRaw[0],
                TI_TO_YMD: weekDatesRaw[weekDatesRaw.length - 1],
                PERIO: String(perio),
              });
              const json = await fetchJsonWithTimeout(
                `${NEIS_BASE}/${endpoint}?${params.toString()}`
              );
              const rows = json?.[endpoint]?.[1]?.row;
              return Array.isArray(rows) ? rows : [];
            } catch {
              return [];
            }
          });

          const allResults = await Promise.all([...weekdayJobs, ...latePeriodJobs]);
          allResults.forEach(appendRows);
          if (maxPeriod > 0 || Object.keys(dayHolidays).length > 0) {
            markNeisUp();
          }
        };

        let fetchedWithKey = false;
        if (apiKey) {
          const fetchPage = async (pageIndex: number) => {
            const params = new URLSearchParams({
              KEY: apiKey,
              Type: 'json',
              pIndex: String(pageIndex),
              pSize: '100',
              ATPT_OFCDC_SC_CODE: atptCode,
              SD_SCHUL_CODE: schoolCode,
              GRADE: String(grade),
              CLASS_NM: String(classNum),
              TI_FROM_YMD: weekDatesRaw[0],
              TI_TO_YMD: weekDatesRaw[weekDatesRaw.length - 1],
            });
            return (await fetchJsonWithTimeout(
              `${NEIS_BASE}/${endpoint}?${params.toString()}`
            )) as Record<string, unknown>;
          };

          try {
            const json = await fetchPage(1);
            const tableNode = json?.[endpoint] as
              | Array<{
                  head?: Array<{ list_total_count?: number }>;
                  row?: Record<string, string>[];
                }>
              | undefined;
            const rows = tableNode?.[1]?.row;
            const totalCount = Number(tableNode?.[0]?.head?.[0]?.list_total_count || 0);
            const resultCode = (json?.RESULT as { CODE?: string } | undefined)?.CODE;
            if (Array.isArray(rows)) {
              markNeisUp();
              appendRows(rows);
              fetchedWithKey = true;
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
            } else if (resultCode === 'INFO-200') {
              markNeisUp();
              fetchedWithKey = true;
            }
          } catch {
            // Fall through to keyless full-week fetch below if API key failed or timed out
          }
        }

        if (!fetchedWithKey) {
          await fetchKeylessFullWeek();
        }

        Object.keys(days).forEach((k) => {
          days[Number(k)].sort((a, b) => a.period - b.period);
          // If a day actually has normal classes, don't mark it as a holiday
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
      };

      const data = bypassCache
        ? await loadTimetable()
        : await neisCache.getOrLoad(cacheKey, CACHE_TTL_TIMETABLE_MS, loadTimetable);

      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
      return res.json({ data, source: 'neis' });
    } catch {
      return res.status(502).json({ error: 'NEIS_TIMETABLE_FETCH_FAILED' });
    }
  });

  const GRADE_FIELD_MAP: Array<[number, string]> = [
    [1, 'ONE_GRADE_EVENT_YN'],
    [2, 'TW_GRADE_EVENT_YN'],
    [3, 'THREE_GRADE_EVENT_YN'],
    [4, 'FR_GRADE_EVENT_YN'],
    [5, 'FIV_GRADE_EVENT_YN'],
    [6, 'SIX_GRADE_EVENT_YN'],
  ];

  const classifyEventCategory = (
    title: string,
    sbtr: string
  ): '시험' | '행사' | '휴업' | '학사' => {
    if (
      /(고사|평가|시험|모의|지필|수능|학력|듣기|진단|성취도)/.test(title)
    ) {
      return '시험';
    }
    if (
      sbtr.includes('휴업') ||
      sbtr.includes('공휴일') ||
      /(휴업|방학|기념일|어린이날|현충일|광복절|개천절|한글날|추석|설날|노동절|성탄절|대체공휴|삼일절|신정)/.test(
        title
      )
    ) {
      return '휴업';
    }
    if (
      /(체험|축제|상담|대회|체육|수련|졸업|입학|수학여행|발표회|운동회|음악회|전시|특강|교육|간담회)/.test(
        title
      )
    ) {
      return '행사';
    }
    return '학사';
  };

  const fetchNeisMonthScheduleRows = async (
    atptCode: string,
    schoolCode: string,
    year: number,
    month: number,
    apiKey: string
  ): Promise<Record<string, string>[]> => {
    const cacheKey = `sched:${atptCode}:${schoolCode}:${year}-${month}:${apiKey ? 'k' : 'nk'}`;
    return neisCache.getOrLoad(cacheKey, CACHE_TTL_SCHEDULE_MS, async () => {
      const mm = String(month).padStart(2, '0');
      const lastDay = new Date(year, month, 0).getDate();

      const fetchSlice = async (fromDay: number, toDay: number, pSize: number) => {
        const params = new URLSearchParams({
          Type: 'json',
          pIndex: '1',
          pSize: String(pSize),
          ATPT_OFCDC_SC_CODE: atptCode,
          SD_SCHUL_CODE: schoolCode,
          AA_FROM_YMD: `${year}${mm}${String(fromDay).padStart(2, '0')}`,
          AA_TO_YMD: `${year}${mm}${String(toDay).padStart(2, '0')}`,
        });
        if (apiKey) params.set('KEY', apiKey);
        try {
          const json = await fetchJsonWithTimeout(
            `${NEIS_BASE}/SchoolSchedule?${params.toString()}`
          );
          const rows = json?.SchoolSchedule?.[1]?.row;
          return Array.isArray(rows) ? rows : [];
        } catch {
          return [];
        }
      };

      if (apiKey) {
        return fetchSlice(1, lastDay, 100);
      }

      // 3-day chunks in parallel prevent NEIS 5-row cap from dropping multi-day exams
      const ranges: Array<[number, number]> = [];
      for (let d = 1; d <= lastDay; d += 3) {
        ranges.push([d, Math.min(d + 2, lastDay)]);
      }
      const slices = await Promise.all(ranges.map(([s, e]) => fetchSlice(s, e, 5)));
      return slices.flat();
    });
  };

  const normalizeScheduleRows = (
    allRows: Record<string, string>[],
    userGrade: number | null
  ) => {
    const seen = new Set<string>();
    const events: Array<{
      id: string;
      date: string;
      title: string;
      category: '시험' | '행사' | '휴업' | '학사';
      grades?: number[];
      matchesGrade: boolean;
      description?: string;
    }> = [];

    for (const row of allRows) {
      const ymd = row.AA_YMD || '';
      const title = (row.EVENT_NM || '').trim();
      if (ymd.length !== 8 || !title) continue;
      if (title === '토요휴업일') continue;

      const dedupKey = `${ymd}-${title}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const applicableGrades: number[] = [];
      let hasExplicitN = false;
      for (const [gNum, field] of GRADE_FIELD_MAP) {
        const val = row[field];
        if (val === 'Y') applicableGrades.push(gNum);
        if (val === 'N') hasExplicitN = true;
      }

      const matchesGrade =
        !userGrade || !hasExplicitN || applicableGrades.includes(userGrade);

      const sbtr = (row.SBTR_DD_SC_NM || '').trim();
      const rawContent = (row.EVENT_CNTNT || '').trim();
      const cleanDesc =
        rawContent && rawContent !== '해당없음'
          ? rawContent
          : sbtr && sbtr !== '해당없음'
            ? sbtr
            : undefined;

      events.push({
        id: `neis-evt-${ymd}-${events.length}`,
        date: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`,
        title,
        category: classifyEventCategory(title, sbtr),
        grades: hasExplicitN && applicableGrades.length > 0 ? applicableGrades : undefined,
        matchesGrade,
        description: cleanDesc,
      });
    }

    events.sort((a, b) => a.date.localeCompare(b.date));
    return events;
  };

  // Safe server health/configuration status endpoint (never exposes API key)
  app.get('/api/neis/status', (_req, res) => {
    return res.json({
      keyConfigured: Boolean(getEffectiveNeisKey()),
      neisStatus,
      schoolsIndexed: nationwideSchoolIndex.length,
      homepagesIndexed: schoolWebsitesMap.size,
    });
  });

  // 5. Live NEIS Monthly Academic Schedule with Official School Homepage Fallback
  app.get('/api/neis/schedule', async (req, res) => {
    try {
      const atptCodeRaw = typeof req.query.atptCode === 'string' ? req.query.atptCode.trim() : '';
      const schoolCodeRaw =
        typeof req.query.schoolCode === 'string' ? req.query.schoolCode.trim() : '';
      const schoolName =
        typeof req.query.schoolName === 'string'
          ? req.query.schoolName.trim().slice(0, 60)
          : '';
      const customHomepageRaw =
        typeof req.query.homepageUrl === 'string' ? req.query.homepageUrl.trim().slice(0, 300) : '';
      const year = Number(req.query.year);
      const month = Number(req.query.month);
      const grade = req.query.grade ? Number(req.query.grade) : null;
      const apiKey = getEffectiveNeisKey();

      const hasValidNeisCode =
        /^[A-Z][0-9]{2}$/.test(atptCodeRaw) && /^[0-9]{6,10}$/.test(schoolCodeRaw);
      if (
        (!hasValidNeisCode && !schoolName) ||
        !Number.isInteger(year) ||
        year < 2020 ||
        year > 2035 ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
      ) {
        return res.status(400).json({ error: 'INVALID_PARAMS' });
      }

      if (isNeisHealthy()) {
        try {
          const resolved = await resolveOfficialNeisSchool(
            atptCodeRaw,
            schoolCodeRaw,
            schoolName,
            apiKey
          );
          if (resolved) {
            const allRows = await fetchNeisMonthScheduleRows(
              resolved.atptCode,
              resolved.schoolCode,
              year,
              month,
              apiKey
            );
            const events = normalizeScheduleRows(allRows, grade);
            if (events.length > 0 || neisStatus === 'up') {
              res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800');
              return res.json({ data: events, source: 'neis' });
            }
          }
        } catch {
          markNeisFailed();
        }
      }

      // Live official school homepage academic calendar fallback
      if (schoolName) {
        const homepageUrl = await resolveSchoolHomepageUrl(
          schoolName,
          atptCodeRaw,
          schoolCodeRaw,
          customHomepageRaw
        );
        if (homepageUrl) {
          const webEvents = await fetchLiveSchoolScheduleFromHomepage(
            homepageUrl,
            schoolName,
            year,
            month,
            grade,
            classifyEventCategory
          );
          if (webEvents !== null) {
            res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800');
            return res.json({ data: webEvents, source: 'school_web' });
          }
        }
      }

      return res.status(502).json({ error: 'NEIS_UNAVAILABLE' });
    } catch {
      return res.status(502).json({ error: 'NEIS_SCHEDULE_FETCH_FAILED' });
    }
  });

  // 6. Live NEIS Upcoming Exams (scans next 4 months, with school homepage fallback)
  app.get('/api/neis/upcoming-exams', async (req, res) => {
    try {
      const atptCodeRaw = typeof req.query.atptCode === 'string' ? req.query.atptCode.trim() : '';
      const schoolCodeRaw =
        typeof req.query.schoolCode === 'string' ? req.query.schoolCode.trim() : '';
      const schoolName =
        typeof req.query.schoolName === 'string'
          ? req.query.schoolName.trim().slice(0, 60)
          : '';
      const customHomepageRaw =
        typeof req.query.homepageUrl === 'string' ? req.query.homepageUrl.trim().slice(0, 300) : '';
      const grade = req.query.grade ? Number(req.query.grade) : null;
      const fromDateRaw =
        typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
      const apiKey = getEffectiveNeisKey();

      const hasValidNeisCode =
        /^[A-Z][0-9]{2}$/.test(atptCodeRaw) && /^[0-9]{6,10}$/.test(schoolCodeRaw);
      if ((!hasValidNeisCode && !schoolName) || !/^[0-9]{8}$/.test(fromDateRaw)) {
        return res.status(400).json({ error: 'INVALID_PARAMS' });
      }

      const baseYear = Number(fromDateRaw.slice(0, 4));
      const baseMonth = Number(fromDateRaw.slice(4, 6)); // 1..12
      const fromDateStr = `${fromDateRaw.slice(0, 4)}-${fromDateRaw.slice(4, 6)}-${fromDateRaw.slice(6, 8)}`;

      // Fetch current month + next 3 months in parallel
      const monthsToScan = Array.from({ length: 4 }, (_, offset) => {
        const d = new Date(baseYear, baseMonth - 1 + offset, 1);
        return { y: d.getFullYear(), m: d.getMonth() + 1 };
      });

      let normalized: ScrapedAcademicEvent[] | null = null;
      let source: 'neis' | 'school_web' = 'neis';

      if (isNeisHealthy()) {
        try {
          const resolved = await resolveOfficialNeisSchool(
            atptCodeRaw,
            schoolCodeRaw,
            schoolName,
            apiKey
          );
          if (resolved) {
            const monthlyRows = await Promise.all(
              monthsToScan.map(({ y, m }) =>
                fetchNeisMonthScheduleRows(resolved.atptCode, resolved.schoolCode, y, m, apiKey)
              )
            );
            const flat = monthlyRows.flat();
            if (flat.length > 0 || neisStatus === 'up') {
              normalized = normalizeScheduleRows(flat, grade);
              source = 'neis';
            }
          }
        } catch {
          markNeisFailed();
        }
      }

      if (normalized === null && schoolName) {
        const homepageUrl = await resolveSchoolHomepageUrl(
          schoolName,
          atptCodeRaw,
          schoolCodeRaw,
          customHomepageRaw
        );
        if (homepageUrl) {
          const monthResults = await Promise.all(
            monthsToScan.map(({ y, m }) =>
              fetchLiveSchoolScheduleFromHomepage(
                homepageUrl,
                schoolName,
                y,
                m,
                grade,
                classifyEventCategory
              )
            )
          );
          const valid = monthResults.filter((r): r is ScrapedAcademicEvent[] => r !== null);
          if (valid.length > 0) {
            normalized = valid.flat().sort((a, b) => a.date.localeCompare(b.date));
            source = 'school_web';
          }
        }
      }

      if (normalized === null) {
        return res.status(502).json({ error: 'NEIS_UNAVAILABLE', data: [] });
      }

      const upcomingExamsRaw = normalized.filter(
        (ev) => ev.category === '시험' && ev.date >= fromDateStr && ev.matchesGrade
      );

      // Group consecutive days with identical exam title into a single span
      const grouped: Array<{
        id: string;
        date: string;
        endDate?: string;
        title: string;
        category: '시험';
        grades?: number[];
        matchesGrade: boolean;
        description?: string;
      }> = [];

      for (const ev of upcomingExamsRaw) {
        const prev = grouped[grouped.length - 1];
        if (prev && prev.title === ev.title) {
          const prevEnd = new Date(prev.endDate || prev.date);
          const curr = new Date(ev.date);
          const diffDays = Math.round(
            (curr.getTime() - prevEnd.getTime()) / (1000 * 60 * 60 * 24)
          );
          if (diffDays <= 3) {
            prev.endDate = ev.date;
            continue;
          }
        }
        grouped.push({
          ...ev,
          category: '시험',
        });
      }

      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800');
      return res.json({ data: grouped.slice(0, 6), source });
    } catch {
      return res.status(502).json({ error: 'NEIS_UPCOMING_EXAMS_FAILED', data: [] });
    }
  });

  const httpServer = http.createServer(app);

  // Mount Vite dev middleware or serve production build
  const distPath = path.resolve(__dirname, 'dist');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event === 'start' &&
      fs.existsSync(path.join(distPath, 'index.html')));
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(distPath, {
        maxAge: '1d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return httpServer;
}

const PORT = Number(process.env.PORT) || 3000;

loadAccountsFromDiskSync();
loadNationwideSchoolIndexSync();
loadSchoolWebsitesSync();

createApp().then((server) => {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `SchoolFit server running on port ${PORT} (${nationwideSchoolIndex.length} KR schools, ${schoolWebsitesMap.size} homepages indexed)`
    );
    // Non-blocking cold-start account hydration & NEIS health probe
    void hydrateAccountsFromGoogleScript();
    void probeNeisHealth();
  });

  // High-concurrency HTTP tuning for 500+ simultaneous users on Cloud Run / Node.js
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.maxConnections = 1000;

  const gracefulFlush = async () => {
    await Promise.allSettled([flushAccountsToDiskNow(), flushGoogleScriptQueueNow()]);
    process.exit(0);
  };
  process.once('SIGTERM', () => {
    void gracefulFlush();
  });
  process.once('SIGINT', () => {
    void gracefulFlush();
  });
});
