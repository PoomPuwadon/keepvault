# KeepVault

A private photo & video vault in the style of KeepSafe, backed by **your own Cloudflare R2 bucket**.

- **Android:** a real installable app (Capacitor). The OS hides it in Recents and blocks screenshots and screen recording (`FLAG_SECURE`).
- **iOS:** an installable PWA. The UI is covered the moment the app leaves the screen, so the app switcher shows a blank lock screen.
- **End-to-end encrypted:** files, thumbnails and album/file names are encrypted on the device (AES-256-GCM) before upload. R2 and the Worker only ever see ciphertext.

```
app/      React + Vite PWA, wrapped by Capacitor for Android (app/android)
worker/   Cloudflare Worker: authenticated R2 proxy + hosts the PWA
```

## Features

Every control sits where KeepSafe puts it, but the look is KeepVault's own:

- **Lock screen:** a plain black passcode screen, like the iPhone's.
- **Platform styling:** Apple-style glass controls on iOS and the web, and opaque bars on Android.
- **Accessibility:** it respects Reduce Motion, reduced transparency, increased contrast and Dynamic Type.

See [docs/REDESIGN-SPEC.md](docs/REDESIGN-SPEC.md) for the layout spec. [docs/DESIGN-REVIEW.md](docs/DESIGN-REVIEW.md) has the Apple HIG review and the v2 design plan.

- **Unlock:** a 3×3 pattern or a 6–12 digit PIN, or both. Switch between them from the lock screen's ⋮ menu. After 5 wrong tries there's an escalating wait.
- **Auto-lock:** immediately by default, or after 30 s, 1 min or 5 min away.
  - "Immediately" locks the moment you switch to another app, tab or window, or pull down Control Center or the notification shade.
  - The file picker, the share sheet and fullscreen video don't count as leaving.
- **Albums:** create, rename, change the cover image, and delete (only when the album is empty).
- **Organizing:**
  - Sort by date added, date created, or a custom order (touch and hold a photo, then drag it).
  - Group by day or month.
  - Filter to photos, videos or favorites.
- **Viewer:** rotate (non-destructive), favorite, export through the share sheet, and delete with Undo.
- **Import:** pick many photos and videos at once. Uploads are chunked (4 MB pieces), so large videos work. Photos still uploading show a crossed-out cloud badge.
- **Trash:** restore items, or empty it. Items are purged automatically after 30 days.
- **Multi-device:** connect several devices with the same token. A PIN or pattern change reaches the others the next time they unlock.

## How the encryption works

```
PIN + API token ──PBKDF2-SHA256 (600k)──► wrapping key
wrapping key ──AES-GCM wrap──► random 256-bit vault key   (stored as v1/keyring.json)
vault key ──AES-GCM──► every object; the object's R2 key is bound in as AAD
```

R2 layout: `v1/keyring.json`, `v1/index` (encrypted albums + metadata), `v1/t/<id>` (thumbnails), `v1/f/<id>/<n>` (file chunks).

**There is no PIN recovery.** If you forget the PIN, the data can't be decrypted by anyone, including you.

## 1. Deploy the backend (once)

You need a Cloudflare account with R2 enabled.

```bash
cd app && npm install && cd ../worker && npm install
npx wrangler login
npx wrangler r2 bucket create keepvault
npx wrangler secret put API_TOKEN      # paste a long random string, e.g. from: openssl rand -base64 32
npm run deploy                          # builds the PWA and deploys Worker + PWA
```

Wrangler prints your URL, e.g. `https://keepvault.<you>.workers.dev`. Keep the token somewhere safe, like a password manager. You need it, plus your PIN or pattern, on every new device.

> The token is mixed into key derivation. Don't rotate `API_TOKEN`: your existing PIN and pattern keyrings were derived with the old token and won't unwrap with a new one.

## 2. iPhone / iPad (PWA)

1. Open your Worker URL in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Open KeepVault from the Home Screen icon (not from Safari), enter the URL and token, and draw a pattern. You can switch to a PIN from the ⋮ menu.

Limits on iOS, because Apple doesn't give web apps these controls:
- Screenshots can't be blocked.
- The app-switcher cover relies on the page reacting before iOS takes its snapshot. It works in normal use, but a very fast swipe can occasionally catch a frame. Auto-lock still locks the vault either way.

## 3. Android (native app)

**Option A: build in GitHub Actions (no Android Studio needed).**
Push this repo to GitHub. The `Android APK` workflow builds an APK, which you download from the run's **Artifacts**. To get a release build signed with your own key, add the repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Without them you get a debug APK.

**Option B: build locally.** Install Android Studio, then:

```bash
cd app
npm run android:sync     # build web app + copy into android/
npm run android:open     # opens Android Studio → Run ▶ or Build → Build APK(s)
```

In the app, enter the full Worker URL (`https://keepvault.<you>.workers.dev`) and the token.

## Local development

```bash
cd worker && npx wrangler dev       # API + simulated R2 on http://127.0.0.1:8787 (token in worker/.dev.vars)
cd app && npm run dev               # Vite on :5173, proxies /api to the worker
```

`wrangler dev` also serves the last `app/dist` build at :8787. `worker/.dev.vars` holds a throwaway dev token. It's git-ignored and never deployed.

## Costs

R2's free tier covers 10 GB of storage plus generous read/write operations each month. Workers' free tier allows 100k requests a day. A personal vault normally stays free.
