import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Heart,
  Info,
  Plus,
  Share2,
  ShieldAlert,
  Sunrise,
  Sun,
  Moon,
  X,
} from 'lucide-react';
import { MealInfo, SchoolInfo } from '../types/school';
import { schoolService } from '../services/schoolService';
import { ALLERGY_MAP } from '../data/fallbackData';
import {
  addDays,
  formatKoreanDate,
  getKoreanDayName,
  getWeekDates,
  toDateString,
} from '../utils/dateUtils';
import { BottomSheet } from '../components/BottomSheet';
import { StaleDataBadge } from '../components/StaleDataBadge';
import { getImportantDishIndices } from '../utils/mealUtils';
import { exportMealShareCard } from '../utils/shareCardUtils';

const QUICK_FAVORITE_FOODS = [
  '돈까스',
  '치킨',
  '떡볶이',
  '마라탕',
  '제육',
  '피자',
  '파스타',
  '스테이크',
  '닭강정',
  '초코',
];

interface MealViewProps {
  school: SchoolInfo;
  userAllergies: number[];
  favoriteFoods?: string[];
  customHomepageUrl?: string;
  cacheVersion?: number;
  onSaveUserAllergies: (codes: number[]) => void;
  onSaveFavoriteFoods?: (foods: string[]) => void;
  onShowToast?: (message: string) => void;
}

export const MealView: React.FC<MealViewProps> = ({
  school,
  userAllergies,
  favoriteFoods = [],
  customHomepageUrl = '',
  cacheVersion = 0,
  onSaveUserAllergies,
  onSaveFavoriteFoods,
  onShowToast,
}) => {
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const selectedYear = selectedDate.getFullYear();
  const selectedMonth = selectedDate.getMonth() + 1;
  const monthKey = `${school.schoolCode}:${selectedYear}-${selectedMonth}`;

  const [monthMeals, setMonthMeals] = useState<MealInfo[]>(() => {
    const cached = schoolService.peekMonthMeals(school, selectedYear, selectedMonth);
    return cached ? cached.data : [];
  });
  const [loadedMonthKey, setLoadedMonthKey] = useState<string>(() => {
    const cached = schoolService.peekMonthMeals(school, selectedYear, selectedMonth);
    return cached ? monthKey : '';
  });
  const [mealSource, setMealSource] = useState<'neis' | 'school_web' | 'sample'>(() => {
    const cached = schoolService.peekMonthMeals(school, selectedYear, selectedMonth);
    return cached ? cached.source : 'neis';
  });
  const [isStale, setIsStale] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(() => {
    return !schoolService.peekMonthMeals(school, selectedYear, selectedMonth);
  });
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const [expandedDetailCode, setExpandedDetailCode] = useState<string | null>(null);
  const [allergySheetOpen, setAllergySheetOpen] = useState(false);
  const [favoriteSheetOpen, setFavoriteSheetOpen] = useState(false);
  const [favoriteInput, setFavoriteInput] = useState('');
  const [sharingMealCode, setSharingMealCode] = useState<string | null>(null);

  const lowerFavorites = favoriteFoods.map((f) => f.trim().toLowerCase()).filter(Boolean);
  const isFavoriteDish = (name: string) =>
    lowerFavorites.some((kw) => name.toLowerCase().includes(kw));

  const toggleFavoriteFood = (word: string) => {
    const clean = word.trim();
    if (!clean || !onSaveFavoriteFoods) return;
    if (favoriteFoods.includes(clean)) {
      onSaveFavoriteFoods(favoriteFoods.filter((f) => f !== clean));
    } else if (favoriteFoods.length < 12) {
      onSaveFavoriteFoods([...favoriteFoods, clean]);
    }
  };

  const handleAddFavoriteInput = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = favoriteInput.trim();
    if (!clean || !onSaveFavoriteFoods) return;
    if (!favoriteFoods.includes(clean)) {
      onSaveFavoriteFoods([...favoriteFoods, clean].slice(0, 12));
    }
    setFavoriteInput('');
  };

  const handleShareMeal = async (meal: MealInfo) => {
    if (sharingMealCode) return;
    setSharingMealCode(meal.mealCode);
    try {
      const mode = await exportMealShareCard(
        school.schoolName,
        formatKoreanDate(selectedDate),
        meal,
        favoriteFoods
      );
      onShowToast?.(mode === 'shared' ? '급식 카드를 공유했어요' : '급식 이미지 카드를 저장했어요');
    } catch {
      onShowToast?.('이미지 저장 중 오류가 발생했어요');
    } finally {
      setSharingMealCode(null);
    }
  };

  const touchStartX = useRef<number | null>(null);
  const todayStr = toDateString(new Date());
  const selectedStr = toDateString(selectedDate);
  const weekDates = getWeekDates(selectedDate);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const forceRefresh = reloadTick > 0;
    const peeked = forceRefresh
      ? null
      : schoolService.peekMonthMeals(school, selectedYear, selectedMonth);

    // 1) Instant SWR render from localStorage cache (0ms, zero spinner)
    if (peeked) {
      setMonthMeals(peeked.data);
      setLoadedMonthKey(monthKey);
      setMealSource(peeked.source);
      setLoading(false);
    } else if (loadedMonthKey !== monthKey || forceRefresh) {
      if (forceRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
    }

    schoolService
      .fetchMonthMeals(school, selectedYear, selectedMonth, customHomepageUrl, {
        forceRefresh,
        signal: controller.signal,
        onRevalidated: (fresh) => {
          if (cancelled) return;
          if (fresh.source !== 'sample') {
            setMonthMeals(fresh.data);
            setLoadedMonthKey(monthKey);
            setMealSource(fresh.source);
          }
          setIsStale(Boolean(fresh.isStale));
        },
      })
      .then((res) => {
        if (cancelled) return;
        setMonthMeals(res.data);
        setLoadedMonthKey(monthKey);
        setMealSource(res.source);
        setIsStale(Boolean(res.isStale));
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setRefreshing(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [school, selectedYear, selectedMonth, monthKey, customHomepageUrl, reloadTick, cacheVersion]);

  const meals = monthMeals.filter((m) => m.date === selectedStr);

  const moveDay = (offset: number) => {
    setSelectedDate((prev) => addDays(prev, offset));
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const diff = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(diff) > 52) {
      moveDay(diff > 0 ? -1 : 1);
    }
  };

  const toggleAllergy = (code: number) => {
    if (userAllergies.includes(code)) {
      onSaveUserAllergies(userAllergies.filter((c) => c !== code));
    } else {
      onSaveUserAllergies([...userAllergies, code].sort((a, b) => a - b));
    }
  };

  const getMealIcon = (mealCode: '1' | '2' | '3') => {
    if (mealCode === '1') return <Sunrise className="w-4 h-4 text-[#FF9500]" />;
    if (mealCode === '3') return <Moon className="w-4 h-4 text-[#6366F1]" />;
    return <Sun className="w-4 h-4 text-[#3182F6]" />;
  };

  return (
    <div
      className="animate-tab-enter pb-24 md:pb-12"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Header */}
      <header className="sticky top-0 z-30 bg-[#F2F4F6]/92 dark:bg-[#121212]/92 backdrop-blur-lg px-5 md:px-2 pt-4 md:pt-6 pb-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[20px] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6]">
              급식 식단표
            </h1>
            <p className="text-[12.5px] text-[#6B7684] dark:text-[#98A2B3] mt-0.5">
              {school.schoolName}
              {!loading && meals.length > 0 && (
                <>
                  <span className="mx-1.5 text-[#D1D6DB] dark:text-[#48484A]">·</span>
                  <span>
                    {mealSource === 'neis'
                      ? '나이스 식단'
                      : mealSource === 'school_web'
                        ? '학교 공식 홈페이지 식단'
                        : '예시 식단'}
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {onSaveFavoriteFoods && (
              <button
                type="button"
                onClick={() => setFavoriteSheetOpen(true)}
                className={`min-h-[38px] px-3 rounded-xl text-[12.5px] font-semibold flex items-center gap-1.5 active:scale-95 transition-all ${
                  favoriteFoods.length > 0
                    ? 'bg-[#FFF0F3] dark:bg-[#381B22] text-[#E11D48] dark:text-[#FDA4AF]'
                    : 'bg-white dark:bg-[#1E1E1E] text-[#4E5968] dark:text-[#B0B8C1] shadow-xs dark:shadow-none'
                }`}
              >
                <Heart className="w-3.5 h-3.5" fill={favoriteFoods.length > 0 ? 'currentColor' : 'none'} />
                <span>최애{favoriteFoods.length > 0 ? ` ${favoriteFoods.length}` : ''}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setAllergySheetOpen(true)}
              className={`min-h-[38px] px-3 rounded-xl text-[12.5px] font-semibold flex items-center gap-1.5 active:scale-95 transition-all ${
                userAllergies.length > 0
                  ? 'bg-[#FFF5E5] dark:bg-[#352815] text-[#CC7700] dark:text-[#FFB340]'
                  : 'bg-white dark:bg-[#1E1E1E] text-[#4E5968] dark:text-[#B0B8C1] shadow-xs dark:shadow-none'
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
              <span>
                알레르기{userAllergies.length > 0 ? ` ${userAllergies.length}` : ' 설정'}
              </span>
            </button>
          </div>
        </div>

        {/* Date Controls & Weekly Strip */}
        <div className="mt-3.5 bg-white dark:bg-[#1E1E1E] rounded-3xl p-3.5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={() => moveDay(-7)}
              aria-label="이전 주"
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#4E5968] dark:text-[#B0B8C1] hover:bg-[#F2F4F6] dark:hover:bg-[#2C2C2E] active:scale-90 transition-all"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2">
              <span className="text-[15px] font-bold text-[#191F28] dark:text-[#F2F4F6] tabular-nums">
                {formatKoreanDate(selectedDate)}
              </span>
              {selectedStr !== todayStr && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(new Date())}
                  className="px-2 py-0.5 rounded-md bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] text-[11.5px] font-bold"
                >
                  오늘
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => moveDay(7)}
              aria-label="다음 주"
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#4E5968] dark:text-[#B0B8C1] hover:bg-[#F2F4F6] dark:hover:bg-[#2C2C2E] active:scale-90 transition-all"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1">
            {weekDates.map((d) => {
              const dStr = toDateString(d);
              const isSelected = dStr === selectedStr;
              const isToday = dStr === todayStr;
              const isWeekend = d.getDay() === 0 || d.getDay() === 6;
              const hasFavOnDay =
                lowerFavorites.length > 0 &&
                monthMeals.some(
                  (m) => m.date === dStr && m.dishes.some((dish) => isFavoriteDish(dish.name))
                );
              return (
                <button
                  key={dStr}
                  type="button"
                  onClick={() => setSelectedDate(d)}
                  className={`relative py-2 rounded-2xl flex flex-col items-center justify-center gap-1 transition-all active:scale-95 ${
                    isSelected
                      ? 'bg-[#3182F6] text-white shadow-sm shadow-[#3182F6]/30'
                      : isToday
                        ? 'bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6]'
                        : 'text-[#4E5968] dark:text-[#B0B8C1] hover:bg-[#F2F4F6] dark:hover:bg-[#2A2A2D]'
                  }`}
                >
                  <span
                    className={`text-[11px] font-medium ${
                      isSelected
                        ? 'text-white/85'
                        : isWeekend
                          ? 'text-[#F04452]'
                          : 'text-[#8B95A1]'
                    }`}
                  >
                    {getKoreanDayName(d)}
                  </span>
                  <span className="text-[14px] font-bold tabular-nums">{d.getDate()}</span>
                  {hasFavOnDay && (
                    <span
                      aria-label="최애 메뉴 있는 날"
                      className={`w-1.5 h-1.5 rounded-full ${
                        isSelected ? 'bg-white' : 'bg-[#F43F5E]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Meal List */}
      <div className="px-4 md:px-2 mt-2 space-y-3.5">
        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => moveDay(-1)}
            className="text-[12.5px] font-semibold text-[#6B7684] dark:text-[#98A2B3] flex items-center gap-1 py-1 active:opacity-70"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>어제</span>
          </button>
          <span className="text-[11.5px] text-[#8B95A1]">좌우로 스와이프해 날짜를 넘겨보세요</span>
          <button
            type="button"
            onClick={() => moveDay(1)}
            className="text-[12.5px] font-semibold text-[#6B7684] dark:text-[#98A2B3] flex items-center gap-1 py-1 active:opacity-70"
          >
            <span>내일</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {isStale && (
          <StaleDataBadge
            refreshing={refreshing}
            onRefresh={() => setReloadTick((n) => n + 1)}
          />
        )}

        {loading ? (
          <div className="space-y-3">
            {[1, 2].map((skeleton) => (
              <div
                key={skeleton}
                className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 animate-pulse space-y-3"
              >
                <div className="h-5 w-24 bg-[#E5E8EB] dark:bg-[#2C2C2E] rounded-lg" />
                <div className="space-y-2">
                  <div className="h-4 w-44 bg-[#F2F4F6] dark:bg-[#262629] rounded" />
                  <div className="h-4 w-36 bg-[#F2F4F6] dark:bg-[#262629] rounded" />
                  <div className="h-4 w-48 bg-[#F2F4F6] dark:bg-[#262629] rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : meals.length === 0 ? (
          <div className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-8 text-center shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none">
            <p className="text-[16px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
              등록된 급식 정보가 없어요
            </p>
            <p className="mt-1.5 text-[13.5px] text-[#8B95A1]">
              주말·공휴일이거나 학교 급식이 미실시되는 날입니다.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const day = selectedDate.getDay();
                  const backOffset = day === 0 ? -2 : day === 1 ? -3 : -1;
                  setSelectedDate(addDays(selectedDate, backOffset));
                }}
                className="px-4 h-[42px] rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#333D4B] dark:text-[#D1D6DB] text-[13.5px] font-bold active:scale-95 transition-transform"
              >
                이전 평일 식단 보기
              </button>
              <button
                type="button"
                onClick={() => {
                  const day = selectedDate.getDay();
                  const fwdOffset = day === 5 ? 3 : day === 6 ? 2 : 1;
                  setSelectedDate(addDays(selectedDate, fwdOffset));
                }}
                className="px-4 h-[42px] rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] text-[13.5px] font-bold active:scale-95 transition-transform"
              >
                다음 등교일 식단 보기
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            {mealSource === 'sample' && (
              <div className="px-4 py-3 rounded-2xl bg-[#FFF6E5] dark:bg-[#352815] text-[12.5px] font-medium text-[#A85A00] dark:text-[#FFC466] flex items-center gap-2">
                <Info className="w-4 h-4 shrink-0" />
                <span>
                  이 날짜의 {school.schoolName} 공식 식단을 불러오지 못해 임시 식단을 보여드리고 있어요. 공지 탭의 ‘주소 설정’에서 학교 홈페이지를 연결해 보세요.
                </span>
              </div>
            )}
            <div className="space-y-3.5 md:space-y-0 md:grid md:grid-cols-2 md:gap-4 md:items-start">
            {meals.map((meal) => {
            const isExpanded = expandedDetailCode === meal.mealCode;
            const mealAllergies = Array.from(
              new Set(meal.dishes.flatMap((d) => d.allergyCodes))
            ).sort((a, b) => a - b);

            const matchedUserAllergies = mealAllergies.filter((c) =>
              userAllergies.includes(c)
            );

            return (
              <article
                key={`${meal.date}-${meal.mealCode}`}
                className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 shadow-[0_2px_14px_rgba(0,0,0,0.035)] dark:shadow-none"
              >
                <div className="flex items-center justify-between pb-3.5 border-b border-[#F2F4F6] dark:border-[#2C2C2E]">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-[#F2F4F6] dark:bg-[#2A2A2D] flex items-center justify-center">
                      {getMealIcon(meal.mealCode)}
                    </div>
                    <h2 className="text-[17px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                      {meal.mealType}
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    {meal.calories && (
                      <span className="text-[13.5px] font-bold text-[#3182F6] tabular-nums">
                        {meal.calories}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleShareMeal(meal)}
                      disabled={sharingMealCode === meal.mealCode}
                      aria-label="급식 이미지 카드 저장"
                      className="h-8 px-2.5 rounded-xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[12px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] flex items-center gap-1 active:scale-95 transition-transform disabled:opacity-50"
                    >
                      <Share2 className="w-3.5 h-3.5 text-[#3182F6]" />
                      <span>공유</span>
                    </button>
                  </div>
                </div>

                {matchedUserAllergies.length > 0 && (
                  <div className="mt-3 px-3.5 py-2.5 rounded-2xl bg-[#FFF6E5] dark:bg-[#352815] flex items-center gap-2 text-[12.5px] font-semibold text-[#C66900] dark:text-[#FFB340]">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      내 알레르기 식품 포함:{' '}
                      {matchedUserAllergies.map((c) => ALLERGY_MAP[c]).join(', ')}
                    </span>
                  </div>
                )}

                {/* Dishes */}
                {(() => {
                  const mainDishIndices = getImportantDishIndices(meal.dishes);
                  return (
                    <ul className="mt-3.5 space-y-2.5">
                      {meal.dishes.map((dish, idx) => {
                        const hasDanger = dish.allergyCodes.some((c) =>
                          userAllergies.includes(c)
                        );
                        const isFav = isFavoriteDish(dish.name);
                        const isMain = mainDishIndices.has(idx);
                        return (
                          <li
                            key={`${dish.name}-${idx}`}
                            className="flex items-start justify-between gap-3"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              {isFav && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FFF0F3] dark:bg-[#381B22] text-[#E11D48] dark:text-[#FDA4AF] text-[10.5px] font-bold shrink-0">
                                  <Heart className="w-2.5 h-2.5" fill="currentColor" />
                                  최애
                                </span>
                              )}
                              <span
                                className={`text-[15px] leading-snug ${
                                  hasDanger
                                    ? 'font-extrabold text-[#C66900] dark:text-[#FFB340]'
                                    : isFav
                                      ? 'font-extrabold text-[#E11D48] dark:text-[#FDA4AF]'
                                      : isMain
                                        ? 'font-extrabold text-[#191F28] dark:text-[#F2F4F6]'
                                        : 'font-normal text-[#4E5968] dark:text-[#C5CCD4]'
                                }`}
                              >
                                {dish.name}
                              </span>
                            </div>
                            {dish.allergyCodes.length > 0 && (
                              <div className="flex flex-wrap justify-end gap-1 max-w-[48%] shrink-0">
                                {dish.allergyCodes.map((code) => {
                                  const isMine = userAllergies.includes(code);
                                  const label = ALLERGY_MAP[code];
                                  if (!label) return null;
                                  return (
                                    <span
                                      key={code}
                                      className={`text-[11px] font-medium px-1.5 py-0.5 rounded-md ${
                                        isMine
                                          ? 'bg-[#FF9500] text-white font-bold'
                                          : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#6B7684] dark:text-[#98A2B3]'
                                      }`}
                                    >
                                      {label}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  );
                })()}

                {/* Expandable Nutrition & Origin */}
                {(meal.nutrition || meal.origin) && (
                  <div className="mt-4 pt-3 border-t border-[#F2F4F6] dark:border-[#2C2C2E]">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedDetailCode(isExpanded ? null : meal.mealCode)
                      }
                      className="w-full flex items-center justify-between text-[12.5px] font-semibold text-[#6B7684] dark:text-[#98A2B3]"
                    >
                      <span className="flex items-center gap-1.5">
                        <Info className="w-3.5 h-3.5" />
                        <span>영양 정보 및 원산지 표시</span>
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 transition-transform ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isExpanded && (
                      <div className="mt-2.5 p-3.5 rounded-2xl bg-[#F9FAFB] dark:bg-[#262629] space-y-2 text-[12px] leading-relaxed text-[#4E5968] dark:text-[#B0B8C1]">
                        {meal.nutrition && (
                          <div>
                            <span className="font-bold text-[#191F28] dark:text-[#F2F4F6]">
                              영양정보:{' '}
                            </span>
                            {meal.nutrition}
                          </div>
                        )}
                        {meal.origin && (
                          <div>
                            <span className="font-bold text-[#191F28] dark:text-[#F2F4F6]">
                              원산지:{' '}
                            </span>
                            {meal.origin}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
            </div>
          </div>
        )}
      </div>

      {/* Personal Favorite Foods Sheet */}
      <BottomSheet
        open={favoriteSheetOpen}
        onClose={() => setFavoriteSheetOpen(false)}
        title="내 최애 급식 메뉴 설정"
        footer={
          <button
            type="button"
            onClick={() => setFavoriteSheetOpen(false)}
            className="w-full h-[48px] rounded-2xl bg-[#3182F6] text-white text-[15px] font-bold"
          >
            설정 완료 ({favoriteFoods.length}개)
          </button>
        }
      >
        <p className="text-[13.5px] text-[#6B7684] dark:text-[#98A2B3] mb-3.5">
          좋아하는 메뉴 키워드를 등록해 두면 주간 달력과 식단표에서 자동으로 표시해 드려요.
        </p>

        <form onSubmit={handleAddFavoriteInput} className="flex gap-2 mb-4">
          <input
            type="text"
            value={favoriteInput}
            onChange={(e) => setFavoriteInput(e.target.value)}
            placeholder="예: 돈까스, 떡볶이, 마라탕"
            maxLength={15}
            className="flex-1 h-[44px] px-3.5 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[14px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
          />
          <button
            type="submit"
            className="h-[44px] px-4 rounded-2xl bg-[#3182F6] text-white text-[13.5px] font-bold flex items-center gap-1 active:scale-95 transition-transform"
          >
            <Plus className="w-4 h-4" />
            <span>추가</span>
          </button>
        </form>

        {favoriteFoods.length > 0 && (
          <div className="mb-4">
            <p className="text-[12px] font-semibold text-[#8B95A1] mb-2">등록된 최애 메뉴</p>
            <div className="flex flex-wrap gap-1.5">
              {favoriteFoods.map((food) => (
                <button
                  key={food}
                  type="button"
                  onClick={() => toggleFavoriteFood(food)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FFF0F3] dark:bg-[#381B22] text-[#E11D48] dark:text-[#FDA4AF] text-[13px] font-bold"
                >
                  <span>{food}</span>
                  <X className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <p className="text-[12px] font-semibold text-[#8B95A1] mb-2">인기 메뉴 빠른 선택</p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_FAVORITE_FOODS.map((food) => {
              const selected = favoriteFoods.includes(food);
              return (
                <button
                  key={food}
                  type="button"
                  onClick={() => toggleFavoriteFood(food)}
                  className={`px-3 py-1.5 rounded-full text-[13px] font-semibold transition-all active:scale-95 ${
                    selected
                      ? 'bg-[#E11D48] text-white'
                      : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#4E5968] dark:text-[#C5CCD4]'
                  }`}
                >
                  {selected ? `♥ ${food}` : `+ ${food}`}
                </button>
              );
            })}
          </div>
        </div>
      </BottomSheet>

      {/* Personal Allergy Selector Sheet */}
      <BottomSheet
        open={allergySheetOpen}
        onClose={() => setAllergySheetOpen(false)}
        title="내 알레르기 유발 식품 설정"
        footer={
          <div className="flex gap-2">
            {userAllergies.length > 0 && (
              <button
                type="button"
                onClick={() => onSaveUserAllergies([])}
                className="px-4 h-[48px] rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[14px] font-semibold text-[#4E5968] dark:text-[#B0B8C1]"
              >
                초기화
              </button>
            )}
            <button
              type="button"
              onClick={() => setAllergySheetOpen(false)}
              className="flex-1 h-[48px] rounded-2xl bg-[#3182F6] text-white text-[15px] font-bold"
            >
              설정 완료 ({userAllergies.length}개 선택)
            </button>
          </div>
        }
      >
        <p className="text-[13.5px] text-[#6B7684] dark:text-[#98A2B3] mb-4">
          주의해야 할 식품을 선택해 두면 매일 급식 메뉴에서 자동으로 강조 표시해 드려요.
        </p>
        <div className="grid grid-cols-3 gap-2">
          {Object.entries(ALLERGY_MAP).map(([codeStr, name]) => {
            const code = Number(codeStr);
            const selected = userAllergies.includes(code);
            return (
              <button
                key={code}
                type="button"
                onClick={() => toggleAllergy(code)}
                className={`h-[44px] px-2.5 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
                  selected
                    ? 'bg-[#FF9500] text-white shadow-xs'
                    : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#333D4B] dark:text-[#D1D6DB]'
                }`}
              >
                {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                <span className="truncate">{name}</span>
              </button>
            );
          })}
        </div>
      </BottomSheet>
    </div>
  );
};
