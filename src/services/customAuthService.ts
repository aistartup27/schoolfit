import { AuthUser, CustomDDay, TodoItem } from '../types/school';
import { LocalSyncPayload } from './cloudSyncService';

// Security: Keep custom Bearer tokens strictly in JS memory; persistent sessions use server-set HttpOnly cookies.
let inMemoryToken: string | null = null;
let inMemoryUser: AuthUser | null = null;

interface AuthApiResponse {
  token?: string;
  user?: AuthUser;
  error?: string;
}

interface CustomCloudStateResponse {
  settings: Partial<LocalSyncPayload> | null;
  todos: TodoItem[];
  customDDays: CustomDDay[];
  updatedAt: string;
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function buildHeaders(includeJson: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'SchoolFit',
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return headers;
}

export const customAuthService = {
  getCurrentUser(): AuthUser | null {
    return inMemoryUser;
  },

  isAuthenticated(): boolean {
    return Boolean(inMemoryUser);
  },

  async restoreSession(): Promise<AuthUser | null> {
    try {
      const res = await fetch('/api/custom-auth/me', {
        method: 'GET',
        credentials: 'same-origin',
        headers: buildHeaders(false),
      });
      if (!res.ok) {
        if (res.status === 401) {
          inMemoryToken = null;
          inMemoryUser = null;
        }
        return null;
      }
      const data = await parseJsonSafe<AuthApiResponse>(res);
      if (!data?.user) return null;
      if (data.token) {
        inMemoryToken = data.token;
      }
      inMemoryUser = data.user;
      return data.user;
    } catch {
      return null;
    }
  },

  async register(username: string, name: string, pin: string): Promise<AuthUser> {
    let res: Response;
    try {
      res = await fetch('/api/custom-auth/register', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(true),
        body: JSON.stringify({ username, name, pin }),
      });
    } catch {
      throw new Error('서버에 연결할 수 없어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
    }
    const data = await parseJsonSafe<AuthApiResponse>(res);
    if (!res.ok || !data?.token || !data?.user) {
      throw new Error(data?.error || '회원가입에 실패했어요. 입력 정보를 확인해 주세요.');
    }
    inMemoryToken = data.token;
    inMemoryUser = data.user;
    return data.user;
  },

  async login(username: string, pin: string): Promise<AuthUser> {
    let res: Response;
    try {
      res = await fetch('/api/custom-auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(true),
        body: JSON.stringify({ username, pin }),
      });
    } catch {
      throw new Error('서버에 연결할 수 없어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
    }
    const data = await parseJsonSafe<AuthApiResponse>(res);
    if (!res.ok || !data?.token || !data?.user) {
      throw new Error(data?.error || '로그인에 실패했어요. 아이디와 비밀번호를 확인해 주세요.');
    }
    inMemoryToken = data.token;
    inMemoryUser = data.user;
    return data.user;
  },

  logout(): void {
    const prevToken = inMemoryToken;
    inMemoryToken = null;
    inMemoryUser = null;
    const headers: Record<string, string> = { 'X-Requested-With': 'SchoolFit' };
    if (prevToken) {
      headers.Authorization = `Bearer ${prevToken}`;
    }
    void fetch('/api/custom-auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
    }).catch(() => {
      // Ignore network errors on logout cleanup
    });
  },

  updateLastSyncedAt(iso: string): AuthUser | null {
    if (!inMemoryUser) return null;
    inMemoryUser = { ...inMemoryUser, lastSyncedAt: iso };
    return inMemoryUser;
  },

  async fetchCloudState(): Promise<CustomCloudStateResponse> {
    if (!inMemoryUser && !inMemoryToken) {
      throw new Error('NOT_AUTHENTICATED');
    }
    const res = await fetch('/api/custom-sync/state', {
      method: 'GET',
      credentials: 'same-origin',
      headers: buildHeaders(false),
    });
    if (!res.ok) {
      if (res.status === 401) {
        this.logout();
      }
      throw new Error('CUSTOM_SYNC_FETCH_FAILED');
    }
    const data = (await res.json()) as CustomCloudStateResponse;
    return {
      settings: data.settings ?? null,
      todos: Array.isArray(data.todos) ? data.todos : [],
      customDDays: Array.isArray(data.customDDays) ? data.customDDays : [],
      updatedAt: data.updatedAt || new Date().toISOString(),
    };
  },

  async saveCloudState(
    settings: LocalSyncPayload,
    todos: TodoItem[],
    customDDays: CustomDDay[]
  ): Promise<string> {
    if (!inMemoryUser && !inMemoryToken) {
      throw new Error('NOT_AUTHENTICATED');
    }
    const res = await fetch('/api/custom-sync/state', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: buildHeaders(true),
      body: JSON.stringify({
        settings,
        todos,
        customDDays,
      }),
    });
    if (!res.ok) {
      if (res.status === 401) {
        this.logout();
      }
      throw new Error('CUSTOM_SYNC_SAVE_FAILED');
    }
    const data = (await res.json()) as { updatedAt?: string };
    const updatedAt = data.updatedAt || new Date().toISOString();
    this.updateLastSyncedAt(updatedAt);
    return updatedAt;
  },
};
