#!/usr/bin/env python3
"""Fetch EU-DEM 25m (and far-field) elevation grids from OpenTopoData for Monaco."""
import gzip
import json
import math
import subprocess
import time
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent
OUT_NEAR = OUT_DIR / 'eudem25m.json.gz'
OUT_FAR = OUT_DIR / 'eudem25m_far.json.gz'

LAT0, LON0, R = 43.7365, 7.4255, 6371000
KY = math.pi / 180 * R
KX = KY * math.cos(math.radians(LAT0))


def query_batch(points):
    locs = '|'.join(f'{lat:.6f},{lon:.6f}' for lat, lon in points)
    url = f'https://api.opentopodata.org/v1/eudem25m?locations={locs}'
    for attempt in range(6):
        res = subprocess.run(
            ['curl.exe', '-sS', '--max-time', '30', url],
            capture_output=True,
        )
        if res.returncode == 0 and res.stdout.strip():
            try:
                data = json.loads(res.stdout.decode('utf-8'))
                if data.get('status') == 'OK' and len(data.get('results', [])) == len(points):
                    return [
                        None if r['elevation'] is None else round(float(r['elevation']), 2)
                        for r in data['results']
                    ]
            except Exception:
                pass
        time.sleep(1.5 + attempt * 0.8)
    raise RuntimeError(f'Failed OpenTopoData batch at {points[0]}')


def fetch_grid(out_file, xmin, xmax, nmin, nmax, step, label):
    xs = list(range(xmin, xmax + 1, step))
    ns = list(range(nmin, nmax + 1, step))
    coords = [(LAT0 + n / KY, LON0 + x / KX) for n in ns for x in xs]
    elevs = []
    batch_size = 100
    total_batches = (len(coords) + batch_size - 1) // batch_size
    for b in range(total_batches):
        chunk = coords[b * batch_size:(b + 1) * batch_size]
        elevs.extend(query_batch(chunk))
        if (b + 1) % 10 == 0 or b + 1 == total_batches:
            print(f'  {label} batch {b + 1}/{total_batches} ({len(elevs)}/{len(coords)})', flush=True)
        time.sleep(1.12)

    valid = [e for e in elevs if e is not None]
    payload = {
        'source': 'OpenTopoData eudem25m (EU-DEM v1.1 25m)',
        'lat0': LAT0,
        'lon0': LON0,
        'xmin': xmin,
        'nmin': nmin,
        'step': step,
        'w': len(xs),
        'h': len(ns),
        'elev': elevs,
    }
    with gzip.open(out_file, 'wt', encoding='utf-8', compresslevel=9) as f:
        json.dump(payload, f, separators=(',', ':'))
    print(
        f'Saved {out_file}: {len(xs)}x{len(ns)}, valid={len(valid)}/{len(elevs)}, '
        f'min={min(valid):.2f} m, max={max(valid):.2f} m',
        flush=True,
    )


def main():
    fetch_grid(OUT_NEAR, -1440, 1440, -1400, 1520, 40, 'Near DEM')
    fetch_grid(OUT_FAR, -6500, 6500, -4500, 6500, 250, 'Far DEM')


if __name__ == '__main__':
    main()
