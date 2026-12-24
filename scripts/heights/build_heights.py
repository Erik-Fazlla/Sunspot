"""Build the compact building-height files in public/heights/v1.

Input: EUBUCCO v0.2 region files (parquet, ODbL) for Greece, one per region:
  https://s3.eubucco.com/eubucco/v0.2/buildings/parquet/nuts_id=EL30/EL30.parquet
  (regions EL30, EL41-43, EL51-54, EL61-65; about 790 MB in all)

Usage (needs `pip install duckdb`), from the repository root:
  python scripts/heights/build_heights.py <folder with the parquet files>

Output: one file per zoom-13 map tile, <x>/<y>.bin, holding 4 bytes per
building: 12 bits x, 12 bits y (position inside the tile, 0-4095, x from the
west, y from the north) and 8 bits height in half metres. Big-endian, largest
building first. Tiles with hardly any building of 8 m or more are left out:
there the map's own default of 5 m is close enough. src/data/heightTiles.json
lists the tiles that exist, as {x: [y, ...]}.
"""

import json
import shutil
import struct
import sys
from itertools import groupby
from pathlib import Path

import duckdb

ZOOM = 13
MIN_TALL = 10
TALL_M = 8

source = Path(sys.argv[1])
root = Path(__file__).resolve().parents[2]
out = root / "public" / "heights" / "v1"
index_file = root / "src" / "data" / "heightTiles.json"

db = duckdb.connect()
db.execute("INSTALL spatial; LOAD spatial; SET memory_limit='6GB'")
db.execute("CREATE TABLE b (x DOUBLE, y DOUBLE, h DOUBLE, area DOUBLE)")
files = sorted(source.glob("EL*.parquet"))
for file in files:
    db.execute(
        f"""
        INSERT INTO b
        SELECT (ST_X(p) + 180) / 360 * {2**ZOOM},
               (1 - asinh(tan(radians(ST_Y(p)))) / pi()) / 2 * {2**ZOOM},
               h, area
        FROM (SELECT ST_Transform(ST_PointOnSurface(geometry::GEOMETRY), 'EPSG:3035', 'EPSG:4326',
                                  always_xy := true) AS p,
                     height::DOUBLE AS h, ST_Area(geometry::GEOMETRY) AS area
              FROM read_parquet(?) WHERE height IS NOT NULL)
        """,
        [str(file)],
    )
print(len(files), "regions,", db.execute("SELECT count(*) FROM b").fetchone()[0], "buildings")

if out.exists():
    shutil.rmtree(out)
rows = db.execute(
    f"""
    WITH t AS (SELECT *, floor(x)::INT AS tx, floor(y)::INT AS ty FROM b),
         keep AS (SELECT tx, ty FROM t GROUP BY 1, 2 HAVING count(*) FILTER (h >= {TALL_M}) >= {MIN_TALL})
    SELECT tx, ty, floor((x - tx) * 4096)::INT, floor((y - ty) * 4096)::INT,
           least(255, greatest(1, round(h * 2)))::INT
    FROM t SEMI JOIN keep USING (tx, ty) ORDER BY tx, ty, area DESC, x, y
    """
).fetchall()
index: dict[int, list[int]] = {}
total = 0
for (tx, ty), group in groupby(rows, key=lambda row: (row[0], row[1])):
    data = b"".join(struct.pack(">I", px << 20 | py << 8 | h) for _, _, px, py, h in group)
    path = out / str(tx) / f"{ty}.bin"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    index.setdefault(tx, []).append(ty)
    total += len(data)
index_file.parent.mkdir(parents=True, exist_ok=True)
index_file.write_text(json.dumps(index, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
print(sum(map(len, index.values())), "tiles,", round(total / 1e6, 1), "MB")
