# Importing the old spreadsheet records

The history (store reports from 13 Sep 2023, hotel bookings from 1 Sep 2024, hotel expenses Jan–Sep 2026, and the imprest book from 1 Oct 2026) goes in with one command. It's safe to run more than once: each run removes what the previous import added and adds it again. Anything entered in the app is never touched.

## 1. Put the data file in place

Copy `history.json` into `server\data\`. Create the `data` folder if it doesn't exist. This file holds business figures, so it's kept out of GitHub (`.gitignore` excludes it).

## 2. Try it first (changes nothing)

```powershell
cd server
npm run import:history
```

You'll see the totals, any rows flagged in the spreadsheets, and what would be imported.

## 3. Import

```powershell
npm run import:history:apply
```

Expected on a fresh database:

- Store: 1,173 days (13 Sep 2023 to 30 Nov 2026)
- Hotel: 1,328 bookings over 819 days, ₦19,929,000 (nil days included)
- Hotel expenses (Jan–Sep 2026): 195 lines, ₦2,257,850
- Imprest: 95 entries, balance ₦126,740, next receipt ASH26-0096

## Rules the import follows

- **Store:** a day that already has a report entered in the app is skipped. Shortage, Excess, Expenses and Notes are kept as written on the sheet. A 0 under Snooker means no snooker ("--").
- **Hotel:** room 305 (used until May 2026) and "Not recorded" (2 bookings with no room written) are added as rooms that are switched off, so totals stay right but staff can't pick them. Days with no bookings become nil-day reports. A day already entered in the app is skipped.
- **Hotel expenses:** only January to September 2026. From October the same spending is in the imprest book, so it isn't counted twice.
- **Imprest:** imported only while no imprest entries have been made in the app, so balances never get mixed. Categories come from the descriptions. The business (Store, Hotel, Renamy/General) is set only where the description says so, or for electricity, fuel, DSTV, internet and LAWMA, which the hotel's own expense sheets list. Any other line shows "Business not tagged" in the app, and management can tag it with one tap.

## Making history.json again (only if the spreadsheets change)

Needs Python 3:

```powershell
pip install openpyxl
python tools\convert_history.py "C:\path\to\the\xlsx\folder" server\data\history.json
```

## On the live system

After deploying (see DEPLOYMENT.md), run the same import from your laptop against the Neon database:

```powershell
cd server
$env:DATABASE_URL="<Neon direct connection string>"
npm run db:migrate
npm run db:seed
npm run import:history:apply
Remove-Item Env:DATABASE_URL
```
