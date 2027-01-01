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

export interface LiveSchoolStatus {
  phase: 'before_school' | 'in_class' | 'break' | 'lunch' | 'after_school' | 'weekend';
  badge: string;
  headline: string;
  subline: string;
  progressPercent: number;
  currentPeriod: number | null;
}

function formatRemainMinutes(totalMins: number): string {
  const m = Math.max(0, Math.round(totalMins));
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem > 0 ? `${h}시간 ${rem}분` : `${h}시간`;
  }
  return `${m}분`;
}

export function getLiveSchoolStatus(
  level: '초등학교' | '중학교' | '고등학교',
  todayPeriods: Array<{ period: number; subject: string }>,
  now: Date = new Date()
): LiveSchoolStatus {
  const day = now.getDay();
  if (day === 0 || day === 6) {
    const firstMon = todayPeriods[0];
    return {
      phase: 'weekend',
      badge: '주말',
      headline: firstMon ? `월요일 1교시는 ${firstMon.subject}이에요` : '즐거운 주말 보내세요',
      subline: '미리 시간표와 준비물을 확인해 두세요',
      progressPercent: 0,
      currentPeriod: null,
    };
  }

  const classMin = level === '초등학교' ? 40 : level === '중학교' ? 45 : 50;
  const startBase = level === '초등학교' ? 9 * 60 : level === '중학교' ? 8 * 60 + 50 : 8 * 60 + 40;
  const breakMin = 10;
  const lunchMin = 50;
  const maxPeriod = Math.max(
    todayPeriods.reduce((acc, p) => Math.max(acc, p.period), 0),
    5
  );

  // Build period intervals
  const slots: Array<{ period: number; start: number; end: number; subject: string }> = [];
  let cursor = startBase;
  for (let p = 1; p <= maxPeriod; p++) {
    const start = cursor;
    const end = start + classMin;
    const found = todayPeriods.find((c) => c.period === p);
    slots.push({ period: p, start, end, subject: found?.subject || `${p}교시 수업` });
    cursor = end + (p === 4 ? lunchMin : breakMin);
  }

  const mins = now.getHours() * 60 + now.getMinutes();
  const schoolStart = slots[0].start;
  const schoolEnd = slots[slots.length - 1].end;
  const lunchSlot = slots[3]; // after 4th period

  if (mins < schoolStart) {
    return {
      phase: 'before_school',
      badge: '등교 전',
      headline: `1교시 ${slots[0].subject}까지 ${formatRemainMinutes(schoolStart - mins)}`,
      subline: `오늘 총 ${maxPeriod}교시 · 하교까지 ${formatRemainMinutes(schoolEnd - mins)}`,
      progressPercent: 0,
      currentPeriod: null,
    };
  }

  if (mins >= schoolEnd) {
    return {
      phase: 'after_school',
      badge: '하교 완료',
      headline: '오늘 정규 수업이 모두 끝났어요',
      subline: '내일 시간표와 챙길 준비물을 미리 확인해 보세요',
      progressPercent: 100,
      currentPeriod: null,
    };
  }

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    if (mins >= slot.start && mins < slot.end) {
      const remainClass = slot.end - mins;
      const remainHome = schoolEnd - mins;
      const pct = Math.min(100, Math.max(0, Math.round(((mins - slot.start) / classMin) * 100)));
      const lunchNote =
        lunchSlot && slot.period <= 4
          ? `점심까지 ${4 - slot.period === 0 ? formatRemainMinutes(remainClass) : `${4 - slot.period}교시 남음`}`
          : `하교까지 ${formatRemainMinutes(remainHome)}`;
      return {
        phase: 'in_class',
        badge: `${slot.period}교시 진행 중`,
        headline: `${slot.subject} · 쉬는시간까지 ${formatRemainMinutes(remainClass)}`,
        subline: `${lunchNote} · 하교까지 ${formatRemainMinutes(remainHome)}`,
        progressPercent: pct,
        currentPeriod: slot.period,
      };
    }

    const nextSlot = slots[i + 1];
    if (nextSlot && mins >= slot.end && mins < nextSlot.start) {
      const isLunch = slot.period === 4;
      const totalGap = nextSlot.start - slot.end;
      const remain = nextSlot.start - mins;
      const pct = Math.min(100, Math.max(0, Math.round(((mins - slot.end) / totalGap) * 100)));
      return {
        phase: isLunch ? 'lunch' : 'break',
        badge: isLunch ? '점심시간' : '쉬는시간',
        headline: `${nextSlot.period}교시 ${nextSlot.subject}까지 ${formatRemainMinutes(remain)}`,
        subline: `하교까지 ${formatRemainMinutes(schoolEnd - mins)} 남았어요`,
        progressPercent: pct,
        currentPeriod: null,
      };
    }
  }

  return {
    phase: 'after_school',
    badge: '방과 후',
    headline: '오늘 정규 수업이 끝났어요',
    subline: '내일 준비물을 확인해 보세요',
    progressPercent: 100,
    currentPeriod: null,
  };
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
