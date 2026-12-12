"""Checks that every prior-workbook feature (F01..F84) maps to existing register IDs."""
import csv, sys
from pathlib import Path
root = Path(__file__).resolve().parent.parent / 'docs' / 'requirements'
ids = {r['id'] for r in csv.DictReader(open(root / 'REQUIREMENTS.csv'))}
rows = list(csv.DictReader(open(root / 'WORKBOOK_MAPPING.csv')))
bad = [(r['workbook_id'], i) for r in rows for i in r['register_ids'].split() if i not in ids]
missing = [f'F{n:02d}' for n in range(1, 85) if f'F{n:02d}' not in {r['workbook_id'] for r in rows}]
if bad or missing or any(not r['register_ids'] for r in rows):
    print('FAIL', bad, missing); sys.exit(1)
print(f'OK: {len(rows)} workbook features mapped to {len({i for r in rows for i in r["register_ids"].split()})} register requirements')
