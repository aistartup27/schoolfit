import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BookOpen,
  Calculator,
  Calendar,
  Check,
  CheckSquare,
  ChevronRight,
  Clock,
  Cloud,
  Download,
  KeyRound,
  LayoutGrid,
  LogOut,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  School,
  Settings,
  ShieldAlert,
  Smartphone,
  Sun,
  Trash2,
  Type,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  AcademicEvent,
  AuthUser,
  CustomDDay,
  FontScale,
  GradeSubject,
  MealInfo,
  PushNotificationSettings,
  TabKey,
  ThemeMode,
  TodoCategory,
  TodoItem,
  UserProfile,
  WeeklyTimetable,
} from '../types/school';
import { GradeCalculatorPanel } from '../components/GradeCalculatorPanel';
import { ALLERGY_MAP } from '../data/fallbackData';
import {
  calculateDDay,
  formatDDayLabel,
  formatShortDate,
  getEffectiveSchoolWeekday,
  getRelativeDateString,
} from '../utils/dateUtils';
import { BottomSheet } from '../components/BottomSheet';
import { getImportantDishIndices } from '../utils/mealUtils';

interface TodoAndSettingsViewProps {
  profile: UserProfile;
  savedProfiles: UserProfile[];
  theme: ThemeMode;
  fontScale: FontScale;
  authUser: AuthUser | null;
  todos: TodoItem[];
  customDDays: CustomDDay[];
  upcomingExams: AcademicEvent[];
  todayMeals: MealInfo[];
  timetable: WeeklyTimetable | null;
  userAllergies: number[];
  pushSettings: PushNotificationSettings;
  showWebGuide: boolean;
  isPWAInstallable: boolean;
  viewMode?: 'tools' | 'settings';
  gradeSubjects?: GradeSubject[];
  onChangeGradeSubjects?: (subjects: GradeSubject[]) => void;
  initialSubTab?: 'todo' | 'grades' | 'settings';
  prefillTodoSubject?: string | null;
  onClearPrefillSubject?: () => void;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeFontScale: (scale: FontScale) => void;
  onOpenSchoolPicker: () => void;
  onSwitchProfile: (profile: UserProfile) => void;
  onRemoveSavedProfile: (profile: UserProfile) => void;
  onSaveUserAllergies: (codes: number[]) => void;
  onAddTodo: (todo: Omit<TodoItem, 'id' | 'completed' | 'createdAt'>) => void;
  onToggleTodo: (id: string) => void;
  onDeleteTodo: (id: string) => void;
  onGoogleSignIn: () => Promise<void>;
  onOpenCustomAuth: () => void;
  onSignOut: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onOpenWebGuide: () => void;
  onInstallPWA: () => Promise<void>;
  onOpenWidgetMode: () => void;
  onUpdatePushSettings: (settings: PushNotificationSettings) => void;
  onExportBackup: () => void;
  onClearCacheAndReload?: () => void;
  onResetAllData: () => void;
  onNavigateTab?: (tab: TabKey) => void;
}

const SUBJECT_OPTIONS = ['국어', '수학', '영어', '과학', '사회', '역사', '체육', '미술', '음악', '창체', '기타'];
const CATEGORY_OPTIONS: TodoCategory[] = ['수행평가', '준비물', '숙제', '시험'];

function profileKey(p: UserProfile): string {
  return `${p.school.atptCode}-${p.school.schoolCode}-${p.grade}-${p.classNum}`;
}

export const TodoAndSettingsView: React.FC<TodoAndSettingsViewProps> = ({
  profile,
  savedProfiles,
  theme,
  fontScale,
  authUser,
  todos,
  customDDays,
  upcomingExams,
  todayMeals,
  timetable,
  userAllergies,
  pushSettings,
  showWebGuide,
  isPWAInstallable,
  viewMode = 'tools',
  gradeSubjects = [],
  onChangeGradeSubjects,
  initialSubTab = 'todo',
  prefillTodoSubject,
  onClearPrefillSubject,
  onChangeTheme,
  onChangeFontScale,
  onOpenSchoolPicker,
  onSwitchProfile,
  onRemoveSavedProfile,
  onSaveUserAllergies,
  onAddTodo,
  onToggleTodo,
  onDeleteTodo,
  onGoogleSignIn,
  onOpenCustomAuth,
  onSignOut,
  onSyncNow,
  onOpenWebGuide,
  onInstallPWA,
  onOpenWidgetMode,
  onUpdatePushSettings,
  onExportBackup,
  onClearCacheAndReload,
  onResetAllData,
  onNavigateTab,
}) => {
  const [subTab, setSubTab] = useState<'todo' | 'grades' | 'settings'>(
    viewMode === 'settings' ? 'settings' : initialSubTab === 'settings' ? 'todo' : initialSubTab
  );

  // Todo filters & add modal
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'done'>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('전체');
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [todoTitle, setTodoTitle] = useState('');
  const [todoSubject, setTodoSubject] = useState('수학');
  const [todoCategory, setTodoCategory] = useState<TodoCategory>('수행평가');
  const [todoDueDate, setTodoDueDate] = useState(getRelativeDateString(2));

  // Settings local states
  const [authBusy, setAuthBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [allergySheetOpen, setAllergySheetOpen] = useState(false);
  const [notifPreviewOpen, setNotifPreviewOpen] = useState(false);
  const [resetSheetOpen, setResetSheetOpen] = useState(false);

  useEffect(() => {
    if (viewMode === 'settings') {
      setSubTab('settings');
    } else {
      setSubTab(initialSubTab === 'grades' ? 'grades' : 'todo');
    }
  }, [initialSubTab, viewMode]);

  useEffect(() => {
    if (prefillTodoSubject) {
      setSubTab('todo');
      const matched =
        SUBJECT_OPTIONS.find((s) => prefillTodoSubject.includes(s)) ?? '기타';
      setTodoSubject(matched);
      setTodoTitle(`${prefillTodoSubject} `);
      setAddSheetOpen(true);
      onClearPrefillSubject?.();
    }
  }, [prefillTodoSubject, onClearPrefillSubject]);

  const filteredTodos = useMemo(() => {
    return todos
      .filter((t) => {
        if (statusFilter === 'active' && t.completed) return false;
        if (statusFilter === 'done' && !t.completed) return false;
        if (subjectFilter !== '전체' && t.subject !== subjectFilter) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        return a.dueDate.localeCompare(b.dueDate);
      });
  }, [todos, statusFilter, subjectFilter]);

  const completedCount = todos.filter((t) => t.completed).length;
  const progressPct = todos.length > 0 ? Math.round((completedCount / todos.length) * 100) : 0;

  const lunchMeal = todayMeals.find((m) => m.mealType === '중식') ?? todayMeals[0] ?? null;
  const nearestDDay = useMemo(() => {
    const upcoming = [
      ...customDDays.map((d) => ({ title: d.title, diff: calculateDDay(d.date) })),
      ...upcomingExams.map((e) => ({ title: e.title, diff: calculateDDay(e.date) })),
    ]
      .filter((x) => x.diff >= 0)
      .sort((a, b) => a.diff - b.diff);
    return upcoming[0] ?? null;
  }, [customDDays, upcomingExams]);

  const { weekday } = getEffectiveSchoolWeekday();
  const widgetPeriods = (timetable?.days[weekday] ?? []).slice(0, 4);

  const handleSubmitTodo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!todoTitle.trim()) return;
    onAddTodo({
      title: todoTitle.trim(),
      subject: todoSubject,
      category: todoCategory,
      dueDate: todoDueDate,
    });
    setTodoTitle('');
    setTodoDueDate(getRelativeDateString(2));
    setAddSheetOpen(false);
  };

  const handleAuthAction = async () => {
    setAuthBusy(true);
    try {
      if (authUser) {
        await onSignOut();
      } else {
        await onGoogleSignIn();
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSyncAction = async () => {
    setSyncBusy(true);
    try {
      await onSyncNow();
    } finally {
      setSyncBusy(false);
    }
  };

  const toggleAllergy = (code: number) => {
    if (userAllergies.includes(code)) {
      onSaveUserAllergies(userAllergies.filter((c) => c !== code));
    } else {
      onSaveUserAllergies([...userAllergies, code].sort((a, b) => a - b));
    }
  };

  const formatSyncTime = (iso: string) => {
    try {
      const d = new Date(iso);
      return `${d.getHours().toString().padStart(2, '0')}:${d
        .getMinutes()
        .toString()
        .padStart(2, '0')} 동기화 완료`;
    } catch {
      return '방금 동기화됨';
    }
  };

  const currentKey = profileKey(profile);

  return (
    <div className="animate-tab-enter pb-24 md:pb-12">
      <header className="sticky top-0 z-30 bg-[#F2F4F6]/92 dark:bg-[#121212]/92 backdrop-blur-lg px-5 md:px-2 pt-4 md:pt-6 pb-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[20px] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6]">
              {viewMode === 'settings'
                ? '설정'
                : subTab === 'grades'
                  ? '성적 계산기'
                  : '스쿨 도구'}
            </h1>
            <p className="text-[12.5px] text-[#6B7684] dark:text-[#98A2B3] mt-0.5">
              {viewMode === 'settings'
                ? '학교 전환, 계정 동기화, 알레르기, 화면, 알림을 설정해요'
                : subTab === 'grades'
                  ? '반영 비율과 점수로 목표 등급까지 필요한 점수를 계산해요'
                  : '할 일·수행평가, 성적 계산기, 위젯을 한곳에서 써보세요'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {viewMode === 'tools' && subTab === 'todo' && (
              <button
                type="button"
                onClick={() => setAddSheetOpen(true)}
                className="h-[38px] px-3.5 rounded-xl bg-[#3182F6] text-white text-[13px] font-bold flex items-center gap-1 active:scale-95 transition-transform"
              >
                <Plus className="w-4 h-4" />
                <span>할 일 추가</span>
              </button>
            )}
            {viewMode === 'tools' && (
              <button
                type="button"
                onClick={onOpenWidgetMode}
                aria-label="홈 위젯 모드 열기"
                className="h-[38px] px-3 rounded-xl bg-white dark:bg-[#1E1E1E] text-[#333D4B] dark:text-[#E5E8EB] text-[12.5px] font-bold flex items-center gap-1.5 shadow-xs dark:shadow-none active:scale-95 transition-transform"
              >
                <LayoutGrid className="w-3.5 h-3.5 text-[#3182F6]" />
                <span className="hidden sm:inline">위젯</span>
              </button>
            )}
            {viewMode === 'tools' && onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('more')}
                aria-label="설정 열기"
                className="md:hidden w-[38px] h-[38px] rounded-xl bg-white dark:bg-[#1E1E1E] text-[#6B7684] dark:text-[#98A2B3] flex items-center justify-center shadow-xs dark:shadow-none active:scale-95 transition-transform"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {viewMode === 'tools' && (
          <div className="mt-3.5 grid grid-cols-2 gap-1 p-1 bg-[#E5E8EB]/80 dark:bg-[#1E1E1E] rounded-2xl">
            <button
              type="button"
              onClick={() => setSubTab('todo')}
              className={`h-[38px] rounded-xl text-[13px] font-bold whitespace-nowrap flex items-center justify-center gap-1.5 transition-all ${
                subTab === 'todo'
                  ? 'bg-white dark:bg-[#2C2C2E] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                  : 'text-[#6B7684] dark:text-[#8B95A1]'
              }`}
            >
              <CheckSquare className="w-4 h-4" />
              <span>할 일 · 수행평가 ({todos.filter((t) => !t.completed).length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('grades')}
              className={`h-[38px] rounded-xl text-[13px] font-bold whitespace-nowrap flex items-center justify-center gap-1.5 transition-all ${
                subTab === 'grades'
                  ? 'bg-white dark:bg-[#2C2C2E] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                  : 'text-[#6B7684] dark:text-[#8B95A1]'
              }`}
            >
              <Calculator className="w-4 h-4" />
              <span>성적 계산기</span>
            </button>
          </div>
        )}
      </header>

      <div className="px-4 md:px-2 mt-2">
        {viewMode === 'tools' && subTab === 'grades' ? (
          <GradeCalculatorPanel
            subjects={gradeSubjects}
            onChangeSubjects={(next) => onChangeGradeSubjects?.(next)}
          />
        ) : viewMode === 'tools' ? (
          <div className="space-y-3.5 md:space-y-0 md:grid md:grid-cols-12 md:gap-5 md:items-start animate-tab-enter">
            <div className="space-y-3.5 md:col-span-5">
            {/* Progress Summary Card */}
            <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[13px] font-semibold text-[#6B7684] dark:text-[#98A2B3]">
                    이번 주 달성률
                  </p>
                  <p className="mt-0.5 text-[22px] font-extrabold text-[#191F28] dark:text-[#F2F4F6] tabular-nums">
                    {progressPct}%
                  </p>
                </div>
                <div className="text-right text-[12.5px] text-[#6B7684] dark:text-[#98A2B3] tabular-nums">
                  <span className="font-bold text-[#3182F6]">{completedCount}</span> / {todos.length} 완료
                </div>
              </div>
              <div className="mt-3 h-2 rounded-full bg-[#F2F4F6] dark:bg-[#2A2A2D] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#3182F6] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </section>

            {/* Status & Subject Filters */}
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#E5E8EB]/70 dark:bg-[#1E1E1E] rounded-2xl">
                {(
                  [
                    ['all', '전체'],
                    ['active', '진행 중'],
                    ['done', '완료됨'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={`h-[34px] rounded-xl text-[12.5px] font-semibold transition-all ${
                      statusFilter === key
                        ? 'bg-white dark:bg-[#2C2C2E] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                        : 'text-[#6B7684] dark:text-[#8B95A1]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                {['전체', ...SUBJECT_OPTIONS].map((subj) => {
                  const active = subjectFilter === subj;
                  return (
                    <button
                      key={subj}
                      type="button"
                      onClick={() => setSubjectFilter(subj)}
                      className={`shrink-0 h-[32px] px-3 rounded-xl text-[12.5px] font-semibold transition-colors ${
                        active
                          ? 'bg-[#191F28] dark:bg-[#F2F4F6] text-white dark:text-[#121212]'
                          : 'bg-white dark:bg-[#1E1E1E] text-[#4E5968] dark:text-[#B0B8C1]'
                      }`}
                    >
                      {subj}
                    </button>
                  );
                })}
              </div>
            </div>
            </div>

            {/* Todo Items List */}
            <section className="md:col-span-7 bg-white dark:bg-[#1E1E1E] rounded-3xl shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none overflow-hidden">
              {filteredTodos.length === 0 ? (
                <div className="py-12 px-5 text-center">
                  <p className="text-[15px] font-bold text-[#4E5968] dark:text-[#B0B8C1]">
                    등록된 할 일이 없어요
                  </p>
                  <p className="mt-1 text-[13px] text-[#8B95A1]">
                    상단 추가 버튼으로 수행평가나 준비물을 기록해 보세요.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[#F2F4F6] dark:divide-[#2C2C2E]">
                  {filteredTodos.map((todo) => {
                    const diff = calculateDDay(todo.dueDate);
                    return (
                      <li
                        key={todo.id}
                        className="px-4 py-3.5 flex items-center gap-3 hover:bg-[#F9FAFB] dark:hover:bg-[#252528] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => onToggleTodo(todo.id)}
                          aria-label={todo.completed ? '완료 취소' : '완료 표시'}
                          className={`w-[26px] h-[26px] rounded-lg flex items-center justify-center shrink-0 transition-all active:scale-90 ${
                            todo.completed
                              ? 'bg-[#3182F6] text-white'
                              : 'border-2 border-[#D1D6DB] dark:border-[#48484A]'
                          }`}
                        >
                          {todo.completed && <Check className="w-4 h-4" strokeWidth={2.7} />}
                        </button>

                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-[14.5px] font-semibold leading-snug ${
                              todo.completed
                                ? 'line-through text-[#8B95A1]'
                                : 'text-[#191F28] dark:text-[#F2F4F6]'
                            }`}
                          >
                            {todo.title}
                          </p>
                          <div className="mt-1 flex items-center gap-1.5 text-[12px] text-[#8B95A1] tabular-nums">
                            <span className="font-semibold text-[#3182F6]">{todo.subject}</span>
                            <span aria-hidden="true">·</span>
                            <span>{todo.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatShortDate(todo.dueDate)}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!todo.completed && (
                            <span
                              className={`text-[12px] font-bold tabular-nums ${
                                diff <= 1 ? 'text-[#F04452]' : 'text-[#6B7684] dark:text-[#98A2B3]'
                              }`}
                            >
                              {formatDDayLabel(diff)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteTodo(todo.id)}
                            aria-label="할 일 삭제"
                            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#B0B8C1] hover:text-[#F04452] hover:bg-[#FFF0F1] dark:hover:bg-[#321B1D] transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        ) : (
          <div className="space-y-4 md:space-y-0 md:grid md:grid-cols-2 md:gap-4 md:items-start animate-tab-enter">
            {/* 0. Web-Only First-Time Visual Guide & Home Screen App Install (disappears when installed) */}
            {showWebGuide && (
              <section className="md:col-span-2 bg-gradient-to-br from-[#3182F6] to-[#1B64DA] rounded-3xl p-5 text-white shadow-[0_6px_22px_rgba(49,130,246,0.22)]">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[12px] font-bold text-white/85">
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>웹 접속 전용 안내 · 앱 설치 시 자동 숨김</span>
                    </div>
                    <h2 className="text-[17px] font-extrabold tracking-tight">
                      홈 화면에 스쿨데이 설치하고 위젯으로 써보세요
                    </h2>
                    <p className="text-[13px] text-white/85">
                      안드로이드·아이폰 홈 화면 추가 방법과 첫 사용법을 이미지로 쉽게 안내해 드려요.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isPWAInstallable && (
                      <button
                        type="button"
                        onClick={() => void onInstallPWA()}
                        className="h-[42px] px-4 rounded-2xl bg-white text-[#1B64DA] text-[13px] font-extrabold flex items-center gap-1.5 active:scale-95 transition-transform"
                      >
                        <Download className="w-4 h-4" />
                        <span>앱 설치</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenWebGuide}
                      className="h-[42px] px-4 rounded-2xl bg-white/18 hover:bg-white/25 text-white text-[13px] font-bold flex items-center gap-1.5 active:scale-95 transition-all"
                    >
                      <BookOpen className="w-4 h-4" />
                      <span>이미지 안내 보기</span>
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* 1. School Profile & Sibling/Multi-School Quick Switcher */}
            <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] flex items-center justify-center shrink-0">
                    <School className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[12px] font-semibold text-[#8B95A1]">현재 학교</p>
                    <p className="text-[16px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate">
                      {profile.school.schoolName}
                    </p>
                    <p className="text-[12.5px] text-[#6B7684] dark:text-[#98A2B3] tabular-nums">
                      {profile.grade}학년 {profile.classNum}반 · {profile.school.region}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenSchoolPicker}
                  className="shrink-0 h-[38px] px-3.5 rounded-xl bg-[#3182F6] text-white text-[13px] font-bold active:scale-95 transition-transform"
                >
                  추가·변경
                </button>
              </div>

              {savedProfiles.length > 1 && (
                <div className="mt-4 pt-3.5 border-t border-[#F2F4F6] dark:border-[#2C2C2E]">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#6B7684] dark:text-[#98A2B3] mb-2.5">
                    <Users className="w-3.5 h-3.5 text-[#3182F6]" />
                    <span>형제·자매 빠른 전환</span>
                  </div>
                  <div className="space-y-1.5">
                    {savedProfiles.map((sp) => {
                      const key = profileKey(sp);
                      const isCurrent = key === currentKey;
                      return (
                        <div
                          key={key}
                          className={`flex items-center justify-between px-3.5 py-2.5 rounded-2xl transition-colors ${
                            isCurrent
                              ? 'bg-[#EBF3FE] dark:bg-[#1B2B44]'
                              : 'bg-[#F9FAFB] dark:bg-[#262629]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSwitchProfile(sp)}
                            className="flex-1 text-left min-w-0 flex items-center gap-2"
                          >
                            <span
                              className={`text-[13.5px] font-bold truncate ${
                                isCurrent
                                  ? 'text-[#3182F6]'
                                  : 'text-[#191F28] dark:text-[#F2F4F6]'
                              }`}
                            >
                              {sp.school.schoolName}
                            </span>
                            <span className="text-[12px] font-semibold text-[#6B7684] dark:text-[#98A2B3] shrink-0 tabular-nums">
                              {sp.grade}-{sp.classNum}
                            </span>
                          </button>
                          {isCurrent ? (
                            <span className="text-[11.5px] font-bold text-[#3182F6] shrink-0">
                              사용 중
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onRemoveSavedProfile(sp)}
                              aria-label={`${sp.school.schoolName} 목록에서 삭제`}
                              className="p-1 text-[#B0B8C1] hover:text-[#F04452] shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* 2. Personal Allergy Quick Management */}
            <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none overflow-hidden">
              <button
                type="button"
                onClick={() => setAllergySheetOpen(true)}
                className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-[#F9FAFB] dark:hover:bg-[#252528] active:bg-[#F2F4F6] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-[#FFF6E5] dark:bg-[#352815] text-[#FF9500] flex items-center justify-center shrink-0">
                    <ShieldAlert className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[15px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                      내 알레르기 식품 관리
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-[#6B7684] dark:text-[#98A2B3] truncate">
                      {userAllergies.length > 0
                        ? userAllergies.map((c) => ALLERGY_MAP[c]).join(', ')
                        : '설정하면 급식 메뉴에서 자동으로 강조 표시해요'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#B0B8C1] shrink-0" />
              </button>
            </section>

            {/* 3. Display Settings (Theme + Font Size) */}
            <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none space-y-5">
              <div>
                <h2 className="text-[14.5px] font-bold text-[#191F28] dark:text-[#F2F4F6] mb-3">
                  화면 테마
                </h2>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['light', '라이트', Sun],
                      ['dark', '다크', Moon],
                      ['system', '시스템', Monitor],
                    ] as const
                  ).map(([mode, label, Icon]) => {
                    const active = theme === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onChangeTheme(mode)}
                        className={`h-[46px] rounded-2xl flex items-center justify-center gap-1.5 text-[13.5px] font-bold transition-all active:scale-95 ${
                          active
                            ? 'bg-[#3182F6] text-white shadow-sm shadow-[#3182F6]/25'
                            : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#4E5968] dark:text-[#B0B8C1]'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-4 border-t border-[#F2F4F6] dark:border-[#2C2C2E]">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Type className="w-4 h-4 text-[#3182F6]" />
                    <h2 className="text-[14.5px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                      글자 크기
                    </h2>
                  </div>
                  <span className="text-[12px] text-[#8B95A1]">가독성 맞춤 조절</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['small', '작게'],
                      ['medium', '보통'],
                      ['large', '크게'],
                    ] as const
                  ).map(([scale, label]) => {
                    const active = fontScale === scale;
                    return (
                      <button
                        key={scale}
                        type="button"
                        onClick={() => onChangeFontScale(scale)}
                        className={`h-[44px] rounded-2xl font-bold transition-all active:scale-95 ${
                          scale === 'small'
                            ? 'text-[12.5px]'
                            : scale === 'large'
                              ? 'text-[15.5px]'
                              : 'text-[14px]'
                        } ${
                          active
                            ? 'bg-[#191F28] dark:bg-[#F2F4F6] text-white dark:text-[#121212]'
                            : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#4E5968] dark:text-[#B0B8C1]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 4. Push Notification Preferences (Android App Ready) */}
            <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none">
              <div className="flex items-center justify-between mb-3.5">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#FF9500]" />
                  <h2 className="text-[14.5px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                    푸시 알림 설정
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#6B7684] dark:text-[#98A2B3]">
                  <Smartphone className="w-3.5 h-3.5" />
                  Android 앱 연동
                </span>
              </div>

              <div className="divide-y divide-[#F2F4F6] dark:divide-[#2C2C2E]">
                <div className="py-3 first:pt-0 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[14px] font-semibold text-[#191F28] dark:text-[#F2F4F6]">
                      아침 급식 알림
                    </p>
                    <p className="text-[12px] text-[#8B95A1]">
                      등교 전 오늘의 중식 메뉴와 알레르기를 알려드려요
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pushSettings.morningMeal}
                    onClick={() =>
                      onUpdatePushSettings({
                        ...pushSettings,
                        morningMeal: !pushSettings.morningMeal,
                      })
                    }
                    className={`w-[50px] h-[30px] rounded-full p-0.5 transition-colors shrink-0 ${
                      pushSettings.morningMeal
                        ? 'bg-[#3182F6]'
                        : 'bg-[#D1D6DB] dark:bg-[#3A3A3C]'
                    }`}
                  >
                    <span
                      className={`block w-[26px] h-[26px] rounded-full bg-white shadow-sm transition-transform ${
                        pushSettings.morningMeal ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {pushSettings.morningMeal && (
                  <div className="py-3 flex items-center justify-between">
                    <span className="text-[13px] text-[#6B7684] dark:text-[#98A2B3]">
                      발송 시각
                    </span>
                    <div className="flex gap-1.5">
                      {['07:00', '07:30', '08:00'].map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() =>
                            onUpdatePushSettings({ ...pushSettings, morningMealTime: t })
                          }
                          className={`px-2.5 h-[30px] rounded-lg text-[12px] font-bold tabular-nums ${
                            pushSettings.morningMealTime === t
                              ? 'bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6]'
                              : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#6B7684] dark:text-[#98A2B3]'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[14px] font-semibold text-[#191F28] dark:text-[#F2F4F6]">
                      필독 공지 · 가정통신문 즉시 알림
                    </p>
                    <p className="text-[12px] text-[#8B95A1]">
                      중요 공지 등록 및 제출 마감 임박 시 푸시 알림
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pushSettings.importantNotice}
                    onClick={() =>
                      onUpdatePushSettings({
                        ...pushSettings,
                        importantNotice: !pushSettings.importantNotice,
                      })
                    }
                    className={`w-[50px] h-[30px] rounded-full p-0.5 transition-colors shrink-0 ${
                      pushSettings.importantNotice
                        ? 'bg-[#3182F6]'
                        : 'bg-[#D1D6DB] dark:bg-[#3A3A3C]'
                    }`}
                  >
                    <span
                      className={`block w-[26px] h-[26px] rounded-full bg-white shadow-sm transition-transform ${
                        pushSettings.importantNotice ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="py-3 last:pb-0 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[14px] font-semibold text-[#191F28] dark:text-[#F2F4F6]">
                      수행평가 · 준비물 전날 리마인드
                    </p>
                    <p className="text-[12px] text-[#8B95A1]">
                      마감 하루 전 저녁 8시에 미완료 할 일을 알려드려요
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pushSettings.todoDeadlineReminder}
                    onClick={() =>
                      onUpdatePushSettings({
                        ...pushSettings,
                        todoDeadlineReminder: !pushSettings.todoDeadlineReminder,
                      })
                    }
                    className={`w-[50px] h-[30px] rounded-full p-0.5 transition-colors shrink-0 ${
                      pushSettings.todoDeadlineReminder
                        ? 'bg-[#3182F6]'
                        : 'bg-[#D1D6DB] dark:bg-[#3A3A3C]'
                    }`}
                  >
                    <span
                      className={`block w-[26px] h-[26px] rounded-full bg-white shadow-sm transition-transform ${
                        pushSettings.todoDeadlineReminder ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setNotifPreviewOpen((p) => !p)}
                className="mt-3.5 w-full h-[42px] rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[13px] font-bold text-[#333D4B] dark:text-[#D1D6DB] active:scale-[0.98] transition-all"
              >
                {notifPreviewOpen ? '알림 미리보기 접기' : '아침 급식 알림 미리보기'}
              </button>

              {notifPreviewOpen && (
                <div className="mt-3 p-3.5 rounded-2xl bg-[#191F28] dark:bg-[#2C2C2E] text-white shadow-md animate-fade-in">
                  <div className="flex items-center justify-between text-[11px] text-white/70">
                    <span className="font-bold text-white">스쿨데이 · {profile.school.schoolName}</span>
                    <span className="tabular-nums">오전 {pushSettings.morningMealTime}</span>
                  </div>
                  <p className="mt-1 text-[13px] font-bold">오늘의 점심 메뉴가 도착했어요</p>
                  <p className="mt-0.5 text-[12px] text-white/80 line-clamp-2">
                    {lunchMeal
                      ? lunchMeal.dishes
                          .slice(0, 5)
                          .map((d) => d.name)
                          .join(', ')
                      : '오늘은 급식 미운영일입니다. 다음 등교일 식단을 미리 확인해 보세요.'}
                  </p>
                </div>
              )}
            </section>

            {/* 5. Home Screen Widget Live Preview (Android & iOS PWA Ready) */}
            <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none">
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-2">
                  <LayoutGrid className="w-4 h-4 text-[#3182F6]" />
                  <h2 className="text-[14.5px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                    홈 화면 위젯 · 바로가기
                  </h2>
                </div>
                <span className="text-[11.5px] font-semibold text-[#8B95A1]">Android · iOS</span>
              </div>
              <p className="text-[12.5px] text-[#6B7684] dark:text-[#98A2B3] mb-3.5">
                앱을 홈 화면에 설치하면 아이콘 길게 누르기 바로가기와 한눈에 보는 위젯 모드를 바로 쓸 수 있어요.
              </p>

              <div className="rounded-3xl p-3.5 bg-gradient-to-br from-[#DCE8FA] via-[#EBF2FC] to-[#F4F6FA] dark:from-[#1B2433] dark:via-[#1A1F2B] dark:to-[#18181B] space-y-3">
                <div className="rounded-2xl bg-white/92 dark:bg-[#242426]/92 backdrop-blur-md p-3.5 shadow-sm">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-1.5">
                      <UtensilsCrossed className="w-3.5 h-3.5 text-[#3182F6]" />
                      <span className="text-[11.5px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                        오늘의 급식 · {profile.school.schoolName}
                      </span>
                    </div>
                    <span className="text-[11px] font-bold text-[#3182F6] tabular-nums">
                      {lunchMeal?.calories || '휴무'}
                    </span>
                  </div>
                  {lunchMeal ? (
                    (() => {
                      const mainSet = getImportantDishIndices(lunchMeal.dishes);
                      return (
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px] text-[#333D4B] dark:text-[#D1D6DB]">
                          {lunchMeal.dishes.slice(0, 6).map((d, i) => (
                            <span
                              key={i}
                              className={`truncate ${
                                mainSet.has(i)
                                  ? 'font-extrabold text-[#191F28] dark:text-[#F2F4F6]'
                                  : 'font-normal'
                              }`}
                            >
                              {d.name}
                            </span>
                          ))}
                        </div>
                      );
                    })()
                  ) : (
                    <p className="text-[12px] text-[#8B95A1]">오늘 급식이 운영되지 않아요.</p>
                  )}
                </div>

                <div className="rounded-2xl bg-white/92 dark:bg-[#242426]/92 backdrop-blur-md p-3.5 shadow-sm flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#3182F6]" />
                      <span className="text-[11.5px] font-bold text-[#191F28] dark:text-[#F2F4F6] tabular-nums">
                        {profile.grade}-{profile.classNum} 시간표
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 overflow-hidden">
                      {widgetPeriods.length > 0 ? (
                        widgetPeriods.map((p) => (
                          <span
                            key={p.period}
                            className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-[#F2F4F6] dark:bg-[#323236] text-[#333D4B] dark:text-[#D1D6DB] whitespace-nowrap"
                          >
                            {p.period}. {p.subject}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11.5px] text-[#8B95A1]">등록된 시간표 없음</span>
                      )}
                    </div>
                  </div>
                  {nearestDDay && (
                    <div className="shrink-0 pl-3 border-l border-[#E5E8EB] dark:border-[#3A3A3C] text-right">
                      <p className="text-[10.5px] font-semibold text-[#6B7684] dark:text-[#98A2B3] max-w-[68px] truncate">
                        {nearestDDay.title}
                      </p>
                      <p className="text-[16px] font-extrabold text-[#F04452] tabular-nums">
                        {formatDDayLabel(nearestDDay.diff)}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={onOpenWidgetMode}
                className="mt-3.5 w-full h-[44px] rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] text-[13.5px] font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all"
              >
                <LayoutGrid className="w-4 h-4" />
                <span>홈 위젯 모드로 열기</span>
              </button>
            </section>

            {/* 6. Google Account Backup & Local Data Management */}
            <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none space-y-4">
              <div>
                <div className="flex items-center gap-2 mb-3">
                  <Cloud className="w-4 h-4 text-[#3182F6]" />
                  <h2 className="text-[14.5px] font-bold text-[#191F28] dark:text-[#F2F4F6]">
                    계정 백업 · 데이터 관리
                  </h2>
                </div>

                {authUser ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between p-3.5 rounded-2xl bg-[#F9FAFB] dark:bg-[#262629]">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-full bg-[#3182F6] text-white font-bold flex items-center justify-center shrink-0">
                          {authUser.photoInitial}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[14.5px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate">
                            {authUser.displayName}
                          </p>
                          <p className="text-[12px] text-[#6B7684] dark:text-[#98A2B3] truncate">
                            {authUser.email}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={authBusy}
                        onClick={handleAuthAction}
                        className="min-h-[36px] px-2.5 rounded-xl text-[12px] font-semibold text-[#F04452] hover:bg-[#FFF0F1] dark:hover:bg-[#321B1D] flex items-center gap-1 shrink-0"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>로그아웃</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between text-[12px] text-[#6B7684] dark:text-[#98A2B3] px-1">
                      <span className="tabular-nums">{formatSyncTime(authUser.lastSyncedAt)}</span>
                      <button
                        type="button"
                        disabled={syncBusy}
                        onClick={handleSyncAction}
                        className="text-[#3182F6] font-bold flex items-center gap-1 disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
                        <span>지금 동기화</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="px-3.5 py-3.5 rounded-2xl bg-[#F5F9FF] dark:bg-[#182233] border border-[#DCEAFE] dark:border-[#243652]">
                      <p className="text-[13.5px] font-bold text-[#1B64DA] dark:text-[#8BB8FF]">
                        비회원 이용 가능 메뉴 · 로그인 없이 자동 저장
                      </p>
                      <p className="mt-0.5 text-[12px] text-[#4E5968] dark:text-[#98A2B3] leading-relaxed">
                        회원가입 없이 아래 모든 기능을 바로 쓰고 이 기기에 자동 저장돼요. 다른 기기 동기화가 필요할 때만 로그인하세요.
                      </p>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        {(
                          [
                            ['meal', '급식 식단·알레르기', UtensilsCrossed],
                            ['notice', '공지·가정통신문', Bell],
                            ['schedule', '시간표·학사일정', Calendar],
                            ['more', '할 일·D-Day', CheckSquare],
                          ] as const
                        ).map(([tabKey, label, Icon]) => (
                          <button
                            key={tabKey}
                            type="button"
                            onClick={() => {
                              if (tabKey === 'more') {
                                setSubTab('todo');
                              } else {
                                onNavigateTab?.(tabKey);
                              }
                            }}
                            className="h-[40px] px-3 rounded-xl bg-white dark:bg-[#222B3B] hover:bg-[#EBF3FE] dark:hover:bg-[#2A384F] text-[12.5px] font-bold text-[#191F28] dark:text-[#F2F4F6] flex items-center gap-2 transition-colors active:scale-[0.98]"
                          >
                            <Icon className="w-3.5 h-3.5 text-[#3182F6] shrink-0" />
                            <span className="truncate">{label}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={onOpenCustomAuth}
                      className="w-full h-[48px] rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[14px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                    >
                      <KeyRound className="w-4 h-4" />
                      <span>아이디 · 4자리 비밀번호로 로그인 / 가입</span>
                    </button>

                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={handleAuthAction}
                      className="w-full h-[48px] rounded-2xl bg-[#191F28] dark:bg-[#F2F4F6] text-white dark:text-[#121212] text-[14px] font-bold flex items-center justify-center gap-2.5 active:scale-[0.98] transition-all disabled:opacity-60"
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
                        {authBusy ? '연결 중...' : '구글 계정으로 백업/동기화'}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-[#F2F4F6] dark:border-[#2C2C2E] space-y-2">
                {onClearCacheAndReload && (
                  <button
                    type="button"
                    onClick={onClearCacheAndReload}
                    className="w-full h-[44px] rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[13px] font-bold text-[#1B64DA] dark:text-[#8AB4F8] flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>캐시 비우고 최신 학교 정보 다시 불러오기</span>
                  </button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onExportBackup}
                    className="h-[44px] rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[13px] font-bold text-[#333D4B] dark:text-[#D1D6DB] flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                  >
                    <Download className="w-4 h-4" />
                    <span>내 데이터 백업</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetSheetOpen(true)}
                    className="h-[44px] rounded-2xl bg-[#FFF0F1] dark:bg-[#321B1D] text-[13px] font-bold text-[#F04452] flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>앱 초기화</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Footer Info */}
            <div className="md:col-span-2 px-2 pt-1 pb-4 flex items-center justify-between text-[12px] text-[#8B95A1]">
              <span>스쿨데이 (SchoolDay)</span>
              <span>교육부 나이스(NEIS) · 클라우드 동기화</span>
            </div>
          </div>
        )}
      </div>

      {/* Add Todo Sheet */}
      <BottomSheet
        open={addSheetOpen}
        onClose={() => setAddSheetOpen(false)}
        title="새 할 일 · 수행평가 추가"
      >
        <form onSubmit={handleSubmitTodo} className="space-y-4">
          <div>
            <label className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1.5">
              내용
            </label>
            <input
              type="text"
              required
              autoFocus
              value={todoTitle}
              onChange={(e) => setTodoTitle(e.target.value)}
              placeholder="예: 과학 실험 보고서 제출, 미술 준비물 챙기기"
              className="w-full h-[48px] px-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[15px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
            />
          </div>

          <div>
            <label className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1.5">
              분류
            </label>
            <div className="grid grid-cols-4 gap-2">
              {CATEGORY_OPTIONS.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setTodoCategory(cat)}
                  className={`h-[40px] rounded-xl text-[13px] font-bold transition-all ${
                    todoCategory === cat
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
              과목
            </label>
            <div className="grid grid-cols-5 gap-1.5">
              {SUBJECT_OPTIONS.map((subj) => (
                <button
                  key={subj}
                  type="button"
                  onClick={() => setTodoSubject(subj)}
                  className={`h-[38px] rounded-xl text-[12.5px] font-bold transition-all ${
                    todoSubject === subj
                      ? 'bg-[#191F28] dark:bg-[#F2F4F6] text-white dark:text-[#121212]'
                      : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#4E5968] dark:text-[#B0B8C1]'
                  }`}
                >
                  {subj}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1.5">
              마감일
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-[#8B95A1] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                required
                value={todoDueDate}
                onChange={(e) => setTodoDueDate(e.target.value)}
                className="w-full h-[48px] pl-11 pr-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[15px] text-[#191F28] dark:text-[#F2F4F6] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full h-[52px] mt-1 rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[15.5px] font-bold active:scale-[0.98] transition-all"
          >
            할 일 저장하기
          </button>
        </form>
      </BottomSheet>

      {/* Allergy Selector Sheet inside Settings */}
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
          주의해야 할 식품을 선택해 두면 매일 급식 메뉴와 홈 대시보드에서 자동으로 강조 표시해 드려요.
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

      {/* Reset Confirmation Sheet */}
      <BottomSheet
        open={resetSheetOpen}
        onClose={() => setResetSheetOpen(false)}
        title="앱 데이터 초기화"
      >
        <div className="space-y-4">
          <p className="text-[14.5px] leading-relaxed text-[#4E5968] dark:text-[#B0B8C1]">
            저장된 학교 목록, 할 일 메모, 시험 D-Day, 알레르기 및 알림 설정이 모두 초기화되고 처음 학교 선택 화면으로 돌아갑니다.
          </p>
          <div className="grid grid-cols-2 gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setResetSheetOpen(false)}
              className="h-[48px] rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[14.5px] font-bold text-[#333D4B] dark:text-[#D1D6DB]"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => {
                setResetSheetOpen(false);
                onResetAllData();
              }}
              className="h-[48px] rounded-2xl bg-[#F04452] text-white text-[14.5px] font-bold"
            >
              초기화하기
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
};
