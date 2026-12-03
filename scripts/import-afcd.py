"""Rebuild the small, attributed AFCD extract from the official Release 3 XLSX.

Usage: python scripts/import-afcd.py /path/to/AFCD-Release-3-Nutrient-profiles.xlsx
Requires openpyxl. Only the data module is regenerated, never application code.
"""
import hashlib
import json
from pathlib import Path
import sys

import openpyxl

target = Path(__file__).resolve().parents[1] / 'netlify/edge-functions/lib/afcd-release3.mjs'
source = Path(sys.argv[1])
lines = target.read_text().splitlines()
metadata = json.loads(lines[1].removeprefix('export const metadata = ').removesuffix(';'))
metadata['sha256'] = hashlib.sha256(source.read_bytes()).hexdigest()
rows = list(openpyxl.load_workbook(source, read_only=True, data_only=True)['All solids & liquids per 100 g'].values)
assert rows[2][4].startswith('Energy with dietary fibre')
assert rows[2][38].startswith('Available carbohydrate, without')
assert rows[2][7].startswith('Protein') and rows[2][9].startswith('Fat, total') and rows[2][11].startswith('Total dietary fibre')
foods = []
for row in rows[3:]:
    if not isinstance(row[0], str) or not row[0].startswith('F'):
        continue
    values = [row[i] for i in [4, 7, 38, 9, 11]]
    assert all(isinstance(n, (int, float)) and n >= 0 for n in values), row[0]
    foods.append(dict(id=row[0], name=row[3].strip(), derivation=row[2], per100g=dict(zip(
        ['energy_kj', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g'], map(float, values)))))
assert len(foods) == 1588 and len({f['id'] for f in foods}) == 1588
target.write_text(lines[0] + '\nexport const metadata = ' + json.dumps(metadata, ensure_ascii=False)
                  + ';\nexport const foods = ' + json.dumps(foods, separators=(',', ':'), ensure_ascii=False) + ';\n')
print(f'Imported {len(foods)} foods from {source.name}')
