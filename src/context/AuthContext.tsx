import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  activateFirestoreRestBridge,
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  ensureFirestoreTransportReady,
  googleProvider,
  isTransientFirestoreTransportError,
  shouldUseFirestoreRestBridge,
} from '../lib/firebase';
import { REST_SERVER_TIMESTAMP, restCommitWrites, restGetDoc } from '../services/firestoreRest';
import type { UserRole } from '../types/store';
import { INITIAL_WALLET_BALANCE } from '../data/products';
import { toEnglishDigits } from '../utils/format';

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  mode?: 'sms' | 'preview';
  previewCode?: string;
}

export interface PhoneSessionUser {
  uid: string;
  phone: string;
  role: 'customer';
}

interface AuthContextValue {
  user: User | null;
  phoneUser: PhoneSessionUser | null;
  phoneSessionToken: string | null;
  isAuthenticated: boolean;
  authReady: boolean;
  roleLoading: boolean;
  role: UserRole;
  isAdmin: boolean;
  isStaff: boolean;
  isVerifiedUser: boolean;
  isBootstrappedAdmin: boolean;
  walletBalance: number;
  authError: string | null;
  displayIdentity: string;
  pendingPhone: string | null;
  previewOtpCode: string | null;
  otpMode: 'sms' | 'preview' | null;
  signInWithGoogle: () => Promise<void>;
  sendPhoneOtp: (phoneRaw: string) => Promise<AuthActionResult>;
  verifyPhoneOtp: (codeRaw: string) => Promise<AuthActionResult>;
  resetPhoneOtp: () => void;
  signOutUser: () => Promise<void>;
  syncLocalWalletBalance: (newBalance: number) => void;
  refreshRole: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function normalizeIranPhone(raw: string): string | null {
  const cleaned = toEnglishDigits(raw).replace(/[\s\-()]/g, '');
  if (/^\+989\d{9}$/.test(cleaned)) return cleaned;
  if (/^00989\d{9}$/.test(cleaned)) return `+98${cleaned.slice(4)}`;
  if (/^989\d{9}$/.test(cleaned)) return `+${cleaned}`;
  if (/^09\d{9}$/.test(cleaned)) return `+98${cleaned.slice(1)}`;
  if (/^9\d{9}$/.test(cleaned)) return `+98${cleaned}`;
  if (/^\+[1-9]\d{8,14}$/.test(cleaned)) return cleaned;
  return null;
}

export function formatPhoneDisplay(phone?: string | null): string {
  if (!phone) return '';
  if (phone.startsWith('+98') && phone.length === 13) {
    return `0${phone.slice(3, 6)} ${phone.slice(6, 9)} ${phone.slice(9)}`;
  }
  return phone;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [phoneUser, setPhoneUser] = useState<PhoneSessionUser | null>(null);
  // Bearer token held strictly in JS/React memory (never stored in localStorage/sessionStorage)
  const [phoneSessionToken, setPhoneSessionToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [roleLoading, setRoleLoading] = useState(false);
  const [role, setRole] = useState<UserRole>('customer');
  const [walletBalance, setWalletBalance] = useState<number>(INITIAL_WALLET_BALANCE);
  const [authError, setAuthError] = useState<string | null>(null);
  const [pendingPhone, setPendingPhone] = useState<string | null>(null);
  const [previewOtpCode, setPreviewOtpCode] = useState<string | null>(null);
  const [otpMode, setOtpMode] = useState<'sms' | 'preview' | null>(null);
  const pendingProfileSyncUserRef = useRef<User | null>(null);
  const profileRetryTimerRef = useRef<number | null>(null);

  const isBootstrappedAdmin = Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
  );

  const isVerifiedUser = Boolean(
    (user && user.emailVerified) || Boolean(phoneUser && phoneSessionToken)
  );

  const isAuthenticated = Boolean(user || (phoneUser && phoneSessionToken));

  const resolveRole = useCallback(async (currentUser: User | null): Promise<UserRole> => {
    if (!currentUser || !currentUser.emailVerified) return 'customer';
    if (currentUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
      return 'admin';
    }

    const readRolesViaRest = async (): Promise<UserRole> => {
      const adminDoc = await restGetDoc(`admins/${currentUser.uid}`);
      if (adminDoc.exists) return 'admin';
      const staffDoc = await restGetDoc(`staff/${currentUser.uid}`);
      if (staffDoc.exists) return 'staff';
      return 'customer';
    };

    try {
      await ensureFirestoreTransportReady();
      if (shouldUseFirestoreRestBridge()) {
        return await readRolesViaRest();
      }
      const adminSnap = await getDoc(doc(db, 'admins', currentUser.uid));
      if (adminSnap.exists()) return 'admin';
      const staffSnap = await getDoc(doc(db, 'staff', currentUser.uid));
      if (staffSnap.exists()) return 'staff';
      return 'customer';
    } catch (error) {
      if (isTransientFirestoreTransportError(error)) {
        activateFirestoreRestBridge();
        try {
          return await readRolesViaRest();
        } catch {
          return 'customer';
        }
      }
      return 'customer';
    }
  }, []);

  const syncPrivateProfile = useCallback(async (currentUser: User, isRetry = false) => {
    if (!currentUser.emailVerified) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      pendingProfileSyncUserRef.current = currentUser;
      return;
    }

    const profilePath = `users/${currentUser.uid}/private/info`;
    const syncViaRest = async () => {
      const snap = await restGetDoc(profilePath);
      pendingProfileSyncUserRef.current = null;
      if (snap.exists && snap.data) {
        if (typeof snap.data.walletBalance === 'number') {
          setWalletBalance(snap.data.walletBalance);
        }
      } else {
        const payload: Record<string, unknown> = {
          userId: currentUser.uid,
          displayName: (currentUser.displayName || 'کاربر اسکن‌پی').slice(0, 80),
          walletBalance: INITIAL_WALLET_BALANCE,
          updatedAt: REST_SERVER_TIMESTAMP,
        };
        if (currentUser.email) payload.email = currentUser.email.slice(0, 120);
        await restCommitWrites([{ type: 'set', path: profilePath, data: payload }]);
        setWalletBalance(INITIAL_WALLET_BALANCE);
      }
    };

    try {
      await ensureFirestoreTransportReady();
      if (shouldUseFirestoreRestBridge()) {
        await syncViaRest();
        return;
      }

      const ref = doc(db, 'users', currentUser.uid, 'private', 'info');
      const snap = await getDoc(ref);
      pendingProfileSyncUserRef.current = null;
      if (snap.exists()) {
        const data = snap.data();
        if (typeof data.walletBalance === 'number') {
          setWalletBalance(data.walletBalance);
        }
      } else {
        const payload: Record<string, unknown> = {
          userId: currentUser.uid,
          displayName: (currentUser.displayName || 'کاربر اسکن‌پی').slice(0, 80),
          walletBalance: INITIAL_WALLET_BALANCE,
          updatedAt: serverTimestamp(),
        };
        if (currentUser.email) payload.email = currentUser.email.slice(0, 120);
        await setDoc(ref, payload);
        setWalletBalance(INITIAL_WALLET_BALANCE);
      }
    } catch (error) {
      if (isTransientFirestoreTransportError(error)) {
        activateFirestoreRestBridge();
        try {
          await syncViaRest();
          return;
        } catch {
          pendingProfileSyncUserRef.current = currentUser;
          if (!isRetry) {
            console.warn(
              'Private profile sync deferred while Firestore is unreachable; will retry when online.'
            );
            if (profileRetryTimerRef.current !== null) {
              window.clearTimeout(profileRetryTimerRef.current);
            }
            profileRetryTimerRef.current = window.setTimeout(() => {
              profileRetryTimerRef.current = null;
              if (pendingProfileSyncUserRef.current && auth.currentUser?.uid === currentUser.uid) {
                void syncPrivateProfile(currentUser, true);
              }
            }, 15_000);
          }
          return;
        }
      }
      console.error('Private profile sync skipped:', error instanceof Error ? error.message : String(error));
    }
  }, []);

  const refreshRole = useCallback(async () => {
    if (!user) {
      setRole('customer');
      return;
    }
    const r = await resolveRole(user);
    setRole(r);
  }, [user, resolveRole]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthError(null);
      if (nextUser) {
        setRoleLoading(true);
        // Clear any separate phone-OTP session when Firebase Google account signs in
        setPhoneUser(null);
        setPhoneSessionToken(null);
        setPendingPhone(null);
        setPreviewOtpCode(null);
        setOtpMode(null);

        try {
          const resolved = await resolveRole(nextUser);
          setRole(resolved);
          await syncPrivateProfile(nextUser);
        } finally {
          setRoleLoading(false);
        }
      } else {
        pendingProfileSyncUserRef.current = null;
        if (profileRetryTimerRef.current !== null) {
          window.clearTimeout(profileRetryTimerRef.current);
          profileRetryTimerRef.current = null;
        }
        setRoleLoading(false);
        setRole('customer');
        setWalletBalance(INITIAL_WALLET_BALANCE);
      }
      setAuthReady(true);
    });

    const handleOnline = () => {
      const pending = pendingProfileSyncUserRef.current;
      if (pending && auth.currentUser?.uid === pending.uid) {
        void syncPrivateProfile(pending, true);
      }
    };
    window.addEventListener('online', handleOnline);

    return () => {
      unsubscribe();
      window.removeEventListener('online', handleOnline);
      if (profileRetryTimerRef.current !== null) {
        window.clearTimeout(profileRetryTimerRef.current);
        profileRetryTimerRef.current = null;
      }
    };
  }, [resolveRole, syncPrivateProfile]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/popup-closed-by-user|cancelled/i.test(msg)) return;
      if (/popup-blocked/i.test(msg)) {
        setAuthError('پنجره ورود گوگل توسط مرورگر مسدود شد. لطفاً pop-up را برای این صفحه مجاز کنید.');
        return;
      }
      setAuthError('ورود با حساب گوگل ناموفق بود. لطفاً دوباره تلاش کنید.');
    }
  };

  const sendPhoneOtp = async (phoneRaw: string): Promise<AuthActionResult> => {
    setAuthError(null);
    const normalized = normalizeIranPhone(phoneRaw);
    if (!normalized) {
      return {
        ok: false,
        error: 'شماره موبایل معتبر نیست. مثال: 09123456789',
      };
    }

    try {
      const res = await fetch('/api/auth/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: normalized }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        phone?: string;
        mode?: 'sms' | 'preview';
        previewCode?: string;
      };
      if (!res.ok || !data.ok) {
        const errText = data.error || 'ارسال کد تأیید ناموفق بود.';
        setAuthError(errText);
        return { ok: false, error: errText };
      }

      setPendingPhone(data.phone || normalized);
      setOtpMode(data.mode || 'preview');
      setPreviewOtpCode(data.mode === 'preview' && data.previewCode ? data.previewCode : null);
      return {
        ok: true,
        mode: data.mode || 'preview',
        previewCode: data.mode === 'preview' ? data.previewCode : undefined,
      };
    } catch {
      const errText = 'ارتباط با سرور ارسال کد تأیید برقرار نشد. لطفاً دوباره تلاش کنید.';
      setAuthError(errText);
      return { ok: false, error: errText };
    }
  };

  const verifyPhoneOtp = async (codeRaw: string): Promise<AuthActionResult> => {
    setAuthError(null);
    const code = toEnglishDigits(codeRaw).replace(/\D/g, '');
    if (code.length !== 6) {
      return { ok: false, error: 'کد تأیید باید ۶ رقم باشد.' };
    }
    if (!pendingPhone) {
      return { ok: false, error: 'نشست تأیید پیدا نشد. لطفاً دوباره کد درخواست کنید.' };
    }

    try {
      const res = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: pendingPhone, code }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        token?: string;
        user?: PhoneSessionUser;
      };
      if (!res.ok || !data.ok || !data.token || !data.user) {
        const errText = data.error || 'کد تأیید واردشده اشتباه است.';
        setAuthError(errText);
        return { ok: false, error: errText };
      }

      setPhoneSessionToken(data.token);
      setPhoneUser(data.user);
      setRole('customer');
      setPendingPhone(null);
      setPreviewOtpCode(null);
      setOtpMode(null);
      setWalletBalance(0);
      try {
        const meRes = await fetch('/api/auth/me', {
          headers: { Authorization: `Bearer ${data.token}` },
        });
        if (meRes.ok) {
          const meData = (await meRes.json()) as {
            ok?: boolean;
            user?: { walletBalance?: number };
          };
          if (meData.ok && typeof meData.user?.walletBalance === 'number') {
            setWalletBalance(meData.user.walletBalance);
          }
        }
      } catch {
        // Keep default 0
      }
      return { ok: true };
    } catch {
      const errText = 'تأیید کد با خطا مواجه شد. لطفاً دوباره تلاش کنید.';
      setAuthError(errText);
      return { ok: false, error: errText };
    }
  };

  const resetPhoneOtp = useCallback(() => {
    setPendingPhone(null);
    setPreviewOtpCode(null);
    setOtpMode(null);
    setAuthError(null);
  }, []);

  const signOutUser = async () => {
    setAuthError(null);
    resetPhoneOtp();
    if (phoneSessionToken) {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${phoneSessionToken}` },
      }).catch(() => {});
      setPhoneSessionToken(null);
      setPhoneUser(null);
    }
    if (user) {
      await signOut(auth);
    }
    setRole('customer');
    setWalletBalance(INITIAL_WALLET_BALANCE);
  };

  const syncLocalWalletBalance = useCallback((newBalance: number) => {
    const clamped = Math.max(0, Math.min(100_000_000, Math.round(newBalance)));
    setWalletBalance(clamped);
  }, []);

  const isAdmin = role === 'admin' || isBootstrappedAdmin;
  const isStaff = isAdmin || role === 'staff';
  const displayIdentity = phoneUser
    ? formatPhoneDisplay(phoneUser.phone)
    : user?.email || user?.displayName || '';

  return (
    <AuthContext.Provider
      value={{
        user,
        phoneUser,
        phoneSessionToken,
        isAuthenticated,
        authReady,
        roleLoading,
        role: isBootstrappedAdmin ? 'admin' : role,
        isAdmin,
        isStaff,
        isVerifiedUser,
        isBootstrappedAdmin,
        walletBalance,
        authError,
        displayIdentity,
        pendingPhone,
        previewOtpCode,
        otpMode,
        signInWithGoogle,
        sendPhoneOtp,
        verifyPhoneOtp,
        resetPhoneOtp,
        signOutUser,
        syncLocalWalletBalance,
        refreshRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
