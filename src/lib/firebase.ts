import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';

// Spark plan: Auth + Firestore only. No Functions, no Storage.
const env = import.meta.env;
export const USE_EMULATORS = env.VITE_USE_EMULATORS === 'true';
const projectId = env.VITE_FIREBASE_PROJECT_ID || 'demo-kismet';

export const app = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY || 'demo-key',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
  projectId,
  appId: env.VITE_FIREBASE_APP_ID || 'demo-app',
});

if (env.VITE_APPCHECK_SITE_KEY && !USE_EMULATORS) {
  initializeAppCheck(app, { provider: new ReCaptchaV3Provider(env.VITE_APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
}

export const auth = getAuth(app);
export const db = getFirestore(app);

if (USE_EMULATORS) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

/** Rules reject with a bare permission-denied, so turn it into something a person can act on. */
export const friendly = (e: any, fallback = 'Something went wrong. Please try again.') => {
  const code: string = e?.code ?? '';
  if (code.includes('permission-denied')) return fallback;
  if (code.includes('unavailable') || code.includes('network')) return 'You appear to be offline. Check your connection and try again.';
  if (code.includes('resource-exhausted')) return 'Kismet has hit its free daily limit. Try again tomorrow.';
  return e?.message && !/^Firebase|^FirebaseError/.test(e.message) ? e.message : fallback;
};
