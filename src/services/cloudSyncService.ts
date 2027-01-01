import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  CustomDDay,
  FontScale,
  PushNotificationSettings,
  ThemeMode,
  TodoCategory,
  TodoItem,
  UserProfile,
} from '../types/school';

export interface CloudUserSettingsSnapshot {
  profile?: UserProfile;
  savedProfiles?: UserProfile[];
  theme?: ThemeMode;
  fontScale?: FontScale;
  userAllergies?: number[];
  pushSettings?: PushNotificationSettings;
  readNoticeIds?: string[];
  bookmarkedNoticeIds?: string[];
}

export interface LocalSyncPayload {
  profile: UserProfile | null;
  savedProfiles: UserProfile[];
  theme: ThemeMode;
  fontScale: FontScale;
  userAllergies: number[];
  pushSettings: PushNotificationSettings;
  readNoticeIds: string[];
  bookmarkedNoticeIds: string[];
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const VALID_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const VALID_LEVELS = new Set(['초등학교', '중학교', '고등학교']);
const VALID_TODO_CATEGORIES = new Set<TodoCategory>(['수행평가', '준비물', '숙제', '시험']);
const VALID_DDAY_CATEGORIES = new Set<CustomDDay['category']>(['시험', '모의고사', '수행평가', '기타']);
const VALID_DDAY_COLORS = new Set<CustomDDay['color']>(['red', 'blue', 'amber', 'emerald']);

function sanitizeDocId(raw: string, prefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  if (cleaned.length > 0 && VALID_ID_RE.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeProfile(p: UserProfile): UserProfile {
  return {
    school: {
      atptCode: String(p.school.atptCode || 'B10').slice(0, 16),
      atptName: String(p.school.atptName || '').slice(0, 60),
      schoolCode: String(p.school.schoolCode || '0000000').slice(0, 20),
      schoolName: String(p.school.schoolName || '학교').slice(0, 80),
      level: VALID_LEVELS.has(p.school.level) ? p.school.level : '고등학교',
      address: String(p.school.address || '').slice(0, 200),
      region: String(p.school.region || '').slice(0, 30),
    },
    grade: Math.max(1, Math.min(6, Math.round(Number(p.grade) || 1))),
    classNum: Math.max(1, Math.min(30, Math.round(Number(p.classNum) || 1))),
  };
}

function sanitizePushSettings(ps: PushNotificationSettings): PushNotificationSettings {
  return {
    morningMeal: Boolean(ps.morningMeal),
    morningMealTime: String(ps.morningMealTime || '07:30').slice(0, 10),
    importantNotice: Boolean(ps.importantNotice),
    todoDeadlineReminder: Boolean(ps.todoDeadlineReminder),
  };
}

function sanitizeAllergies(codes: number[]): number[] {
  return Array.from(
    new Set(
      codes
        .map((n) => Math.round(Number(n)))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 19)
    )
  ).slice(0, 19);
}

function sanitizeStringArray(arr: string[], maxItems: number, maxLen: number): string[] {
  return Array.from(
    new Set(arr.map((s) => String(s).trim().slice(0, maxLen)).filter(Boolean))
  ).slice(0, maxItems);
}

function buildSettingsFields(uid: string, local: LocalSyncPayload) {
  const fbUser = auth.currentUser;
  const payload: Record<string, unknown> = {
    uid,
    theme: ['light', 'dark', 'system'].includes(local.theme) ? local.theme : 'system',
    fontScale: ['small', 'medium', 'large'].includes(local.fontScale) ? local.fontScale : 'medium',
    userAllergies: sanitizeAllergies(local.userAllergies),
    pushSettings: sanitizePushSettings(local.pushSettings),
    readNoticeIds: sanitizeStringArray(local.readNoticeIds, 100, 64),
    bookmarkedNoticeIds: sanitizeStringArray(local.bookmarkedNoticeIds, 100, 64),
    updatedAt: serverTimestamp(),
  };

  if (fbUser?.email) {
    payload.email = fbUser.email.slice(0, 200);
  }
  if (fbUser?.displayName) {
    payload.displayName = fbUser.displayName.slice(0, 100);
  }
  if (local.profile) {
    payload.profile = sanitizeProfile(local.profile);
  }
  if (local.savedProfiles.length > 0) {
    payload.savedProfiles = local.savedProfiles.slice(0, 5).map(sanitizeProfile);
  } else {
    payload.savedProfiles = [];
  }

  return payload;
}

export const cloudSyncService = {
  /**
   * Ensure /users/{uid} exists before any subcollection writes, and sync settings.
   */
  async saveUserSettings(uid: string, local: LocalSyncPayload): Promise<void> {
    const path = `users/${uid}`;
    const ref = doc(db, 'users', uid);
    try {
      const snap = await getDoc(ref);
      const fields = buildSettingsFields(uid, local);
      if (!snap.exists()) {
        await setDoc(ref, {
          ...fields,
          createdAt: serverTimestamp(),
        });
      } else {
        const updatePayload: Record<string, unknown> = { ...fields };
        delete updatePayload.uid;
        await updateDoc(ref, updatePayload);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  /**
   * Initial cloud pull & merge when a user logs in with Google.
   * Restores cloud profile/preferences/todos/ddays if present, or uploads local state.
   */
  async bootstrapOnSignIn(
    uid: string,
    local: LocalSyncPayload,
    localTodos: TodoItem[],
    localDDays: CustomDDay[]
  ): Promise<{
    settings: CloudUserSettingsSnapshot | null;
    todos: TodoItem[];
    ddays: CustomDDay[];
    syncedAt: string;
  }> {
    const userPath = `users/${uid}`;
    const userRef = doc(db, 'users', uid);
    let cloudSettings: CloudUserSettingsSnapshot | null = null;

    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const data = snap.data();
        cloudSettings = {
          profile: data.profile as UserProfile | undefined,
          savedProfiles: Array.isArray(data.savedProfiles)
            ? (data.savedProfiles as UserProfile[])
            : undefined,
          theme: data.theme as ThemeMode | undefined,
          fontScale: data.fontScale as FontScale | undefined,
          userAllergies: Array.isArray(data.userAllergies)
            ? (data.userAllergies as number[])
            : undefined,
          pushSettings: data.pushSettings as PushNotificationSettings | undefined,
          readNoticeIds: Array.isArray(data.readNoticeIds)
            ? (data.readNoticeIds as string[])
            : undefined,
          bookmarkedNoticeIds: Array.isArray(data.bookmarkedNoticeIds)
            ? (data.bookmarkedNoticeIds as string[])
            : undefined,
        };

        // If cloud doesn't have a school profile yet but local does, upload local profile
        if (!cloudSettings.profile && local.profile) {
          await this.saveUserSettings(uid, local);
          cloudSettings.profile = local.profile;
        }
      } else {
        await setDoc(userRef, {
          ...buildSettingsFields(uid, local),
          createdAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, userPath);
    }

    // Load cloud todos & merge any local-only todos
    const todosPath = `users/${uid}/todos`;
    const mergedTodos: TodoItem[] = [];
    const cloudTodoIds = new Set<string>();
    try {
      const q = query(
        collection(db, 'users', uid, 'todos'),
        where('ownerId', '==', uid),
        limit(100)
      );
      const snap = await getDocs(q);
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        cloudTodoIds.add(docSnap.id);
        mergedTodos.push({
          id: docSnap.id,
          title: String(d.title || ''),
          subject: String(d.subject || '기타'),
          category: (d.category as TodoCategory) || '수행평가',
          dueDate: String(d.dueDate || ''),
          completed: Boolean(d.completed),
          createdAt: new Date().toISOString().slice(0, 10),
        });
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, todosPath);
    }

    for (const todo of localTodos) {
      const safeId = sanitizeDocId(todo.id, 'todo');
      if (!cloudTodoIds.has(safeId)) {
        await this.upsertTodo(uid, { ...todo, id: safeId });
        mergedTodos.push({ ...todo, id: safeId });
      }
    }

    // Load cloud D-Days & merge any local-only D-Days
    const ddaysPath = `users/${uid}/ddays`;
    const mergedDDays: CustomDDay[] = [];
    const cloudDDayIds = new Set<string>();
    try {
      const q = query(
        collection(db, 'users', uid, 'ddays'),
        where('ownerId', '==', uid),
        limit(50)
      );
      const snap = await getDocs(q);
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        cloudDDayIds.add(docSnap.id);
        mergedDDays.push({
          id: docSnap.id,
          title: String(d.title || ''),
          date: String(d.date || ''),
          category: (d.category as CustomDDay['category']) || '시험',
          color: (d.color as CustomDDay['color']) || 'red',
        });
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, ddaysPath);
    }

    for (const dd of localDDays) {
      const safeId = sanitizeDocId(dd.id, 'dday');
      if (!cloudDDayIds.has(safeId)) {
        await this.upsertDDay(uid, { ...dd, id: safeId });
        mergedDDays.push({ ...dd, id: safeId });
      }
    }

    return {
      settings: cloudSettings,
      todos: mergedTodos,
      ddays: mergedDDays,
      syncedAt: new Date().toISOString(),
    };
  },

  /**
   * Real-time Firestore subscriptions for cross-device sync (gated on authReady + uid).
   */
  subscribeUserSync(
    uid: string,
    handlers: {
      onSettings: (settings: CloudUserSettingsSnapshot) => void;
      onTodos: (todos: TodoItem[]) => void;
      onDDays: (ddays: CustomDDay[]) => void;
    }
  ): () => void {
    const userPath = `users/${uid}`;
    const todosPath = `users/${uid}/todos`;
    const ddaysPath = `users/${uid}/ddays`;

    const unsubUser = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        handlers.onSettings({
          profile: data.profile as UserProfile | undefined,
          savedProfiles: Array.isArray(data.savedProfiles)
            ? (data.savedProfiles as UserProfile[])
            : undefined,
          theme: data.theme as ThemeMode | undefined,
          fontScale: data.fontScale as FontScale | undefined,
          userAllergies: Array.isArray(data.userAllergies)
            ? (data.userAllergies as number[])
            : undefined,
          pushSettings: data.pushSettings as PushNotificationSettings | undefined,
          readNoticeIds: Array.isArray(data.readNoticeIds)
            ? (data.readNoticeIds as string[])
            : undefined,
          bookmarkedNoticeIds: Array.isArray(data.bookmarkedNoticeIds)
            ? (data.bookmarkedNoticeIds as string[])
            : undefined,
        });
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, userPath);
      }
    );

    const todosQuery = query(
      collection(db, 'users', uid, 'todos'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const unsubTodos = onSnapshot(
      todosQuery,
      (snapshot) => {
        const list: TodoItem[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          list.push({
            id: docSnap.id,
            title: String(d.title || ''),
            subject: String(d.subject || '기타'),
            category: (d.category as TodoCategory) || '수행평가',
            dueDate: String(d.dueDate || ''),
            completed: Boolean(d.completed),
            createdAt: new Date().toISOString().slice(0, 10),
          });
        });
        handlers.onTodos(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, todosPath);
      }
    );

    const ddaysQuery = query(
      collection(db, 'users', uid, 'ddays'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const unsubDDays = onSnapshot(
      ddaysQuery,
      (snapshot) => {
        const list: CustomDDay[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          list.push({
            id: docSnap.id,
            title: String(d.title || ''),
            date: String(d.date || ''),
            category: (d.category as CustomDDay['category']) || '시험',
            color: (d.color as CustomDDay['color']) || 'red',
          });
        });
        handlers.onDDays(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, ddaysPath);
      }
    );

    return () => {
      unsubUser();
      unsubTodos();
      unsubDDays();
    };
  },

  async upsertTodo(uid: string, todo: TodoItem): Promise<void> {
    const safeId = sanitizeDocId(todo.id, 'todo');
    const path = `users/${uid}/todos/${safeId}`;
    const ref = doc(db, 'users', uid, 'todos', safeId);
    const dueDate = VALID_DATE_RE.test(todo.dueDate)
      ? todo.dueDate
      : new Date().toISOString().slice(0, 10);

    try {
      const snap = await getDoc(ref);
      const base = {
        title: String(todo.title || '').trim().slice(0, 120) || '할 일',
        subject: String(todo.subject || '기타').trim().slice(0, 30) || '기타',
        category: VALID_TODO_CATEGORIES.has(todo.category) ? todo.category : '수행평가',
        dueDate,
        completed: Boolean(todo.completed),
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        await setDoc(ref, {
          ownerId: uid,
          ...base,
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, base);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async toggleTodo(uid: string, todoId: string, completed: boolean): Promise<void> {
    const safeId = sanitizeDocId(todoId, 'todo');
    const path = `users/${uid}/todos/${safeId}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'todos', safeId), {
        completed: Boolean(completed),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async deleteTodo(uid: string, todoId: string): Promise<void> {
    const safeId = sanitizeDocId(todoId, 'todo');
    const path = `users/${uid}/todos/${safeId}`;
    try {
      await deleteDoc(doc(db, 'users', uid, 'todos', safeId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async upsertDDay(uid: string, dday: CustomDDay): Promise<void> {
    const safeId = sanitizeDocId(dday.id, 'dday');
    const path = `users/${uid}/ddays/${safeId}`;
    const ref = doc(db, 'users', uid, 'ddays', safeId);
    const date = VALID_DATE_RE.test(dday.date)
      ? dday.date
      : new Date().toISOString().slice(0, 10);

    try {
      const snap = await getDoc(ref);
      const base = {
        title: String(dday.title || '').trim().slice(0, 80) || '일정',
        date,
        category: VALID_DDAY_CATEGORIES.has(dday.category) ? dday.category : '시험',
        color: VALID_DDAY_COLORS.has(dday.color) ? dday.color : 'red',
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        await setDoc(ref, {
          ownerId: uid,
          ...base,
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, base);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async deleteDDay(uid: string, ddayId: string): Promise<void> {
    const safeId = sanitizeDocId(ddayId, 'dday');
    const path = `users/${uid}/ddays/${safeId}`;
    try {
      await deleteDoc(doc(db, 'users', uid, 'ddays', safeId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },
};
