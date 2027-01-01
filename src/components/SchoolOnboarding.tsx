import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  Crosshair,
  KeyRound,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { SchoolInfo, SchoolLevel, UserProfile } from '../types/school';
import { schoolService } from '../services/schoolService';

interface SchoolOnboardingProps {
  initialProfile?: UserProfile | null;
  isModal?: boolean;
  onCancel?: () => void;
  onComplete: (profile: UserProfile) => void;
  onGoogleSignIn?: () => Promise<void>;
  onOpenCustomAuth?: () => void;
  showWebGuide?: boolean;
  onOpenWebGuide?: () => void;
  isSignedIn?: boolean;
  signedInName?: string | null;
}

const LEVEL_FILTERS: Array<SchoolLevel | '전체'> = ['전체', '초등학교', '중학교', '고등학교'];

const QUICK_REGION_CENTERS: Array<{ label: string; lat: number; lon: number }> = [
  { label: '서울', lat: 37.5665, lon: 126.978 },
  { label: '경기', lat: 37.2636, lon: 127.0286 },
  { label: '인천', lat: 37.4563, lon: 126.7052 },
  { label: '부산', lat: 35.1796, lon: 129.0756 },
  { label: '대구', lat: 35.8714, lon: 128.6014 },
  { label: '대전', lat: 36.3504, lon: 127.3845 },
  { label: '광주', lat: 35.1595, lon: 126.8526 },
  { label: '울산', lat: 35.5384, lon: 129.3114 },
  { label: '세종', lat: 36.4801, lon: 127.289 },
  { label: '강원', lat: 37.8813, lon: 127.7298 },
  { label: '충북', lat: 36.6424, lon: 127.489 },
  { label: '충남', lat: 36.8151, lon: 127.1139 },
  { label: '전북', lat: 35.8242, lon: 127.148 },
  { label: '전남', lat: 34.8118, lon: 126.3922 },
  { label: '경북', lat: 36.019, lon: 129.3435 },
  { label: '경남', lat: 35.2279, lon: 128.6811 },
  { label: '제주', lat: 33.4996, lon: 126.5312 },
];

type LocationStatus = 'idle' | 'locating' | 'ready' | 'denied' | 'unavailable';

function formatDistance(km?: number): string | null {
  if (km === undefined || !Number.isFinite(km)) return null;
  if (km < 1) return `${Math.max(50, Math.round(km * 1000))}m`;
  return `${km.toFixed(1)}km`;
}

export const SchoolOnboarding: React.FC<SchoolOnboardingProps> = ({
  initialProfile,
  isModal = false,
  onCancel,
  onComplete,
  onGoogleSignIn,
  onOpenCustomAuth,
  showWebGuide = false,
  onOpenWebGuide,
  isSignedIn = false,
  signedInName = null,
}) => {
  const [step, setStep] = useState<'school' | 'class'>('school');
  const [query, setQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<SchoolLevel | '전체'>('전체');
  const [googleBusy, setGoogleBusy] = useState(false);

  // Completely separated Search state so background location never overwrites active search
  const [searchResults, setSearchResults] = useState<SchoolInfo[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchTrigger, setSearchTrigger] = useState(0);
  const searchReqIdRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);

  // Ephemeral in-memory location state (only while app is open, never stored)
  const coordsRef = useRef<{ lat: number; lon: number } | null>(null);
  const locationReqIdRef = useRef(0);
  const locationAbortRef = useRef<AbortController | null>(null);
  const [nearbyResults, setNearbyResults] = useState<SchoolInfo[]>([]);
  const [isLocating, setIsLocating] = useState(false);
  const [locationStatus, setLocationStatus] = useState<LocationStatus>('idle');
  const [locationLabel, setLocationLabel] = useState<string>('가까운 학교');
  const [locationNotice, setLocationNotice] = useState<string | null>(null);

  const [selectedRegionLabel, setSelectedRegionLabel] = useState<string | null>(null);

  const [selectedSchool, setSelectedSchool] = useState<SchoolInfo | null>(
    initialProfile?.school ?? null
  );
  const [grade, setGrade] = useState<number>(initialProfile?.grade ?? 1);
  const [classNum, setClassNum] = useState<number>(initialProfile?.classNum ?? 1);

  const loadNearbyByCoords = useCallback(
    async (lat: number, lon: number, level: SchoolLevel | '전체', suffix?: string, reqId?: number) => {
      const myReqId = reqId ?? ++locationReqIdRef.current;
      locationAbortRef.current?.abort();
      const controller = new AbortController();
      locationAbortRef.current = controller;

      setIsLocating(true);
      try {
        const res = await schoolService.fetchNearbySchools(lat, lon, level, controller.signal);
        if (locationReqIdRef.current !== myReqId) return;
        setNearbyResults(res.data.slice(0, 5));
        setLocationLabel(suffix ? `${res.locationLabel} (${suffix})` : res.locationLabel);
        setLocationStatus('ready');
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (locationReqIdRef.current !== myReqId) return;
        setLocationStatus('unavailable');
      } finally {
        if (locationReqIdRef.current === myReqId) {
          setIsLocating(false);
        }
      }
    },
    []
  );

  const fallbackToApproxOrDefault = useCallback(
    async (level: SchoolLevel | '전체', reasonText: string, reqId: number) => {
      locationAbortRef.current?.abort();
      const controller = new AbortController();
      locationAbortRef.current = controller;

      try {
        const approx = await schoolService.fetchApproxLocation(controller.signal);
        if (locationReqIdRef.current !== reqId) return;

        if (approx && approx.isKorea) {
          coordsRef.current = { lat: approx.lat, lon: approx.lon };
          setLocationNotice('GPS를 사용할 수 없어 현재 접속 지역 기준으로 가까운 학교를 찾았어요.');
          await loadNearbyByCoords(approx.lat, approx.lon, level, '대략 위치', reqId);
          return;
        }

        coordsRef.current = null;
        setSelectedRegionLabel(null);
        setLocationStatus('denied');
        setLocationNotice(reasonText);
        const res = await schoolService.searchSchools('', level, controller.signal);
        if (locationReqIdRef.current !== reqId) return;
        setNearbyResults(res.data.slice(0, 5));
        setLocationLabel('추천 학교');
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      } finally {
        if (locationReqIdRef.current === reqId) {
          setIsLocating(false);
        }
      }
    },
    [loadNearbyByCoords]
  );

  const requestForegroundLocation = useCallback(
    (level: SchoolLevel | '전체', isManualRetry = false) => {
      const reqId = ++locationReqIdRef.current;
      locationAbortRef.current?.abort();
      setLocationNotice(null);
      setSelectedRegionLabel(null);

      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setLocationStatus('locating');
        setIsLocating(true);
        void fallbackToApproxOrDefault(
          level,
          '브라우저에서 위치 기능을 지원하지 않아 지역을 선택하거나 검색해 주세요.',
          reqId
        );
        return;
      }

      setLocationStatus('locating');
      setIsLocating(true);

      const gpsTimeoutMs = isManualRetry ? 7000 : 2200;
      const startGeolocation = () => {
        let settled = false;
        const safetyTimer = window.setTimeout(() => {
          if (settled || locationReqIdRef.current !== reqId) return;
          settled = true;
          void fallbackToApproxOrDefault(
            level,
            '위치 확인이 지연되어 지역을 고르거나 학교 이름을 검색해 주세요.',
            reqId
          );
        }, gpsTimeoutMs + 300);

        try {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              if (settled || locationReqIdRef.current !== reqId) return;
              settled = true;
              window.clearTimeout(safetyTimer);
              const { latitude, longitude } = pos.coords;
              coordsRef.current = { lat: latitude, lon: longitude };
              setLocationNotice(null);
              void loadNearbyByCoords(latitude, longitude, level, undefined, reqId);
            },
            () => {
              if (settled || locationReqIdRef.current !== reqId) return;
              settled = true;
              window.clearTimeout(safetyTimer);
              void fallbackToApproxOrDefault(
                level,
                '위치 권한이 꺼져 있거나 응답이 지연되었어요. 아래에서 지역을 고르거나 학교 이름을 검색해 보세요.',
                reqId
              );
            },
            {
              enableHighAccuracy: false,
              timeout: gpsTimeoutMs,
              maximumAge: 120000,
            }
          );
        } catch {
          if (!settled && locationReqIdRef.current === reqId) {
            settled = true;
            window.clearTimeout(safetyTimer);
            void fallbackToApproxOrDefault(
              level,
              '위치 기능을 사용할 수 없어 아래에서 지역을 고르거나 학교 이름을 검색해 보세요.',
              reqId
            );
          }
        }
      };

      // If browser reports permission is already denied on auto-load, skip waiting and fall back immediately
      if (!isManualRetry && navigator.permissions && typeof navigator.permissions.query === 'function') {
        navigator.permissions
          .query({ name: 'geolocation' as PermissionName })
          .then((perm) => {
            if (locationReqIdRef.current !== reqId) return;
            if (perm.state === 'denied') {
              void fallbackToApproxOrDefault(
                level,
                '위치 권한이 차단되어 있어요. 아래에서 지역을 고르거나 학교 이름을 검색해 보세요.',
                reqId
              );
            } else {
              startGeolocation();
            }
          })
          .catch(() => {
            if (locationReqIdRef.current === reqId) startGeolocation();
          });
      } else {
        startGeolocation();
      }
    },
    [fallbackToApproxOrDefault, loadNearbyByCoords]
  );

  // Initial foreground location lookup on mount
  useEffect(() => {
    requestForegroundLocation('전체', false);
    return () => {
      locationAbortRef.current?.abort();
      searchAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dedicated, race-free School Search & Region Filter effect
  const compactQuery = query.trim().replace(/\s+/g, '');
  const isRegionMode = selectedRegionLabel !== null;
  const isSearchMode = isRegionMode ? true : compactQuery.length >= 2;

  useEffect(() => {
    const trimmed = query.trim();
    const compact = trimmed.replace(/\s+/g, '');

    if (!selectedRegionLabel && compact.length < 2) {
      searchAbortRef.current?.abort();
      setIsSearching(false);
      return;
    }

    const reqId = ++searchReqIdRef.current;
    const delayMs = searchTrigger > 0 || (selectedRegionLabel && compact.length === 0) ? 0 : 50;
    setIsSearching(true);

    const timer = window.setTimeout(async () => {
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      try {
        const res = await schoolService.searchSchools(
          trimmed,
          levelFilter,
          controller.signal,
          selectedRegionLabel
        );
        if (searchReqIdRef.current !== reqId) return;
        setSearchResults(res.data);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (searchReqIdRef.current !== reqId) return;
        setSearchResults([]);
      } finally {
        if (searchReqIdRef.current === reqId) {
          setIsSearching(false);
        }
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [query, levelFilter, selectedRegionLabel, searchTrigger]);

  const handleSelectSchool = (school: SchoolInfo) => {
    setSelectedSchool(school);
    const maxGrade = school.level === '초등학교' ? 6 : 3;
    if (grade > maxGrade) setGrade(1);
    setStep('class');
  };

  const handleSubmit = () => {
    if (!selectedSchool) return;
    onComplete({
      school: selectedSchool,
      grade,
      classNum,
    });
  };

  const handleGoogleLoginClick = async () => {
    if (!onGoogleSignIn) return;
    setGoogleBusy(true);
    try {
      await onGoogleSignIn();
    } finally {
      setGoogleBusy(false);
    }
  };

  const maxGrades = selectedSchool?.level === '초등학교' ? 6 : 3;
  const grades = Array.from({ length: maxGrades }, (_, i) => i + 1);
  const classes = Array.from({ length: 15 }, (_, i) => i + 1);
  const activeResults = isSearchMode ? searchResults : nearbyResults;
  const activeLoading = isSearchMode ? isSearching : isLocating;

  return (
    <div className="min-h-screen w-full bg-white md:bg-[#F2F4F6] dark:bg-[#121212] flex flex-col md:items-center md:justify-center md:p-8">
      <div className="min-h-screen md:min-h-0 w-full max-w-md md:max-w-xl mx-auto bg-white dark:bg-[#18181A] md:rounded-[32px] md:shadow-[0_12px_40px_rgba(0,0,0,0.06)] dark:md:shadow-none md:border md:border-[#ECEEF1] dark:md:border-[#262629] flex flex-col relative overflow-hidden">
        {/* Minimal Open Header */}
        <header className="sticky top-0 z-20 bg-white/90 dark:bg-[#18181A]/90 backdrop-blur-md px-5 md:px-7 pt-5 pb-2 flex items-center justify-between">
          {step === 'class' ? (
            <button
              type="button"
              onClick={() => setStep('school')}
              className="min-w-[40px] min-h-[40px] -ml-2 flex items-center justify-center rounded-full text-[#191F28] dark:text-[#F2F4F6] hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-all"
              aria-label="학교 다시 선택"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : isModal && onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="min-w-[40px] min-h-[40px] -ml-2 flex items-center justify-center rounded-full text-[#191F28] dark:text-[#F2F4F6] hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-all"
              aria-label="닫기"
            >
              <X className="w-5 h-5" />
            </button>
          ) : (
            <span className="text-[16px] font-extrabold tracking-tight text-[#3182F6]">
              스쿨데이
            </span>
          )}

          <div className="flex items-center gap-2.5">
            {showWebGuide && onOpenWebGuide && (
              <button
                type="button"
                onClick={onOpenWebGuide}
                className="h-8 px-2.5 rounded-xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] text-[12px] font-bold flex items-center gap-1 active:scale-95 transition-transform"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>사용·설치 안내</span>
              </button>
            )}
            <div
              className="flex items-center gap-1.5"
              aria-label={`2단계 중 ${step === 'school' ? 1 : 2}단계`}
            >
              <span
                className={`h-1.5 rounded-full transition-all ${
                  step === 'school'
                    ? 'w-5 bg-[#3182F6]'
                    : 'w-1.5 bg-[#E5E8EB] dark:bg-[#3A3A3C]'
                }`}
              />
              <span
                className={`h-1.5 rounded-full transition-all ${
                  step === 'class'
                    ? 'w-5 bg-[#3182F6]'
                    : 'w-1.5 bg-[#E5E8EB] dark:bg-[#3A3A3C]'
                }`}
              />
            </div>
          </div>
        </header>

        {/* Open, Calm Content */}
        <main className="flex-1 px-6 md:px-8 pb-28 md:pb-8">
          {step === 'school' ? (
            <div className="animate-tab-enter pt-6 md:pt-4">
              <h1 className="text-[26px] leading-[1.36] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6] whitespace-pre-line">
                {isModal ? '어느 학교로\n바꿀까요?' : '어느 학교에\n다니고 있나요?'}
              </h1>
              <p className="mt-2 text-[14.5px] text-[#8B95A1]">
                {isModal
                  ? '학교와 학년·반을 선택하면 바로 바뀌어요'
                  : '로그인 없이 학교만 고르면 급식·시간표·할 일을 바로 쓸 수 있어요'}
              </p>

              {!isModal && isSignedIn && (
                <div className="mt-4 px-3.5 py-2.5 rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[13px] font-semibold text-[#1B64DA] dark:text-[#8BB8FF] flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>
                    {signedInName ? `${signedInName}님 로그인됨` : '로그인됨'} · 아래에서 학교를 선택해 주세요
                  </span>
                </div>
              )}

              {!isModal && !isSignedIn && (
                <div className="mt-4 p-3 rounded-2xl bg-[#F5F9FF] dark:bg-[#182233] border border-[#DCEAFE] dark:border-[#243652] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold text-[#1B64DA] dark:text-[#8BB8FF]">
                      비회원 메뉴 바로 이용 가능
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-[#4E5968] dark:text-[#98A2B3] truncate">
                      급식 · 공지 · 시간표 · 할 일 모두 로그인 없이 무료
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const starter = activeResults[0];
                      if (starter) {
                        onComplete({
                          school: starter,
                          grade: starter.level === '초등학교' ? 4 : 1,
                          classNum: 1,
                        });
                      } else {
                        setStep('school');
                      }
                    }}
                    disabled={activeResults.length === 0}
                    className="shrink-0 h-[34px] px-3 rounded-xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[12px] font-bold active:scale-95 transition-all disabled:opacity-45"
                  >
                    바로 시작
                  </button>
                </div>
              )}

              {/* Soft Filled Search Input */}
              <div className="relative mt-6">
                <Search className="w-[18px] h-[18px] text-[#8B95A1] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setSearchTrigger(0);
                    setQuery(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      (selectedRegionLabel || query.trim().replace(/\s+/g, '').length >= 2)
                    ) {
                      e.preventDefault();
                      setSearchTrigger((n) => n + 1);
                    }
                  }}
                  enterKeyHint="search"
                  placeholder={
                    selectedRegionLabel
                      ? `${selectedRegionLabel} 지역 학교 검색 (예: 중앙고, 초성)`
                      : '학교 이름 또는 초성 검색 (예: 경기고, ㄱㄱㄱ)'
                  }
                  className="w-full h-[52px] pl-11 pr-11 rounded-2xl bg-[#F2F4F6] dark:bg-[#242427] text-[15.5px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]/30 transition-all"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setLevelFilter('전체');
                    }}
                    aria-label="검색어 지우기"
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full text-[#8B95A1] hover:text-[#4E5968]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              {!selectedRegionLabel && compactQuery.length === 1 && (
                <p className="mt-2 px-1 text-[12px] text-[#8B95A1]">
                  한 글자 더 입력하거나 아래 지역을 고르면 바로 검색해요
                </p>
              )}

              {/* Level Filter — works in BOTH Nearby, Region & Search modes */}
              <div className="mt-3 flex gap-1.5">
                {LEVEL_FILTERS.map((lv) => {
                  const active = levelFilter === lv;
                  return (
                    <button
                      key={lv}
                      type="button"
                      onClick={() => {
                        setLevelFilter(lv);
                        if (!isSearchMode) {
                          if (coordsRef.current) {
                            void loadNearbyByCoords(
                              coordsRef.current.lat,
                              coordsRef.current.lon,
                              lv
                            );
                          } else {
                            const reqId = ++locationReqIdRef.current;
                            void schoolService.searchSchools('', lv).then((res) => {
                              if (locationReqIdRef.current === reqId) {
                                setNearbyResults(res.data.slice(0, 5));
                              }
                            });
                          }
                        }
                      }}
                      className={`flex-1 h-[34px] rounded-xl text-[12.5px] font-semibold whitespace-nowrap transition-all ${
                        active
                          ? 'bg-[#191F28] dark:bg-[#F2F4F6] text-white dark:text-[#121212]'
                          : 'bg-[#F2F4F6] dark:bg-[#242427] text-[#6B7684] dark:text-[#98A2B3]'
                      }`}
                    >
                      {lv}
                    </button>
                  );
                })}
              </div>

              {/* Region Filter Bar — ALWAYS visible so selecting a region strictly filters schools in that region */}
              <div className="mt-2.5 flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRegionLabel(null);
                    if (compactQuery.length < 2) {
                      if (coordsRef.current) {
                        void loadNearbyByCoords(
                          coordsRef.current.lat,
                          coordsRef.current.lon,
                          levelFilter
                        );
                      } else {
                        requestForegroundLocation(levelFilter, false);
                      }
                    }
                  }}
                  className={`shrink-0 h-[30px] px-2.5 rounded-lg text-[12px] font-semibold active:scale-95 transition-all ${
                    selectedRegionLabel === null
                      ? 'bg-[#191F28] dark:bg-[#F2F4F6] text-white dark:text-[#121212]'
                      : 'bg-[#F2F4F6] dark:bg-[#242427] hover:bg-[#E5E8EB] dark:hover:bg-[#2E2E32] text-[#4E5968] dark:text-[#C5CCD4]'
                  }`}
                >
                  {compactQuery.length >= 2 ? '전국' : '내 주변'}
                </button>
                {QUICK_REGION_CENTERS.map((reg) => {
                  const isActiveRegion = selectedRegionLabel === reg.label;
                  return (
                    <button
                      key={reg.label}
                      type="button"
                      onClick={() => {
                        setSelectedRegionLabel(reg.label);
                        setLocationNotice(null);
                      }}
                      className={`shrink-0 h-[30px] px-2.5 rounded-lg text-[12px] font-semibold active:scale-95 transition-all ${
                        isActiveRegion
                          ? 'bg-[#3182F6] text-white'
                          : 'bg-[#F2F4F6] dark:bg-[#242427] hover:bg-[#E5E8EB] dark:hover:bg-[#2E2E32] text-[#4E5968] dark:text-[#C5CCD4]'
                      }`}
                    >
                      {reg.label}
                    </button>
                  );
                })}
              </div>

              {/* Borderless, Spacious Nearby / Region / Search School List */}
              <section className="mt-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[13px] font-bold text-[#6B7684] dark:text-[#98A2B3] flex items-center gap-1.5">
                    {isSearchMode ? (
                      <>
                        <span>
                          {selectedRegionLabel
                            ? compactQuery.length > 0
                              ? `${selectedRegionLabel} 검색 결과 ${searchResults.length}곳`
                              : `${selectedRegionLabel} 지역 학교 ${searchResults.length}곳`
                            : isSearching && searchResults.length === 0
                              ? '학교 검색 중...'
                              : `검색 결과 ${searchResults.length}곳`}
                        </span>
                        {isSearching && searchResults.length > 0 && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3182F6]" />
                        )}
                      </>
                    ) : (
                      locationLabel
                    )}
                  </span>

                  {!isSearchMode ? (
                    <button
                      type="button"
                      onClick={() => requestForegroundLocation(levelFilter, true)}
                      disabled={isLocating}
                      className="flex items-center gap-1 text-[12.5px] font-semibold text-[#3182F6] disabled:opacity-50 active:opacity-70 transition-opacity"
                    >
                      {isLocating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Crosshair className="w-3.5 h-3.5" />
                      )}
                      <span>{isLocating ? '찾는 중' : '내 위치 다시 찾기'}</span>
                    </button>
                  ) : selectedRegionLabel ? (
                    <button
                      type="button"
                      onClick={() => setSelectedRegionLabel(null)}
                      className="text-[12.5px] font-semibold text-[#3182F6] active:opacity-70"
                    >
                      지역 해제
                    </button>
                  ) : null}
                </div>

                {!isSearchMode && locationNotice && (
                  <p className="mb-3 text-[12px] leading-relaxed text-[#6B7684] dark:text-[#98A2B3]">
                    {locationNotice}
                  </p>
                )}

                {activeLoading && activeResults.length === 0 ? (
                  <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-[#8B95A1]">
                    <Loader2 className="w-5 h-5 animate-spin text-[#3182F6]" />
                    <span className="text-[13.5px] font-medium">
                      {isSearchMode ? '학교를 찾고 있어요' : '가까운 학교를 찾고 있어요'}
                    </span>
                  </div>
                ) : activeResults.length === 0 ? (
                  <div className="py-10 text-center">
                    <p className="text-[15px] font-semibold text-[#4E5968] dark:text-[#B0B8C1]">
                      {selectedRegionLabel
                        ? `${selectedRegionLabel} 지역에서 일치하는 학교가 없어요`
                        : '일치하는 학교가 없어요'}
                    </p>
                    <p className="mt-1 text-[13px] text-[#8B95A1]">
                      학교 이름을 다시 확인하거나 다른 지역을 선택해 보세요
                    </p>
                    {isSearchMode && (
                      <div className="mt-3 flex items-center justify-center gap-2">
                        {selectedRegionLabel && compactQuery.length >= 2 && (
                          <button
                            type="button"
                            onClick={() => setSelectedRegionLabel(null)}
                            className="h-9 px-4 rounded-xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[13px] font-semibold text-[#3182F6] active:scale-95 transition-transform"
                          >
                            전국에서 찾기
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSearchTrigger((n) => n + 1)}
                          className="h-9 px-4 rounded-xl bg-[#F2F4F6] dark:bg-[#242427] text-[13px] font-semibold text-[#4E5968] dark:text-[#C5CCD4] active:scale-95 transition-transform"
                        >
                          다시 검색
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <ul className="space-y-2 max-h-[300px] overflow-y-auto">
                    {activeResults.map((school) => {
                      const isSelected = selectedSchool?.schoolCode === school.schoolCode;
                      const distText = formatDistance(school.distanceKm);
                      return (
                        <li key={`${school.atptCode}-${school.schoolCode}`}>
                          <button
                            type="button"
                            onClick={() => handleSelectSchool(school)}
                            className="w-full px-4 py-3.5 rounded-2xl bg-[#F7F8FA] dark:bg-[#242427] hover:bg-[#EFF2F6] dark:hover:bg-[#2C2C30] active:scale-[0.99] flex items-center justify-between gap-3 text-left transition-all"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-[15.5px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate">
                                  {school.schoolName}
                                </span>
                                {distText && (
                                  <span className="text-[12px] font-semibold text-[#3182F6] tabular-nums shrink-0">
                                    {distText}
                                  </span>
                                )}
                                {isSelected && (
                                  <Check className="w-4 h-4 text-[#3182F6] shrink-0" />
                                )}
                              </div>
                              <p className="mt-0.5 text-[12.5px] text-[#8B95A1] truncate">
                                {school.region} · {school.address}
                              </p>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[#C5CCD4] dark:text-[#555558] shrink-0" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Returning / new user quick sync options (Optional) */}
              {!isModal && !isSignedIn && (onGoogleSignIn || onOpenCustomAuth) && (
                <div className="mt-7 pt-5 border-t border-[#F2F4F6] dark:border-[#262629] space-y-2">
                  <p className="text-[12px] font-semibold text-[#8B95A1] mb-2">
                    선택 사항 · 다른 기기와 데이터를 동기화하려면
                  </p>
                  {onOpenCustomAuth && (
                    <button
                      type="button"
                      onClick={onOpenCustomAuth}
                      className="w-full h-[46px] rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] hover:bg-[#DCEAFE] dark:hover:bg-[#223554] text-[13.5px] font-bold text-[#3182F6] flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
                    >
                      <KeyRound className="w-4 h-4" />
                      <span>아이디 · 4자리 비밀번호로 로그인 / 가입</span>
                    </button>
                  )}
                  {onGoogleSignIn && (
                    <button
                      type="button"
                      disabled={googleBusy}
                      onClick={handleGoogleLoginClick}
                      className="w-full h-[46px] rounded-2xl bg-[#F7F8FA] dark:bg-[#242427] hover:bg-[#EFF2F6] dark:hover:bg-[#2C2C30] text-[13.5px] font-bold text-[#333D4B] dark:text-[#D1D6DB] flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-60"
                    >
                      <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                        />
                      </svg>
                      <span>
                        {googleBusy ? '구글 계정 연결 중...' : '구글 로그인으로 기존 데이터 불러오기'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="animate-tab-enter pt-6 md:pt-4">
              <p className="text-[14px] font-bold text-[#3182F6]">
                {selectedSchool?.schoolName}
              </p>
              <h1 className="mt-1 text-[26px] leading-[1.36] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6]">
                몇 학년 몇 반인가요?
              </h1>

              {/* Grade Selector */}
              <section className="mt-7 mb-6">
                <h2 className="text-[13.5px] font-bold text-[#6B7684] dark:text-[#98A2B3] mb-3">
                  학년
                </h2>
                <div className="grid grid-cols-3 gap-2.5">
                  {grades.map((g) => {
                    const active = grade === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGrade(g)}
                        className={`h-[50px] rounded-2xl text-[15px] font-bold tabular-nums transition-all active:scale-95 ${
                          active
                            ? 'bg-[#3182F6] text-white shadow-sm shadow-[#3182F6]/25'
                            : 'bg-[#F2F4F6] dark:bg-[#242427] text-[#333D4B] dark:text-[#D1D6DB]'
                        }`}
                      >
                        {g}학년
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Class Selector */}
              <section>
                <h2 className="text-[13.5px] font-bold text-[#6B7684] dark:text-[#98A2B3] mb-3">
                  반
                </h2>
                <div className="grid grid-cols-5 gap-2">
                  {classes.map((c) => {
                    const active = classNum === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setClassNum(c)}
                        className={`h-[46px] rounded-2xl text-[14.5px] font-bold tabular-nums transition-all active:scale-95 ${
                          active
                            ? 'bg-[#3182F6] text-white shadow-sm shadow-[#3182F6]/25'
                            : 'bg-[#F2F4F6] dark:bg-[#242427] text-[#333D4B] dark:text-[#D1D6DB]'
                        }`}
                      >
                        {c}반
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Tablet inline CTA */}
              {selectedSchool && (
                <button
                  type="button"
                  onClick={handleSubmit}
                  className="hidden md:block w-full h-[54px] mt-8 rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[16px] font-bold shadow-lg shadow-[#3182F6]/25 active:scale-[0.98] transition-all"
                >
                  {selectedSchool.schoolName} {grade}학년 {classNum}반으로{' '}
                  {isModal ? '변경하기' : '시작하기'}
                </button>
              )}
            </div>
          )}
        </main>

        {/* Mobile Bottom Sticky CTA on Step 2 */}
        {step === 'class' && selectedSchool && (
          <div className="md:hidden fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md px-6 py-4 pb-safe bg-gradient-to-t from-white via-white to-transparent dark:from-[#18181A] dark:via-[#18181A] z-30">
            <button
              type="button"
              onClick={handleSubmit}
              className="w-full h-[54px] rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[16px] font-bold shadow-lg shadow-[#3182F6]/25 active:scale-[0.98] transition-all"
            >
              {selectedSchool.schoolName} {grade}학년 {classNum}반으로{' '}
              {isModal ? '변경하기' : '시작하기'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
