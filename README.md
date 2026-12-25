# Dr Solar – solar cleaning, maintenance & AMC ecosystem (client demo)

| Part | Folder | Tech | Runs on |
|---|---|---|---|
| Customer app (iOS + Android) | `apps/customer` | React Native + Expo SDK 58 | Expo Go, port 8081 |
| Technician app | `apps/worker` | React Native + Expo SDK 58 | Expo Go, port 8082 |
| Admin dashboard | `apps/dashboard` | React + Vite | http://localhost:5173 |
| API server | `server` | Node.js + Express + PostgreSQL (embedded PGlite) | port 4000 |
| Shared types/helpers | `packages/shared` | TypeScript | – |
| Database + photos | `storage/` | `storage/db` (Postgres data), `storage/uploads` (photos) | – |

## Run the demo

1. Install **Expo Go** on the phones (App Store / Play Store).
2. Put the PC and the phones on the **same Wi‑Fi** (office/guest Wi‑Fi sometimes blocks this – a phone hotspot works).
3. Double‑click **`start-demo.cmd`** (first run installs packages). Allow the Windows Firewall prompt for Node.js (Private networks).
4. Four windows open: API, Dashboard, CUSTOMER app, WORKER app. Scan each QR code with Expo Go (iPhone: scan with the Camera app).
5. Dashboard opens at http://localhost:5173 – password **admin123**.

Fresh demo data any time: `start-demo.cmd -Reset` (or `cd server; npm run reset` with the API stopped).

**Stopping safely:** press **Ctrl+C** in the API window (it closes the database cleanly). Avoid closing that window with ✕ or shutting the PC down while the API runs – the embedded database can be damaged if it's cut off mid‑write. As a safety net the API saves a snapshot to `storage/backups` at startup and every 10 minutes when data changed (newest 12 kept), and if the database is ever damaged it moves the broken copy to `storage/db-damaged-*` and **restores the newest snapshot automatically** on the next start. Only one API can run at a time; a second one refuses to start.

**Test the phone ↔ PC connection:** open `http://<PC-IP>:4000/api/health` in the phone's browser. If it doesn't load, it's the Wi‑Fi or firewall.

## Demo logins (OTP is shown on screen in demo mode, and in the dashboard's *Message outbox*)

| Who | Mobile |
|---|---|
| Customer – Priya (has an AMC plan) | 9829000001 |
| Customer – Anil (job waiting for review) | 9829000002 |
| Customer – Kavita / Deepak | 9829000003 / 9829000004 |
| Any new number | creates a new customer |
| Technician – Ramesh (has a job today) | 9876500001 |
| Technician – Suresh / Mahesh | 9876500002 / 9876500003 |

## Suggested 10‑minute client walkthrough

1. **Customer app** – log in with a new number → enter name → add solar system (pincode 313001, 12 panels) → *Book a service* → Panel Cleaning (see the estimate range) → pick a date/slot → Pay after service → confirmed.
2. **Dashboard** – Overview shows it under *Waiting for a technician* → open it → **Assign** Ramesh (only free technicians in that zone/slot are offered).
3. **Customer app** – status becomes *Technician assigned*, the 4‑digit **start OTP** appears.
4. **Worker app** (Ramesh 9876500001) – Upcoming → open the job → *I'm on my way* → enter the customer's OTP → take **before** photos → set the final price → *Send for approval*.
5. **Customer app** – *Approve the final price* card → Approve.
6. **Worker app** – tick the checklist → **after** photos → *Submit work* → *UPI received*.
7. **Customer app** – sees before/after photos + checklist → rate ★★★★★ → *Mark as complete* (or *Something's not right* → issue + free redo request).
8. **Dashboard** – booking timeline, photos, payment, rating; *Issues* → book a free redo; *Technicians* → cash to settle → *Mark received*.
9. **AMC** – customer: Book → *Periodic (AMC)* → choose a plan → visits for the whole year are created; schedule each from *My AMC*. Admin: *AMC plans* to create custom plans; *Services & stages* to rename the stages customers see and edit checklists.

Jobs left in *Work done – please review* auto‑complete after 48 h (Settings).

## What is simulated in the demo (Phase 2 = plug in real providers)

| Feature | Demo | Production |
|---|---|---|
| OTP SMS | shown on screen + Message outbox | MSG91 (DLT templates) – `server/src/routes/auth.ts` |
| Google sign‑in | account picker form | Google Sign‑In (verify ID token) – `/api/auth/google` |
| Online payment | simulated Razorpay sheet | Razorpay orders + signature verify – `/bookings/:id/pay` |
| WhatsApp / SMS / email / push | Message outbox + in‑app notifications | Interakt/Gupshup, MSG91, SMTP, Expo push (needs dev build) – `notify()` in `server/src/lib.ts` |
| Database | embedded Postgres (PGlite) in `storage/db` | managed / VPS PostgreSQL (same SQL) |
| Photos | `storage/uploads` | S3‑compatible bucket |

Env vars (server): `PORT` (4000), `ADMIN_PASSWORD` (admin123), `JWT_SECRET`, `DEMO_MODE` (true – returns OTP to the app).

## Phone notifications (Firebase, free)

Android only wakes a closed app through Google's Firebase, so both apps need it. The dashboard's alerts do not.

1. On https://console.firebase.google.com create one project (no billing needed) and add two Android apps:
   `com.drsolar.customer` and `com.drsolar.partner`.
2. Download `google-services.json` and put a copy in `apps/customer/` and in `apps/worker/` (git ignores it).
3. Firebase > Project settings > Service accounts > Generate new private key. This file is secret: never commit or share it.
4. On https://expo.dev open each project > Credentials > Android > the package name > FCM V1 service account key > upload that file.
5. Build both apps again. A build made without `google-services.json` works but gets no notifications.

## Working while the server sleeps or without signal

The apps keep everything they load on the phone, and save each action there before sending it (`src/offline.ts`, identical in
both apps). Actions go out in order while the app is open. The server runs each action once, using its `Idempotency-Key`.

## Invoices and policies

Business name, address, GST number and rate, SAC, support email and the terms and cancellation texts are edited in the
dashboard under Settings. Set them before the first payment: an issued invoice keeps the details it was issued with.
