import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Backpack,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Heart,
  Plus,
  Settings,
} from 'lucide-react';
import {
  AcademicEvent,
  CustomDDay,
  MealInfo,
  NoticeItem,
  TabKey,
  TodoItem,
  UserProfile,
  WeeklyTimetable,
} from '../types/school';
import { ALLERGY_MAP } from '../data/fallbackData';
import {
  calculateDDay,
  formatDDayLabel,
  formatKoreanDate,
  getCurrentSchoolPeriod,
  getEffectiveSchoolWeekday,
  getLiveSchoolStatus,
} from '../utils/dateUtils';
import { getImportantDishIndices } from '../utils/mealUtils';

interface HomeViewProps {
  profile: UserProfile;
  todayMeals: MealInfo[];
  todayMealsSource?: 'neis' | 'school_web' | 'sample';
  timetable: WeeklyTimetable | null;
  notices: NoticeItem[];
  customDDays: CustomDDay[];
  upcomingExams: AcademicEvent[];
  todos: TodoItem[];
  userAllergies: number[];
  favoriteFoods?: string[];
  showWebGuide: boolean;
  onOpenWebGuide: () => void;
  onOpenSchoolPicker: () => void;
  onNavigateTab: (tab: TabKey, subView?: string) => void;
  onSelectNotice: (notice: NoticeItem) => void;
  onToggleTodo: (id: string) => void;
}

const WEEKDAY_SHORT: Record<number, string> = {
  1: '월',
  2: '화',
  3: '수',
  4: '목',
  5: '금',
};

const SUBJECT_PREP_HINTS: Array<{ match: RegExp; tip: string }> = [
  { match: /체육|스포츠|운동/, tip: '체육복 · 운동화' },
  { match: /미술|조형/, tip: '미술 도구 · 스케치북' },
  { match: /음악|합창/, tip: '음악 교재 · 악기' },
  { match: /수영/, tip: '수영복 · 수모 · 수건' },
  { match: /실험|과학|물리|화학|생명/, tip: '실험복 · 과학 노트' },
  { match: /정보|코딩|컴퓨터/, tip: '실습 파일 · 필기도구' },
];

export const HomeView: React.FC<HomeViewProps> = ({
  profile,
  todayMeals,
  todayMealsSource,
  timetable,
  notices,
  customDDays,
  upcomingExams,
  todos,
  userAllergies,
  favoriteFoods = [],
  showWebGuide,
  onOpenWebGuide,
  onOpenSchoolPicker,
  onNavigateTab,
  onSelectNotice,
  onToggleTodo,
}) => {
  const [nowTick, setNowTick] = useState<Date>(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  // 마감일이 지나지 않은 필독 안내만 표시
  const activeImportant = useMemo(() => {
    const active = notices.filter(
      (n) =>
        n.isImportant &&
        (!n.requiresSubmission || !n.deadline || calculateDDay(n.deadline) >= 0)
    );
    return active[0] ?? null;
  }, [notices]);

  // 지나지 않은 가장 가까운 시험·D-Day
  const nearestDDay = useMemo(() => {
    const candidates: Array<{ title: string; date: string; diff: number }> = [
      ...customDDays.map((item) => ({
        title: item.title,
        date: item.date,
        diff: calculateDDay(item.date),
      })),
      ...upcomingExams.map((ev) => ({
        title: ev.title,
        date: ev.date,
        diff: calculateDDay(ev.date),
      })),
    ]
      .filter((x) => x.diff >= 0)
      .sort((a, b) => a.diff - b.diff);
    return candidates[0] ?? null;
  }, [customDDays, upcomingExams]);

  const lunchMeal = useMemo(() => {
    return todayMeals.find((m) => m.mealType === '중식') ?? todayMeals[0] ?? null;
  }, [todayMeals]);

  const lunchAllergyAlerts = useMemo(() => {
    if (!lunchMeal || userAllergies.length === 0) return [];
    const found = new Set<number>();
    lunchMeal.dishes.forEach((d) => {
      d.allergyCodes.forEach((c) => {
        if (userAllergies.includes(c)) found.add(c);
      });
    });
    return Array.from(found);
  }, [lunchMeal, userAllergies]);

  const { weekday, isWeekendPreview } = getEffectiveSchoolWeekday(nowTick);
  const currentPeriod = getCurrentSchoolPeriod(nowTick);
  const todayPeriods = timetable?.days[weekday] ?? [];

  const liveStatus = useMemo(
    () => getLiveSchoolStatus(profile.school.level, todayPeriods, nowTick),
    [profile.school.level, todayPeriods, nowTick]
  );

  // Next school day's prep briefing (Mon-Thu -> tomorrow, Fri/Sat/Sun -> Monday)
  const nextSchoolWeekday = useMemo(() => {
    const d = nowTick.getDay();
    if (d >= 1 && d <= 4) return d + 1;
    return 1;
  }, [nowTick]);

  const nextDayLabel = useMemo(() => {
    const d = nowTick.getDay();
    if (d >= 1 && d <= 4) return `내일(${WEEKDAY_SHORT[nextSchoolWeekday]})`;
    return '월요일';
  }, [nowTick, nextSchoolWeekday]);

  const tomorrowPrepItems = useMemo(() => {
    const nextPeriods = timetable?.days[nextSchoolWeekday] ?? [];
    const items: Array<{ key: string; period?: number; subject: string; label: string; isTodo?: boolean; todoId?: string }> = [];
    const seenHints = new Set<string>();

    // 1) Incomplete todos matching tomorrow's subjects or due tomorrow
    const nextSubjects = new Set(nextPeriods.map((c) => c.subject.trim()));
    todos
      .filter((t) => !t.completed && calculateDDay(t.dueDate) >= 0)
      .forEach((t) => {
        const diff = calculateDDay(t.dueDate);
        const matchesSubj =
          Boolean(t.subject) &&
          Array.from(nextSubjects).some(
            (s) => s.includes(t.subject) || t.subject.includes(s)
          );
        if (diff <= 1 || matchesSubj) {
          items.push({
            key: `todo-${t.id}`,
            subject: t.subject || t.category,
            label: t.title,
            isTodo: true,
            todoId: t.id,
          });
        }
      });

    // 2) Custom memos & smart subject prep hints from tomorrow's timetable
    nextPeriods.forEach((cell) => {
      if (cell.memo) {
        items.push({
          key: `memo-${cell.period}-${cell.subject}`,
          period: cell.period,
          subject: cell.subject,
          label: cell.memo,
        });
      }
      for (const hint of SUBJECT_PREP_HINTS) {
        if (hint.match.test(cell.subject) && !seenHints.has(hint.tip)) {
          seenHints.add(hint.tip);
          items.push({
            key: `hint-${cell.period}-${hint.tip}`,
            period: cell.period,
            subject: cell.subject,
            label: hint.tip,
          });
        }
      }
    });

    return items.slice(0, 5);
  }, [timetable, nextSchoolWeekday, todos]);

  const lowerFavorites = useMemo(
    () => favoriteFoods.map((f) => f.trim().toLowerCase()).filter(Boolean),
    [favoriteFoods]
  );

  // 기한이 지나지 않은 미완료 할 일 우선 표시
  const activeTodos = useMemo(
    () =>
      todos
        .filter((t) => !t.completed && calculateDDay(t.dueDate) >= 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [todos]
  );

  const lunchMainIndices = useMemo(
    () => (lunchMeal ? getImportantDishIndices(lunchMeal.dishes) : new Set<number>()),
    [lunchMeal]
  );

  const today = new Date();
  const importantDeadlineDiff =
    activeImportant?.requiresSubmission && activeImportant?.deadline
      ? calculateDDay(activeImportant.deadline)
      : null;

  return (
    <div className="animate-tab-enter pb-28 md:pb-12">
      {/* Soft, Airy Top Bar (mobile shows school switcher & gear; tablet rail already shows them) */}
      <header className="sticky top-0 z-30 bg-[#F2F4F6]/90 dark:bg-[#121212]/90 backdrop-blur-lg px-5 md:px-2 pt-4 md:pt-6 pb-2 flex items-center justify-between gap-2 md:hidden">
        <button
          type="button"
          onClick={onOpenSchoolPicker}
          className="min-h-[44px] flex items-center gap-1.5 text-left min-w-0 group active:scale-[0.98] transition-transform"
        >
          <span className="text-[19px] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6] truncate">
            {profile.school.schoolName}
          </span>
          <span className="text-[14px] font-semibold text-[#8B95A1] shrink-0 tabular-nums">
            {profile.grade}-{profile.classNum}
          </span>
          <ChevronDown className="w-4 h-4 text-[#8B95A1] shrink-0 group-hover:text-[#3182F6] transition-colors" />
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {showWebGuide && (
            <button
              type="button"
              onClick={onOpenWebGuide}
              className="h-9 px-2.5 rounded-xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] text-[12px] font-bold flex items-center gap-1 active:scale-95 transition-transform"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>설치·안내</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigateTab('more', 'settings')}
            aria-label="설정"
            className="w-10 h-10 -mr-1.5 rounded-full flex items-center justify-center text-[#6B7684] dark:text-[#98A2B3] hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-all shrink-0"
          >
            <Settings className="w-[20px] h-[20px]" />
          </button>
        </div>
      </header>

      <div className="px-5 md:px-2 space-y-5 mt-2 md:mt-7">
        {/* Warm, Minimal Today Summary */}
        <section className="px-0.5">
          <p className="text-[13px] font-medium text-[#8B95A1] tabular-nums">
            {formatKoreanDate(today)}
            <span className="hidden md:inline">
              {' '}· {profile.school.schoolName} {profile.grade}학년 {profile.classNum}반
            </span>
          </p>

          {nearestDDay ? (
            <button
              type="button"
              onClick={() => onNavigateTab('schedule', 'calendar')}
              className="mt-1.5 w-full flex items-center justify-between gap-3 text-left group active:opacity-80 transition-opacity"
            >
              <h1 className="text-[22px] md:text-[26px] leading-[1.35] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6] truncate">
                {nearestDDay.diff === 0
                  ? `오늘은 ${nearestDDay.title} 날이에요`
                  : `${nearestDDay.title}까지 ${nearestDDay.diff}일`}
              </h1>
              <span className="shrink-0 px-3 py-1 rounded-full bg-[#FFF0F1] dark:bg-[#331B1E] text-[#F04452] text-[13px] font-extrabold tabular-nums">
                {formatDDayLabel(nearestDDay.diff)}
              </span>
            </button>
          ) : (
            <h1 className="mt-1.5 text-[22px] md:text-[26px] leading-[1.35] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6]">
              오늘의 학교 소식이에요
            </h1>
          )}
        </section>

        {/* Live Class / Break / Dismissal Countdown Strip */}
        <section className="bg-white dark:bg-[#1E1E1E] rounded-2xl px-4 py-3.5 shadow-[0_2px_12px_rgba(0,0,0,0.025)] dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold shrink-0 ${
                  liveStatus.phase === 'in_class'
                    ? 'bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6]'
                    : liveStatus.phase === 'break' || liveStatus.phase === 'lunch'
                      ? 'bg-[#ECFDF5] dark:bg-[#143326] text-[#059669] dark:text-[#34D399]'
                      : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#6B7684] dark:text-[#98A2B3]'
                }`}
              >
                <Clock className="w-3 h-3" />
                {liveStatus.badge}
              </span>
              <p className="text-[13.5px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate tabular-nums">
                {liveStatus.headline}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('schedule', 'timetable')}
              className="text-[12px] font-semibold text-[#8B95A1] hover:text-[#3182F6] shrink-0"
            >
              시간표
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="text-[12px] text-[#8B95A1] truncate tabular-nums">{liveStatus.subline}</p>
            {liveStatus.progressPercent > 0 && liveStatus.progressPercent < 100 && (
              <div className="w-24 h-1.5 rounded-full bg-[#F2F4F6] dark:bg-[#2C2C2E] overflow-hidden shrink-0">
                <div
                  className="h-full rounded-full bg-[#3182F6] transition-all duration-500"
                  style={{ width: `${liveStatus.progressPercent}%` }}
                />
              </div>
            )}
          </div>
        </section>

        {/* Quiet 1-Line Important Notice Banner (only if active) */}
        {activeImportant && (
          <button
            type="button"
            onClick={() => onSelectNotice(activeImportant)}
            className="w-full bg-white dark:bg-[#1E1E1E] rounded-2xl px-4 py-3.5 shadow-[0_2px_12px_rgba(0,0,0,0.025)] dark:shadow-none flex items-center gap-2.5 text-left active:scale-[0.99] transition-transform"
          >
            <span className="w-2 h-2 rounded-full bg-[#F04452] shrink-0" />
            <span className="text-[12px] font-bold text-[#F04452] shrink-0">필독</span>
            <span className="text-[14px] font-semibold text-[#191F28] dark:text-[#F2F4F6] truncate flex-1">
              {activeImportant.title}
            </span>
            {importantDeadlineDiff !== null && importantDeadlineDiff >= 0 && (
              <span className="text-[12px] font-bold text-[#8B95A1] tabular-nums shrink-0">
                {formatDDayLabel(importantDeadlineDiff)}
              </span>
            )}
            <ChevronRight className="w-4 h-4 text-[#C5CCD4] dark:text-[#555558] shrink-0" />
          </button>
        )}

        {/* Responsive 2-column grid on Landscape Tablet (md+) */}
        <div className="space-y-5 md:space-y-0 md:grid md:grid-cols-12 md:gap-5 md:items-start">
          <div className="space-y-5 md:col-span-7">
            {/* Hero Card: Today's Lunch */}
            <section
              onClick={() => onNavigateTab('meal')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') onNavigateTab('meal');
              }}
              className="bg-white dark:bg-[#1E1E1E] rounded-[28px] p-6 shadow-[0_2px_16px_rgba(0,0,0,0.03)] dark:shadow-none active:scale-[0.99] transition-transform cursor-pointer"
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <h2 className="text-[17px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
                    오늘의 급식
                  </h2>
                  {todayMealsSource === 'sample' && (
                    <span className="px-2 py-0.5 rounded-md bg-[#FFF6E5] dark:bg-[#352815] text-[11px] font-bold text-[#A85A00] dark:text-[#FFC466]">
                      임시 예시
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 text-[12.5px] font-medium text-[#8B95A1] tabular-nums">
                  <span>{lunchMeal ? lunchMeal.calories : '운영 안 함'}</span>
                  <ChevronRight className="w-4 h-4 text-[#C5CCD4] dark:text-[#555558]" />
                </div>
              </div>

              {lunchMeal ? (
                <>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                    {lunchMeal.dishes.map((dish, idx) => {
                      const hasAlert = dish.allergyCodes.some((c) => userAllergies.includes(c));
                      const isFav = lowerFavorites.some((kw) => dish.name.toLowerCase().includes(kw));
                      const isMain = lunchMainIndices.has(idx);
                      return (
                        <div
                          key={`${dish.name}-${idx}`}
                          className="flex items-center gap-1.5 min-w-0"
                        >
                          {isFav && (
                            <Heart className="w-3.5 h-3.5 text-[#E11D48] shrink-0" fill="currentColor" />
                          )}
                          <span
                            className={`text-[15px] leading-snug truncate ${
                              isFav
                                ? 'font-extrabold text-[#E11D48] dark:text-[#FDA4AF]'
                                : isMain
                                  ? 'font-extrabold text-[#191F28] dark:text-[#F2F4F6]'
                                  : 'font-normal text-[#4E5968] dark:text-[#C5CCD4]'
                            }`}
                          >
                            {dish.name}
                          </span>
                          {hasAlert && (
                            <AlertCircle className="w-3.5 h-3.5 text-[#FF9500] shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {lunchAllergyAlerts.length > 0 && (
                    <p className="mt-4 text-[12px] font-semibold text-[#D97706] dark:text-[#FFB340] flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        주의 식품: {lunchAllergyAlerts.map((c) => ALLERGY_MAP[c]).join(', ')}
                      </span>
                    </p>
                  )}
                </>
              ) : (
                <p className="py-3 text-[14px] font-medium text-[#8B95A1]">
                  오늘은 급식이 없는 날이에요. 탭해서 주간 식단을 볼 수 있어요.
                </p>
              )}
            </section>

            {/* Clean Timetable Strip */}
            <section className="bg-white dark:bg-[#1E1E1E] rounded-[28px] p-6 shadow-[0_2px_16px_rgba(0,0,0,0.03)] dark:shadow-none">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <h2 className="text-[17px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
                    {isWeekendPreview ? '월요일 시간표' : '오늘 시간표'}
                  </h2>
                  {timetable?.source === 'sample' && (
                    <span className="px-2 py-0.5 rounded-md bg-[#FFF6E5] dark:bg-[#352815] text-[11px] font-bold text-[#A85A00] dark:text-[#FFC466]">
                      임시 예시
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('schedule', 'timetable')}
                  className="flex items-center gap-0.5 text-[12.5px] font-medium text-[#8B95A1] hover:text-[#3182F6] transition-colors"
                >
                  <span>{WEEKDAY_SHORT[weekday]}요일 전체</span>
                  <ChevronRight className="w-4 h-4 text-[#C5CCD4] dark:text-[#555558]" />
                </button>
              </div>

              {todayPeriods.length === 0 ? (
                <p className="py-2 text-[14px] font-medium text-[#8B95A1]">
                  이번 주 등록된 시간표가 없어요
                </p>
              ) : (
                <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 pb-0.5">
                  {todayPeriods.map((cell) => {
                    const isNow = !isWeekendPreview && currentPeriod === cell.period;
                    return (
                      <button
                        key={cell.period}
                        type="button"
                        onClick={() => onNavigateTab('schedule', 'timetable')}
                        className={`shrink-0 min-w-[74px] flex-1 rounded-2xl px-3 py-3 text-center transition-all active:scale-95 ${
                          isNow
                            ? 'bg-[#3182F6] text-white shadow-sm shadow-[#3182F6]/25'
                            : 'bg-[#F6F7F9] dark:bg-[#262629] text-[#191F28] dark:text-[#F2F4F6]'
                        }`}
                      >
                        <p
                          className={`text-[11px] font-semibold tabular-nums ${
                            isNow ? 'text-white/80' : 'text-[#8B95A1]'
                          }`}
                        >
                          {cell.period}교시
                        </p>
                        <p className="mt-1 text-[14px] font-bold truncate">{cell.subject}</p>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right Column on Tablet: Quiet Upcoming Tasks + Tomorrow Prep Briefing */}
          <div className="md:col-span-5 space-y-5">
            <section className="bg-white dark:bg-[#1E1E1E] rounded-[28px] p-6 shadow-[0_2px_16px_rgba(0,0,0,0.03)] dark:shadow-none">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-[17px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
                  할 일
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateTab('more', 'todo')}
                  className="flex items-center gap-1 text-[12.5px] font-semibold text-[#3182F6] active:opacity-70 transition-opacity"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>추가</span>
                </button>
              </div>

              {activeTodos.length === 0 ? (
                <p className="py-2 text-[14px] font-medium text-[#8B95A1]">
                  남은 수행평가나 준비물이 없어요
                </p>
              ) : (
                <ul className="space-y-3.5 mt-1">
                  {activeTodos.slice(0, 5).map((todo) => {
                    const diff = calculateDDay(todo.dueDate);
                    return (
                      <li key={todo.id} className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onToggleTodo(todo.id)}
                          aria-label={`${todo.title} 완료 표시`}
                          className="w-[22px] h-[22px] rounded-full border-[1.75px] border-[#D1D6DB] dark:border-[#48484A] flex items-center justify-center shrink-0 hover:border-[#3182F6] active:scale-90 transition-all"
                        >
                          {todo.completed && <Check className="w-3 h-3 text-[#3182F6]" />}
                        </button>
                        <p className="min-w-0 flex-1 text-[15px] font-medium text-[#191F28] dark:text-[#F2F4F6] truncate">
                          {todo.title}
                        </p>
                        <span
                          className={`text-[12.5px] font-bold tabular-nums shrink-0 ${
                            diff <= 1 ? 'text-[#F04452]' : 'text-[#8B95A1]'
                          }`}
                        >
                          {formatDDayLabel(diff)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}

              {activeTodos.length > 5 && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('more', 'todo')}
                  className="mt-4 w-full py-2.5 rounded-2xl bg-[#F6F7F9] dark:bg-[#262629] text-[13px] font-semibold text-[#6B7684] dark:text-[#98A2B3]"
                >
                  할 일 {activeTodos.length - 5}개 더 보기
                </button>
              )}
            </section>

            {/* Tomorrow Prep Briefing Card */}
            <section className="bg-white dark:bg-[#1E1E1E] rounded-[28px] p-6 shadow-[0_2px_16px_rgba(0,0,0,0.03)] dark:shadow-none">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Backpack className="w-[18px] h-[18px] text-[#3182F6]" />
                  <h2 className="text-[16px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
                    {nextDayLabel} 챙길 준비물
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('schedule', 'timetable')}
                  className="text-[12px] font-medium text-[#8B95A1] hover:text-[#3182F6]"
                >
                  시간표 보기
                </button>
              </div>

              {tomorrowPrepItems.length === 0 ? (
                <p className="py-1 text-[13.5px] text-[#8B95A1] leading-relaxed">
                  특별히 챙길 준비물이 없어요. 교과서와 필기도구만 챙기면 돼요!
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {tomorrowPrepItems.map((item) => (
                    <li
                      key={item.key}
                      className="flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-2xl bg-[#F6F7F9] dark:bg-[#262629]"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-white dark:bg-[#1E1E1E] text-[11px] font-bold text-[#3182F6] shrink-0">
                          {item.period ? `${item.period}교시 ${item.subject}` : item.subject}
                        </span>
                        <span className="text-[13.5px] font-semibold text-[#191F28] dark:text-[#F2F4F6] truncate">
                          {item.label}
                        </span>
                      </div>
                      {item.isTodo && item.todoId && (
                        <button
                          type="button"
                          onClick={() => onToggleTodo(item.todoId!)}
                          className="text-[11.5px] font-bold text-[#3182F6] shrink-0 px-2 py-1 rounded-lg hover:bg-[#EBF3FE] dark:hover:bg-[#1B2B44]"
                        >
                          완료
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
