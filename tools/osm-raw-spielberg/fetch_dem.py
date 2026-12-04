#!/usr/bin/env python3
"""Fetch EU-DEM 25m elevation grid and track samples from OpenTopoData for Red Bull Ring."""
import gzip
import json
import math
import subprocess
import time
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent
OUT_FILE = OUT_DIR / 'eudem25m.json.gz'

LAT0, LON0, R = 47.2225, 14.7625, 6371000
KY = math.pi / 180 * R
KX = KY * math.cos(math.radians(LAT0))

# Grid covering the circuit & valley amphitheatre: [-1400..1400] x [-1160..1360] at 40 m spacing
XMIN, XMAX, STEP = -1400, 1400, 40
NMIN, NMAX = -1160, 1360


def query_batch(points):
    locs = '|'.join(f'{lat:.6f},{lon:.6f}' for lat, lon in points)
    url = f'https://api.opentopodata.org/v1/eudem25m?locations={locs}'
    for attempt in range(5):
        res = subprocess.run(
            ['curl.exe', '-sS', '--max-time', '25', url],
            capture_output=True,
        )
        if res.returncode == 0 and res.stdout.strip():
            try:
                data = json.loads(res.stdout.decode('utf-8'))
                if data.get('status') == 'OK' and len(data.get('results', [])) == len(points):
                    return [round(float(r['elevation']), 2) for r in data['results']]
            except Exception:
                pass
        time.sleep(1.5 + attempt)
    raise RuntimeError(f'Failed OpenTopoData batch at {points[0]}')


def main():
    xs = list(range(XMIN, XMAX + 1, STEP))
    ns = list(range(NMIN, NMAX + 1, STEP))
    coords = [(LAT0 + n / KY, LON0 + x / KX) for n in ns for x in xs]
    elevs = []
    batch_size = 100
    total_batches = (len(coords) + batch_size - 1) // batch_size
    for b in range(total_batches):
        chunk = coords[b * batch_size:(b + 1) * batch_size]
        elevs.extend(query_batch(chunk))
        if (b + 1) % 10 == 0 or b + 1 == total_batches:
            print(f'  DEM batch {b + 1}/{total_batches} ({len(elevs)}/{len(coords)})', flush=True)
        time.sleep(1.08)

    payload = {
        'source': 'OpenTopoData eudem25m (EU-DEM v1.1 25m)',
        'lat0': LAT0,
        'lon0': LON0,
        'xmin': XMIN,
        'nmin': NMIN,
        'step': STEP,
        'w': len(xs),
        'h': len(ns),
        'elev': elevs,
    }
    with gzip.open(OUT_FILE, 'wt', encoding='utf-8', compresslevel=9) as f:
        json.dump(payload, f, separators=(',', ':'))
    print(f'Saved {OUT_FILE}: {len(xs)}x{len(ns)}, min={min(elevs):.2f} m, max={max(elevs):.2f} m')


if __name__ == '__main__':
    main()
