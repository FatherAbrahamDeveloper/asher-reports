"""
Turns the old Excel records into one clean file (history.json) for the import.

Usage (from the asher-reports folder):
    pip install openpyxl
    python tools/convert_history.py <folder with the .xlsx files> server/data/history.json [additions.json]

additions.json (optional) holds days that were sent on WhatsApp but never typed into the sheets, e.g.
    {"store": [{"date": "2026-06-29", "pos": 79150, "cash": 2950, "system": 82100, "margin": 17125, "transactions": 19, "snooker": null}]}

It reads:
  ASHER_Superstores_2024/2025/2026_Reports.xlsx  -> store daily reports (from 13 Sep 2023)
  Asher_Suites_2024/2025/2026_Reports.xlsx       -> hotel bookings, nil days, hotel expenses (Jan-Sep 2026)
  Renamy_Imprest_Account.xlsx                    -> imprest book (from 1 Oct 2026)
Nothing is guessed silently: anything odd is listed under "issues" in the output and printed at the end.
"""
import datetime, json, re, sys
from collections import defaultdict
from pathlib import Path
import openpyxl

src_dir = Path(sys.argv[1] if len(sys.argv) > 1 else '.')
out_path = Path(sys.argv[2] if len(sys.argv) > 2 else 'history.json')
additions_path = Path(sys.argv[3]) if len(sys.argv) > 3 else None
issues = []
MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

def iso(v):
    return v.strftime('%Y-%m-%d') if isinstance(v, (datetime.datetime, datetime.date)) else None

def num(v, where, field):
    """Whole naira, or None. Text, blanks and mis-typed cells are reported, not guessed."""
    if v is None or (isinstance(v, str) and v.strip() == ''):
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return int(round(v))
    if isinstance(v, datetime.datetime):  # a number Excel shows as a date: the real figure is unclear
        issues.append(f'{where}: {field} shows as a date ({v:%d %b %Y}); left empty. Please check this figure.')
        return None
    issues.append(f'{where}: {field} = {v!r} is not a number; left empty')
    return None

def find(name):
    hits = [p for p in src_dir.glob('*.xlsx') if p.name.lower().endswith(name.lower())]
    return hits[0] if hits else None

# ---------------- Store ----------------
def store_sheet(ws, label, sn_column=False):
    rows, hdr = [], None
    for i, row in enumerate(ws.iter_rows(values_only=True), 1):
        cells = list(row)
        if hdr is None:
            labels = [str(c).strip().upper() if c is not None else '' for c in cells]
            if 'POS' in labels:
                hdr = {k: labels.index(k) for k in labels if k}
            continue
        date = iso(cells[1 if sn_column else 0]) if cells else None
        if not date:
            continue  # totals rows and blank lines
        where = f'{label} row {i}'
        g = lambda k: cells[hdr[k]] if k in hdr and hdr[k] < len(cells) else None
        notes = g('NOTES')
        rows.append(dict(
            date=date, pos=num(g('POS'), where, 'POS'), system=num(g('SYSTEM'), where, 'SYSTEM'), cash=num(g('CASH'), where, 'CASH'),
            margin=num(g('MARGIN'), where, 'MARGIN'), expenses=num(g('EXPENSES'), where, 'EXPENSES'),
            shortage=num(g('SHORTAGE'), where, 'SHORTAGE'), excess=num(g('EXCESS'), where, 'EXCESS'),
            transactions=num(g('TRANSACTIONS'), where, 'TRANSACTIONS'), snooker=num(g('SNOOKER'), where, 'SNOOKER'),
            notes=str(notes).strip() if notes not in (None, '') else None, ref=where,
        ))
    return rows

store = {}
f24, f25, f26 = find('Superstores_2024_Reports.xlsx'), find('Superstores_2025_Reports.xlsx'), find('Superstores_2026_Reports.xlsx')
if f24:
    wb = openpyxl.load_workbook(f24, data_only=True)
    if 'Complete Data' in wb.sheetnames:  # only source for Sep-Dec 2023; 2024 comes from the monthly sheets
        before = len(issues)
        kept = [r for r in store_sheet(wb['Complete Data'], f'{f24.name} / Complete Data', sn_column=True) if r['date'] < '2024-01-01']
        refs = {r['ref'] for r in kept}
        issues[before:] = [x for x in issues[before:] if x.split(':')[0] in refs]
        for r in kept:
            store[r['date']] = r
    for m in MONTHS:
        if f'{m} 2024' in wb.sheetnames:
            for r in store_sheet(wb[f'{m} 2024'], f'{f24.name} / {m} 2024'):
                store[r['date']] = r
if f25:
    wb = openpyxl.load_workbook(f25, data_only=True)
    for m in MONTHS:
        if f'{m} 2025' in wb.sheetnames:
            for r in store_sheet(wb[f'{m} 2025'], f'{f25.name} / {m} 2025'):
                store[r['date']] = r
if f26:
    wb = openpyxl.load_workbook(f26, data_only=True)
    for m in MONTHS:  # the 2026 file also holds copies of 2025 sheets; the 2025 file is used for those
        if f'{m}26' in wb.sheetnames:
            for r in store_sheet(wb[f'{m}26'], f'{f26.name} / {m}26'):
                store[r['date']] = r

if additions_path and additions_path.exists():
    for a in json.load(open(additions_path)).get('store', []):
        old = store.get(a['date'])
        if old and old['pos'] is not None:
            issues.append(f"Addition for {a['date']} ignored: the sheet already has that day")
            continue
        store[a['date']] = dict(date=a['date'], pos=a['pos'], system=a['system'], cash=a.get('cash') or 0, margin=a.get('margin'),
                                expenses=a.get('expenses'), shortage=a.get('shortage'), excess=a.get('excess'), transactions=a.get('transactions'),
                                snooker=a.get('snooker'), notes=a.get('note'), ref=f'{additions_path.name} ({a["date"]})')

store_rows = []
for date in sorted(store):
    r = store[date]
    if r['pos'] is None or r['system'] is None:
        issues.append(f"{r['ref']}: store day {date} has no POS or System figure; not imported")
        continue
    if r['snooker'] == 0:
        r['snooker'] = None  # 0 on the sheet means no snooker ("--")
    r['cash'] = r['cash'] or 0
    store_rows.append(r)

# ---------------- Hotel ----------------
bookings, hotel_days, hotel_expenses = [], set(), []
# Column names on the hotel expense sheets, matched to the app's category names
SHEET_CATEGORY = {'ELECTRICITY': 'Electricity', 'FUEL': 'Fuel', 'DSTV': 'DSTV', 'LAWMA': 'LAWMA', 'INTERNET': 'Internet Subscription', 'OTHERS': 'Others'}
def hotel_sheet(ws, label):
    for i, row in enumerate(ws.iter_rows(values_only=True), 1):
        if i == 1:
            continue
        cells = list(row) + [None] * 3
        date = iso(cells[0])
        if not date:
            continue
        hotel_days.add(date)
        where = f'{label} row {i}'
        room, amount = cells[1], num(cells[2], where, 'TOTAL AMOUNT')
        if not amount:
            continue  # nil day (blank, 0, or room 0)
        if isinstance(room, (int, float)) and int(room) > 0:
            room = str(int(room))
        else:
            issues.append(f'{where}: booking of {amount} has no room number; imported under "Not recorded"')
            room = None
        bookings.append(dict(date=date, room=room, amount=amount, ref=where))

for year in ('2024', '2025', '2026'):
    f = find(f'Suites_{year}_Reports.xlsx')
    if not f:
        continue
    wb = openpyxl.load_workbook(f, data_only=True)
    for sn in wb.sheetnames:
        if re.search(r'Daily ?Reports', sn):
            hotel_sheet(wb[sn], f'{f.name} / {sn}')
        # Hotel expense sheets (2026). From October 2026 the same spending is in the imprest book, so only Jan-Sep is kept.
        m = re.match(r'^([A-Z][a-z]{2})26Expenses$', sn)
        if m and MONTHS.index(m.group(1)) < 9:
            ws = wb[sn]
            head = [str(c.value).strip().upper() if c.value else '' for c in ws[1]]
            for i, row in enumerate(ws.iter_rows(min_row=2, values_only=True), 2):
                date = iso(row[0])
                if not date:
                    continue
                for col, name in enumerate(head):
                    if col == 0 or name in ('', 'TOTAL'):
                        continue
                    amount = num(row[col] if col < len(row) else None, f'{f.name} / {sn} row {i}', name)
                    if amount:
                        hotel_expenses.append(dict(date=date, category=SHEET_CATEGORY.get(name, name.title()), amount=amount, ref=f'{f.name} / {sn} row {i}'))

# ---------------- Imprest ----------------
CATEGORY_RULES = [
    (r'electric(ity)?$', 'Electricity'), (r'\bfuel\b', 'Fuel'), (r'\bdstv\b', 'DSTV'), (r'internet', 'Internet Subscription'),
    (r'lawma', 'LAWMA'), (r'refreshment|water for', 'Refreshments'), (r'appreciation', 'Staff Welfare'), (r'refund', 'Refunds'),
    (r'door|electrical|cctv|plumber', 'Repairs and Maintenance'), (r'clean|toothpaste|carbide', 'Cleaning Supplies'),
    (r'transport', 'Transportation'),
]
# Who an expense was for, only where the words say so, or where the hotel's own expense sheets list the same item.
FOR_RULES = [(r'renamy', 'GENERAL'), (r'asher store', 'STORE'), (r'hotel|booking', 'HOTEL'),
             (r'^(electricity|fuel|dstv|internet subscription|lawma)$', 'HOTEL')]
imprest = []
fi = find('Imprest_Account.xlsx')
if fi:
    wb = openpyxl.load_workbook(fi, data_only=True)
    ws = wb[wb.sheetnames[0]]
    head = [str(c.value).strip().lower() if c.value else '' for c in ws[1]]
    col = lambda name: next(i for i, h in enumerate(head) if name in h)
    cd, cdesc, cin, cout, crec = col('date'), col('description'), col('received'), col('expenditure'), col('receipt')
    for i, row in enumerate(ws.iter_rows(min_row=2, values_only=True), 2):
        date = iso(row[cd])
        if not date:
            continue
        where = f'{fi.name} row {i}'
        desc = str(row[cdesc] or '').strip()
        inn, out = num(row[cin], where, 'Imprest Received'), num(row[cout], where, 'Expenditure')
        kind = 'OPENING' if 'opening' in desc.lower() else 'RECEIVED' if inn else 'EXPENSE'
        amount = inn if kind != 'EXPENSE' else out
        if not amount:
            issues.append(f'{where}: no amount; not imported')
            continue
        category = expense_for = None
        if kind == 'EXPENSE':
            low = desc.lower()
            category = next((c for p, c in CATEGORY_RULES if re.search(p, low)), 'Others')
            expense_for = next((b for p, b in FOR_RULES if re.search(p, low)), None)
        imprest.append(dict(date=date, type=kind, description=desc, amount=amount, receiptNo=str(row[crec]).strip(),
                            category=category, expenseFor=expense_for, ref=where))

# ---------------- Summary ----------------
summary = {
    'store': {'days': len(store_rows), 'from': store_rows[0]['date'] if store_rows else None, 'to': store_rows[-1]['date'] if store_rows else None,
              'systemTotal': sum(r['system'] for r in store_rows)},
    'hotel': {'bookings': len(bookings), 'days': len(hotel_days), 'from': min(hotel_days) if hotel_days else None, 'to': max(hotel_days) if hotel_days else None,
              'total': sum(b['amount'] for b in bookings), 'rooms': sorted({b['room'] or 'Not recorded' for b in bookings})},
    'hotelExpenses': {'lines': len(hotel_expenses), 'total': sum(e['amount'] for e in hotel_expenses)},
    'imprest': {'entries': len(imprest), 'balance': sum(e['amount'] if e['type'] != 'EXPENSE' else -e['amount'] for e in imprest),
                'lastReceipt': imprest[-1]['receiptNo'] if imprest else None},
}
monthly = defaultdict(lambda: {'store': 0, 'hotel': 0})
for r in store_rows: monthly[r['date'][:7]]['store'] += r['system']
for b in bookings: monthly[b['date'][:7]]['hotel'] += b['amount']

out_path.parent.mkdir(parents=True, exist_ok=True)
json.dump({'generatedAt': datetime.datetime.now().isoformat(timespec='seconds'), 'summary': summary, 'monthly': dict(sorted(monthly.items())),
           'store': store_rows, 'hotel': {'bookings': bookings, 'days': sorted(hotel_days), 'expenses': hotel_expenses},
           'imprest': imprest, 'issues': issues}, open(out_path, 'w'), indent=1)
print(json.dumps(summary, indent=2))
print(f'\n{len(issues)} item(s) to look at:')
for x in issues:
    print(' -', x)
print(f'\nWrote {out_path}')
