import React, { useMemo } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  Check,
  Clock,
  UtensilsCrossed,
} from 'lucide-react';
import {
  AcademicEvent,
  CustomDDay,
  MealInfo,
  TodoItem,
  UserProfile,
  WeeklyTimetable,
} from '../types/school';
import {
  calculateDDay,
  formatDDayLabel,
  formatKoreanDate,
  getCurrentSchoolPeriod,
  getEffectiveSchoolWeekday,
} from '../utils/dateUtils';
import { getImportantDishIndices } from '../utils/mealUtils';

interface WidgetModeViewProps {
  profile: UserProfile;
  todayMeals: MealInfo[];
  timetable: WeeklyTimetable | null;
  customDDays: CustomDDay[];
  upcomingExams: AcademicEvent[];
  todos: TodoItem[];
  userAllergies: number[];
  onExitWidget: () => void;
  onToggleTodo: (id: string) => void;
}

export const WidgetModeView: React.FC<WidgetModeViewProps> = ({
  profile,
  todayMeals,
  timetable,
  customDDays,
  upcomingExams,
  todos,
  userAllergies,
  onExitWidget,
  onToggleTodo,
}) => {
  const lunchMeal = useMemo(
    () => todayMeals.find((m) => m.mealType === '중식') ?? todayMeals[0] ?? null,
    [todayMeals]
  );
  const mainDishIndices = useMemo(
    () => (lunchMeal ? getImportantDishIndices(lunchMeal.dishes) : new Set<number>()),
    [lunchMeal]
  );

  const { weekday, isWeekendPreview } = getEffectiveSchoolWeekday();
  const currentPeriod = getCurrentSchoolPeriod();
  const periods = timetable?.days[weekday] ?? [];

  const nearestDDay = useMemo(() => {
    const list = [
      ...customDDays.map((d) => ({ title: d.title, diff: calculateDDay(d.date) })),
      ...upcomingExams.map((e) => ({ title: e.title, diff: calculateDDay(e.date) })),
    ]
      .filter((x) => x.diff >= 0)
      .sort((a, b) => a.diff - b.diff);
    return list[0] ?? null;
  }, [customDDays, upcomingExams]);

  const activeTodos = useMemo(
    () =>
      todos
        .filter((t) => !t.completed && calculateDDay(t.dueDate) >= 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, 3),
    [todos]
  );

  return (
    <div className="min-h-screen w-full bg-[#EEF3FA] dark:bg-[#0E1116] px-4 py-5 pb-safe flex flex-col items-center">
      <div className="w-full max-w-md md:max-w-3xl space-y-3.5">
        {/* Compact Widget Top Bar */}
        <header className="flex items-center justify-between px-1">
          <div>
            <p className="text-[11.5px] font-bold text-[#3182F6] tabular-nums">
              스쿨데이 위젯 · {formatKoreanDate(new Date())}
            </p>
            <h1 className="text-[17px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
              {profile.school.schoolName} {profile.grade}-{profile.classNum}
            </h1>
          </div>
          <button
            type="button"
            onClick={onExitWidget}
            className="h-[36px] px-3 rounded-xl bg-white dark:bg-[#1C1F26] text-[12.5px] font-bold text-[#333D4B] dark:text-[#D1D6DB] shadow-xs flex items-center gap-1 active:scale-95 transition-transform"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>전체 앱</span>
          </button>
        </header>

        {/* Glanceable Widget Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* Lunch Widget Card */}
          <section className="rounded-3xl bg-white/95 dark:bg-[#1A1E26]/95 backdrop-blur-md p-4 shadow-[0_6px_24px_rgba(15,23,42,0.06)] dark:shadow-none">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-1.5">
                <UtensilsCrossed className="w-4 h-4 text-[#3182F6]" />
                <h2 className="text-[14px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
                  오늘의 급식
                </h2>
              </div>
              <span className="text-[12px] font-bold text-[#3182F6] tabular-nums">
                {lunchMeal?.calories || '급식 없음'}
              </span>
            </div>

            {lunchMeal ? (
              <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                {lunchMeal.dishes.map((dish, idx) => {
                  const isMain = mainDishIndices.has(idx);
                  const hasAlert = dish.allergyCodes.some((c) => userAllergies.includes(c));
                  return (
                    <div key={`${dish.name}-${idx}`} className="flex items-center gap-1 min-w-0">
                      <span
                        className={`text-[13.5px] truncate ${
                          isMain
                            ? 'font-extrabold text-[#191F28] dark:text-[#F2F4F6]'
                            : 'font-normal text-[#4E5968] dark:text-[#B0B8C1]'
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
            ) : (
              <p className="text-[13px] text-[#8B95A1]">오늘은 급식이 운영되지 않아요.</p>
            )}
          </section>

          {/* Timetable + D-Day Widget Card */}
          <div className="space-y-3.5">
            <section className="rounded-3xl bg-white/95 dark:bg-[#1A1E26]/95 backdrop-blur-md p-4 shadow-[0_6px_24px_rgba(15,23,42,0.06)] dark:shadow-none">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-[#3182F6]" />
                  <h2 className="text-[14px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
                    {isWeekendPreview ? '월요일 시간표' : '오늘 시간표'}
                  </h2>
                </div>
                {nearestDDay && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FFF0F1] dark:bg-[#331B1E] text-[#F04452] text-[11.5px] font-extrabold tabular-nums">
                    <CalendarClock className="w-3 h-3" />
                    {nearestDDay.title} {formatDDayLabel(nearestDDay.diff)}
                  </span>
                )}
              </div>

              {periods.length > 0 ? (
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                  {periods.map((cell) => {
                    const isNow = !isWeekendPreview && currentPeriod === cell.period;
                    return (
                      <div
                        key={cell.period}
                        className={`rounded-2xl px-2 py-2 text-center ${
                          isNow
                            ? 'bg-[#3182F6] text-white'
                            : 'bg-[#F2F4F6] dark:bg-[#262B35] text-[#191F28] dark:text-[#F2F4F6]'
                        }`}
                      >
                        <p
                          className={`text-[10px] font-semibold tabular-nums ${
                            isNow ? 'text-white/80' : 'text-[#8B95A1]'
                          }`}
                        >
                          {cell.period}교시
                        </p>
                        <p className="text-[12.5px] font-bold truncate mt-0.5">{cell.subject}</p>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[13px] text-[#8B95A1]">등록된 시간표가 없어요.</p>
              )}
            </section>

            {/* Quick Todo Mini Widget */}
            <section className="rounded-3xl bg-white/95 dark:bg-[#1A1E26]/95 backdrop-blur-md p-4 shadow-[0_6px_24px_rgba(15,23,42,0.06)] dark:shadow-none">
              <h2 className="text-[13.5px] font-extrabold text-[#191F28] dark:text-[#F2F4F6] mb-2.5">
                남은 할 일
              </h2>
              {activeTodos.length === 0 ? (
                <p className="text-[12.5px] text-[#8B95A1]">남은 할 일이 없어요</p>
              ) : (
                <ul className="space-y-2">
                  {activeTodos.map((todo) => (
                    <li key={todo.id} className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => onToggleTodo(todo.id)}
                        aria-label={`${todo.title} 완료`}
                        className="w-5 h-5 rounded-full border border-[#C5CCD4] dark:border-[#48484A] flex items-center justify-center shrink-0"
                      >
                        {todo.completed && <Check className="w-3 h-3 text-[#3182F6]" />}
                      </button>
                      <span className="text-[13px] font-medium text-[#191F28] dark:text-[#F2F4F6] truncate flex-1">
                        {todo.title}
                      </span>
                      <span className="text-[11.5px] font-bold text-[#8B95A1] tabular-nums">
                        {formatDDayLabel(calculateDDay(todo.dueDate))}
                      </span>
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
