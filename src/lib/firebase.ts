import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  initializeFirestore,
  setLogLevel,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'rexofficial545@gmail.com';
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

const app = initializeApp(firebaseConfig);
// Pass explicit firestoreDatabaseId from firebase-applet-config.json.
// Force XHR long-polling so proxied/restricted networks avoid WebChannel stream stalls.
export const db = initializeFirestore(
  app,
  {
    experimentalForceLongPolling: true,
    ignoreUndefinedProperties: true,
  },
  firebaseConfig.firestoreDatabaseId
);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isTransientFirestoreTransportError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /the client is offline|unavailable|deadline-exceeded|network-request-failed|failed to fetch|backend didn't respond/i.test(
    msg
  );
}

let useRestBridge = false;
let transportReadyPromise: Promise<void> | null = null;

export function shouldUseFirestoreRestBridge(): boolean {
  return useRestBridge;
}

export function activateFirestoreRestBridge(): void {
  if (!useRestBridge) {
    useRestBridge = true;
    // Silence internal OnlineStateTracker 10s warning and halt pending WebChannel retries
    setLogLevel('silent');
    void disableNetwork(db).catch(() => {});
  }
}

async function testConnection(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    activateFirestoreRestBridge();
    return;
  }

  // Phase 1: Quick direct REST check (3s) so blocked networks never wait 10s on WebChannel
  const restUrl =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}` +
    `/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}` +
    `/documents/storeSettings/general?key=${encodeURIComponent(firebaseConfig.apiKey)}`;

  try {
    const preflight = await fetch(restUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });
    if (!preflight.ok && preflight.status !== 403 && preflight.status !== 404) {
      activateFirestoreRestBridge();
      return;
    }
  } catch {
    activateFirestoreRestBridge();
    return;
  }

  // Phase 2: Race SDK getDocFromServer against a 4s guard BEFORE Firestore's 10s offline error timer
  let timedOut = false;
  let timerId: number | null = null;
  try {
    await Promise.race([
      getDocFromServer(doc(db, 'storeSettings', 'general')),
      new Promise<never>((_, reject) => {
        timerId = window.setTimeout(() => {
          timedOut = true;
          reject(new Error('WEBCHANNEL_TIMEOUT'));
        }, 4000);
      }),
    ]);
    if (timerId !== null) window.clearTimeout(timerId);
    useRestBridge = false;
    setLogLevel('error');
  } catch (error) {
    if (timerId !== null) window.clearTimeout(timerId);
    if (timedOut || isTransientFirestoreTransportError(error)) {
      activateFirestoreRestBridge();
      return;
    }
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('permission-denied')) {
      useRestBridge = false;
      return;
    }
    activateFirestoreRestBridge();
  }
}

export function ensureFirestoreTransportReady(): Promise<void> {
  if (!transportReadyPromise) {
    transportReadyPromise = testConnection();
  }
  return transportReadyPromise;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (!useRestBridge) return;
    void enableNetwork(db)
      .then(() => {
        transportReadyPromise = testConnection();
      })
      .catch(() => {});
  });
}

void ensureFirestoreTransportReady();
