export type SchoolLevel = '초등학교' | '중학교' | '고등학교';

export interface SchoolInfo {
  atptCode: string; // 시도교육청코드 (e.g., B10)
  atptName: string; // 시도교육청명 (e.g., 서울특별시교육청)
  schoolCode: string; // 표준학교코드 (e.g., 7010057)
  schoolName: string; // 학교명
  level: SchoolLevel;
  address: string;
  region: string; // 시/도 단축명 (서울, 경기, 부산 등)
  distanceKm?: number;
}

export interface UserProfile {
  school: SchoolInfo;
  grade: number;
  classNum: number;
}

export type MealType = '조식' | '중식' | '석식';

export interface MealDish {
  name: string;
  allergyCodes: number[];
}

export interface MealInfo {
  date: string; // YYYY-MM-DD
  mealType: MealType;
  mealCode: '1' | '2' | '3';
  dishes: MealDish[];
  calories: string; // e.g. "784.5 Kcal"
  nutrition?: string;
  origin?: string;
}

export interface TimetableCell {
  period: number; // 1 ~ 7
  subject: string;
  room?: string;
  teacher?: string;
  memo?: string;
  isCustom?: boolean;
}

export interface CustomTimetableOverride {
  subject: string;
  room?: string;
  teacher?: string;
  memo?: string;
}

/** Keyed by `${schoolCode}:${grade}:${classNum}:${day}:${period}` */
export type CustomTimetableMap = Record<string, CustomTimetableOverride>;

export interface NoticeAttachment {
  name: string;
  url: string;
}

export interface NoticeDetailContent {
  bodyText: string;
  attachments: NoticeAttachment[];
  sourceUrl: string;
}

export interface GradeAssessmentItem {
  id: string;
  name: string; // e.g., 중간고사, 기말고사, 수행평가 1
  weight: number; // 반영 비율 (%)
  score: number | null; // 취득 점수 (미응시면 null)
  maxScore: number; // 만점 (기본 100)
}

export interface GradeSubject {
  id: string;
  name: string;
  targetScore: number; // 목표 점수 (기본 90)
  items: GradeAssessmentItem[];
}

export interface WeeklyTimetable {
  // 1: 월, 2: 화, 3: 수, 4: 목, 5: 금
  days: Record<number, TimetableCell[]>;
  dayHolidays?: Record<number, string>; // 공휴일·재량휴업일 등 수업 없는 날 표시
  maxPeriod: number;
  source: 'neis' | 'sample';
  isPartialWithoutKey?: boolean;
  isStale?: boolean;
}

export interface AcademicEvent {
  id: string;
  date: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD (연속 일정/시험 종료일)
  title: string;
  category: '시험' | '행사' | '휴업' | '학사';
  grades?: number[]; // 해당 학년 (없으면 전학년)
  matchesGrade?: boolean;
  description?: string;
}

export interface CustomDDay {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  category: '시험' | '모의고사' | '수행평가' | '기타';
  color: 'blue' | 'red' | 'amber' | 'emerald';
}

export type NoticeType = '공지사항' | '가정통신문';

export interface NoticeItem {
  id: string;
  type: NoticeType;
  title: string;
  isImportant: boolean;
  requiresSubmission?: boolean;
  deadline?: string; // YYYY-MM-DD
  summary: string;
  content: string;
  date: string; // YYYY-MM-DD
  author: string;
  target?: string;
  sourceUrl?: string;
}

export type TodoCategory = '수행평가' | '준비물' | '숙제' | '시험';

export interface TodoItem {
  id: string;
  title: string;
  subject: string;
  category: TodoCategory;
  dueDate: string; // YYYY-MM-DD
  completed: boolean;
  createdAt: string;
}

export type ThemeMode = 'light' | 'dark' | 'system';

export type FontScale = 'small' | 'medium' | 'large';

export interface AuthUser {
  uid: string;
  username?: string;
  displayName: string;
  email: string;
  photoInitial: string;
  provider: 'google' | 'custom';
  lastSyncedAt: string;
}

export interface PushNotificationSettings {
  morningMeal: boolean;
  morningMealTime: string; // e.g., "07:30"
  importantNotice: boolean;
  todoDeadlineReminder: boolean;
}

export type TabKey = 'home' | 'meal' | 'notice' | 'schedule' | 'tools' | 'more';

export interface ServiceResult<T> {
  data: T;
  source: 'neis' | 'school_web' | 'sample';
  isStale?: boolean;
  cachedAt?: number;
  code?: string;
  error?: string;
}

export interface NearbySchoolsResult {
  data: SchoolInfo[];
  locationLabel: string;
  isOutsideKorea?: boolean;
  source: 'neis' | 'sample';
  isStale?: boolean;
}

export interface NoticesResult {
  data: NoticeItem[];
  source: 'school_web' | 'sample' | 'unavailable';
  homepageUrl?: string | null;
  from: string;
  to: string;
  totalAvailable?: number;
  latestDate?: string | null;
  isStale?: boolean;
}
