# Deploying Asher Reports

One Render web service runs both the app and the API at the same address (for example `https://asher-reports.onrender.com`). The database is on Neon. Both are on free plans.

Allow about an hour the first time. Do the steps in order.

## 1. GitHub

1. Create a **private** repository on GitHub, e.g. `asher-reports`.
2. On your laptop, in the `asher-reports` folder:

   ```powershell
   git init
   git add .
   git commit -m "Asher Reports"
   git branch -M main
   git remote add origin https://github.com/<your-username>/asher-reports.git
   git push -u origin main
   ```

3. Check on GitHub that there is **no** `.env` file and **no** `server/data` folder. Both are kept out on purpose: they hold passwords and business figures.

## 2. Neon (database)

1. Sign in at neon.com and create a project: name `asher-reports`, Postgres 16, region **AWS Europe Central (Frankfurt)**.
2. Open **Connect**. Copy two connection strings and keep them somewhere safe (not in chat or email):
   - **Pooled** (the host contains `-pooler`): the app uses this.
   - **Direct** (turn "Connection pooling" off): you use this from your laptop for the import and for backups.

   Both should end with `?sslmode=require`.

## 3. Render (app + API)

1. Sign in at render.com with your GitHub account.
2. **New → Blueprint**, choose the `asher-reports` repository. Render reads `render.yaml` and proposes one web service, `asher-reports`, in Frankfurt on the free plan.
3. Fill in the values it asks for:

   | Setting | Value |
   |---|---|
   | `DATABASE_URL` | Neon **pooled** string |
   | `CORS_ORIGINS` | `https://asher-reports.onrender.com` (your service's address; fill in after the first deploy if the name differs) |
   | `SUPER_ADMIN_NAME` | your full name |
   | `SUPER_ADMIN_USERNAME` | e.g. `superadmin` |
   | `SUPER_ADMIN_PASSWORD` | a temporary password, 8+ characters with letters and numbers |

   `JWT_ACCESS_SECRET` is created by Render automatically. Don't change it later: that would sign everyone out.
4. Click **Apply**. The first build takes 5–10 minutes. Each start creates or updates the tables, adds the businesses, rooms, prices and categories, and creates your Super Admin.
5. When it shows **Live**, open `https://<your-service>.onrender.com/api/health/ready`. It should say `"ready"`.
6. Open `https://<your-service>.onrender.com`, sign in with the Super Admin details and choose your real password.
7. In Render → your service → **Environment**, delete `SUPER_ADMIN_PASSWORD`. It isn't needed any more.

## 4. Keep it awake (free)

Render's free service sleeps after 15 minutes with no visits, and the next visit then takes about a minute. To avoid that:

1. Create a free account at cron-job.org.
2. New cron job: URL `https://<your-service>.onrender.com/api/health`, every **10 minutes**, all day.

This check doesn't touch the database, so Neon still sleeps when nobody is using the app and stays well inside its free hours. One service pinged all month uses about 744 of Render's 750 free hours, so don't run a second free service in the same Render account.

If you later want no sleeping and no pinging, switch the service to Render's **Starter** plan in its settings. Nothing else changes.

## 5. Load the history

From your laptop, with `history.json` in `server\data\`:

```powershell
cd server
$env:DATABASE_URL="<Neon DIRECT connection string>"
npm run import:history
npm run import:history:apply
Remove-Item Env:DATABASE_URL
```

The first command is a trial run. The second imports. See `IMPORT.md` for what to expect.

Then, as Super Admin in the live app:

- **Imprest → Next receipt number** should already say `ASH26-0096`.
- **Renamy → Office QR code → Print**, and put it on the wall at Renamy House.
- **Hotel → Standard prices**: check the prices.
- Each business's **Duty calendar**: set up January's rota once staff have joined.

## 6. Backups (free)

In GitHub → your repository → **Settings → Secrets and variables → Actions → New repository secret**:

- Name `NEON_DIRECT_URL`, value: the Neon **direct** string.

The workflow in `.github/workflows/backup.yml` runs every night at 00:30 Lagos time and keeps 30 days of backups (GitHub → Actions → the run → Artifacts). Run it once by hand (Actions → Nightly database backup → Run workflow) to check it works.

To restore into an empty database:

```powershell
pg_restore --no-owner --clean --if-exists -d "<connection string>" asher-reports-YYYY-MM-DD.dump
```

## 7. Updates later

Push to GitHub (`git add .`, `git commit -m "…"`, `git push`). Render rebuilds and redeploys by itself in a few minutes, applying any new database changes on start. Installed phone apps pick up the new version the next time they're opened.

## 8. Installing on phones

Send staff the address, e.g. `https://asher-reports.onrender.com`.

**Android (Chrome)**
1. Open the address in **Chrome**.
2. Tap **Install app** when it appears, or the **⋮** menu → **Install app** / **Add to Home screen**.
3. Open **Asher Reports** from the home screen. It opens full-screen like any app.

**iPhone (Safari only)**
1. Open the address in **Safari** (not Chrome or WhatsApp's browser).
2. Tap the **Share** button (square with an arrow) → **Add to Home Screen** → **Add**.
3. Open **Asher Reports** from the home screen.

Then, in the installed app:

1. **Create an account**, choose where they work, agree to the photo consent, and take their photo.
2. You approve them under **Accounts** and choose their role.
3. They sign in with phone number, username or email.

**Renamy staff:** allow camera access the first time they tap "Scan office QR". If they turned it off by mistake:
- **Android:** Settings → Apps → Asher Reports (or Chrome) → Permissions → Camera.
- **iPhone:** Settings → Safari → Camera → Ask or Allow.

## If something goes wrong

- **Build fails on Render:** open the service → **Events** → the failed deploy → logs. Send the last 30 lines to whoever is supporting you.
- **"Invalid environment variables" in the logs:** a required setting is missing; check step 3.
- **The app opens but sign-in fails on every account:** check `DATABASE_URL`, then `/api/health/ready`.
- **Staff see an old version:** close the app completely and open it again.

## Phone notifications

Notifications inside the app (the bell) work with no setup. Lock-screen alerts need two keys, created once:

1. On your laptop, in the `server` folder: `npx web-push generate-vapid-keys`
2. In Render, open the service, go to **Environment**, and add:
   - `VAPID_PUBLIC_KEY`: the public key
   - `VAPID_PRIVATE_KEY`: the private key (keep it secret; never put it in GitHub)
   - `VAPID_SUBJECT`: `mailto:` followed by an email address you check, e.g. `mailto:admin@renamygroup.com`
3. Save. Render restarts the app.
4. On each phone, open the app, tap the bell, then **Turn on alerts**. A test alert arrives straight away.

Don't change the keys later: every phone that turned alerts on would have to turn them on again.
iPhones need iOS 16.4 or later and the app opened from the Home Screen icon.

Reminders (missing store report at 9:30 pm, hotel day not closed by 10:00 am, Renamy staff not clocked in
by 9:30 am, still clocked in at 5:30 pm) run inside the app every 5 minutes. They rely on the keep-awake
ping; if the server was asleep, a reminder goes out when it wakes.
