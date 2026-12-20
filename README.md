# Kismet — one stranger, 24 hours

Everyone gets one random international connection at a time. It lasts 24 hours, then you rate it (1–100) and the next one starts.

**Runs entirely on the free Firebase Spark plan. No billing, no card.** It uses only Firebase Auth and Firestore. The frontend is static and goes on GitHub Pages.

## How it works with no server

Spark has no Cloud Functions, no scheduler and no Storage. So:

| Job | How it is done on Spark |
|---|---|
| Rules of the game | `firestore.rules` is the backend. Every write is validated there: 24h expiry, rate limits, blocks, bans, admin powers, audit entries. A modified client cannot bypass it. |
| Matching | Done by clients while the app is open. Every minute a free user finds another free user and writes the pairing. Rules check both are free, recently active, in good standing, unblocked, and not paired this month. |
| 24h clock | Expiry is written at pairing and checked by rules on every message. The countdown uses a Firestore server-time offset. |
| Images, avatars, voice | Stored as small compressed bytes inside Firestore docs (avatar ≤ 55 KB, chat photo ≤ 480 KB, voice ≤ ~600 KB). There is no Storage. |
| Ratings → score | Each rating adds +1 to one public bucket of a 10-bucket histogram, enforced by rules. The score is computed from that histogram. |
| Admin | Firebase Auth custom claim `admin`, set by `scripts/grant-admin.mjs` from your machine. Every admin action must carry a matching audit entry in the same atomic batch, or the rules refuse it. |
| Kick | Rules compare the token `auth_time` with `kickedAt`: any session older than the kick is denied until the user signs in again. |
| Retention | Messages become unreadable 48h after a connection ends. Anyone opening the app after 7 days purges them (reported conversations are kept as evidence). |

## Honest limitations (compared with a paid server backend)

- **Matching needs someone online.** If nobody has the app open when your connection ends, you wait.
- **No automatic image moderation.** Google's Vision API needs billing. Images are checked only by format and size. Safety relies on reports, blocking and admin review. A browser-side filter could be bypassed, so none is faked.
- **Score is approximate.** It is a histogram average with a prior, not the rater-reputation-weighted score a server could compute. Rules still stop self-rating, duplicates, ratings before the end, and ratings without 3+ messages from each side.
- **Pair rule is per calendar month**, not a rolling 30 days.
- **Expiry is 24h ± 5 minutes** (a client cannot know the exact commit time).
- **No scheduled cleanup.** Retention deletion runs when someone opens the app.
- **Media is small.** Photos and voice are limited by the 1 MiB Firestore document size. Keep voice notes under about a minute.
- **Free quotas:** 50k reads / 20k writes per day. Fine for hundreds of users, a hard cap if it grows.
- **Admin bootstrap** needs a one-off Admin SDK call from your computer (free) with your own credentials. No password lives in this repo.
- Not verified here: a real Firebase project, GitHub Pages, Google sign-in, App Check, a real microphone, Safari.

## Run locally (no Firebase project needed)

```bash
npm install
cp .env.example .env.local        # VITE_USE_EMULATORS=true
npm run emulators                  # Auth + Firestore emulators (needs Java 21+)
npm run dev                        # in a second terminal
```

Tests:

```bash
npm run test:rules   # Firestore rules tests
npm run e2e          # the real client code against Auth + Firestore emulators
```

## Deploy on Spark + GitHub Pages

1. **Firebase console**: Add project (Spark is the default). Build → Authentication → enable Email/Password and Google. Build → Firestore Database → Create (production mode). Add `<you>.github.io` under Authentication → Settings → Authorized domains. Add a Web app and copy its config.
2. **Deploy the rules** (free): `npx firebase-tools login`, then `npx firebase-tools deploy --only firestore:rules,firestore:indexes --project <your-project-id>`.
3. **GitHub**: push this repo. Settings → Secrets and variables → Actions → Variables: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`. Settings → Pages → Source: GitHub Actions. Push to `main`.
4. **Make yourself admin**: sign up on the site first. In the Firebase console → Project settings → Service accounts → Generate new private key (keep it on your computer, never commit it). Then:
   ```bash
   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json GCLOUD_PROJECT=<id> node scripts/grant-admin.mjs you@example.com
   ```
   Sign out and in again, then pick the reserved username `ANDER` (or `ANGRYMARIO`) at onboarding.
5. Optional: App Check (reCAPTCHA v3) is free; put the site key in `VITE_APPCHECK_SITE_KEY`.

`blaze-backend-archive/` holds the earlier Cloud Functions version for reference. It needs the paid plan and is not used.
