# Asher Reports

Daily reporting for Asher Superstores and Asher Hotel and Suites, plus the imprest (expenditure) book. Staff use it as an installable app (PWA) on their phones.

Design and business rules: see `asher-reports/architecture-review.md` in the project.

## What's in Phase 1

- Staff sign-up from the phone: name, phone/username/email, password, business, consent, profile photo.
- Photo check: an optional on-phone check (MediaPipe) that the photo shows one face. Nothing is sent to an outside service. If the check can't load, the photo is still accepted and marked "not auto-checked".
- New accounts wait for Super Admin approval. The Super Admin picks the role: Store staff, Hotel staff, Management or Super Admin.
- Sign-in with phone number (any format: 0803…, +234 803…), username or email.
- Super Admin can change roles, deactivate/reactivate, reject requests (photo deleted), and reset passwords. A reset gives a temporary password that must be changed at next sign-in, with no SMS or email needed.
- Business separation enforced on the server. Staff only receive their own business; Hotel pages and APIs return "not found" for store staff, and the other way round.
- Sessions: 15-minute access token in memory, 30-day refresh cookie (httpOnly), rotated on use. Reusing an old refresh token ends all sessions in that chain. Lockout after 5 wrong passwords (15 minutes).
- Audit log of sign-ups, logins, failed logins, approvals, role changes, deactivations and password resets.
- Full database schema for later phases (store reports, hotel rooms/rates/bookings, corrections, imprest book, receipt numbers), with rooms, rates and expense categories seeded.

## What's in Phase 2

- Renamy branding as the base, with each business in its own colours and logo: Store red, Hotel gold, Renamy green.
- Renamy core staff as a third business (sign-up option, "Renamy staff" role, kept separate like the others).
- Store daily report: POS, Cash, System, Margin, Transactions, Snooker (or "--"), optional till expenses and a note.
  POS + Cash is checked against System; any difference shows as Excess or Shortage and needs a reason.
  One report per day; staff can submit today's or yesterday's; management can enter any past date.
  Report text matches the WhatsApp format, with Copy and Share buttons.
  Reports lock once sent. Staff request a correction, a manager allows it, and the old version is kept in the change history.
  If the phone has no internet, the report is saved on the phone and sent automatically when the connection returns, without creating duplicates.
- Private notes for Management and Super Admin (each person sees only their own).
- On phones, extra menu items sit under "More".

## What's in Phase 3 (hotel, duty calendar, Renamy, imprest)

- Store: the person who submitted can fix their own report until midnight; Super Admin can delete a report (copy kept in the audit log).
- Hotel: tap a room and a stay; the standard price fills in and can be changed if negotiated (reason asked for). Several bookings per room per day. Today/Yesterday switch for after-midnight guests. Staff fix or cancel their own bookings until midnight. Submit the day's report (nil days allowed); late bookings still count and are marked. WhatsApp-format text. Management edits standard prices (old bookings keep the old price) and sees negotiated prices.
- Duty calendar for all three businesses: management taps days on or off, or applies a weekly pattern to a month; store Sundays have AM/PM shifts. Store and hotel staff see who is on duty; Renamy staff see only their own days.
- Renamy: private daily work report (summary plus tasks with progress notes), editable until midnight. Clock in and out by scanning the printed office QR code in the app; 9:01am is late, before 5:00pm is early; clock-out needs that day's report. Missed clock-outs show a notice to the staff member and are flagged for management, who can fill in the time with a note. Super Admin prints or replaces the QR code.
- Imprest book: starting balance (once), imprest received, expenditure with category and business; balance worked out automatically; receipt numbers continue from the paper book (ASH26-0094…); cancel with reason; printable receipts; "EXPENDITURE FOR … / CURRENT BALANCE" message for WhatsApp.

## What's in Phase 4 (analytics, exports, history)

- Analytics page for Management and Super Admin: a "today" panel (store and hotel reports missing in the last 7 days, Renamy clock-ins, imprest balance, waiting corrections), quick ranges (last 30 days to all time) or any dates, and for each business separately: totals, averages, change against the previous period of the same length, best and lowest day, charts by day/week/month (each with a table view), hotel revenue by room, hotel revenue less hotel expenses, expenses by category and business, and Renamy attendance.
- Excel downloads for any date range: monthly summary, store daily reports, hotel bookings and daily totals, imprest book, Renamy attendance.
- Print / save as PDF of the analytics page.
- Import of the old spreadsheets (see docs/IMPORT.md).

## Stack

- `client/`: React 19, TypeScript, Vite, Tailwind CSS 4, TanStack Query, vite-plugin-pwa.
- `server/`: Node 20+, Express 5, TypeScript, Drizzle ORM, PostgreSQL. In production it also serves the built app, so one Render service hosts everything.
- Database: PostgreSQL 16 on Neon.

Drizzle is used instead of Prisma: it's plain TypeScript with no engine binaries to download, which keeps builds on Render's free tier simple.

## Run locally (Windows, macOS or Linux)

You need Node.js 20+ and PostgreSQL (local, or a free Neon database).

```bash
# 1. API
cd server
copy .env.example .env        # Windows (cp on Mac/Linux); then fill in DATABASE_URL, JWT_ACCESS_SECRET, SUPER_ADMIN_*
npm install
npm run db:migrate            # creates the tables
npm run db:seed               # businesses, rooms, rates, categories, first Super Admin
npm run dev                   # http://localhost:4000

# 2. App (new terminal)
cd client
npm install                   # also copies the face-check runtime into public/mediapipe
npm run dev                   # http://localhost:5173  (calls to /api go to port 4000)
```

Sign in with the Super Admin username and password from `.env`; you'll be asked to choose a new password.

To test on your phone on the same Wi-Fi: `npm run dev -- --host` in `client`, then open the address it prints. The camera needs HTTPS on phones, except on `localhost`, so test the camera on the deployed site.

## Tests

```bash
cd server
# needs an empty test database; default: postgresql://postgres@localhost:5433/asher_reports_test
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/asher_reports_test npm test
```

33 API tests cover analytics and exports, store, hotel, duty calendar, Renamy work reports and clock-in, imprest, notes, sign-up, pending/rejected/deactivated logins, business separation, role checks, the last-Super-Admin guard, password reset, lockout and refresh-token reuse.

## Changing the database

Edit `server/src/db/schema.ts`, then `npm run db:generate` to create a migration in `server/drizzle/`, and `npm run db:migrate` to apply it. Commit the migration files.

Deployment: see `docs/DEPLOYMENT.md`.
