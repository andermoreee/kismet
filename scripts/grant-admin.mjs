#!/usr/bin/env node
// Grants (or revokes) the server-side `admin` custom claim. Run this yourself with your own credentials:
//   Production: GOOGLE_APPLICATION_CREDENTIALS=./service-account.json GCLOUD_PROJECT=<id> node scripts/grant-admin.mjs you@example.com
//   Emulator:   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 GCLOUD_PROJECT=demo-kismet node scripts/grant-admin.mjs you@example.com
// The target must have signed up already. Afterwards they can claim the reserved @ANDER / @ANGRYMARIO usernames.
// Works on the free Spark plan (setting a custom claim costs nothing). Never commit a service-account file.
// Admin status lives only in Firebase Auth's signed token, never in a Firestore document you could edit.
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const [email, flag] = process.argv.slice(2);
if (!email) { console.error('usage: grant-admin.mjs <email> [--revoke]'); process.exit(1); }
initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? 'demo-kismet' });
const auth = getAuth();
const user = await auth.getUserByEmail(email);
const revoke = flag === '--revoke';
await auth.setCustomUserClaims(user.uid, { ...(user.customClaims ?? {}), admin: revoke ? null : true });
await auth.revokeRefreshTokens(user.uid);
console.log(`${revoke ? 'Revoked' : 'Granted'} admin for uid ${user.uid}. They must sign in again for the token to refresh.`);
