import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  MapPin,
  Pencil,
  Pin,
  Plus,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Share2,
  StickyNote,
  Trash2,
  User,
} from 'lucide-react';
import {
  AcademicEvent,
  CustomDDay,
  CustomTimetableOverride,
  TimetableCell,
  UserProfile,
  WeeklyTimetable,
} from '../types/school';
import { schoolService } from '../services/schoolService';
import { exportTimetableShareCard } from '../utils/shareCardUtils';
import {
  addDays,
  calculateDDay,
  formatDDayLabel,
  formatShortDate,
  getCurrentSchoolPeriod,
  getMonthCalendarDays,
  getRelativeDateString,
  getWeekDates,
  parseDateString,
  toDateString,
} from '../utils/dateUtils';
import { BottomSheet } from '../components/BottomSheet';
import { StaleDataBadge } from '../components/StaleDataBadge';

interface ScheduleViewProps {
  profile: UserProfile;
  timetable: WeeklyTimetable | null;
  customDDays: CustomDDay[];
  upcomingExams: AcademicEvent[];
  initialSubTab?: 'timetable' | 'calendar';
  cacheVersion?: number;
  timetableRefreshing?: boolean;
  onRefreshTimetable?: () => void;
  onAddDDay: (item: Omit<CustomDDay, 'id'>) => void;
  onDeleteDDay: (id: string) => void;
  onQuickAddSubjectTodo: (subject: string) => void;
  onSaveCustomCell?: (day: number, period: number, override: CustomTimetableOverride) => void;
  onResetCustomCell?: (day: number, period: number) => void;
  onShowToast?: (message: string) => void;
}

function getPeriodTimeRange(level: UserProfile['school']['level'], period: number): string {
  const classMin = level === '초등학교' ? 40 : level === '중학교' ? 45 : 50;
  const startBase = level === '초등학교' ? 9 * 60 : level === '중학교' ? 8 * 60 + 50 : 8 * 60 + 40;
  let cursor = startBase;
  for (let p = 1; p < period; p++) {
    cursor += classMin + (p === 4 ? 50 : 10);
  }
  const end = cursor + classMin;
  const fmt = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return `${fmt(cursor)} - ${fmt(end)}`;
}

const WEEKDAYS = [
  { key: 1, label: '월' },
  { key: 2, label: '화' },
  { key: 3, label: '수' },
  { key: 4, label: '목' },
  { key: 5, label: '금' },
];

const CALENDAR_DAYS = ['일', '월', '화', '수', '목', '금', '토'];

type EventCategoryFilter = '전체' | '시험' | '행사' | '휴업';

function getSubjectTone(subject: string): string {
  if (subject.includes('국어') || subject.includes('문학')) {
    return 'bg-[#FFF1F2] dark:bg-[#311B1F] text-[#BE123C] dark:text-[#FDA4AF]';
  }
  if (subject.includes('수학')) {
    return 'bg-[#EFF6FF] dark:bg-[#192842] text-[#1D4ED8] dark:text-[#93C5FD]';
  }
  if (subject.includes('영어')) {
    return 'bg-[#F5F3FF] dark:bg-[#271F3D] text-[#6D28D9] dark:text-[#C4B5FD]';
  }
  if (
    subject.includes('과학') ||
    subject.includes('물리') ||
    subject.includes('화학') ||
    subject.includes('지구')
  ) {
    return 'bg-[#ECFDF5] dark:bg-[#143026] text-[#047857] dark:text-[#6EE7B7]';
  }
  if (
    subject.includes('사회') ||
    subject.includes('역사') ||
    subject.includes('윤리') ||
    subject.includes('도덕')
  ) {
    return 'bg-[#FFFBEB] dark:bg-[#332713] text-[#B45309] dark:text-[#FCD34D]';
  }
  if (subject.includes('체육')) {
    return 'bg-[#FFF7ED] dark:bg-[#342214] text-[#C2410C] dark:text-[#FDBA74]';
  }
  if (subject.includes('음악') || subject.includes('미술')) {
    return 'bg-[#FDF2F8] dark:bg-[#311A29] text-[#BE185D] dark:text-[#F9A8D4]';
  }
  if (
    subject.includes('창체') ||
    subject.includes('창의') ||
    subject.includes('체험') ||
    subject.includes('자율') ||
    subject.includes('동아리') ||
    subject.includes('진로') ||
    subject.includes('봉사')
  ) {
    return 'bg-[#ECFEFF] dark:bg-[#132F35] text-[#0E7490] dark:text-[#67E8F9]';
  }
  return 'bg-[#F2F4F6] dark:bg-[#262629] text-[#333D4B] dark:text-[#D1D6DB]';
}

interface GroupedEvent extends AcademicEvent {
  endDate?: string;
}

function groupConsecutiveEvents(events: AcademicEvent[]): GroupedEvent[] {
  const sorted = [...events].sort((a, b) =>
    a.date === b.date ? a.title.localeCompare(b.title) : a.date.localeCompare(b.date)
  );
  const grouped: GroupedEvent[] = [];

  for (const ev of sorted) {
    const existing = grouped.find((g) => {
      if (g.title !== ev.title || g.category !== ev.category) return false;
      const gEnd = parseDateString(g.endDate || g.date);
      const curr = parseDateString(ev.date);
      const diff = Math.round((curr.getTime() - gEnd.getTime()) / (1000 * 60 * 60 * 24));
      const maxGap = ev.category === '시험' ? 3 : 1;
      return diff >= 0 && diff <= maxGap;
    });

    if (existing) {
      if (ev.date > (existing.endDate || existing.date)) {
        existing.endDate = ev.date;
      }
    } else {
      grouped.push({ ...ev });
    }
  }

  return grouped.sort((a, b) => a.date.localeCompare(b.date));
}

function formatGradeLabel(grades?: number[]): string | null {
  if (!grades || grades.length === 0) return null;
  return `${grades.join('·')}학년`;
}

export const ScheduleView: React.FC<ScheduleViewProps> = ({
  profile,
  timetable,
  customDDays,
  upcomingExams,
  initialSubTab = 'timetable',
  cacheVersion = 0,
  timetableRefreshing = false,
  onRefreshTimetable,
  onAddDDay,
  onDeleteDDay,
  onQuickAddSubjectTodo,
  onSaveCustomCell,
  onResetCustomCell,
  onShowToast,
}) => {
  const [subTab, setSubTab] = useState<'timetable' | 'calendar'>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Timetable cell detail & custom edit sheet
  const [selectedCell, setSelectedCell] = useState<{
    dayKey: number;
    dayLabel: string;
    cell: TimetableCell;
  } | null>(null);
  const [isEditingCell, setIsEditingCell] = useState(false);
  const [editSubject, setEditSubject] = useState('');
  const [editRoom, setEditRoom] = useState('');
  const [editTeacher, setEditTeacher] = useState('');
  const [editMemo, setEditMemo] = useState('');
  const [sharingCard, setSharingCard] = useState(false);

  // Week selector for checking previous / current / next week's exact NEIS timetable
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [otherWeekTimetable, setOtherWeekTimetable] = useState<WeeklyTimetable | null>(null);
  const [otherWeekLoading, setOtherWeekLoading] = useState<boolean>(false);

  const selectedWeekBase = useMemo(() => addDays(new Date(), weekOffset * 7), [weekOffset]);
  const selectedWeekDates = useMemo(() => getWeekDates(selectedWeekBase).slice(0, 5), [selectedWeekBase]);
  const weekRangeLabel = `${selectedWeekDates[0].getMonth() + 1}.${selectedWeekDates[0].getDate()} ~ ${selectedWeekDates[4].getMonth() + 1}.${selectedWeekDates[4].getDate()}`;

  useEffect(() => {
    if (weekOffset === 0) {
      setOtherWeekTimetable(null);
      setOtherWeekLoading(false);
      return;
    }
    const controller = new AbortController();
    setOtherWeekLoading(true);
    void schoolService
      .fetchWeeklyTimetable(profile.school, profile.grade, profile.classNum, selectedWeekBase, {
        signal: controller.signal,
      })
      .then((res) => {
        if (!controller.signal.aborted) {
          setOtherWeekTimetable(res.data);
          setOtherWeekLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setOtherWeekLoading(false);
        }
      });
    return () => controller.abort();
  }, [weekOffset, profile.school, profile.grade, profile.classNum, selectedWeekBase]);

  const activeTimetable = weekOffset === 0 ? timetable : otherWeekTimetable;

  const openCellSheet = (dayKey: number, dayLabel: string, cell: TimetableCell, startEdit = false) => {
    setSelectedCell({ dayKey, dayLabel, cell });
    setEditSubject(cell.subject || '');
    setEditRoom(cell.room || '');
    setEditTeacher(cell.teacher || '');
    setEditMemo(cell.memo || '');
    setIsEditingCell(startEdit);
  };

  const handleSaveEditCell = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCell || !editSubject.trim()) return;
    const nextOverride: CustomTimetableOverride = {
      subject: editSubject.trim(),
      room: editRoom.trim() || undefined,
      teacher: editTeacher.trim() || undefined,
      memo: editMemo.trim() || undefined,
    };
    onSaveCustomCell?.(selectedCell.dayKey, selectedCell.cell.period, nextOverride);
    setSelectedCell({
      ...selectedCell,
      cell: {
        ...selectedCell.cell,
        ...nextOverride,
        isCustom: true,
      },
    });
    setIsEditingCell(false);
  };

  const handleExportTimetable = async () => {
    if (!timetable || sharingCard) return;
    setSharingCard(true);
    try {
      const mode = await exportTimetableShareCard(profile, timetable);
      onShowToast?.(mode === 'shared' ? '시간표 카드를 공유했어요' : '시간표 이미지 카드를 저장했어요');
    } catch {
      onShowToast?.('이미지 저장 중 오류가 발생했어요');
    } finally {
      setSharingCard(false);
    }
  };

  // Academic Calendar state
  const now = new Date();
  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth()); // 0 ~ 11
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<EventCategoryFilter>('전체');
  const [onlyMyGrade, setOnlyMyGrade] = useState<boolean>(true);
  const [events, setEvents] = useState<AcademicEvent[]>(() => {
    const peeked = schoolService.peekAcademicSchedule(
      profile.school,
      now.getFullYear(),
      now.getMonth() + 1,
      profile.grade
    );
    return peeked ? peeked.data : [];
  });
  const [eventsSource, setEventsSource] = useState<'neis' | 'school_web' | 'sample'>(() => {
    const peeked = schoolService.peekAcademicSchedule(
      profile.school,
      now.getFullYear(),
      now.getMonth() + 1,
      profile.grade
    );
    return peeked ? peeked.source : 'neis';
  });
  const [eventsStale, setEventsStale] = useState<boolean>(false);
  const [eventsRefreshing, setEventsRefreshing] = useState<boolean>(false);
  const [eventsReloadTick, setEventsReloadTick] = useState<number>(0);
  const [loadingEvents, setLoadingEvents] = useState<boolean>(() => {
    return !schoolService.peekAcademicSchedule(
      profile.school,
      now.getFullYear(),
      now.getMonth() + 1,
      profile.grade
    );
  });

  // Add D-Day Modal state
  const [ddaySheetOpen, setDdaySheetOpen] = useState(false);
  const [ddayTitle, setDdayTitle] = useState('');
  const [ddayDate, setDdayDate] = useState(getRelativeDateString(14));
  const [ddayCategory, setDdayCategory] = useState<CustomDDay['category']>('시험');
  const [ddayColor, setDdayColor] = useState<CustomDDay['color']>('red');

  const todayWeekday = now.getDay();
  const currentPeriod = getCurrentSchoolPeriod();
  const todayStr = toDateString(now);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const forceRefresh = eventsReloadTick > 0;
    const peeked = forceRefresh
      ? null
      : schoolService.peekAcademicSchedule(profile.school, viewYear, viewMonth + 1, profile.grade);

    if (peeked) {
      setEvents(peeked.data);
      setEventsSource(peeked.source);
      setLoadingEvents(false);
    } else if (forceRefresh) {
      setEventsRefreshing(true);
    } else {
      setLoadingEvents(true);
    }

    schoolService
      .fetchAcademicSchedule(profile.school, viewYear, viewMonth + 1, profile.grade, {
        forceRefresh,
        signal: controller.signal,
        onRevalidated: (fresh) => {
          if (cancelled) return;
          if (fresh.source !== 'sample') {
            setEvents(fresh.data);
            setEventsSource(fresh.source);
          }
          setEventsStale(Boolean(fresh.isStale));
        },
      })
      .then((res) => {
        if (cancelled) return;
        setEvents(res.data);
        setEventsSource(res.source);
        setEventsStale(Boolean(res.isStale));
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingEvents(false);
          setEventsRefreshing(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [profile.school, profile.grade, viewYear, viewMonth, eventsReloadTick, cacheVersion]);

  const calendarDays = useMemo(
    () => getMonthCalendarDays(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  // Filter NEIS events by grade preference
  const gradeScopedEvents = useMemo(() => {
    if (!onlyMyGrade) return events;
    return events.filter((e) => e.matchesGrade !== false);
  }, [events, onlyMyGrade]);

  const hasOtherGradeEvents = useMemo(
    () => events.some((e) => e.matchesGrade === false),
    [events]
  );

  // Calendar indicator dots (NEIS events + Custom D-Days)
  const eventDateMap = useMemo(() => {
    const map = new Map<string, AcademicEvent['category']>();
    gradeScopedEvents.forEach((ev) => {
      const prev = map.get(ev.date);
      if (!prev || ev.category === '시험' || (ev.category === '휴업' && prev !== '시험')) {
        map.set(ev.date, ev.category);
      }
    });
    customDDays.forEach((d) => {
      map.set(d.date, '시험');
    });
    return map;
  }, [gradeScopedEvents, customDDays]);

  // Unified D-Day Strip: User Custom D-Days + Real Upcoming NEIS Exams
  const unifiedDDays = useMemo(() => {
    type StripCard = {
      key: string;
      id?: string;
      title: string;
      date: string;
      endDate?: string;
      badge: string;
      color: CustomDDay['color'];
      isOfficial: boolean;
    };

    const customCards: StripCard[] = customDDays
      .filter((d) => calculateDDay(d.date) >= 0)
      .map((d) => ({
        key: `custom-${d.id}`,
        id: d.id,
        title: d.title,
        date: d.date,
        badge: d.category,
        color: d.color,
        isOfficial: false,
      }));

    const customSignature = new Set(customDDays.map((d) => `${d.date}-${d.title}`));

    const officialCards: StripCard[] = upcomingExams
      .filter(
        (ev) =>
          calculateDDay(ev.endDate || ev.date) >= 0 &&
          !customSignature.has(`${ev.date}-${ev.title}`)
      )
      .map((ev) => ({
        key: `neis-${ev.id}`,
        title: ev.title,
        date: ev.date,
        endDate: ev.endDate,
        badge: '학교 공식',
        color: 'red' as const,
        isOfficial: true,
      }));

    return [...customCards, ...officialCards].sort((a, b) => a.date.localeCompare(b.date));
  }, [customDDays, upcomingExams]);

  // Custom D-Days matching selected date (or current view month)
  const matchingCustomDDays = useMemo(() => {
    const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
    if (selectedDateStr) {
      return customDDays.filter((d) => d.date === selectedDateStr);
    }
    return customDDays.filter((d) => d.date.startsWith(monthPrefix));
  }, [customDDays, selectedDateStr, viewYear, viewMonth]);

  // Displayed NEIS events (hide already-passed events in monthly overview)
  const displayedEvents = useMemo(() => {
    let base = gradeScopedEvents;
    if (selectedDateStr) {
      base = base.filter((e) => e.date === selectedDateStr);
    }
    if (categoryFilter !== '전체') {
      base = base.filter((e) => e.category === categoryFilter);
    }
    if (selectedDateStr) {
      return base;
    }
    const grouped = groupConsecutiveEvents(base);
    return grouped.filter((ev) => (ev.endDate || ev.date) >= todayStr);
  }, [gradeScopedEvents, selectedDateStr, categoryFilter, todayStr]);

  const handlePrevMonth = () => {
    setSelectedDateStr(null);
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    setSelectedDateStr(null);
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSubmitDDay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ddayTitle.trim() || !ddayDate) return;
    onAddDDay({
      title: ddayTitle.trim(),
      date: ddayDate,
      category: ddayCategory,
      color: ddayColor,
    });
    setDdayTitle('');
    setDdayDate(getRelativeDateString(14));
    setDdaySheetOpen(false);
  };

  const handlePinEventToDDay = (ev: GroupedEvent) => {
    const alreadyPinned = customDDays.some(
      (d) => d.date === ev.date && d.title === ev.title
    );
    if (alreadyPinned) return;
    onAddDDay({
      title: ev.title,
      date: ev.date,
      category: ev.category === '시험' ? '시험' : '기타',
      color: ev.category === '시험' ? 'red' : ev.category === '행사' ? 'amber' : 'blue',
    });
  };

  const maxPeriod = Math.max(activeTimetable?.maxPeriod ?? 6, 5);
  const periodRows = Array.from({ length: maxPeriod }, (_, i) => i + 1);

  return (
    <div className="animate-tab-enter pb-24 md:pb-12">
      <header className="sticky top-0 z-30 bg-[#F2F4F6]/92 dark:bg-[#121212]/92 backdrop-blur-lg px-5 md:px-2 pt-4 md:pt-6 pb-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[20px] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6]">
              시간표 · 학사일정
            </h1>
            <p className="text-[12.5px] text-[#6B7684] dark:text-[#98A2B3] mt-0.5 tabular-nums">
              {profile.school.schoolName} {profile.grade}학년 {profile.classNum}반
            </p>
          </div>
          {subTab === 'calendar' ? (
            <button
              type="button"
              onClick={() => setDdaySheetOpen(true)}
              className="h-[38px] px-3 rounded-xl bg-[#3182F6] text-white text-[12.5px] font-bold flex items-center gap-1 active:scale-95 transition-transform"
            >
              <Plus className="w-4 h-4" />
              <span>D-Day 추가</span>
            </button>
          ) : (
            timetable &&
            timetable.maxPeriod > 0 && (
              <button
                type="button"
                onClick={handleExportTimetable}
                disabled={sharingCard}
                className="h-[38px] px-3 rounded-xl bg-white dark:bg-[#1E1E1E] text-[#333D4B] dark:text-[#E5E8EB] text-[12.5px] font-bold flex items-center gap-1.5 shadow-xs dark:shadow-none active:scale-95 transition-transform disabled:opacity-50"
              >
                <Share2 className="w-3.5 h-3.5 text-[#3182F6]" />
                <span>카드 저장</span>
              </button>
            )
          )}
        </div>

        {/* Apple-style Segmented Control */}
        <div className="mt-3.5 grid grid-cols-2 gap-1 p-1 bg-[#E5E8EB]/80 dark:bg-[#1E1E1E] rounded-2xl">
          <button
            type="button"
            onClick={() => setSubTab('timetable')}
            className={`h-[38px] rounded-xl text-[13.5px] font-bold whitespace-nowrap transition-all ${
              subTab === 'timetable'
                ? 'bg-white dark:bg-[#2C2C2E] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                : 'text-[#6B7684] dark:text-[#8B95A1]'
            }`}
          >
            우리 반 시간표
          </button>
          <button
            type="button"
            onClick={() => setSubTab('calendar')}
            className={`h-[38px] rounded-xl text-[13.5px] font-bold whitespace-nowrap transition-all ${
              subTab === 'calendar'
                ? 'bg-white dark:bg-[#2C2C2E] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                : 'text-[#6B7684] dark:text-[#8B95A1]'
            }`}
          >
            학사일정 & D-Day
          </button>
        </div>
      </header>

      <div className="px-4 md:px-2 mt-2">
        {subTab === 'timetable' ? (
          <div className="space-y-3 animate-tab-enter">
            {/* Week Selector & Refresh Bar */}
            <div className="bg-white dark:bg-[#1E1E1E] rounded-2xl px-3 py-2 shadow-[0_2px_10px_rgba(0,0,0,0.025)] dark:shadow-none flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setWeekOffset((w) => w - 1)}
                aria-label="이전 주 시간표"
                className="w-8 h-8 rounded-xl flex items-center justify-center text-[#4E5968] dark:text-[#B0B8C1] hover:bg-[#F2F4F6] dark:hover:bg-[#2A2A2D] active:scale-90 transition-all"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-2">
                <span className="text-[13.5px] font-bold text-[#191F28] dark:text-[#F2F4F6] tabular-nums">
                  {weekRangeLabel}
                </span>
                {weekOffset !== 0 && (
                  <button
                    type="button"
                    onClick={() => setWeekOffset(0)}
                    className="px-2 py-0.5 rounded-md bg-[#EBF3FE] dark:bg-[#1B2B44] text-[11px] font-bold text-[#3182F6]"
                  >
                    이번 주
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1">
                {weekOffset === 0 && onRefreshTimetable && (
                  <button
                    type="button"
                    onClick={() => onRefreshTimetable()}
                    disabled={timetableRefreshing}
                    aria-label="시간표 새로고침"
                    className="w-8 h-8 rounded-xl flex items-center justify-center text-[#6B7684] dark:text-[#98A2B3] hover:bg-[#F2F4F6] dark:hover:bg-[#2A2A2D] active:scale-90 transition-all disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${timetableRefreshing ? 'animate-spin text-[#3182F6]' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setWeekOffset((w) => w + 1)}
                  aria-label="다음 주 시간표"
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-[#4E5968] dark:text-[#B0B8C1] hover:bg-[#F2F4F6] dark:hover:bg-[#2A2A2D] active:scale-90 transition-all"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {otherWeekLoading ? (
              <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-10 flex flex-col items-center justify-center gap-2 text-[#8B95A1]">
                <Loader2 className="w-5 h-5 animate-spin text-[#3182F6]" />
                <p className="text-[13px] font-medium">해당 주간 나이스 시간표를 불러오고 있어요</p>
              </section>
            ) : activeTimetable && activeTimetable.maxPeriod === 0 ? (
              <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-8 text-center shadow-[0_2px_14px_rgba(0,0,0,0.035)] dark:shadow-none">
                <p className="text-[15.5px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                  선택한 주간에 등록된 나이스 시간표가 없어요
                </p>
                <p className="mt-1.5 text-[13px] text-[#8B95A1]">
                  방학·시험 기간이거나 학교에서 아직 해당 주간 시간표를 등록하지 않았습니다. 좌우 화살표로 다른 주간을 확인해 보세요.
                </p>
              </section>
            ) : (
              <>
                {activeTimetable?.isStale && (
                  <StaleDataBadge
                    refreshing={timetableRefreshing}
                    onRefresh={() => onRefreshTimetable?.()}
                  />
                )}
                {activeTimetable?.source === 'sample' && (
                  <div className="px-4 py-3 rounded-2xl bg-[#FFF6E5] dark:bg-[#352815] text-[12.5px] font-medium text-[#A85A00] dark:text-[#FFC466] leading-relaxed">
                    현재 미리보기 네트워크에서 나이스 시간표 서버 접속이 제한되어 임시 시간표가 표시되고 있어요. 실제 배포 환경에서는 {profile.school.schoolName}의 실시간 시간표가 자동으로 불러와집니다.
                  </div>
                )}
                <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-3.5 shadow-[0_2px_14px_rgba(0,0,0,0.035)] dark:shadow-none">
                  <div className="grid grid-cols-[34px_repeat(5,minmax(0,1fr))] gap-1.5 mb-2">
                    <div className="text-center text-[11px] font-semibold text-[#8B95A1] py-1.5">
                      교시
                    </div>
                    {WEEKDAYS.map((d, idx) => {
                      const isToday = weekOffset === 0 && d.key === todayWeekday;
                      const holidayName = activeTimetable?.dayHolidays?.[d.key];
                      const dayNum = selectedWeekDates[idx]?.getDate();
                      return (
                        <div
                          key={d.key}
                          className={`text-center py-1 rounded-xl ${
                            isToday
                              ? 'bg-[#3182F6] text-white'
                              : holidayName
                                ? 'bg-[#FFF0F1] dark:bg-[#331B1E] text-[#F04452]'
                                : 'text-[#4E5968] dark:text-[#B0B8C1]'
                          }`}
                        >
                          <div className="text-[13px] font-bold leading-tight">{d.label}</div>
                          <div
                            className={`text-[10px] font-medium tabular-nums ${
                              isToday
                                ? 'text-white/80'
                                : holidayName
                                  ? 'text-[#F04452]'
                                  : 'text-[#8B95A1]'
                            }`}
                          >
                            {holidayName ? holidayName : dayNum}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="space-y-1.5">
                    {periodRows.map((period) => (
                      <div
                        key={period}
                        className="grid grid-cols-[34px_repeat(5,minmax(0,1fr))] gap-1.5 items-stretch"
                      >
                        <div className="flex flex-col items-center justify-center text-[12px] font-bold text-[#8B95A1] tabular-nums">
                          <span>{period}</span>
                        </div>

                        {WEEKDAYS.map((d) => {
                          const cell = activeTimetable?.days[d.key]?.find(
                            (c) => c.period === period
                          );
                          const holidayName = activeTimetable?.dayHolidays?.[d.key];
                          const isTodayCol = weekOffset === 0 && d.key === todayWeekday;
                          const isCurrentNow = isTodayCol && currentPeriod === period;

                          if (!cell) {
                            if (holidayName) {
                              return (
                                <div
                                  key={`${d.key}-${period}`}
                                  className="h-[56px] md:h-[68px] rounded-xl bg-[#FFF5F5]/70 dark:bg-[#2A1B1D]/50 flex items-center justify-center"
                                >
                                  {period === 1 && (
                                    <span className="text-[11px] font-bold text-[#F04452]/80">
                                      휴업
                                    </span>
                                  )}
                                </div>
                              );
                            }
                            return (
                              <button
                                key={`${d.key}-${period}`}
                                type="button"
                                onClick={() =>
                                  openCellSheet(
                                    d.key,
                                    d.label,
                                    { period, subject: '', room: '' },
                                    true
                                  )
                                }
                                aria-label={`${d.label}요일 ${period}교시 과목 추가`}
                                className={`h-[56px] md:h-[68px] rounded-xl flex items-center justify-center transition-colors group ${
                                  isTodayCol
                                    ? 'bg-[#F5F9FF] dark:bg-[#192334]/60 hover:bg-[#EBF3FE] dark:hover:bg-[#1D2D44]'
                                    : 'bg-[#F9FAFB] dark:bg-[#232326]/60 hover:bg-[#F2F4F6] dark:hover:bg-[#2B2B2E]'
                                }`}
                              >
                                <Plus className="w-3.5 h-3.5 text-[#D1D6DB] dark:text-[#48484A] opacity-0 group-hover:opacity-100 transition-opacity" />
                              </button>
                            );
                          }

                          return (
                            <button
                              key={`${d.key}-${period}`}
                              type="button"
                              onClick={() => openCellSheet(d.key, d.label, cell, false)}
                              className={`relative h-[56px] md:h-[68px] px-1 md:px-2 rounded-xl flex flex-col items-center justify-center text-center transition-all active:scale-95 ${
                                isCurrentNow
                                  ? 'bg-[#3182F6] text-white ring-2 ring-[#3182F6]/30 shadow-sm'
                                  : isTodayCol
                                    ? `${getSubjectTone(cell.subject)} ring-1 ring-[#3182F6]/25`
                                    : getSubjectTone(cell.subject)
                              }`}
                            >
                              {cell.isCustom && (
                                <span
                                  aria-label="직접 수정한 수업"
                                  className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                                    isCurrentNow ? 'bg-white' : 'bg-[#3182F6]'
                                  }`}
                                />
                              )}
                              <span className="text-[12px] md:text-[13.5px] font-bold leading-tight line-clamp-2 break-keep">
                                {cell.subject}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </section>

                <p className="px-2 text-[12px] text-[#8B95A1] text-center leading-relaxed">
                  {timetable?.isPartialWithoutKey
                    ? '나이스 실시간 시간표(기본 1~5교시)가 표시되고 있어요. 과목 칸을 탭해 선택과목 수정이나 메모 추가가 가능해요.'
                    : '과목 칸이나 빈 칸을 탭하면 선택과목·이동교실 수정 및 준비물 메모 추가가 가능해요.'}
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4 animate-tab-enter">
            {eventsStale && (
              <StaleDataBadge
                refreshing={eventsRefreshing}
                onRefresh={() => setEventsReloadTick((n) => n + 1)}
              />
            )}
            {eventsSource === 'sample' && (
              <div className="px-4 py-3 rounded-2xl bg-[#FFF6E5] dark:bg-[#352815] text-[12.5px] font-medium text-[#A85A00] dark:text-[#FFC466] leading-relaxed">
                현재 미리보기 네트워크에서 나이스 학사일정 서버 접속이 제한되어 임시 학사일정이 표시 중이에요. 배포 환경에서는 실제 학교 일정으로 자동 연동됩니다.
              </div>
            )}
            {eventsSource === 'school_web' && (
              <div className="px-4 py-2.5 rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[12.5px] font-medium text-[#1B64DA] dark:text-[#8AB4F8]">
                학교 공식 홈페이지 학사일정이 연동되었어요.
              </div>
            )}
            {/* Unified D-Day Strip (Real NEIS Upcoming Exams + User Custom D-Days) */}
            <section>
              <div className="px-1 mb-2.5 flex items-center justify-between">
                <h2 className="text-[14px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                  다가오는 시험 · D-Day
                </h2>
                <span className="text-[12px] text-[#8B95A1] tabular-nums">
                  {unifiedDDays.length}건
                </span>
              </div>

              {unifiedDDays.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setDdaySheetOpen(true)}
                  className="w-full py-6 rounded-3xl bg-white dark:bg-[#1E1E1E] border border-dashed border-[#D1D6DB] dark:border-[#3A3A3C] text-[13.5px] font-semibold text-[#6B7684] dark:text-[#98A2B3] flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>중간고사·기말고사 등 시험 D-Day를 직접 추가해 보세요</span>
                </button>
              ) : (
                <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
                  {unifiedDDays.map((item) => {
                    const diff = calculateDDay(item.date);
                    const accentClass =
                      item.color === 'red'
                        ? 'text-[#F04452]'
                        : item.color === 'amber'
                          ? 'text-[#FF9500]'
                          : item.color === 'emerald'
                            ? 'text-[#10B981]'
                            : 'text-[#3182F6]';

                    return (
                      <div
                        key={item.key}
                        className="shrink-0 w-[176px] bg-white dark:bg-[#1E1E1E] rounded-3xl p-4 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none flex flex-col justify-between"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`text-[11.5px] font-bold ${
                              item.isOfficial
                                ? 'text-[#3182F6]'
                                : 'text-[#6B7684] dark:text-[#98A2B3]'
                            }`}
                          >
                            {item.badge}
                          </span>
                          {!item.isOfficial && item.id && (
                            <button
                              type="button"
                              onClick={() => onDeleteDDay(item.id!)}
                              aria-label={`${item.title} 삭제`}
                              className="p-1 -mr-1 -mt-1 rounded-lg text-[#B0B8C1] hover:text-[#F04452] transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="mt-2">
                          <p
                            className={`text-[24px] font-extrabold tracking-tight tabular-nums ${accentClass}`}
                          >
                            {formatDDayLabel(diff)}
                          </p>
                          <p className="mt-1 text-[14px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate">
                            {item.title}
                          </p>
                          <p className="mt-0.5 text-[11.5px] text-[#8B95A1] tabular-nums truncate">
                            {item.endDate
                              ? `${formatShortDate(item.date)} ~ ${formatShortDate(item.endDate)}`
                              : formatShortDate(item.date)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Monthly Calendar + Event List (side-by-side on Landscape Tablet) */}
            <div className="space-y-4 md:space-y-0 md:grid md:grid-cols-12 md:gap-5 md:items-start">
            {/* Monthly Academic Calendar */}
            <section className="md:col-span-7 bg-white dark:bg-[#1E1E1E] rounded-3xl p-4 md:p-5 shadow-[0_2px_14px_rgba(0,0,0,0.035)] dark:shadow-none">
              <div className="flex items-center justify-between mb-3 px-1">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  aria-label="이전 달"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#4E5968] dark:text-[#B0B8C1] hover:bg-[#F2F4F6] dark:hover:bg-[#2C2C2E]"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-[16px] font-extrabold text-[#191F28] dark:text-[#F2F4F6] tabular-nums">
                    {viewYear}년 {viewMonth + 1}월
                  </span>
                  {(viewYear !== now.getFullYear() || viewMonth !== now.getMonth()) && (
                    <button
                      type="button"
                      onClick={() => {
                        setViewYear(now.getFullYear());
                        setViewMonth(now.getMonth());
                        setSelectedDateStr(null);
                      }}
                      className="px-2 py-0.5 rounded-md bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] text-[11px] font-bold"
                    >
                      이번 달
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  aria-label="다음 달"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#4E5968] dark:text-[#B0B8C1] hover:bg-[#F2F4F6] dark:hover:bg-[#2C2C2E]"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-7 mb-1">
                {CALENDAR_DAYS.map((day, idx) => (
                  <div
                    key={day}
                    className={`text-center py-1 text-[11.5px] font-semibold ${
                      idx === 0
                        ? 'text-[#F04452]'
                        : idx === 6
                          ? 'text-[#3182F6]'
                          : 'text-[#8B95A1]'
                    }`}
                  >
                    {day}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-y-1">
                {calendarDays.map(({ date, dateStr, isCurrentMonth }) => {
                  const isToday = dateStr === todayStr;
                  const isSelected = dateStr === selectedDateStr;
                  const evtCat = eventDateMap.get(dateStr);
                  const dow = date.getDay();

                  return (
                    <button
                      key={dateStr}
                      type="button"
                      onClick={() =>
                        setSelectedDateStr((prev) => (prev === dateStr ? null : dateStr))
                      }
                      className={`h-[42px] rounded-xl flex flex-col items-center justify-center relative transition-all ${
                        isSelected
                          ? 'bg-[#3182F6] text-white font-bold'
                          : isToday
                            ? 'bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] font-bold'
                            : isCurrentMonth
                              ? dow === 0
                                ? 'text-[#F04452]'
                                : dow === 6
                                  ? 'text-[#3182F6]'
                                  : 'text-[#191F28] dark:text-[#F2F4F6]'
                              : 'text-[#CBD2D9] dark:text-[#424246]'
                      }`}
                    >
                      <span className="text-[13px] tabular-nums">{date.getDate()}</span>
                      {evtCat && dateStr >= todayStr && (
                        <span
                          className={`mt-0.5 w-1.5 h-1.5 rounded-full ${
                            isSelected
                              ? 'bg-white'
                              : evtCat === '시험' || evtCat === '휴업'
                                ? 'bg-[#F04452]'
                                : evtCat === '행사'
                                  ? 'bg-[#FF9500]'
                                  : 'bg-[#3182F6]'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Compact Legend */}
              <div className="mt-3 pt-2.5 border-t border-[#F2F4F6] dark:border-[#2C2C2E] flex items-center justify-between text-[11.5px] text-[#8B95A1] px-1">
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-[#F04452]" />
                    시험·휴업
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-[#FF9500]" />
                    행사
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-[#3182F6]" />
                    학사
                  </span>
                </div>
                {hasOtherGradeEvents && (
                  <button
                    type="button"
                    onClick={() => setOnlyMyGrade((p) => !p)}
                    className={`font-bold transition-colors ${
                      onlyMyGrade ? 'text-[#3182F6]' : 'text-[#6B7684] dark:text-[#98A2B3]'
                    }`}
                  >
                    {onlyMyGrade ? `${profile.grade}학년만` : '전학년 보기'}
                  </button>
                )}
              </div>
            </section>

            {/* Schedule Event List */}
            <section className="md:col-span-5 bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 shadow-[0_2px_14px_rgba(0,0,0,0.035)] dark:shadow-none">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-[15px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                  {selectedDateStr
                    ? `${formatShortDate(selectedDateStr)} 일정`
                    : `${viewMonth + 1}월 학사일정`}
                </h2>
                {selectedDateStr && (
                  <button
                    type="button"
                    onClick={() => setSelectedDateStr(null)}
                    className="text-[12px] font-semibold text-[#3182F6]"
                  >
                    월 전체 보기
                  </button>
                )}
              </div>

              {/* Category Filter */}
              {!selectedDateStr && (
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#F2F4F6] dark:bg-[#262629] rounded-xl mb-3.5">
                  {(['전체', '시험', '행사', '휴업'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`h-[30px] rounded-lg text-[12px] font-bold transition-all ${
                        categoryFilter === cat
                          ? 'bg-white dark:bg-[#3A3A3C] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                          : 'text-[#6B7684] dark:text-[#98A2B3]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}

              {loadingEvents ? (
                <div className="py-8 text-center text-[13px] text-[#8B95A1]">
                  나이스 학사일정을 불러오는 중...
                </div>
              ) : displayedEvents.length === 0 && matchingCustomDDays.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="text-[14px] font-semibold text-[#4E5968] dark:text-[#B0B8C1]">
                    {selectedDateStr
                      ? '선택한 날짜에 등록된 일정이 없어요'
                      : categoryFilter === '시험'
                        ? `${viewMonth + 1}월에 남은 시험 일정이 없어요`
                        : `${viewMonth + 1}월에 남은 학사일정이 없어요`}
                  </p>
                  {onlyMyGrade && hasOtherGradeEvents && (
                    <button
                      type="button"
                      onClick={() => setOnlyMyGrade(false)}
                      className="mt-2 text-[12.5px] font-bold text-[#3182F6]"
                    >
                      다른 학년 일정까지 함께 보기
                    </button>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-[#F2F4F6] dark:divide-[#2C2C2E]">
                  {/* Matching Custom D-Days on selected date */}
                  {selectedDateStr &&
                    matchingCustomDDays.map((dd) => (
                      <li
                        key={`selected-dday-${dd.id}`}
                        className="py-3.5 first:pt-1 last:pb-0 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11.5px] font-bold text-[#F04452]">
                              내 D-Day
                            </span>
                            <span className="text-[14.5px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate">
                              {dd.title}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[12px] text-[#8B95A1] tabular-nums">
                            {dd.category} · {formatDDayLabel(calculateDDay(dd.date))}
                          </p>
                        </div>
                      </li>
                    ))}

                  {/* Real NEIS Academic Events */}
                  {displayedEvents.map((ev) => {
                    const catColor =
                      ev.category === '시험'
                        ? 'text-[#F04452]'
                        : ev.category === '휴업'
                          ? 'text-[#E11D48]'
                          : ev.category === '행사'
                            ? 'text-[#FF9500]'
                            : 'text-[#3182F6]';

                    const gradeText = formatGradeLabel(ev.grades);
                    const isPinned = customDDays.some(
                      (d) => d.date === ev.date && d.title === ev.title
                    );
                    const diff = calculateDDay(ev.date);

                    return (
                      <li
                        key={ev.id}
                        className="py-3.5 first:pt-1 last:pb-0 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                            <span className={`font-bold ${catColor}`}>{ev.category}</span>
                            <span className="text-[#D1D6DB] dark:text-[#48484A]">·</span>
                            <span className="font-semibold text-[#6B7684] dark:text-[#98A2B3] tabular-nums">
                              {ev.endDate
                                ? `${formatShortDate(ev.date)} ~ ${formatShortDate(ev.endDate)}`
                                : formatShortDate(ev.date)}
                            </span>
                            {gradeText && (
                              <>
                                <span className="text-[#D1D6DB] dark:text-[#48484A]">·</span>
                                <span className="text-[#6B7684] dark:text-[#98A2B3]">
                                  {gradeText}
                                </span>
                              </>
                            )}
                          </div>

                          <p className="mt-1 text-[14.5px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                            {ev.title}
                          </p>

                          {ev.description && (
                            <p className="mt-0.5 text-[12.5px] text-[#6B7684] dark:text-[#98A2B3]">
                              {ev.description}
                            </p>
                          )}
                        </div>

                        {diff >= 0 && (
                          <button
                            type="button"
                            onClick={() => handlePinEventToDDay(ev)}
                            disabled={isPinned}
                            className={`shrink-0 mt-1 h-[32px] px-2.5 rounded-xl text-[11.5px] font-bold flex items-center gap-1 transition-all active:scale-95 ${
                              isPinned
                                ? 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#8B95A1]'
                                : 'bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6]'
                            }`}
                          >
                            {isPinned ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>등록됨</span>
                              </>
                            ) : (
                              <>
                                <Pin className="w-3 h-3" />
                                <span>D-Day</span>
                              </>
                            )}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
            </div>
          </div>
        )}
      </div>

      {/* Period Detail & Custom Edit Bottom Sheet */}
      <BottomSheet
        open={Boolean(selectedCell)}
        onClose={() => {
          setSelectedCell(null);
          setIsEditingCell(false);
        }}
        title={
          selectedCell
            ? `${selectedCell.dayLabel}요일 ${selectedCell.cell.period}교시`
            : undefined
        }
        footer={
          selectedCell &&
          !isEditingCell &&
          selectedCell.cell.subject && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsEditingCell(true)}
                className="h-[50px] px-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#333D4B] dark:text-[#E5E8EB] text-[14px] font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
              >
                <Pencil className="w-4 h-4" />
                <span>수정</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onQuickAddSubjectTodo(selectedCell.cell.subject);
                  setSelectedCell(null);
                }}
                className="flex-1 h-[50px] rounded-2xl bg-[#3182F6] text-white text-[14.5px] font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
              >
                <PlusCircle className="w-[18px] h-[18px]" />
                <span>{selectedCell.cell.subject} 준비물·할 일 추가</span>
              </button>
            </div>
          )
        }
      >
        {selectedCell && !isEditingCell ? (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-[13px] font-semibold text-[#3182F6]">과목</p>
                  {/(창체|창의|체험|자율|동아리|진로|봉사)/.test(selectedCell.cell.subject) && (
                    <span className="px-2 py-0.5 rounded-md bg-[#ECFEFF] dark:bg-[#132F35] text-[11px] font-bold text-[#0E7490] dark:text-[#67E8F9]">
                      창의적 체험활동(창체)
                    </span>
                  )}
                  {selectedCell.cell.isCustom && (
                    <span className="px-2 py-0.5 rounded-md bg-[#EBF3FE] dark:bg-[#1B2B44] text-[11px] font-bold text-[#3182F6]">
                      직접 수정됨
                    </span>
                  )}
                </div>
                <h3 className="mt-1 text-[22px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
                  {selectedCell.cell.subject}
                </h3>
              </div>
              {selectedCell.cell.isCustom && onResetCustomCell && (
                <button
                  type="button"
                  onClick={() => {
                    onResetCustomCell(selectedCell.dayKey, selectedCell.cell.period);
                    setSelectedCell(null);
                  }}
                  className="h-8 px-2.5 rounded-xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[12px] font-semibold text-[#6B7684] dark:text-[#98A2B3] flex items-center gap-1 active:scale-95 transition-transform"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>원본 복구</span>
                </button>
              )}
            </div>

            <div className="bg-[#F9FAFB] dark:bg-[#262629] rounded-2xl p-4 space-y-2.5 text-[14px]">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[#6B7684] dark:text-[#98A2B3]">
                  <Clock className="w-4 h-4" />
                  수업 시간
                </span>
                <span className="font-semibold text-[#191F28] dark:text-[#F2F4F6] tabular-nums">
                  {getPeriodTimeRange(profile.school.level, selectedCell.cell.period)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[#6B7684] dark:text-[#98A2B3]">
                  <MapPin className="w-4 h-4" />
                  강의실
                </span>
                <span className="font-semibold text-[#191F28] dark:text-[#F2F4F6]">
                  {selectedCell.cell.room || `${profile.grade}-${profile.classNum} 교실`}
                </span>
              </div>
              {selectedCell.cell.teacher && (
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[#6B7684] dark:text-[#98A2B3]">
                    <User className="w-4 h-4" />
                    선생님
                  </span>
                  <span className="font-semibold text-[#191F28] dark:text-[#F2F4F6]">
                    {selectedCell.cell.teacher}
                  </span>
                </div>
              )}
              {selectedCell.cell.memo && (
                <div className="pt-2 border-t border-[#E5E8EB]/60 dark:border-[#343438] flex items-start gap-2">
                  <StickyNote className="w-4 h-4 text-[#3182F6] shrink-0 mt-0.5" />
                  <p className="text-[13px] text-[#4E5968] dark:text-[#C5CCD4] leading-relaxed">
                    {selectedCell.cell.memo}
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : selectedCell && isEditingCell ? (
          <form onSubmit={handleSaveEditCell} className="space-y-3.5">
            <div>
              <label className="block text-[12.5px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1">
                과목명 (선택과목·이동수업)
              </label>
              <input
                type="text"
                required
                value={editSubject}
                onChange={(e) => setEditSubject(e.target.value)}
                placeholder="예: 물리학Ⅰ, 일본어, 방과후 수학"
                className="w-full h-[46px] px-3.5 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[15px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[12.5px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1">
                  교실 위치
                </label>
                <input
                  type="text"
                  value={editRoom}
                  onChange={(e) => setEditRoom(e.target.value)}
                  placeholder="예: 4층 과학실"
                  className="w-full h-[44px] px-3.5 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[14px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                />
              </div>
              <div>
                <label className="block text-[12.5px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1">
                  선생님 (선택)
                </label>
                <input
                  type="text"
                  value={editTeacher}
                  onChange={(e) => setEditTeacher(e.target.value)}
                  placeholder="예: 김OO 선생님"
                  className="w-full h-[44px] px-3.5 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[14px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[12.5px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1">
                간단 메모 (선택)
              </label>
              <input
                type="text"
                value={editMemo}
                onChange={(e) => setEditMemo(e.target.value)}
                placeholder="예: 체육복 지참, 프린트물 가져오기"
                className="w-full h-[44px] px-3.5 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[14px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
              />
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (!selectedCell.cell.subject) {
                    setSelectedCell(null);
                  }
                  setIsEditingCell(false);
                }}
                className="h-[48px] px-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#4E5968] dark:text-[#B0B8C1] text-[14px] font-bold"
              >
                취소
              </button>
              <button
                type="submit"
                className="flex-1 h-[48px] rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[15px] font-bold active:scale-[0.98] transition-all"
              >
                내 시간표에 저장
              </button>
            </div>
          </form>
        ) : null}
      </BottomSheet>

      {/* Add Custom D-Day Sheet */}
      <BottomSheet
        open={ddaySheetOpen}
        onClose={() => setDdaySheetOpen(false)}
        title="커스텀 시험 · 일정 D-Day 추가"
      >
        <form onSubmit={handleSubmitDDay} className="space-y-4">
          <div>
            <label className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1.5">
              일정 이름
            </label>
            <input
              type="text"
              required
              value={ddayTitle}
              onChange={(e) => setDdayTitle(e.target.value)}
              placeholder="예: 1학기 중간고사, 6월 모의고사"
              className="w-full h-[48px] px-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[15px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
            />
          </div>

          <div>
            <label className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1.5">
              구분
            </label>
            <div className="grid grid-cols-4 gap-2">
              {(['시험', '모의고사', '수행평가', '기타'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setDdayCategory(cat)}
                  className={`h-[42px] rounded-xl text-[13px] font-bold transition-all ${
                    ddayCategory === cat
                      ? 'bg-[#3182F6] text-white'
                      : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#4E5968] dark:text-[#B0B8C1]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1.5">
              목표 날짜
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-[#8B95A1] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                required
                value={ddayDate}
                onChange={(e) => setDdayDate(e.target.value)}
                className="w-full h-[48px] pl-11 pr-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[15px] text-[#191F28] dark:text-[#F2F4F6] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1.5">
              강조 색상
            </label>
            <div className="flex items-center gap-3">
              {(
                [
                  ['red', 'bg-[#F04452]', '코랄 레드'],
                  ['blue', 'bg-[#3182F6]', '토스 블루'],
                  ['amber', 'bg-[#FF9500]', '앰버'],
                  ['emerald', 'bg-[#10B981]', '에메랄드'],
                ] as const
              ).map(([key, bgClass, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDdayColor(key)}
                  aria-label={label}
                  className={`w-10 h-10 rounded-full ${bgClass} flex items-center justify-center transition-transform ${
                    ddayColor === key
                      ? 'scale-110 ring-4 ring-black/15 dark:ring-white/25'
                      : 'opacity-70'
                  }`}
                />
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="w-full h-[52px] mt-2 rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[15.5px] font-bold active:scale-[0.98] transition-all"
          >
            D-Day 저장하기
          </button>
        </form>
      </BottomSheet>
    </div>
  );
};
