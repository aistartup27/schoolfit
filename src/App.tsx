import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WifiOff } from 'lucide-react';
import {
  AcademicEvent,
  AuthUser,
  CustomDDay,
  CustomTimetableMap,
  CustomTimetableOverride,
  FontScale,
  GradeSubject,
  MealInfo,
  NoticeItem,
  PushNotificationSettings,
  TabKey,
  ThemeMode,
  TodoItem,
  UserProfile,
  WeeklyTimetable,
} from './types/school';
import { storageService } from './services/storageService';
import { schoolService } from './services/schoolService';
import { authService, describeGoogleAuthError } from './services/authService';
import { customAuthService } from './services/customAuthService';
import { cloudSyncService, LocalSyncPayload } from './services/cloudSyncService';
import { calculateDDay, getRelativeDateString } from './utils/dateUtils';
import { usePWAInstall } from './hooks/usePWAInstall';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { SchoolOnboarding } from './components/SchoolOnboarding';
import { BottomNav } from './components/BottomNav';
import { NoticeDetailSheet } from './components/NoticeDetailSheet';
import { CustomAuthSheet } from './components/CustomAuthSheet';
import { FirstTimeGuideSheet } from './components/FirstTimeGuideSheet';
import { WidgetModeView } from './components/WidgetModeView';
import { HomeView } from './views/HomeView';
import { MealView } from './views/MealView';
import {
  buildPresetPeriod,
  NoticeMetaInfo,
  NoticePeriodRange,
  NoticeView,
} from './views/NoticeView';
import { ScheduleView } from './views/ScheduleView';
import { TodoAndSettingsView } from './views/TodoAndSettingsView';

const LEGACY_CODE_FIXES: Record<string, { schoolCode: string; address?: string }> = {
  '경기고등학교:7010057': { schoolCode: '7010059' },
  '서초중학교:7091421': { schoolCode: '7091434', address: '서울특별시 서초구 반포대로13길 48' },
  '서울대도초등학교:7091340': { schoolCode: '7091375', address: '서울특별시 강남구 선릉로 209' },
};

const LEGACY_DEFAULT_TODO_IDS = new Set(['todo-1', 'todo-2', 'todo-3', 'todo-4']);

function profileKey(p: UserProfile): string {
  return `${p.school.atptCode}-${p.school.schoolCode}-${p.grade}-${p.classNum}`;
}

export default function App() {
  // Persistent user state (with auto-fix for any previously cached legacy NEIS codes)
  const [profile, setProfile] = useState<UserProfile | null>(() => {
    const saved = storageService.getProfile();
    if (!saved) return null;
    const fix = LEGACY_CODE_FIXES[`${saved.school.schoolName}:${saved.school.schoolCode}`];
    if (fix) {
      const fixed: UserProfile = {
        ...saved,
        school: {
          ...saved.school,
          schoolCode: fix.schoolCode,
          address: fix.address ?? saved.school.address,
        },
      };
      storageService.saveProfile(fixed);
      return fixed;
    }
    return saved;
  });

  const [savedProfiles, setSavedProfiles] = useState<UserProfile[]>(() => {
    const list = storageService.getSavedProfiles();
    if (list.length > 0) return list;
    const current = storageService.getProfile();
    return current ? [current] : [];
  });

  const [theme, setTheme] = useState<ThemeMode>(() => storageService.getTheme());
  const [fontScale, setFontScale] = useState<FontScale>(() => storageService.getFontScale());
  const [customDDays, setCustomDDays] = useState<CustomDDay[]>(() => {
    const saved = storageService.getCustomDDays();
    const cleaned = saved.filter(
      (d) => d.id !== 'dday-default-1' && d.id !== 'dday-default-2'
    );
    if (cleaned.length !== saved.length) {
      storageService.saveCustomDDays(cleaned);
    }
    return cleaned;
  });
  const [todos, setTodos] = useState<TodoItem[]>(() => {
    const saved = storageService.getTodos();
    const cleaned = saved.filter((t) => !LEGACY_DEFAULT_TODO_IDS.has(t.id));
    if (cleaned.length !== saved.length) {
      storageService.saveTodos(cleaned);
    }
    return cleaned;
  });
  const [readNoticeIds, setReadNoticeIds] = useState<string[]>(() =>
    storageService.getReadNoticeIds()
  );
  const [bookmarkedNoticeIds, setBookmarkedNoticeIds] = useState<string[]>(() =>
    storageService.getBookmarkedNoticeIds()
  );
  const [userAllergies, setUserAllergies] = useState<number[]>(() =>
    storageService.getUserAllergies()
  );
  const [favoriteFoods, setFavoriteFoods] = useState<string[]>(() =>
    storageService.getFavoriteFoods()
  );
  const [customTimetable, setCustomTimetable] = useState<CustomTimetableMap>(() =>
    storageService.getCustomTimetable()
  );
  const [gradeSubjects, setGradeSubjects] = useState<GradeSubject[]>(() =>
    storageService.getGradeSubjects()
  );
  const [pushSettings, setPushSettings] = useState<PushNotificationSettings>(() =>
    storageService.getPushSettings()
  );
  const [googleUser, setGoogleUser] = useState<AuthUser | null>(() =>
    authService.getCurrentUser()
  );
  const [customUser, setCustomUser] = useState<AuthUser | null>(() =>
    customAuthService.getCurrentUser()
  );
  const [authReady, setAuthReady] = useState(false);

  const authUser = customUser ?? googleUser;

  // PWA install & offline detection
  const { isInstallable, isInstalled, isIOS, install: installPWA } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const showWebGuide = !isInstalled;

  // Navigation & overlay state (supports manifest shortcuts: ?tab=meal|schedule & ?view=widget)
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    if (
      tabParam === 'home' ||
      tabParam === 'meal' ||
      tabParam === 'notice' ||
      tabParam === 'schedule' ||
      tabParam === 'more'
    ) {
      return tabParam;
    }
    return 'home';
  });
  const [widgetMode, setWidgetMode] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('view') === 'widget';
  });
  const [scheduleSubTab, setScheduleSubTab] = useState<'timetable' | 'calendar'>('timetable');
  const [moreSubTab, setMoreSubTab] = useState<'todo' | 'grades' | 'settings'>('todo');
  const [schoolPickerOpen, setSchoolPickerOpen] = useState(false);
  const [customAuthOpen, setCustomAuthOpen] = useState(false);
  const [webGuideOpen, setWebGuideOpen] = useState(false);
  const [selectedNotice, setSelectedNotice] = useState<NoticeItem | null>(null);
  const [prefillTodoSubject, setPrefillTodoSubject] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Automatically dismiss web guide once installed as a PWA
  useEffect(() => {
    if (isInstalled) {
      setWebGuideOpen(false);
    }
  }, [isInstalled]);

  // Dynamic school data
  const [todayMeals, setTodayMeals] = useState<MealInfo[]>([]);
  const [todayMealsSource, setTodayMealsSource] = useState<'neis' | 'school_web' | 'sample'>('neis');
  const [timetable, setTimetable] = useState<WeeklyTimetable | null>(null);
  const [upcomingExams, setUpcomingExams] = useState<AcademicEvent[]>([]);
  const [notices, setNotices] = useState<NoticeItem[]>([]);
  const [noticesSource, setNoticesSource] = useState<'school_web' | 'sample' | 'unavailable'>('sample');
  const [noticesLoading, setNoticesLoading] = useState<boolean>(false);
  const [noticePeriod, setNoticePeriod] = useState<NoticePeriodRange>(() => buildPresetPeriod('1m'));
  const [noticeMeta, setNoticeMeta] = useState<NoticeMetaInfo>({});
  const [noticeReloadTick, setNoticeReloadTick] = useState<number>(0);
  const [cacheVersion, setCacheVersion] = useState<number>(0);
  const [timetableRefreshing, setTimetableRefreshing] = useState<boolean>(false);
  const [customSchoolHomepages, setCustomSchoolHomepages] = useState<Record<string, string>>(() => {
    try {
      const raw = window.localStorage.getItem('schoolfit_school_homepages_v1');
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });

  // Ref for reading latest local state during cloud bootstrap/sync without re-subscribing
  const latestStateRef = useRef({
    profile,
    savedProfiles,
    theme,
    fontScale,
    userAllergies,
    pushSettings,
    readNoticeIds,
    bookmarkedNoticeIds,
    todos,
    customDDays,
  });
  latestStateRef.current = {
    profile,
    savedProfiles,
    theme,
    fontScale,
    userAllergies,
    pushSettings,
    readNoticeIds,
    bookmarkedNoticeIds,
    todos,
    customDDays,
  };

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const durationMs = toast.length > 34 ? 4200 : 2600;
    const timer = window.setTimeout(() => setToast(null), durationMs);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Apply light / dark / system theme to <html>
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      const shouldDark = theme === 'dark' || (theme === 'system' && media.matches);
      root.classList.toggle('dark', shouldDark);
    };

    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  // Apply readable font scale to root <html>
  useEffect(() => {
    const root = document.documentElement;
    if (fontScale === 'small') {
      root.style.fontSize = '15px';
    } else if (fontScale === 'large') {
      root.style.fontSize = '17.5px';
    } else {
      root.style.fontSize = '16px';
    }
  }, [fontScale]);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    return authService.subscribeAuthState((user, ready) => {
      setGoogleUser(user);
      setAuthReady(ready);
    });
  }, []);

  const applyRemoteSettings = useCallback(
    (remote: {
      profile?: UserProfile | null;
      savedProfiles?: UserProfile[];
      theme?: ThemeMode;
      fontScale?: FontScale;
      userAllergies?: number[];
      pushSettings?: PushNotificationSettings;
      readNoticeIds?: string[];
      bookmarkedNoticeIds?: string[];
    }) => {
      if (remote.profile) {
        setProfile(remote.profile);
        storageService.saveProfile(remote.profile);
      }
      if (remote.savedProfiles && remote.savedProfiles.length > 0) {
        setSavedProfiles(remote.savedProfiles);
        storageService.saveSavedProfiles(remote.savedProfiles);
      }
      if (remote.theme) {
        setTheme(remote.theme);
        storageService.saveTheme(remote.theme);
      }
      if (remote.fontScale) {
        setFontScale(remote.fontScale);
        storageService.saveFontScale(remote.fontScale);
      }
      if (remote.userAllergies) {
        setUserAllergies(remote.userAllergies);
        storageService.saveUserAllergies(remote.userAllergies);
      }
      if (remote.pushSettings) {
        setPushSettings(remote.pushSettings);
        storageService.savePushSettings(remote.pushSettings);
      }
      if (remote.readNoticeIds) {
        setReadNoticeIds(remote.readNoticeIds);
        storageService.saveReadNoticeIds(remote.readNoticeIds);
      }
      if (remote.bookmarkedNoticeIds) {
        setBookmarkedNoticeIds(remote.bookmarkedNoticeIds);
        storageService.saveBookmarkedNoticeIds(remote.bookmarkedNoticeIds);
      }
    },
    []
  );

  // Real-time Firestore cross-device sync (strictly gated on authReady && googleUser.uid)
  const signedInGoogleUid =
    authReady && !customUser ? googleUser?.uid ?? null : null;
  useEffect(() => {
    if (!signedInGoogleUid) return;
    let cancelled = false;
    let unsubSync: (() => void) | null = null;

    const startSync = async () => {
      try {
        const snap = latestStateRef.current;
        const localPayload: LocalSyncPayload = {
          profile: snap.profile,
          savedProfiles: snap.savedProfiles,
          theme: snap.theme,
          fontScale: snap.fontScale,
          userAllergies: snap.userAllergies,
          pushSettings: snap.pushSettings,
          readNoticeIds: snap.readNoticeIds,
          bookmarkedNoticeIds: snap.bookmarkedNoticeIds,
        };

        const bootstrapped = await cloudSyncService.bootstrapOnSignIn(
          signedInGoogleUid,
          localPayload,
          snap.todos,
          snap.customDDays
        );
        if (cancelled) return;

        if (bootstrapped.settings) {
          applyRemoteSettings(bootstrapped.settings);
        }
        setTodos(bootstrapped.todos);
        storageService.saveTodos(bootstrapped.todos);
        setCustomDDays(bootstrapped.ddays);
        storageService.saveCustomDDays(bootstrapped.ddays);

        const updatedAuth = authService.updateLastSyncedAt(bootstrapped.syncedAt);
        if (updatedAuth) setGoogleUser(updatedAuth);

        unsubSync = cloudSyncService.subscribeUserSync(signedInGoogleUid, {
          onSettings: (settings) => {
            applyRemoteSettings(settings);
            const updated = authService.updateLastSyncedAt(new Date().toISOString());
            if (updated) setGoogleUser(updated);
          },
          onTodos: (remoteTodos) => {
            setTodos(remoteTodos);
            storageService.saveTodos(remoteTodos);
          },
          onDDays: (remoteDDays) => {
            setCustomDDays(remoteDDays);
            storageService.saveCustomDDays(remoteDDays);
          },
        });
      } catch (err) {
        console.error('Cloud sync init failed:', err);
      }
    };

    void startSync();

    return () => {
      cancelled = true;
      if (unsubSync) unsubSync();
    };
  }, [signedInGoogleUid, applyRemoteSettings]);

  // Helper to push full state to Custom Account sync API when signed in with custom ID/PIN
  const pushCustomCloudState = useCallback(
    (overrides?: {
      settings?: Partial<LocalSyncPayload>;
      todos?: TodoItem[];
      customDDays?: CustomDDay[];
    }) => {
      if (!customAuthService.isAuthenticated()) return;
      const snap = latestStateRef.current;
      const mergedSettings: LocalSyncPayload = {
        profile:
          overrides?.settings?.profile !== undefined
            ? overrides.settings.profile
            : snap.profile,
        savedProfiles: overrides?.settings?.savedProfiles ?? snap.savedProfiles,
        theme: overrides?.settings?.theme ?? snap.theme,
        fontScale: overrides?.settings?.fontScale ?? snap.fontScale,
        userAllergies: overrides?.settings?.userAllergies ?? snap.userAllergies,
        pushSettings: overrides?.settings?.pushSettings ?? snap.pushSettings,
        readNoticeIds: overrides?.settings?.readNoticeIds ?? snap.readNoticeIds,
        bookmarkedNoticeIds:
          overrides?.settings?.bookmarkedNoticeIds ?? snap.bookmarkedNoticeIds,
      };
      const nextTodos = overrides?.todos ?? snap.todos;
      const nextDDays = overrides?.customDDays ?? snap.customDDays;

      void customAuthService
        .saveCloudState(mergedSettings, nextTodos, nextDDays)
        .then((syncedAt) => {
          const updated = customAuthService.updateLastSyncedAt(syncedAt);
          if (updated) setCustomUser(updated);
        })
        .catch((err) => console.error('Custom cloud sync failed:', err));
    },
    []
  );

  // Helper to persist user settings to active cloud provider (Custom or Firestore)
  const pushSettingsToCloud = useCallback(
    (overrides: Partial<LocalSyncPayload>) => {
      if (customUser) {
        pushCustomCloudState({ settings: overrides });
        return;
      }
      if (!signedInGoogleUid) return;
      const snap = latestStateRef.current;
      const merged: LocalSyncPayload = {
        profile: overrides.profile !== undefined ? overrides.profile : snap.profile,
        savedProfiles: overrides.savedProfiles ?? snap.savedProfiles,
        theme: overrides.theme ?? snap.theme,
        fontScale: overrides.fontScale ?? snap.fontScale,
        userAllergies: overrides.userAllergies ?? snap.userAllergies,
        pushSettings: overrides.pushSettings ?? snap.pushSettings,
        readNoticeIds: overrides.readNoticeIds ?? snap.readNoticeIds,
        bookmarkedNoticeIds: overrides.bookmarkedNoticeIds ?? snap.bookmarkedNoticeIds,
      };
      void cloudSyncService
        .saveUserSettings(signedInGoogleUid, merged)
        .then(() => {
          const updated = authService.updateLastSyncedAt(new Date().toISOString());
          if (updated) setGoogleUser(updated);
        })
        .catch((err) => console.error('Settings cloud sync failed:', err));
    },
    [customUser, signedInGoogleUid, pushCustomCloudState]
  );

  // Fetch today's meals (monthly bulk SWR), weekly timetable & upcoming exams whenever profile changes
  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    const today = new Date();
    const forceRefresh = cacheVersion > 0;
    const customUrl = customSchoolHomepages[profile.school.schoolName] || '';

    // 1) Synchronous instant hydration from localStorage cache (0ms render)
    if (!forceRefresh) {
      const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const cachedMeals = schoolService.peekMonthMeals(
        profile.school,
        today.getFullYear(),
        today.getMonth() + 1
      );
      if (cachedMeals) {
        setTodayMeals(cachedMeals.data.filter((m) => m.date === todayIso));
        setTodayMealsSource(cachedMeals.source);
      }
      const cachedTt = schoolService.peekWeeklyTimetable(
        profile.school,
        profile.grade,
        profile.classNum,
        today
      );
      if (cachedTt) {
        setTimetable(cachedTt.data);
      }
      const cachedExams = schoolService.peekUpcomingExams(profile.school, profile.grade, today);
      if (cachedExams) {
        setUpcomingExams(cachedExams.data);
      }
    }

    // 2) SWR fetch / background revalidation
    Promise.all([
      schoolService.fetchMeals(profile.school, today, customUrl, {
        forceRefresh,
        onRevalidated: (fresh) => {
          if (!cancelled) {
            setTodayMeals(fresh.data);
            setTodayMealsSource(fresh.source);
          }
        },
      }),
      schoolService.fetchWeeklyTimetable(profile.school, profile.grade, profile.classNum, today, {
        forceRefresh,
        onRevalidated: (fresh) => {
          if (!cancelled) setTimetable(fresh.data);
        },
      }),
      schoolService.fetchUpcomingExams(profile.school, profile.grade, today, {
        forceRefresh,
        onRevalidated: (fresh) => {
          if (!cancelled) setUpcomingExams(fresh.data);
        },
      }),
    ]).then(([mealsRes, ttRes, examsRes]) => {
      if (cancelled) return;
      setTodayMeals(mealsRes.data);
      setTodayMealsSource(mealsRes.source);
      setTimetable(ttRes.data);
      setUpcomingExams(examsRes.data);
    });

    return () => {
      cancelled = true;
    };
  }, [profile, customSchoolHomepages, cacheVersion]);

  const handleRefreshTimetable = useCallback(() => {
    if (!profile) return;
    setTimetableRefreshing(true);
    schoolService
      .fetchWeeklyTimetable(profile.school, profile.grade, profile.classNum, new Date(), {
        forceRefresh: true,
      })
      .then((res) => {
        setTimetable(res.data);
      })
      .finally(() => {
        setTimetableRefreshing(false);
      });
  }, [profile]);

  const handleClearCacheAndReload = useCallback(() => {
    schoolService.clearAllApiCache();
    setCacheVersion((v) => v + 1);
    setNoticeReloadTick((n) => n + 1);
    showToast('캐시를 비우고 최신 학교 정보를 다시 불러오고 있어요');
  }, [showToast]);

  // Fetch real-date school notices for the selected period whenever school, period, or homepage changes
  useEffect(() => {
    if (!profile) return;
    const controller = new AbortController();
    let cancelled = false;
    const schoolKey = profile.school.schoolName;
    const customUrl = customSchoolHomepages[schoolKey] || '';

    setNoticesLoading(true);
    schoolService
      .fetchNotices(profile.school, {
        from: noticePeriod.from,
        to: noticePeriod.to,
        homepageUrl: customUrl,
        signal: controller.signal,
        bypassCache: noticeReloadTick > 0,
        revalidateOnMount: true,
        onRevalidated: (fresh) => {
          if (cancelled) return;
          setNotices(fresh.data);
          setNoticesSource(fresh.source);
          setNoticeMeta({
            homepageUrl: fresh.homepageUrl,
            totalAvailable: fresh.totalAvailable,
            latestDate: fresh.latestDate,
          });
        },
      })
      .then((res) => {
        if (cancelled) return;
        setNotices(res.data);
        setNoticesSource(res.source);
        setNoticeMeta({
          homepageUrl: res.homepageUrl,
          totalAvailable: res.totalAvailable,
          latestDate: res.latestDate,
        });
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      })
      .finally(() => {
        if (!cancelled) setNoticesLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [profile, noticePeriod, customSchoolHomepages, noticeReloadTick]);

  const handleSaveCustomHomepage = useCallback(
    (url: string) => {
      if (!profile) return;
      const key = profile.school.schoolName;
      setCustomSchoolHomepages((prev) => {
        const next = { ...prev };
        if (url) {
          next[key] = url;
        } else {
          delete next[key];
        }
        try {
          window.localStorage.setItem('schoolfit_school_homepages_v1', JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
      setNoticeReloadTick((n) => n + 1);
      showToast(url ? '학교 홈페이지 주소를 저장했어요' : '직접 연결 주소를 해제했어요');
    },
    [profile, showToast]
  );

  const handleCompleteOnboarding = (nextProfile: UserProfile) => {
    storageService.saveProfile(nextProfile);
    setProfile(nextProfile);
    const nextKey = profileKey(nextProfile);
    const nextSaved = [
      nextProfile,
      ...savedProfiles.filter((p) => profileKey(p) !== nextKey),
    ].slice(0, 5);
    setSavedProfiles(nextSaved);
    storageService.saveSavedProfiles(nextSaved);
    setSchoolPickerOpen(false);
    pushSettingsToCloud({ profile: nextProfile, savedProfiles: nextSaved });
    showToast(
      `${nextProfile.school.schoolName} ${nextProfile.grade}학년 ${nextProfile.classNum}반으로 설정되었어요`
    );
  };

  const handleSwitchProfile = (nextProfile: UserProfile) => {
    storageService.saveProfile(nextProfile);
    setProfile(nextProfile);
    pushSettingsToCloud({ profile: nextProfile });
    showToast(
      `${nextProfile.school.schoolName} ${nextProfile.grade}학년 ${nextProfile.classNum}반으로 전환했어요`
    );
  };

  const handleRemoveSavedProfile = (target: UserProfile) => {
    const targetKey = profileKey(target);
    const updated = savedProfiles.filter((p) => profileKey(p) !== targetKey);
    setSavedProfiles(updated);
    storageService.saveSavedProfiles(updated);
    pushSettingsToCloud({ savedProfiles: updated });
    showToast('목록에서 삭제했어요');
  };

  const handleChangeTheme = (nextTheme: ThemeMode) => {
    storageService.saveTheme(nextTheme);
    setTheme(nextTheme);
    pushSettingsToCloud({ theme: nextTheme });
  };

  const handleChangeFontScale = (nextScale: FontScale) => {
    storageService.saveFontScale(nextScale);
    setFontScale(nextScale);
    pushSettingsToCloud({ fontScale: nextScale });
    showToast(
      nextScale === 'small'
        ? '글자 크기를 작게 설정했어요'
        : nextScale === 'large'
          ? '글자 크기를 크게 설정했어요'
          : '글자 크기를 보통으로 설정했어요'
    );
  };

  const handleNavigateTab = (tab: TabKey, subView?: string) => {
    if (tab === 'schedule' && (subView === 'timetable' || subView === 'calendar')) {
      setScheduleSubTab(subView);
    }
    if (tab === 'more' && subView === 'todo') {
      setMoreSubTab('todo');
      setActiveTab('tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (tab === 'tools' && (subView === 'todo' || subView === 'grades')) {
      setMoreSubTab(subView);
    }
    if (tab === 'more' && subView === 'settings') {
      setMoreSubTab('settings');
    }
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectNotice = (notice: NoticeItem) => {
    setSelectedNotice(notice);
    if (!readNoticeIds.includes(notice.id)) {
      const next = [...readNoticeIds, notice.id].slice(-100);
      setReadNoticeIds(next);
      storageService.saveReadNoticeIds(next);
      pushSettingsToCloud({ readNoticeIds: next });
    }
  };

  const handleToggleBookmark = (id: string) => {
    const exists = bookmarkedNoticeIds.includes(id);
    const next = exists
      ? bookmarkedNoticeIds.filter((item) => item !== id)
      : [...bookmarkedNoticeIds, id].slice(-100);
    setBookmarkedNoticeIds(next);
    storageService.saveBookmarkedNoticeIds(next);
    pushSettingsToCloud({ bookmarkedNoticeIds: next });
    showToast(exists ? '북마크를 해제했어요' : '중요 공지로 북마크했어요');
  };

  const handleAddNoticeToTodo = (notice: NoticeItem) => {
    const newItem: TodoItem = {
      id: `todo-${Date.now()}`,
      title: notice.title.slice(0, 120),
      subject: '기타',
      category: notice.type === '가정통신문' ? '준비물' : '숙제',
      dueDate:
        (notice.requiresSubmission && notice.deadline) || getRelativeDateString(3),
      completed: false,
      createdAt: getRelativeDateString(0),
    };
    const next = [newItem, ...todos];
    setTodos(next);
    storageService.saveTodos(next);
    if (customUser) {
      pushCustomCloudState({ todos: next });
    } else if (signedInGoogleUid) {
      void cloudSyncService.upsertTodo(signedInGoogleUid, newItem);
    }
    showToast('할 일 메모에 추가했어요');
  };

  const handleAddTodo = (
    payload: Omit<TodoItem, 'id' | 'completed' | 'createdAt'>
  ) => {
    const newItem: TodoItem = {
      ...payload,
      title: payload.title.slice(0, 120),
      id: `todo-${Date.now()}`,
      completed: false,
      createdAt: getRelativeDateString(0),
    };
    const next = [newItem, ...todos];
    setTodos(next);
    storageService.saveTodos(next);
    if (customUser) {
      pushCustomCloudState({ todos: next });
    } else if (signedInGoogleUid) {
      void cloudSyncService.upsertTodo(signedInGoogleUid, newItem);
    }
    showToast('새 할 일을 저장했어요');
  };

  const handleToggleTodo = (id: string) => {
    const target = todos.find((t) => t.id === id);
    const nextCompleted = target ? !target.completed : true;
    const next = todos.map((t) =>
      t.id === id ? { ...t, completed: nextCompleted } : t
    );
    setTodos(next);
    storageService.saveTodos(next);
    if (customUser) {
      pushCustomCloudState({ todos: next });
    } else if (signedInGoogleUid) {
      void cloudSyncService.toggleTodo(signedInGoogleUid, id, nextCompleted);
    }
  };

  const handleDeleteTodo = (id: string) => {
    const next = todos.filter((t) => t.id !== id);
    setTodos(next);
    storageService.saveTodos(next);
    if (customUser) {
      pushCustomCloudState({ todos: next });
    } else if (signedInGoogleUid) {
      void cloudSyncService.deleteTodo(signedInGoogleUid, id);
    }
    showToast('할 일을 삭제했어요');
  };

  const handleAddDDay = (payload: Omit<CustomDDay, 'id'>) => {
    const newDDay: CustomDDay = {
      ...payload,
      title: payload.title.slice(0, 80),
      id: `dday-${Date.now()}`,
    };
    const next: CustomDDay[] = [...customDDays, newDDay];
    setCustomDDays(next);
    storageService.saveCustomDDays(next);
    if (customUser) {
      pushCustomCloudState({ customDDays: next });
    } else if (signedInGoogleUid) {
      void cloudSyncService.upsertDDay(signedInGoogleUid, newDDay);
    }
    showToast(`'${payload.title}' D-Day를 추가했어요`);
  };

  const handleDeleteDDay = (id: string) => {
    const next = customDDays.filter((d) => d.id !== id);
    setCustomDDays(next);
    storageService.saveCustomDDays(next);
    if (customUser) {
      pushCustomCloudState({ customDDays: next });
    } else if (signedInGoogleUid) {
      void cloudSyncService.deleteDDay(signedInGoogleUid, id);
    }
    showToast('D-Day를 삭제했어요');
  };

  const handleSaveUserAllergies = (codes: number[]) => {
    setUserAllergies(codes);
    storageService.saveUserAllergies(codes);
    pushSettingsToCloud({ userAllergies: codes });
  };

  const handleSaveFavoriteFoods = (foods: string[]) => {
    setFavoriteFoods(foods);
    storageService.saveFavoriteFoods(foods);
  };

  const handleSaveCustomTimetableCell = (
    day: number,
    period: number,
    override: CustomTimetableOverride
  ) => {
    if (!profile) return;
    const key = `${profile.school.schoolCode}:${profile.grade}:${profile.classNum}:${day}:${period}`;
    const next = { ...customTimetable, [key]: override };
    setCustomTimetable(next);
    storageService.saveCustomTimetable(next);
    showToast(`${period}교시 수업을 내 시간표에 저장했어요`);
  };

  const handleResetCustomTimetableCell = (day: number, period: number) => {
    if (!profile) return;
    const key = `${profile.school.schoolCode}:${profile.grade}:${profile.classNum}:${day}:${period}`;
    const next = { ...customTimetable };
    delete next[key];
    setCustomTimetable(next);
    storageService.saveCustomTimetable(next);
    showToast('나이스 원본 시간표로 복구했어요');
  };

  const handleChangeGradeSubjects = (subjects: GradeSubject[]) => {
    setGradeSubjects(subjects);
    storageService.saveGradeSubjects(subjects);
  };

  const effectiveTimetable = useMemo<WeeklyTimetable | null>(() => {
    if (!timetable || !profile) return timetable;
    const prefix = `${profile.school.schoolCode}:${profile.grade}:${profile.classNum}:`;
    const matchingKeys = Object.keys(customTimetable).filter((k) => k.startsWith(prefix));
    if (matchingKeys.length === 0) return timetable;

    const mergedDays: WeeklyTimetable['days'] = {
      1: [...(timetable.days[1] || [])],
      2: [...(timetable.days[2] || [])],
      3: [...(timetable.days[3] || [])],
      4: [...(timetable.days[4] || [])],
      5: [...(timetable.days[5] || [])],
    };
    let maxPeriod = timetable.maxPeriod;

    for (const key of matchingKeys) {
      const rest = key.slice(prefix.length);
      const [dayStr, periodStr] = rest.split(':');
      const day = Number(dayStr);
      const period = Number(periodStr);
      const ov = customTimetable[key];
      if (!ov || day < 1 || day > 5 || period < 1 || period > 10) continue;
      maxPeriod = Math.max(maxPeriod, period);
      const idx = mergedDays[day].findIndex((c) => c.period === period);
      const nextCell = {
        period,
        subject: ov.subject,
        room: ov.room,
        teacher: ov.teacher,
        memo: ov.memo,
        isCustom: true,
      };
      if (idx >= 0) {
        mergedDays[day][idx] = nextCell;
      } else {
        mergedDays[day].push(nextCell);
        mergedDays[day].sort((a, b) => a.period - b.period);
      }
    }

    return {
      ...timetable,
      days: mergedDays,
      maxPeriod,
    };
  }, [timetable, profile, customTimetable]);

  const handleUpdatePushSettings = (settings: PushNotificationSettings) => {
    setPushSettings(settings);
    storageService.savePushSettings(settings);
    pushSettingsToCloud({ pushSettings: settings });
  };

  const bootstrapCustomSync = useCallback(async (): Promise<boolean> => {
    try {
      const remote = await customAuthService.fetchCloudState();
      const snap = latestStateRef.current;
      const hasRemoteData = Boolean(
        remote.settings?.profile || remote.todos.length > 0 || remote.customDDays.length > 0
      );

      if (hasRemoteData) {
        if (remote.settings) {
          applyRemoteSettings(remote.settings);
        }
        setTodos(remote.todos);
        storageService.saveTodos(remote.todos);
        setCustomDDays(remote.customDDays);
        storageService.saveCustomDDays(remote.customDDays);
        const updated = customAuthService.updateLastSyncedAt(remote.updatedAt);
        if (updated) setCustomUser(updated);
      } else {
        const syncedAt = await customAuthService.saveCloudState(
          {
            profile: snap.profile,
            savedProfiles: snap.savedProfiles,
            theme: snap.theme,
            fontScale: snap.fontScale,
            userAllergies: snap.userAllergies,
            pushSettings: snap.pushSettings,
            readNoticeIds: snap.readNoticeIds,
            bookmarkedNoticeIds: snap.bookmarkedNoticeIds,
          },
          snap.todos,
          snap.customDDays
        );
        const updated = customAuthService.updateLastSyncedAt(syncedAt);
        if (updated) setCustomUser(updated);
      }
      return true;
    } catch (err) {
      console.error('Custom sync bootstrap failed:', err);
      return false;
    }
  }, [applyRemoteSettings]);

  // Restore cookie-backed custom account session on reload (non-blocking for guest users)
  useEffect(() => {
    let cancelled = false;
    void customAuthService.restoreSession().then((restored) => {
      if (cancelled || !restored) return;
      setCustomUser(restored);
      void bootstrapCustomSync();
    });
    return () => {
      cancelled = true;
    };
  }, [bootstrapCustomSync]);

  const handleCustomRegister = async (username: string, name: string, pin: string) => {
    const user = await customAuthService.register(username, name, pin);
    setCustomUser(user);
    const synced = await bootstrapCustomSync();
    showToast(
      synced
        ? `${user.displayName}님, 가입이 완료되고 동기화를 시작했어요`
        : `${user.displayName}님, 가입이 완료되었어요`
    );
  };

  const handleCustomLogin = async (username: string, pin: string) => {
    const user = await customAuthService.login(username, pin);
    setCustomUser(user);
    const synced = await bootstrapCustomSync();
    showToast(
      synced
        ? `${user.displayName}님, 로그인하고 데이터를 불러왔어요`
        : `${user.displayName}님, 로그인되었어요`
    );
  };

  const handleGoogleSignIn = async () => {
    try {
      const user = await authService.signInWithGoogle();
      if (!user) return; // Redirect flow started on top-level browser
      customAuthService.logout();
      setCustomUser(null);
      setGoogleUser(user);
      showToast(`${user.displayName}님, 구글 계정에 로그인하고 동기화를 시작했어요`);
    } catch (error) {
      const info = describeGoogleAuthError(error);
      if (!info.isCancelled) {
        console.error('Google Sign-In failed:', error);
      }
      showToast(info.message);
    }
  };

  const handleSignOut = async () => {
    if (customUser) {
      customAuthService.logout();
      setCustomUser(null);
      showToast('아이디 계정 로그아웃을 완료했어요');
      return;
    }
    await authService.signOut();
    setGoogleUser(null);
    showToast('구글 계정 연결을 해제했어요');
  };

  const handleSyncNow = async () => {
    if (customUser) {
      try {
        const snap = latestStateRef.current;
        const syncedAt = await customAuthService.saveCloudState(
          {
            profile: snap.profile,
            savedProfiles: snap.savedProfiles,
            theme: snap.theme,
            fontScale: snap.fontScale,
            userAllergies: snap.userAllergies,
            pushSettings: snap.pushSettings,
            readNoticeIds: snap.readNoticeIds,
            bookmarkedNoticeIds: snap.bookmarkedNoticeIds,
          },
          snap.todos,
          snap.customDDays
        );
        const updated = customAuthService.updateLastSyncedAt(syncedAt);
        if (updated) setCustomUser(updated);
        showToast('학교 설정과 할 일을 클라우드에 동기화했어요');
      } catch {
        showToast('동기화 중 오류가 발생했어요');
      }
      return;
    }
    if (!signedInGoogleUid) {
      await handleGoogleSignIn();
      return;
    }
    try {
      const snap = latestStateRef.current;
      await cloudSyncService.saveUserSettings(signedInGoogleUid, {
        profile: snap.profile,
        savedProfiles: snap.savedProfiles,
        theme: snap.theme,
        fontScale: snap.fontScale,
        userAllergies: snap.userAllergies,
        pushSettings: snap.pushSettings,
        readNoticeIds: snap.readNoticeIds,
        bookmarkedNoticeIds: snap.bookmarkedNoticeIds,
      });
      const syncedAt = new Date().toISOString();
      const updated = authService.updateLastSyncedAt(syncedAt);
      if (updated) setGoogleUser(updated);
      showToast('학교 설정과 할 일을 클라우드에 동기화했어요');
    } catch (error) {
      console.error('Manual sync failed:', error);
      showToast('동기화 중 오류가 발생했어요');
    }
  };

  const handleTriggerInstallPWA = async () => {
    const outcome = await installPWA();
    if (outcome === 'accepted') {
      showToast('홈 화면에 스쿨핏 앱을 설치했어요');
      setWebGuideOpen(false);
    } else if (outcome === 'unavailable') {
      setWebGuideOpen(true);
    }
  };

  const handleExportBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      profile,
      savedProfiles,
      customDDays,
      todos,
      userAllergies,
      pushSettings,
      theme,
      fontScale,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `schoolfit-backup-${getRelativeDateString(0)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('백업 파일(JSON)을 저장했어요');
  };

  const handleResetAllData = () => {
    if (googleUser) {
      void authService.signOut();
    }
    if (customUser) {
      customAuthService.logout();
    }
    storageService.clearAllAppData();
    setProfile(null);
    setSavedProfiles([]);
    setCustomDDays([]);
    setTodos([]);
    setUserAllergies([]);
    setReadNoticeIds([]);
    setBookmarkedNoticeIds([]);
    setGoogleUser(null);
    setCustomUser(null);
    setFontScale('medium');
    setActiveTab('home');
    setWidgetMode(false);
    setSchoolPickerOpen(false);
  };

  const handleQuickAddSubjectTodo = (subject: string) => {
    setPrefillTodoSubject(subject);
    setMoreSubTab('todo');
    setActiveTab('tools');
  };

  const unreadImportantCount = useMemo(
    () =>
      notices.filter(
        (n) =>
          n.isImportant &&
          (!n.requiresSubmission || !n.deadline || calculateDDay(n.deadline) >= 0) &&
          !readNoticeIds.includes(n.id)
      ).length,
    [notices, readNoticeIds]
  );

  const incompleteTodoCount = useMemo(
    () => todos.filter((t) => !t.completed).length,
    [todos]
  );

  const hasMainSidebar = Boolean(profile && !schoolPickerOpen && !widgetMode);

  const sharedModals = (
    <>
      <CustomAuthSheet
        open={customAuthOpen}
        onClose={() => setCustomAuthOpen(false)}
        onLogin={handleCustomLogin}
        onRegister={handleCustomRegister}
      />

      {showWebGuide && (
        <FirstTimeGuideSheet
          open={webGuideOpen}
          onClose={() => setWebGuideOpen(false)}
          isInstallable={isInstallable}
          isIOS={isIOS}
          onTriggerInstall={handleTriggerInstallPWA}
          onOpenWidgetMode={() => {
            if (profile) {
              setWidgetMode(true);
            } else {
              showToast('먼저 학교를 선택하면 위젯 모드를 바로 볼 수 있어요');
            }
          }}
        />
      )}

      {/* Global Toast Feedback — visible across Onboarding, Widget mode, and Main app */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-[78px] md:bottom-6 left-1/2 -translate-x-1/2 ${
            hasMainSidebar ? 'md:left-[calc(50%+116px)] lg:left-[calc(50%+126px)]' : ''
          } w-[calc(100%-32px)] max-w-[420px] z-[60] pointer-events-none flex justify-center animate-tab-enter`}
        >
          <div className="px-4 py-3 rounded-2xl bg-[#191F28]/95 dark:bg-[#F2F4F6]/95 text-white dark:text-[#121212] text-[13.5px] font-semibold shadow-lg text-center leading-snug">
            {toast}
          </div>
        </div>
      )}
    </>
  );

  // Guest-first Onboarding on first visit OR when changing school
  if (!profile || schoolPickerOpen) {
    return (
      <>
        <SchoolOnboarding
          initialProfile={profile}
          isModal={Boolean(profile)}
          onCancel={profile ? () => setSchoolPickerOpen(false) : undefined}
          onComplete={handleCompleteOnboarding}
          onGoogleSignIn={handleGoogleSignIn}
          onOpenCustomAuth={() => setCustomAuthOpen(true)}
          showWebGuide={showWebGuide}
          onOpenWebGuide={() => setWebGuideOpen(true)}
          isSignedIn={Boolean(authUser)}
          signedInName={authUser?.displayName ?? null}
        />
        {sharedModals}
      </>
    );
  }

  // Glanceable Home Screen Widget Mode (/?view=widget or opened from Settings/Guide)
  if (widgetMode) {
    return (
      <>
        <WidgetModeView
          profile={profile}
          todayMeals={todayMeals}
          timetable={timetable}
          customDDays={customDDays}
          upcomingExams={upcomingExams}
          todos={todos}
          userAllergies={userAllergies}
          onExitWidget={() => {
            setWidgetMode(false);
            if (window.location.search.includes('view=widget')) {
              window.history.replaceState({}, '', '/');
            }
          }}
          onToggleTodo={handleToggleTodo}
        />
        {sharedModals}
      </>
    );
  }

  return (
    <div className="min-h-screen w-full bg-[#F2F4F6] dark:bg-[#121212] md:pl-[232px] lg:pl-[252px] relative">
      {!isOnline && (
        <div
          role="status"
          className="sticky top-0 z-50 bg-[#191F28] text-white text-[12px] font-semibold py-2 px-4 flex items-center justify-center gap-1.5"
        >
          <WifiOff className="w-3.5 h-3.5" />
          <span>오프라인 상태예요. 저장된 학교 정보를 보여드리고 있어요.</span>
        </div>
      )}

      <div className="min-h-screen w-full max-w-md md:max-w-4xl lg:max-w-5xl mx-auto md:px-4 lg:px-6">
        <main>
          {activeTab === 'home' && (
            <HomeView
              profile={profile}
              todayMeals={todayMeals}
              todayMealsSource={todayMealsSource}
              timetable={effectiveTimetable}
              notices={notices}
              customDDays={customDDays}
              upcomingExams={upcomingExams}
              todos={todos}
              userAllergies={userAllergies}
              favoriteFoods={favoriteFoods}
              showWebGuide={showWebGuide}
              onOpenWebGuide={() => setWebGuideOpen(true)}
              onOpenSchoolPicker={() => setSchoolPickerOpen(true)}
              onNavigateTab={handleNavigateTab}
              onSelectNotice={handleSelectNotice}
              onToggleTodo={handleToggleTodo}
            />
          )}

          {activeTab === 'meal' && (
            <MealView
              school={profile.school}
              userAllergies={userAllergies}
              favoriteFoods={favoriteFoods}
              customHomepageUrl={customSchoolHomepages[profile.school.schoolName] || ''}
              cacheVersion={cacheVersion}
              onSaveUserAllergies={handleSaveUserAllergies}
              onSaveFavoriteFoods={handleSaveFavoriteFoods}
              onShowToast={showToast}
            />
          )}

          {activeTab === 'notice' && (
            <NoticeView
              schoolName={profile.school.schoolName}
              notices={notices}
              noticesSource={noticesSource}
              noticesLoading={noticesLoading}
              noticePeriod={noticePeriod}
              noticeMeta={noticeMeta}
              customHomepageUrl={customSchoolHomepages[profile.school.schoolName] || ''}
              readNoticeIds={readNoticeIds}
              bookmarkedNoticeIds={bookmarkedNoticeIds}
              onChangePeriod={setNoticePeriod}
              onRefreshNotices={() => setNoticeReloadTick((n) => n + 1)}
              onSaveCustomHomepage={handleSaveCustomHomepage}
              onSelectNotice={handleSelectNotice}
              onToggleBookmark={handleToggleBookmark}
            />
          )}

          {activeTab === 'schedule' && (
            <ScheduleView
              profile={profile}
              timetable={effectiveTimetable}
              customDDays={customDDays}
              upcomingExams={upcomingExams}
              initialSubTab={scheduleSubTab}
              cacheVersion={cacheVersion}
              timetableRefreshing={timetableRefreshing}
              onRefreshTimetable={handleRefreshTimetable}
              onAddDDay={handleAddDDay}
              onDeleteDDay={handleDeleteDDay}
              onQuickAddSubjectTodo={handleQuickAddSubjectTodo}
              onSaveCustomCell={handleSaveCustomTimetableCell}
              onResetCustomCell={handleResetCustomTimetableCell}
              onShowToast={showToast}
            />
          )}

          {(activeTab === 'tools' || activeTab === 'more') && (
            <TodoAndSettingsView
              viewMode={activeTab === 'tools' ? 'tools' : 'settings'}
              profile={profile}
              savedProfiles={savedProfiles}
              theme={theme}
              fontScale={fontScale}
              authUser={authUser}
              todos={todos}
              customDDays={customDDays}
              upcomingExams={upcomingExams}
              todayMeals={todayMeals}
              timetable={effectiveTimetable}
              userAllergies={userAllergies}
              pushSettings={pushSettings}
              showWebGuide={showWebGuide}
              isPWAInstallable={isInstallable}
              gradeSubjects={gradeSubjects}
              onChangeGradeSubjects={handleChangeGradeSubjects}
              initialSubTab={moreSubTab}
              prefillTodoSubject={prefillTodoSubject}
              onClearPrefillSubject={() => setPrefillTodoSubject(null)}
              onChangeTheme={handleChangeTheme}
              onChangeFontScale={handleChangeFontScale}
              onOpenSchoolPicker={() => setSchoolPickerOpen(true)}
              onSwitchProfile={handleSwitchProfile}
              onRemoveSavedProfile={handleRemoveSavedProfile}
              onSaveUserAllergies={handleSaveUserAllergies}
              onAddTodo={handleAddTodo}
              onToggleTodo={handleToggleTodo}
              onDeleteTodo={handleDeleteTodo}
              onGoogleSignIn={handleGoogleSignIn}
              onOpenCustomAuth={() => setCustomAuthOpen(true)}
              onSignOut={handleSignOut}
              onSyncNow={handleSyncNow}
              onOpenWebGuide={() => setWebGuideOpen(true)}
              onInstallPWA={handleTriggerInstallPWA}
              onOpenWidgetMode={() => setWidgetMode(true)}
              onUpdatePushSettings={handleUpdatePushSettings}
              onExportBackup={handleExportBackup}
              onClearCacheAndReload={handleClearCacheAndReload}
              onResetAllData={handleResetAllData}
              onNavigateTab={setActiveTab}
            />
          )}
        </main>
      </div>

      <BottomNav
        activeTab={activeTab}
        onChangeTab={(tab) => handleNavigateTab(tab)}
        unreadImportantCount={unreadImportantCount}
        incompleteTodoCount={incompleteTodoCount}
        profile={profile}
        authUser={authUser}
        showWebGuide={showWebGuide}
        onOpenWebGuide={() => setWebGuideOpen(true)}
        onOpenSchoolPicker={() => setSchoolPickerOpen(true)}
        onOpenSettings={() => handleNavigateTab('more', 'settings')}
      />

      <NoticeDetailSheet
        notice={selectedNotice}
        isBookmarked={
          selectedNotice ? bookmarkedNoticeIds.includes(selectedNotice.id) : false
        }
        onClose={() => setSelectedNotice(null)}
        onToggleBookmark={handleToggleBookmark}
        onAddToTodo={handleAddNoticeToTodo}
      />

      {sharedModals}
    </div>
  );
}
