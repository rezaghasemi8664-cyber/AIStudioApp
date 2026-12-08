# Mobile push notifications

Roniya uses standards-based Web Push for Android browsers and iOS Home Screen web apps. No Firebase project or native application is required for the current PWA.

## Server configuration

1. In the backend directory, run `npx web-push generate-vapid-keys` once.
2. Add the generated public and private keys to the backend server environment:
   - `WEB_PUSH_VAPID_PUBLIC_KEY`
   - `WEB_PUSH_VAPID_PRIVATE_KEY`
3. Set `WEB_PUSH_SUBJECT` to a valid `mailto:` contact or HTTPS URL.
4. Restart the backend process after setting the variables.

Keep the private VAPID key only on the backend. Never put it in frontend environment variables or commit it to Git.

## User experience

- Users enable or disable mobile delivery in Settings.
- The preference applies to the whole account and all registered devices.
- Disabling mobile delivery does not disable or delete notifications in the in-app bell.
- A device must grant browser/OS notification permission and register its Push subscription.
- On iOS 16.4 or later, users must add Roniya to the Home Screen and launch the installed web app before enabling notifications.
- Android browsers with Web Push support can register directly from the browser/PWA.

## Data and deployment

Push preferences and device subscriptions are stored in the existing per-user `UserPreference` records. No Prisma schema change or database migration is required. Install backend dependencies from `backend/package-lock.json` before restarting the service.
