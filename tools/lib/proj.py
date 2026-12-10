"""Tangent-plane coordinate projection, 2D computational geometry, and compact JSON output."""
import json
import math
from pathlib import Path


class LocalProjection:
    """Local flat-Earth tangent-plane projector aligned with src/satellite.js."""

    def __init__(self, lat0, lon0, radius=6371000, m=(-500, 25), r=(1, 0), d=(0, 1)):
        self.lat0 = lat0
        self.lon0 = lon0
        self.radius = radius
        self.m = list(m)
        self.r = list(r)
        self.d = list(d)
        self.ky = math.pi / 180 * radius
        self.kx = self.ky * math.cos(math.radians(lat0))

    def project(self, lon, lat):
        """Project (lon, lat) in degrees to unrounded [x, north] scene meters."""
        return [(lon - self.lon0) * self.kx, (lat - self.lat0) * self.ky]

    def project_rounded(self, lon, lat, digits=2):
        """Project (lon, lat) to [x, north] rounded to `digits` decimal places."""
        x, n = self.project(lon, lat)
        return [round(x, digits), round(n, digits)]

    def to_dict(self):
        """Serialize satellite alignment metadata matching projection.json schema."""
        return {
            'LAT0': self.lat0,
            'lon0': self.lon0,
            'R': self.radius,
            'M': self.m,
            'r': self.r,
            'd': self.d,
        }


def round_pt(p, digits=2):
    """Round 2D [x, n] point coordinates."""
    return [round(p[0], digits), round(p[1], digits)]


def signed_area(poly):
    """Signed shoelace area of a 2D polygon (>0 CCW, <0 CW)."""
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1])) * 0.5


def poly_area(pts):
    """Absolute 2D polygon area, or 0 for degenerate rings."""
    return 0.0 if len(pts) < 3 else abs(signed_area(pts))


def pip(pt, poly):
    """Ray-casting point-in-polygon check for 2D [x, n] points."""
    x, n = pt
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, ni = poly[i]
        xj, nj = poly[j]
        if ((ni > n) != (nj > n)) and (x < (xj - xi) * (n - ni) / (nj - ni) + xi):
            inside = not inside
        j = i
    return inside


def contains_poly(poly, x, n):
    """Convenience wrapper around pip((x, n), poly)."""
    return pip((x, n), poly)


def in_box(x, n, bounds, margin=0.0):
    """Check whether (x, n) lies within (xmin, nmin, xmax, nmax) expanded by margin."""
    xmin, nmin, xmax, nmax = bounds
    return (xmin - margin) <= x <= (xmax + margin) and (nmin - margin) <= n <= (nmax + margin)


def seg_dist(pt, a, b):
    """Minimum Euclidean distance from 2D point pt to segment ab."""
    dx, dn = b[0] - a[0], b[1] - a[1]
    l2 = dx * dx + dn * dn
    if l2 == 0:
        return math.hypot(pt[0] - a[0], pt[1] - a[1])
    t = max(0.0, min(1.0, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dn) / l2))
    return math.hypot(pt[0] - a[0] - dx * t, pt[1] - a[1] - dn * t)


def dist_to_polyline(pt, poly, closed=False):
    """Minimum 2D distance from pt to a polyline or closed polygon."""
    pairs = zip(poly, poly[1:] + poly[:1]) if closed else zip(poly, poly[1:])
    return min(seg_dist(pt, a, b) for a, b in pairs)


def cross2(a, b, c):
    """2D cross product (b - a) x (c - a)."""
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def segments_intersect(a, b, c, d):
    """Proper intersection test between closed segments ab and cd."""
    return cross2(a, b, c) * cross2(a, b, d) < 0 and cross2(c, d, a) * cross2(c, d, b) < 0


def line_intersection(a, b, c, d):
    """Infinite-line intersection of lines ab and cd, rounded to 2 decimals, or None."""
    x1, y1 = a
    x2, y2 = b
    x3, y3 = c
    x4, y4 = d
    denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(denom) < 1e-9:
        return None
    px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / denom
    py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / denom
    return [round(px, 2), round(py, 2)]


def smoothstep(e0, e1, x):
    """Standard Hermite smoothstep in [0, 1]."""
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0 or 1.0)))
    return t * t * (3.0 - 2.0 * t)


def resample_polyline(pts, step=4.0, closed=True):
    """Resample 2D polyline to uniform arc step; returns (points, ds, total_length)."""
    cum = [0.0]
    m = len(pts) if closed else len(pts) - 1
    for i in range(m):
        cum.append(cum[-1] + math.dist(pts[i], pts[(i + 1) % len(pts)]))
    total = cum[-1]
    count = max(1, round(total / step))
    ds = total / count
    out = []
    j = 0
    for k in range(count if closed else count + 1):
        s = min(total, k * ds)
        while j + 1 < len(cum) - 1 and cum[j + 1] < s:
            j += 1
        seg = cum[j + 1] - cum[j]
        t = (s - cum[j]) / seg if seg > 0 else 0.0
        a, b = pts[j], pts[(j + 1) % len(pts)]
        out.append([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    return out, ds, total


def smooth_arr(arr, r, closed=True):
    """Box-filter 1D array with radius r (wrapping when closed=True)."""
    n = len(arr)
    out = [0.0] * n
    for i in range(n):
        s, c = 0.0, 0
        for k in range(-r, r + 1):
            idx = i + k
            if closed:
                idx %= n
            elif idx < 0 or idx >= n:
                continue
            s += arr[idx]
            c += 1
        out[i] = s / c
    return out


def simplify_ring(pts, min_dist=4.5):
    """Greedy vertex decimation keeping spacing >= min_dist on rings larger than 12 verts."""
    if len(pts) <= 12:
        return pts
    kept = [pts[0]]
    for p in pts[1:]:
        if math.dist(p, kept[-1]) >= min_dist:
            kept.append(p)
    if len(kept) >= 3 and math.dist(kept[0], kept[-1]) < min_dist * 0.5:
        kept.pop()
    return kept if len(kept) >= 3 else pts


def write_compact_json(path, data, indent=None):
    """Write UTF-8 JSON with compact separators (or pretty indent) and trailing newline."""
    text = (
        json.dumps(data, ensure_ascii=False, indent=indent)
        if indent is not None
        else json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    )
    out = Path(path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text + '\n', encoding='utf-8')
