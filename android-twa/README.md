# Android TWA for Roniya

## Goal
Publish one Android application for Cafe Bazaar and Google Play that opens the production Roniya web app as a Trusted Web Activity (TWA). The web frontend and existing API/backend/database remain shared; ordinary web releases become visible to the Android app without rebuilding the APK.

## Verified repository facts
- Canonical production origin in `index.html`: `https://www.roniya-analyzer.ir/`.
- Existing web manifest: `public/manifest.webmanifest`.
- Existing launcher assets: `public/roniya-icon-192.png`, `public/roniya-icon-512.png`, and `public/roniya-icon-maskable-512.png` (referenced by the manifest).
- The app detects standalone display mode in `src/main.tsx` and routes installed launches into the authenticated application instead of the public landing page.
- Existing frontend API configuration uses the production same-origin API path; no separate Android backend is intended.
- Existing CI builds the web app. Android tooling is not installed on the production Windows server; Android packaging should run in GitHub Actions.

## Safety boundaries
- The Android packaging files may be merged into `main`, but they must remain isolated from the production server deployment. Do not deploy the Android project or install Android build tooling on the production server.
- Do not change backend, database, production web routing, or the live PWA as part of Android packaging.
- Do not commit signing keys, passwords, Play credentials, or private keystore material. Store release secrets only in GitHub Actions secrets.
- Do not publish a placeholder Digital Asset Links statement. It must contain the final Android application ID and the SHA-256 fingerprint(s) of the actual signing certificate(s).

## Remaining inputs before generating a release package
1. The permanent Android application ID is approved: `ir.roniya.analyzer`.
2. Generate/confirm the release signing key and define secure custody. The same application ID and signing identity must be maintained for future updates.
3. Build the TWA project and validate it on Android, including login/session behavior, payments/return URLs, notifications, external links, and offline/error handling.
4. Publish the exact Digital Asset Links JSON at `https://www.roniya-analyzer.ir/.well-known/assetlinks.json` after the certificate fingerprint is known.
5. Produce signed APK for Cafe Bazaar and signed AAB for Google Play, then submit to each store for review.

## Current status
The permanent application ID has been approved as `ir.roniya.analyzer`. The initial TWA manifest and an unsigned validation build workflow are now defined. The workflow deliberately does not create or publish a release signature. A production signing key, its SHA-256 fingerprint, the live Digital Asset Links association, and signed release artifacts remain pending. No production files or server processes have been changed.


## CI validation
The workflow `.github/workflows/android-twa.yml` generates the Android project with Bubblewrap on GitHub-hosted Ubuntu and builds unsigned APK/AAB artifacts for validation. These are test artifacts only and cannot be submitted to either store. The workflow does not use or create a release signing key.

## Release signing and domain association
Before store release, create a protected release keystore outside the repository and store its Base64 content and passwords in GitHub Actions secrets. Never upload the keystore to Git. Add the SHA-256 certificate fingerprint to this TWA manifest, generate the Digital Asset Links JSON with Bubblewrap, and publish it at `/.well-known/assetlinks.json` on the canonical HTTPS origin. If Google Play App Signing is enabled, include the Play app-signing certificate fingerprint as well as the upload-key fingerprint where required. Test the deployed association with Google's Digital Asset Links verification tools.

## Store-policy checks
Roniya provides stock-market analysis. Before Google Play submission, complete the Play Console app-content declarations relevant to financial features and verify the current payments policy for any subscription purchase or renewal flow shown inside the Android app. Store acceptance is not guaranteed by the TWA packaging itself.


## Signed release workflow (prepared; secrets required)

A separate manual workflow, `.github/workflows/android-twa-release.yml`, creates signed APK and AAB release artifacts. It can run only from the `main` branch and requires all four GitHub Actions repository secrets below:

- `ANDROID_KEYSTORE_BASE64`: Base64-encoded contents of the release keystore file.
- `ANDROID_KEYSTORE_PASSWORD`: keystore password.
- `ANDROID_KEY_PASSWORD`: private-key password.
- `ANDROID_KEY_ALIAS`: alias of the signing key inside the keystore.

Create the release keystore on a trusted device under the owner's control, keep at least two secure offline backups, and never commit or send the keystore or passwords in chat. Configure the four values under GitHub repository Settings → Secrets and variables → Actions → New repository secret. The Base64 value must be generated from the exact keystore file (for example, on PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("roniya-release.jks"))`). Do not paste passwords or the Base64 keystore into workflow files or issue comments.

After secrets are configured, run the **Android TWA signed release** workflow manually from `main`. It validates the secrets, restores the keystore only into the ephemeral GitHub-hosted runner, builds signed APK/AAB files, uploads them as a short-retention artifact, and removes the temporary keystore in an always-run cleanup step. The workflow does not publish to either app store or modify the production server.

The release signing identity must be preserved for every future update. Do not generate a replacement key after publishing. Before publication, obtain the SHA-256 certificate fingerprint from this keystore and prepare the Digital Asset Links association. If Play App Signing is enabled, the Play app-signing certificate fingerprint must also be associated with the domain.
