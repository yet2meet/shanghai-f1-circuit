"""EU-DEM 25m bicubic terrain resampling, track/pit/corridor grading, and clearance clamping."""
from array import array
import gzip
import json
import math
from pathlib import Path
import struct
import sys


def cubic(p0, p1, p2, p3, t):
    """Catmull-Rom 1D cubic interpolation at parameter t."""
    return p1 + 0.5 * t * (
        p2 - p0 + t * (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3 + t * (3.0 * (p1 - p2) + p3 - p0))
    )


def make_dem_bicubic(dem, elev_vals, datum):
    """Build bicubic terrain sampler f(x, n) subtracting local vertical datum."""
    w, h = dem['w'], dem['h']
    xmin, nmin, step = dem['xmin'], dem['nmin'], dem['step']

    def sample(x, n):
        fx = max(0.0, min(w - 1.0001, (x - xmin) / step))
        fn = max(0.0, min(h - 1.0001, (n - nmin) / step))
        i, j = int(math.floor(fx)), int(math.floor(fn))
        tx, tn = fx - i, fn - j

        def get(ii, jj):
            return elev_vals[max(0, min(h - 1, jj)) * w + max(0, min(w - 1, ii))]

        cols = [
            cubic(get(i - 1, j + dj), get(i, j + dj), get(i + 1, j + dj), get(i + 2, j + dj), tx)
            for dj in (-1, 0, 1, 2)
        ]
        return cubic(cols[0], cols[1], cols[2], cols[3], tn) - datum

    return sample


def closest_seg(pt, poly, ys, closed=True):
    """Find closest segment on polyline `poly` and interpolate elevation `ys`."""
    bd = 1e9
    bi = 0
    bt = 0.0
    m = len(poly) if closed else len(poly) - 1
    for i in range(m):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        dx, dn = b[0] - a[0], b[1] - a[1]
        l2 = dx * dx + dn * dn or 1.0
        t = max(0.0, min(1.0, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dn) / l2))
        d = math.hypot(pt[0] - a[0] - dx * t, pt[1] - a[1] - dn * t)
        if d < bd:
            bd = d
            bi = i
            bt = t
    return bd, bi, bt, ys[bi] * (1.0 - bt) + ys[(bi + 1) % len(poly)] * bt


def index_segs(poly, ys, closed=True, pad=65.0, cell=40.0, pred=None):
    """Index polyline segments into uniform 2D grid bins (optionally filtered by index pred(i))."""
    bins = {}
    m = len(poly) if closed else len(poly) - 1
    for i in range(m):
        if pred is not None and not pred(i):
            continue
        a, b = poly[i], poly[(i + 1) % len(poly)]
        ya, yb = ys[i], ys[(i + 1) % len(poly)]
        x0, x1 = min(a[0], b[0]) - pad, max(a[0], b[0]) + pad
        n0, n1 = min(a[1], b[1]) - pad, max(a[1], b[1]) + pad
        for jj in range(int(math.floor(n0 / cell)), int(math.floor(n1 / cell)) + 1):
            for ii in range(int(math.floor(x0 / cell)), int(math.floor(x1 / cell)) + 1):
                bins.setdefault((ii, jj), []).append((i, a, b, ya, yb))
    return bins


def query_bins_closest(x, n, bins, cell=40.0):
    """Query nearest segment distance, interpolated elevation, and segment index in hash bins."""
    cand = bins.get((int(math.floor(x / cell)), int(math.floor(n / cell))))
    if not cand:
        return None
    bd = 1e9
    by = 0.0
    bi = 0
    for i, a, b, ya, yb in cand:
        dx, dn = b[0] - a[0], b[1] - a[1]
        l2 = dx * dx + dn * dn or 1.0
        t = max(0.0, min(1.0, ((x - a[0]) * dx + (n - a[1]) * dn) / l2))
        d = math.hypot(x - a[0] - dx * t, n - a[1] - dn * t)
        if d < bd:
            bd = d
            by = ya * (1.0 - t) + yb * t
            bi = i
    return bd, by, bi


def track_tangents_normals(track_xy, track_y):
    """Compute 3D track arc length and unit 2D tangent/normal pairs along closed loop."""
    n_pts = len(track_xy)
    len_3d = sum(
        math.hypot(
            track_xy[(i + 1) % n_pts][0] - track_xy[i][0],
            math.hypot(
                track_xy[(i + 1) % n_pts][1] - track_xy[i][1],
                track_y[(i + 1) % n_pts] - track_y[i],
            ),
        )
        for i in range(n_pts)
    )
    track_tan, track_nor = [], []
    for i in range(n_pts):
        a, b = track_xy[(i - 1) % n_pts], track_xy[(i + 1) % n_pts]
        tx, tn = b[0] - a[0], b[1] - a[1]
        tl = math.hypot(tx, tn) or 1.0
        tx /= tl
        tn /= tl
        track_tan.append((tx, tn))
        track_nor.append((-tn, tx))
    return len_3d, track_tan, track_nor


def ground_tri(grid, x, n, xmin, nmin, step, w, h):
    """Evaluate exact triangle-split piecewise-linear DEM grid height matching Three.js PlaneGeometry."""
    fx = max(0.0, min(w - 1.0001, (x - xmin) / step))
    fn = max(0.0, min(h - 1.0001, (n - nmin) / step))
    i, j = int(math.floor(fx)), int(math.floor(fn))
    u, v = fx - i, fn - j
    h00 = grid[j * w + i]
    h10 = grid[j * w + i + 1]
    h01 = grid[(j + 1) * w + i]
    h11 = grid[(j + 1) * w + i + 1]
    if u + v <= 1.0:
        return h00 + (h10 - h00) * u + (h01 - h00) * v
    return h11 + (h01 - h11) * (1.0 - u) + (h10 - h11) * (1.0 - v)


def build_far_dem_payload(far_path, datum, null_as_zero=False):
    """Load far-field EU-DEM json.gz and scale elevations by 10x relative to datum."""
    with gzip.open(far_path, 'rt', encoding='utf-8') as f:
        far_dem = json.loads(f.read())
    elev = [
        0 if (null_as_zero and v is None) else int(round((float(v) - datum) * 10))
        for v in far_dem['elev']
    ]
    return {
        'xmin': far_dem['xmin'],
        'nmin': far_dem['nmin'],
        'step': far_dem['step'],
        'w': far_dem['w'],
        'h': far_dem['h'],
        'datum': datum,
        'scale': 10,
        'elev': elev,
    }


def write_terrain_bin(path, xmin, nmin, step, w, h, scale, elev):
    """Write lossless 16-byte header (<hhHHHHi) + shifted Int16Array elevation grid."""
    lo, hi = min(elev), max(elev)
    if hi - lo > 65535:
        raise ValueError(f'Elevation integer span {hi - lo} exceeds Int16 range (65535)')
    base = 0 if (-32768 <= lo and hi <= 32767) else (lo + hi) // 2
    header = struct.pack('<hhHHHHi', int(xmin), int(nmin), int(step), int(w), int(h), int(scale), int(base))
    payload = array('h', (v - base for v in elev))
    if sys.byteorder != 'little':
        payload.byteswap()
    out = Path(path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(header + payload.tobytes())
