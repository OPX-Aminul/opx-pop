# OPX Pop

**Self-hosted home security and remote monitoring for a spare Android phone.**

OPX Pop turns an old Android phone sitting in a room into a private security device you
control from anywhere: live camera captures, video and audio recordings, gallery access,
notifications, call logs, location, and more — all through a phone-shaped admin console
in your browser. The server runs on your own Cloudflare account, so there is no third-party
service in the middle and no subscription.

No PC is required. No rooting. No account on someone else's platform.

---

## Table of contents

- [Why "security" and not "camera"](#why-security-and-not-camera)
- [What you can do with it](#what-you-can-do-with-it)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Quick start (Termux, one line)](#quick-start-termux-one-line)
- [Alternative: deploy with GitHub Actions](#alternative-deploy-with-github-actions)
- [Manual setup](#manual-setup)
- [The admin console](#the-admin-console)
- [Security and privacy](#security-and-privacy)
- [Data model and retention](#data-model-and-retention)
- [API reference](#api-reference)
- [Troubleshooting](#troubleshooting)
- [Repository layout](#repository-layout)
- [Roadmap](#roadmap)

---

## Why "security" and not "camera"

A camera app records when a person is standing in front of it. A **security system**
watches a place while nobody is there, keeps evidence, and tells you what happened.

OPX Pop is built around that idea:

| Security need | How OPX Pop answers it |
|---|---|
| "Is someone in the room right now?" | Take a photo or a 10–60 s video with the front or rear camera, from any device, in seconds. |
| "What happened while I was away?" | The phone keeps a timeline: gallery thumbnails, notifications, call logs, SMS, typed text, clipboard, location, and every command you sent. |
| "Did anyone touch my phone?" | Stealth UI, device-admin protection against uninstall, boot auto-start, and an alert in the console if the device admin is disabled. |
| "Where is the phone right now?" | Location with accuracy, refreshed on demand. |
| "I need proof, not a screenshot of a screenshot" | Full-resolution originals are pulled from the phone on demand, and thumbnails stay lightweight until then. |
| "The phone must survive" | Foreground service, battery-optimisation exemption request, auto restart after reboot, and a queue that never loses a command. |

The camera is one sensor out of many. The product is the **console, the timeline, and the
reliability layer** around it.

---

## What you can do with it

Everything below is a single tap inside the console; the phone executes it and reports back.

### Capture

| Action | Details |
|---|---|
| **Photo** | Front or rear lens, full resolution. The flip button changes lens; the shutter takes the picture. |
| **Video** | 5 / 10 / 20 / 30 / 60 seconds, front or rear, MP4. |
| **Voice recording** | 15 s to 5 minutes from the phone microphone, AAC/M4A. |
| **Screenshot** | The phone's own screen, even when the camera is blocked or covered (uses Accessibility). |
| **Wallpaper** | Upload an image, or generate a 2026-style gradient wallpaper in the browser, and set it remotely. |

### Investigate

| Screen | What it shows |
|---|---|
| **Gallery** | Thumbnail-first grid of the phone's photos and videos. Tap a tile to fetch the full file; the server keeps only thumbnails until then. |
| **Notifications** | Last 5 days of notifications per phone — app, title, body, time — with search and clear. |
| **Call log** | Incoming, outgoing, missed and rejected calls with name, number, duration. |
| **Contacts** | Name and number list with search. |
| **SMS** | Messages with sender, body and time. |
| **Clipboard** | The last text copied on the device. |
| **Key log** | Text typed into fields and chat boxes, tagged as `Sent` when the send action is detected. |
| **App list** | Installed applications (name + package). |
| **Location** | Coordinates, accuracy and the moment they were reported. |
| **Files** | Browse any folder on the device, download a file into the console, or read a stored listing. |

### Act on the device

| Action | Details |
|---|---|
| **Vibrate** | Shake the phone loudly — useful to check whether it is in the room. |
| **Speak** | Upload audio and play it on the phone at full volume. |
| **Volume** | Set the media volume remotely. |
| **Key log toggle** | Start or stop capture of typed text. |

### Reliability

- **Auto-sync** — opening an app in the console pulls new data from the phone automatically; the small sync button only forces it.
- **Command queue** — every command is tracked separately. Fast actions (photo, screenshot) jump ahead of long sync jobs, and nothing is silently dropped.
- **Live updates** — new files, notifications and key entries appear while you watch.
- **Lightweight by design** — thumbnails are ~480 px, all polling is incremental (`after=`), the device list is edge-cached, and the console backs off when the tab is hidden.

---

## How it works

```
        ┌──────────────────────────┐
        │  Android app (the phone)  │
        │  CameraX · foreground     │
        │  service · boot receiver  │
        └────────────┬──────────────┘
                     │  polls every 4 s for commands
                     │  uploads media as it is captured
                     ▼
        ┌──────────────────────────┐
        │  Cloudflare Worker (API)  │──── D1  (devices, media, commands,
        │  your account, your token │      notifications, keys, settings)
        └────────────┬──────────────┘──── R2  (thumbnails, originals, listings)
                     │
                     ▼
        ┌──────────────────────────┐
        │  Admin console (web/)     │
        │  plain HTML/CSS/JS        │
        └──────────────────────────┘
```

- The phone never exposes a port and never accepts inbound connections. It only **polls**
  the Worker, which keeps the device usable behind carrier NAT or mobile data.
- The console talks to the same Worker. Uploads go straight to R2; D1 only stores metadata.
- Media never leaves your Cloudflare account.

---

## Requirements

- **One spare Android phone** (Android 7.0 / API 24 or newer) with a charger and Wi-Fi.
- **A Cloudflare account** (free plan is enough) with **R2 activated once** in the dashboard.
- **A Cloudflare API token** with *Workers*, *D1* and *R2* edit permission (Pages edit too if
  you want the console on Pages).
- For the Termux route: **Termux installed from F-Droid** (the Play Store build is outdated).

---

## Quick start (Termux, one line)

Run this in Termux. It installs everything it needs (Java, `aapt2`, `zipalign`, `apksigner`,
`d8`, Node, Python, `jq`), clones the repo to `~/opx-pop`, and puts the `opx-pop`
command on your PATH:

```bash
curl -fsSL https://raw.githubusercontent.com/OPX-Aminul/opx-pop/main/install.sh | bash
```

Then start the menu with `opx-pop` — or add `--run` to the line above to have it open
by itself when setup finishes:

```bash
curl -fsSL https://raw.githubusercontent.com/OPX-Aminul/opx-pop/main/install.sh | bash -s -- --run
```

A menu appears:

| Option | What it does |
|---|---|
| **1 — Run server / panel** | Serves the console from the phone itself at `http://127.0.0.1:8080` (or `http://<phone-ip>:8080` on the same Wi-Fi). The Worker URL is never asked for: it is derived from your Cloudflare account (the token and account ID are requested once, if they are not saved yet). |
| **2 — Build the app (APK)** | The first run asks for your Cloudflare **API token** (hidden) and then your **account ID**, verifies both, and saves them. After that it never asks again: it creates/reuses D1 + R2, deploys the Worker, records its URL, then builds the APK at `~/OPXPop.apk` and offers to install it. |
| **3 — Saved credentials (change / erase)** | Shows what is stored in `~/.config/opx-pop/config.env` (mode 600, never leaves the phone). `c` changes the token and account (one prompt after the other), `u` sets the Worker URL by hand, `d` erases everything. |

### Termux only, without GitHub Actions

You do not need CI at all. Option **2** does the whole backend from the phone with `curl` and `jq`:

- creates (or reuses) the D1 database and the R2 bucket through the Cloudflare REST API — no `npm`, no `wrangler`, no native binaries;
- uploads the Worker script through the same API, enables its `*.workers.dev` address and stores it, so the console finds it by itself;
- then builds the APK: it assembles an Android SDK in `~/android-sdk` itself — Google's API 34 platform (61 MB, once) plus build-tools made from Termux's own `aapt2`, `zipalign`, `apksigner` and `d8`. Only a JDK is needed on top (`pkg install openjdk-21`).

Two things still need the network but not GitHub: the one-line installer (it clones the repo) and the APK build's Gradle dependencies. Static panel files are not part of an API upload, so **option 1** serves the console from the phone itself — which is exactly what you want in a Termux-only setup.

### Where the Worker URL comes from

You never have to hunt for it, and it is never asked for: the phone builds it from your account's `workers.dev` subdomain and stores it. If you do want to see it:

- **GitHub Actions** — open the finished run of **Deploy & APK Release**; the run summary lists **Worker API** (`https://opxpop-api.<subdomain>.workers.dev`) and **Admin console**.
- **Cloudflare dashboard** — *Workers & Pages* → the Worker named `opxpop-api` → its `*.workers.dev` URL.
- **On the phone** — `opx-pop` → **2** prints it and saves it; `opx-pop` → **3** shows it.

Direct commands are available too:

```bash
opx-pop server     # console only
opx-pop build      # worker deploy + APK build
opx-pop config     # inspect/clear credentials
```

Useful environment variables:

| Variable | Purpose |
|---|---|
| `OPXPOP_CMD=myapp` | Install the command under a different name. |
| `OPXPOP_PORT=9000` | Serve the console on another port. |
| `OPXPOP_HOME=~/src/opx-pop` | Use a different checkout. |
| `OPXPOP_SKIP_PKG=1` | Skip the package-install step (already installed). |

The first APK build downloads Gradle, the Android platform (~61 MB) and the AndroidX/Kotlin dependencies, so it takes roughly 10–20 minutes and about 2 GB of disk. `opx-pop` creates the SDK under `~/android-sdk` on the first run; if you would rather not build on the phone, run the **Deploy & APK Release** workflow in GitHub Actions and install the APK it publishes — the console needs neither.
Later builds are much faster.

---

## Alternative: deploy with GitHub Actions

If you prefer a browser-only flow, run the **Deploy & APK Release** workflow
(*Actions → Deploy & APK Release → Run workflow*). Provide your Cloudflare account ID and
API token, or store them once as repository secrets `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN`.

The workflow:

1. verifies the token and resolves the account,
2. creates D1 `opxpop-db` and R2 `opxpop-media` if they do not exist,
3. deploys the Worker `opxpop-api`,
4. fetches a device token so the APK is ready out of the box,
5. publishes the console to Cloudflare Pages as `opx-pop` (`https://opx-pop.pages.dev`),
6. builds and signs `OPXPop.apk`,
7. attaches the APK to the `latest` release (same tag every run, so the download link never changes).

---

## Manual setup

```bash
# API
cd worker
npm install
npx wrangler login
npx wrangler d1 create opxpop-db        # copy the database_id
npx wrangler r2 bucket create opxpop-media
# put the id in wrangler.toml, then:
npx wrangler deploy

# Console
# Option A: served by the Worker itself (wrangler.toml [assets] already points at ../web)
# Option B: upload web/ to Cloudflare Pages or any static host, then set the Worker URL
#           in the console's Settings field.

# App
cd ../android
./gradlew :app:assembleRelease -Popx-pop.server="https://opxpop-api.<account>.workers.dev" \
                               -Popx-pop.token="<device-token>"
```

Tables are created automatically on the first API request (`ensureSchema`), so an empty D1
database is fine. The device token is generated on demand by `POST /api/open/device-token`.

---

## The admin console

The console is a single static page with no build step and no framework. It presents each
phone as a phone: status bar, animated wallpaper, app icons, and a real app-like screen
behind every icon.

- **Home** — every device with battery, network, media counts, online state, and a warning
  if the device admin was turned off.
- **Inside a phone** — 17 apps: Camera, Gallery, Recorder, Notifications, Key Log,
  Wallpaper, Screen, Call Log, Contacts, SMS, Location, Clipboard, Apps, Files, Speak,
  Vibrate, Volume.
- **Everywhere** — Bengali UI, thumbnails only, `Escape` closes the lightbox, and the
  layout collapses to a full-screen phone on small viewports.

To point the console at a Worker manually, open **Settings** in the console and paste the
Worker URL, or edit `web/config.js`:

```js
window.OPXPOP_API = 'https://opxpop-api.<account>.workers.dev';
```

---

## Security and privacy

Read this part before exposing anything beyond your own network.

**What protects your data**

- **Your own infrastructure.** The Worker, D1 database and R2 bucket live in *your*
  Cloudflare account. Nothing is sent to the project author or any analytics vendor.
- **No inbound ports.** The phone only makes outbound polls, so there is no open port on
  your home network and nothing to port-forward.
- **Device token.** Every upload from the phone carries a token generated by the API, and
  it is baked into the APK at build time (`-Popx-pop.token`). Rotate it with
  `POST /api/admin/device-token/rotate` and rebuild the APK if it ever leaks.
- **Unpredictable media URLs.** Files are stored under UUID keys; there is no directory
  listing endpoint for R2 content.
- **Retention by default.** Notifications older than 5 days and key-log entries older than
  7 days are pruned; full-size gallery originals are deleted from R2 as soon as the console
  releases them.
- **Least privilege for the token.** The Cloudflare API token only needs Workers, D1 and R2
  edit permission, and it stays on your phone (`~/.config/opx-pop`, mode 600) or in
  repository secrets.

**What it does not do**

- **It is not end-to-end encrypted.** Media and metadata are readable by anyone who has
  access to your Cloudflare account, and the console itself has no login by default
  (`OPEN_ACCESS=1` in `wrangler.toml`).
- **Anyone with the console URL can control the phone** while `OPEN_ACCESS=1`. Keep the URL
  private, or set `OPEN_ACCESS=0` and add a password from the console's settings screen, or
  restrict origins with `ADMIN_ORIGINS`.
- **Android permissions are broad by design** (contacts, SMS, call log, location, all files,
  accessibility). Grant them only on a phone you own and only for your own home.

**Recommended hardening**

1. Set a console password (disable `OPEN_ACCESS`) before using it over the open internet.
2. Restrict `ADMIN_ORIGINS` to your console's exact origin.
3. Rotate the device token if the APK is shared or lost.
4. Keep Cloudflare account access behind 2FA.
5. Prefer the console over HTTPS (Pages/Workers give you that automatically).

**Ethical use.** OPX Pop is for monitoring **your own** home and **your own** devices. Do not
use it on someone else's phone or in a space where people have a reasonable expectation of
privacy. Recording people without consent is illegal in most countries, and the key-log
feature can capture passwords — treat the data it collects as sensitive evidence and delete
it when you no longer need it.

---

## Data model and retention

| Store | Contents | Notes |
|---|---|---|
| **D1 `devices`** | id, label, model info, battery/network, last seen, admin state | One row per installed phone. |
| **D1 `media`** | id, kind, mime, size, duration, camera, source, `thumb_key`, `r2_key`, `file_status` | Metadata only; bytes live in R2. |
| **D1 `commands`** | type, camera, duration, payload, status, timestamps | One row per command; typed queue with priorities. |
| **D1 `notifications`** | app, title, body, posted time | Pruned after 5 days. |
| **D1 `keys`** | app, typed text, `sent` flag, time | Pruned after 7 days. |
| **D1 `settings`** | device token, admin hash, session secret | Key/value. |
| **R2** | `thumbs/…`, `media/…`, `directory/<device>.json`, `files/<device>/listing.json` | Thumbnails stay; originals are fetched on demand and released. |

Command lifecycle: `pending → running → done | failed | cancelled`. The phone poll marks a
command `running`; anything still running after 12 minutes is marked `failed` (timeout).

---

## API reference

All routes are served by the Worker. Admin routes require access per `OPEN_ACCESS` /
`ADMIN_ORIGINS`; device routes authenticate with the device token.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/admin/devices` | Device list with counts (edge-cached for a few seconds). |
| `GET` | `/api/admin/overview` | Storage totals and pending command count. |
| `POST` | `/api/admin/device-token/rotate` | New device token. |
| `GET/POST` | `/api/commands` | List commands / enqueue one. |
| `GET` | `/api/media` | Media list (`kind`, `device`, `before`, `after`, `limit`). |
| `GET` | `/api/media/:id` | Full file (409 until the phone has uploaded it). |
| `GET` | `/api/media/:id/thumb` | Thumbnail (cacheable). |
| `POST` | `/api/media/:id/fetch` | Ask the phone for the original. |
| `POST` | `/api/media/:id/release` | Drop the original from R2 again. |
| `GET` | `/api/directory` | Contacts, calls, SMS, location, apps, clipboard. |
| `GET` | `/api/files` | Stored file listing for a device. |
| `GET` | `/api/notifications`, `/api/keys` | Notification and key-log feeds. |
| `POST` | `/api/wallpaper`, `/api/speak` | Upload an image or audio for the device. |
| `GET` | `/api/device/command` | Phone polls for the next command. |
| `POST` | `/api/device/command/:id/complete` | Phone reports the result. |
| `POST` | `/api/device/media`, `/api/device/media/thumb` | Media and thumbnail uploads. |
| `POST` | `/api/device/directory`, `/api/device/notifications`, `/api/device/keys` | Bulk device data. |
| `POST` | `/api/open/device-token` | Issue/lookup the device token (used at build time). |

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| Console shows no devices | Install the APK, open the app once, and grant permissions; the phone registers on its first poll. |
| Commands stay "waiting" | The phone is offline, or the foreground service was killed. Reopen the app; check battery optimisation is disabled. |
| Photos never arrive | Camera permission denied, or another app is holding the camera. Translating "screen" screenshots still work. |
| Gallery is empty | Tap the sync icon in the Gallery app bar; thumbnails are uploaded in batches. |
| `Unauthorized` from the API | `OPEN_ACCESS` is off and the session expired — sign in again from the console. |
| APK build fails in Termux | Read the first error. Usual causes: a missing JDK (`pkg install openjdk-21`, or `openjdk-17`), missing Termux build tools (`pkg install aapt2 aapt apksigner d8`), not enough free storage (the first build needs ~2 GB), or a token without D1/R2 permission. |
| `pkg install` fails for every package | You are probably root inside Termux — apt is blocked under root. Leave `su` and run as the normal Termux user. |
| *“No Android SDK”* when building | `opx-pop` builds one in `~/android-sdk` by itself. If that step fails, check the two pieces: `pkg install unzip aapt2 aapt apksigner d8` and a working connection for the 61 MB platform download. `ANDROID_HOME` may point elsewhere if you already have an SDK. |
| *Gradle killed / out of memory* | The phone ran out of RAM. `~/.gradle/gradle.properties` already caps the heap at 1536 MB; close other apps and run option 2 again — Gradle resumes where it stopped. |
| *“D1 was not created: …”* | The API answered with the reason. `Authentication error`/`Unauthorized` means the token is missing **D1 Edit**; `Could not route` means a wrong account ID. The phone creates D1 and R2 over the REST API, so no npm install is involved. |
| *“wrangler could not deploy from this phone”* | Publishing the Worker from Termux is optional. Run **Deploy & APK Release** in GitHub Actions once; the phone then uses that Worker and only builds the APK. |
| Worker deploy fails on R2 | Activate R2 once in the Cloudflare dashboard. |
| Panel loads but shows nothing | Wrong Worker URL in `web/config.js`, or the Worker is on a different account. |

---

## Repository layout

| Path | Contents |
|---|---|
| `android/` | Native Android app (Kotlin, CameraX) installed on the monitored phone. |
| `worker/` | Cloudflare Worker API, D1 schema, migrations, tests. |
| `web/` | Admin console — static HTML/CSS/JS, no build step. |
| `cli/opx-pop` | Interactive terminal front-end (server + build). |
| `install.sh` | One-line Termux installer. |
| `tools/` | Launcher icon generator and local mock server. |
| `.github/workflows/release.yml` | Deploy Worker + Pages and publish the APK. |
| `OPXPop-1.0.apk` | A previously built, installable APK. |

---

## Roadmap

- **Linux hosts** — the installer is already split per platform (`termux`, `debian`, `arch`);
  Debian/Ubuntu and Arch packaging is next, reusing the same `opx-pop` command.
- **Full English console** — the app and repository are in English; the console UI is
  currently Bengali for its primary user and can be localised.
- **Per-device console passwords** and signed share links.

---

## Disclaimer

OPX Pop is a monitoring tool for devices you own. You are responsible for how you use it:
follow the laws of your country, respect other people's privacy, and secure your Cloudflare
account and console URL. The authors take no responsibility for misuse.
