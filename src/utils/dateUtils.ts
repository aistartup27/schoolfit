const KOREAN_DAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export function toDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function toNeisDate(date: Date): string {
  return toDateString(date).replace(/-/g, '');
}

export function parseDateString(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

export function getRelativeDateString(offsetDays: number): string {
  return toDateString(addDays(new Date(), offsetDays));
}

export function getKoreanDayName(date: Date): string {
  return KOREAN_DAYS[date.getDay()];
}

export function formatKoreanDate(date: Date): string {
  return `${date.getMonth() + 1}월 ${date.getDate()}일 (${getKoreanDayName(date)})`;
}

export function formatShortDate(dateStr: string): string {
  const date = parseDateString(dateStr);
  const currentYear = new Date().getFullYear();
  if (date.getFullYear() !== currentYear) {
    return `${date.getFullYear()}.${date.getMonth() + 1}.${date.getDate()}(${getKoreanDayName(date)})`;
  }
  return `${date.getMonth() + 1}.${date.getDate()}(${getKoreanDayName(date)})`;
}

export function formatFullDate(dateStr: string): string {
  const date = parseDateString(dateStr);
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}.${m}.${d}(${getKoreanDayName(date)})`;
}

export function calculateDDay(targetDateStr: string): number {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = parseDateString(targetDateStr);
  const diffMs = target.getTime() - today.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export function formatDDayLabel(diffDays: number): string {
  if (diffDays === 0) return 'D-Day';
  if (diffDays > 0) return `D-${diffDays}`;
  return `D+${Math.abs(diffDays)}`;
}

/**
 * Returns the 7 dates (Mon ~ Sun) of the week containing `baseDate`.
 */
export function getWeekDates(baseDate: Date): Date[] {
  const day = baseDate.getDay(); // 0 (Sun) ~ 6 (Sat)
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = addDays(baseDate, diffToMonday);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/**
 * Returns current period (1~7) based on typical Korean school bell schedule.
 * Returns null outside class hours or on weekends.
 */
export function getCurrentSchoolPeriod(now: Date = new Date()): number | null {
  const day = now.getDay();
  if (day === 0 || day === 6) return null;
  const mins = now.getHours() * 60 + now.getMinutes();

  const schedule: Array<[number, number, number]> = [
    [1, 8 * 60 + 40, 9 * 60 + 30],
    [2, 9 * 60 + 40, 10 * 60 + 30],
    [3, 10 * 60 + 40, 11 * 60 + 30],
    [4, 11 * 60 + 40, 12 * 60 + 30],
    [5, 13 * 60 + 20, 14 * 60 + 10],
    [6, 14 * 60 + 20, 15 * 60 + 10],
    [7, 15 * 60 + 20, 16 * 60 + 10],
  ];

  for (const [period, start, end] of schedule) {
    if (mins >= start && mins <= end) {
      return period;
    }
  }
  return null;
}

export function getEffectiveSchoolWeekday(now: Date = new Date()): {
  weekday: number; // 1 ~ 5
  isWeekendPreview: boolean;
} {
  const day = now.getDay();
  if (day === 0 || day === 6) {
    return { weekday: 1, isWeekendPreview: true };
  }
  return { weekday: day, isWeekendPreview: false };
}

export function getMonthCalendarDays(year: number, monthIndex: number): Array<{
  date: Date;
  dateStr: string;
  isCurrentMonth: boolean;
}> {
  const firstDay = new Date(year, monthIndex, 1);
  const startOffset = firstDay.getDay(); // 0 (Sun) ~ 6
  const startDate = addDays(firstDay, -startOffset);

  return Array.from({ length: 42 }, (_, idx) => {
    const d = addDays(startDate, idx);
    return {
      date: d,
      dateStr: toDateString(d),
      isCurrentMonth: d.getMonth() === monthIndex,
    };
  });
}
