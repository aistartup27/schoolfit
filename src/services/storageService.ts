import {
  AuthUser,
  CustomDDay,
  CustomTimetableMap,
  FontScale,
  GradeSubject,
  PushNotificationSettings,
  ThemeMode,
  TodoItem,
  UserProfile,
} from '../types/school';
import { getDefaultCustomDDays, getDefaultTodos } from '../data/fallbackData';

const KEYS = {
  PROFILE: 'schoolfit_profile_v1',
  SAVED_PROFILES: 'schoolfit_saved_profiles_v1',
  THEME: 'schoolfit_theme_v1',
  FONT_SCALE: 'schoolfit_font_scale_v1',
  DDAYS: 'schoolfit_ddays_v1',
  TODOS: 'schoolfit_todos_v1',
  READ_NOTICES: 'schoolfit_read_notices_v1',
  BOOKMARK_NOTICES: 'schoolfit_bookmark_notices_v1',
  ALLERGIES: 'schoolfit_user_allergies_v1',
  FAVORITE_FOODS: 'schoolfit_favorite_foods_v1',
  CUSTOM_TIMETABLE: 'schoolfit_custom_timetable_v1',
  GRADE_SUBJECTS: 'schoolfit_grade_subjects_v1',
  PUSH_SETTINGS: 'schoolfit_push_settings_v1',
  AUTH_USER: 'schoolfit_auth_user_v1',
} as const;

function safeGet<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeSet(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

export const storageService = {
  getProfile(): UserProfile | null {
    return safeGet<UserProfile | null>(KEYS.PROFILE, null);
  },
  saveProfile(profile: UserProfile): void {
    safeSet(KEYS.PROFILE, profile);
  },
  clearProfile(): void {
    try {
      window.localStorage.removeItem(KEYS.PROFILE);
    } catch {
      // ignore
    }
  },

  getSavedProfiles(): UserProfile[] {
    return safeGet<UserProfile[]>(KEYS.SAVED_PROFILES, []);
  },
  saveSavedProfiles(profiles: UserProfile[]): void {
    safeSet(KEYS.SAVED_PROFILES, profiles);
  },

  getTheme(): ThemeMode {
    return safeGet<ThemeMode>(KEYS.THEME, 'system');
  },
  saveTheme(theme: ThemeMode): void {
    safeSet(KEYS.THEME, theme);
  },

  getFontScale(): FontScale {
    return safeGet<FontScale>(KEYS.FONT_SCALE, 'medium');
  },
  saveFontScale(scale: FontScale): void {
    safeSet(KEYS.FONT_SCALE, scale);
  },

  getCustomDDays(): CustomDDay[] {
    const saved = safeGet<CustomDDay[] | null>(KEYS.DDAYS, null);
    if (saved === null) {
      const defaults = getDefaultCustomDDays();
      safeSet(KEYS.DDAYS, defaults);
      return defaults;
    }
    return saved;
  },
  saveCustomDDays(items: CustomDDay[]): void {
    safeSet(KEYS.DDAYS, items);
  },

  getTodos(): TodoItem[] {
    const saved = safeGet<TodoItem[] | null>(KEYS.TODOS, null);
    if (saved === null) {
      const defaults = getDefaultTodos();
      safeSet(KEYS.TODOS, defaults);
      return defaults;
    }
    return saved;
  },
  saveTodos(items: TodoItem[]): void {
    safeSet(KEYS.TODOS, items);
  },

  getReadNoticeIds(): string[] {
    return safeGet<string[]>(KEYS.READ_NOTICES, []);
  },
  saveReadNoticeIds(ids: string[]): void {
    safeSet(KEYS.READ_NOTICES, ids);
  },

  getBookmarkedNoticeIds(): string[] {
    return safeGet<string[]>(KEYS.BOOKMARK_NOTICES, []);
  },
  saveBookmarkedNoticeIds(ids: string[]): void {
    safeSet(KEYS.BOOKMARK_NOTICES, ids);
  },

  getUserAllergies(): number[] {
    return safeGet<number[]>(KEYS.ALLERGIES, []);
  },
  saveUserAllergies(codes: number[]): void {
    safeSet(KEYS.ALLERGIES, codes);
  },

  getFavoriteFoods(): string[] {
    return safeGet<string[]>(KEYS.FAVORITE_FOODS, []);
  },
  saveFavoriteFoods(foods: string[]): void {
    safeSet(KEYS.FAVORITE_FOODS, foods);
  },

  getCustomTimetable(): CustomTimetableMap {
    return safeGet<CustomTimetableMap>(KEYS.CUSTOM_TIMETABLE, {});
  },
  saveCustomTimetable(map: CustomTimetableMap): void {
    safeSet(KEYS.CUSTOM_TIMETABLE, map);
  },

  getGradeSubjects(): GradeSubject[] {
    return safeGet<GradeSubject[]>(KEYS.GRADE_SUBJECTS, []);
  },
  saveGradeSubjects(subjects: GradeSubject[]): void {
    safeSet(KEYS.GRADE_SUBJECTS, subjects);
  },

  getPushSettings(): PushNotificationSettings {
    return safeGet<PushNotificationSettings>(KEYS.PUSH_SETTINGS, {
      morningMeal: true,
      morningMealTime: '07:30',
      importantNotice: true,
      todoDeadlineReminder: true,
    });
  },
  savePushSettings(settings: PushNotificationSettings): void {
    safeSet(KEYS.PUSH_SETTINGS, settings);
  },

  getAuthUser(): AuthUser | null {
    return safeGet<AuthUser | null>(KEYS.AUTH_USER, null);
  },
  saveAuthUser(user: AuthUser | null): void {
    if (user === null) {
      try {
        window.localStorage.removeItem(KEYS.AUTH_USER);
      } catch {
        // ignore
      }
      return;
    }
    safeSet(KEYS.AUTH_USER, user);
  },

  clearAllAppData(): void {
    try {
      Object.values(KEYS).forEach((k) => window.localStorage.removeItem(k));
    } catch {
      // ignore
    }
  },
};
