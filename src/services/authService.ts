import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  User,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { AuthUser } from '../types/school';
import { storageService } from './storageService';

function mapFirebaseUser(fbUser: User, lastSyncedAt?: string): AuthUser {
  const displayName = fbUser.displayName?.trim() || fbUser.email?.split('@')[0] || '스쿨데이 사용자';
  return {
    uid: fbUser.uid,
    displayName,
    email: fbUser.email || '',
    photoInitial: displayName.charAt(0).toUpperCase(),
    provider: 'google',
    lastSyncedAt: lastSyncedAt || new Date().toISOString(),
  };
}

function isTopLevelWindow(): boolean {
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
}

export function describeGoogleAuthError(error: unknown): {
  message: string;
  isCancelled?: boolean;
  suggestCustomAuth?: boolean;
} {
  const code = (error as { code?: string })?.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return { message: '구글 로그인이 취소되었어요', isCancelled: true };
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    return {
      message: host
        ? `Firebase 승인 도메인에 "${host}" 등록이 필요해요. 등록 전에는 아이디·4자리 비밀번호 로그인을 이용해 주세요.`
        : '현재 주소에서는 구글 로그인을 사용할 수 없어요. 아이디·4자리 비밀번호로 로그인해 주세요.',
      suggestCustomAuth: true,
    };
  }
  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment'
  ) {
    return {
      message:
        '브라우저에서 구글 로그인 창이 차단되었어요. 아이디·4자리 비밀번호로 로그인하거나 로그인 없이 사용해 주세요.',
      suggestCustomAuth: true,
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      message: '네트워크 연결이 불안정해요. 로그인 없이도 모든 기능을 바로 이용할 수 있어요.',
    };
  }
  return {
    message:
      '구글 로그인에 실패했어요. 아이디·4자리 비밀번호를 사용하거나 로그인 없이 바로 이용해 주세요.',
    suggestCustomAuth: true,
  };
}

export const authService = {
  getCurrentUser(): AuthUser | null {
    if (auth.currentUser) {
      const cached = storageService.getAuthUser();
      return mapFirebaseUser(auth.currentUser, cached?.lastSyncedAt);
    }
    return storageService.getAuthUser();
  },

  subscribeAuthState(callback: (user: AuthUser | null, authReady: boolean) => void): () => void {
    void getRedirectResult(auth).catch(() => {
      // Ignore redirect resolution errors when no redirect flow occurred
    });
    return onAuthStateChanged(auth, (fbUser) => {
      if (fbUser) {
        const cached = storageService.getAuthUser();
        const mapped = mapFirebaseUser(
          fbUser,
          cached?.uid === fbUser.uid ? cached.lastSyncedAt : new Date().toISOString()
        );
        storageService.saveAuthUser(mapped);
        callback(mapped, true);
      } else {
        storageService.saveAuthUser(null);
        callback(null, true);
      }
    });
  },

  async signInWithGoogle(): Promise<AuthUser | null> {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const mapped = mapFirebaseUser(result.user, new Date().toISOString());
      storageService.saveAuthUser(mapped);
      return mapped;
    } catch (error) {
      const code = (error as { code?: string })?.code || '';
      if (
        isTopLevelWindow() &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment')
      ) {
        await signInWithRedirect(auth, googleProvider);
        return null;
      }
      throw error;
    }
  },

  async signOut(): Promise<void> {
    await firebaseSignOut(auth);
    storageService.saveAuthUser(null);
  },

  updateLastSyncedAt(iso: string): AuthUser | null {
    const current = auth.currentUser
      ? mapFirebaseUser(auth.currentUser, iso)
      : storageService.getAuthUser();
    if (!current) return null;
    const updated: AuthUser = { ...current, lastSyncedAt: iso };
    storageService.saveAuthUser(updated);
    return updated;
  },
};
