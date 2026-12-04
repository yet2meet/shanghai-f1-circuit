"""Generate projected OSM map data and graded EU-DEM 25m terrain for Red Bull Ring (Spielberg).

Run: python -X utf8 tools/gen-spielberg.py
Sources:
  - tools/osm-raw-spielberg/venue.osm.gz (OSM API 0.6 XML)
  - tools/osm-raw-spielberg/eudem25m.json.gz (OpenTopoData EU-DEM 25m)
  - tools/spielberg-sources.md
"""
import gzip
import json
import math
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW = ROOT / 'osm-raw-spielberg'
OUT = ROOT.parent / 'src' / 'circuits' / 'spielberg'

LAT0, LON0, R = 47.2225, 14.7625, 6371000
KY = math.pi / 180 * R
KX = KY * math.cos(math.radians(LAT0))
DATUM = 679.0

# Terrain grid (10 m resolution, 321 x 271 = 86,991 vertices)
XMIN, NMIN, XMAX, NMAX = -1600, -1250, 1600, 1450
STEP = 10

# 14 clockwise F1 circuit ways in OSM relation 5309181
TRACK_WAY_IDS = [
    822592410, 822592403, 822592404, 347958266, 822592398, 822592399, 822592400,
    822592401, 822592402, 822592405, 822592406, 822592407, 822592408, 822592409,
]
PIT_WAY_ID = 289111668
PIT_BOX_ID = 118364939
HELIPAD_ID = 1187847636
HOTEL_ID = 155581853
BULL_NODE_ID = 5443064309
START_NODE_ID = 13826152421
FINISH_NODE_ID = 13826152422

STAND_IDS = {
    312030921,   # Start/Ziel Tribüne (incl. Voestalpine Wing bulge)
    312030917,   # Steiermark Tribüne
    118364945,   # Red Bull Tribüne (west/center)
    604402038,   # Red Bull Tribüne (east)
    1228485529,  # Tribüne 13 (T3)
    565072384,   # Tribüne Nord
    1077517159,  # Tribüne Mitte
    1077423719,  # Tribüne Ost (T9)
    1077423720,  # Tribüne T10
}
TUNNEL_WAY_IDS = {118320673, 118196515, 380480377, 380480405}
EXCLUDED_RACEWAY_IDS = set(TRACK_WAY_IDS) | {PIT_WAY_ID, 823820476, 1077423714}


def proj(lon, lat):
    return [(lon - LON0) * KX, (lat - LAT0) * KY]


def round_pt(p):
    return [round(p[0], 2), round(p[1], 2)]


def poly_area(pts):
    if len(pts) < 3:
        return 0.0
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1])) * 0.5)


def resample_polyline(pts, step=4.0, closed=True):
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


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def cubic(p0, p1, p2, p3, t):
    return p1 + 0.5 * t * (p2 - p0 + t * (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3 + t * (3.0 * (p1 - p2) + p3 - p0)))


def stitch_rings(way_refs_list):
    """Stitch closed or open OSM member ways into closed node-id rings."""
    rings = []
    open_chains = []
    for refs in way_refs_list:
        if len(refs) < 2:
            continue
        if refs[0] == refs[-1]:
            if len(refs) >= 4:
                rings.append(refs[:-1])
        else:
            open_chains.append(list(refs))

    while open_chains:
        cur = open_chains.pop(0)
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, seg in enumerate(open_chains):
                if seg[0] == cur[-1]:
                    cur.extend(seg[1:])
                    open_chains.pop(i)
                    changed = True
                    break
                if seg[-1] == cur[-1]:
                    cur.extend(reversed(seg[:-1]))
                    open_chains.pop(i)
                    changed = True
                    break
                if seg[-1] == cur[0]:
                    cur = seg[:-1] + cur
                    open_chains.pop(i)
                    changed = True
                    break
                if seg[0] == cur[0]:
                    cur = list(reversed(seg[1:])) + cur
                    open_chains.pop(i)
                    changed = True
                    break
        if cur[0] == cur[-1] and len(cur) >= 4:
            rings.append(cur[:-1])
    return rings


def simplify_ring(pts, min_dist=6.0):
    if len(pts) <= 12:
        return pts
    kept = [pts[0]]
    for p in pts[1:]:
        if math.dist(p, kept[-1]) >= min_dist:
            kept.append(p)
    if len(kept) >= 3 and math.dist(kept[0], kept[-1]) < min_dist * 0.5:
        kept.pop()
    return kept if len(kept) >= 3 else pts


def main():
    with gzip.open(RAW / 'eudem25m.json.gz', 'rt', encoding='utf-8') as f:
        dem = json.loads(f.read())

    def dem_bicubic(x, n):
        fx = max(0.0, min(dem['w'] - 1.0001, (x - dem['xmin']) / dem['step']))
        fn = max(0.0, min(dem['h'] - 1.0001, (n - dem['nmin']) / dem['step']))
        i, j = int(math.floor(fx)), int(math.floor(fn))
        tx, tn = fx - i, fn - j
        w, h, elev = dem['w'], dem['h'], dem['elev']

        def get(ii, jj):
            return elev[max(0, min(h - 1, jj)) * w + max(0, min(w - 1, ii))]

        cols = [cubic(get(i - 1, j + dj), get(i, j + dj), get(i + 1, j + dj), get(i + 2, j + dj), tx)
                for dj in (-1, 0, 1, 2)]
        return cubic(cols[0], cols[1], cols[2], cols[3], tn) - DATUM

    with gzip.open(RAW / 'venue.osm.gz', 'rb') as f:
        osm = ET.parse(f).getroot()

    nodes = {int(e.attrib['id']): proj(float(e.attrib['lon']), float(e.attrib['lat'])) for e in osm.findall('node')}
    ways = {
        int(e.attrib['id']): (
            [int(nd.attrib['ref']) for nd in e.findall('nd')],
            {tg.attrib['k']: tg.attrib['v'] for tg in e.findall('tag')},
        )
        for e in osm.findall('way')
    }
    rels = {
        int(e.attrib['id']): (
            [(m.attrib['type'], int(m.attrib['ref']), m.attrib.get('role', '')) for m in e.findall('member')],
            {tg.attrib['k']: tg.attrib['v'] for tg in e.findall('tag')},
        )
        for e in osm.findall('relation')
    }

    # Verify required IDs exist
    missing_ways = [wid for wid in (TRACK_WAY_IDS + [PIT_WAY_ID, PIT_BOX_ID, HELIPAD_ID] + sorted(STAND_IDS)) if wid not in ways]
    assert not missing_ways, f'Missing required OSM ways: {missing_ways}'

    # 1. Track centerline (14 stitched clockwise F1 ways)
    raw_xy = []
    for wid in TRACK_WAY_IDS:
        refs = ways[wid][0]
        raw_xy.extend(nodes[r] for r in refs[:-1])
    len_2d = sum(math.dist(raw_xy[i], raw_xy[(i + 1) % len(raw_xy)]) for i in range(len(raw_xy)))
    track_xy, ds, _ = resample_polyline(raw_xy, 4.0, True)
    n_pts = len(track_xy)

    ys_raw = [dem_bicubic(x, n) for x, n in track_xy]
    sigma_m = 20.0
    rad = int(math.ceil(3 * sigma_m / ds))
    weights = [math.exp(-0.5 * (k * ds / sigma_m) ** 2) for k in range(-rad, rad + 1)]
    w_sum = sum(weights)
    weights = [w / w_sum for w in weights]
    track_y = [sum(ys_raw[(i + k) % n_pts] * weights[k + rad] for k in range(-rad, rad + 1)) for i in range(n_pts)]
    len_3d = sum(
        math.hypot(track_xy[(i + 1) % n_pts][0] - track_xy[i][0],
                   math.hypot(track_xy[(i + 1) % n_pts][1] - track_xy[i][1],
                              track_y[(i + 1) % n_pts] - track_y[i]))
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

    raw_curv = []
    for i in range(n_pts):
        ta, tb = track_tan[(i - 1) % n_pts], track_tan[(i + 1) % n_pts]
        cr = max(-1.0, min(1.0, ta[0] * tb[1] - ta[1] * tb[0]))
        raw_curv.append(math.asin(cr) / (2.0 * ds))
    curv = smooth_arr(raw_curv, 6, True)
    gw_l = [v * 0.50 for v in smooth_arr([max(0.0, min(28.0, (abs(k) - 0.0045) * 3200.0)) * (1 if k < 0 else 0) for k in curv], 22, True)]
    gw_r = [v * 0.50 for v in smooth_arr([max(0.0, min(28.0, (abs(k) - 0.0045) * 3200.0)) * (1 if k >= 0 else 0) for k in curv], 22, True)]

    def closest_seg(pt, poly, ys, closed=True):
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

    # 2. Pit lane (way 289111668)
    pit_raw = [nodes[r] for r in ways[PIT_WAY_ID][0]]
    pit_xy, pds, pit_tot = resample_polyline(pit_raw, 4.0, False)
    pit_y_raw = []
    for k, (x, n) in enumerate(pit_xy):
        d, _, _, ty = closest_seg((x, n), track_xy, track_y, True)
        dy = dem_bicubic(x, n)
        s = k * pds
        w_end = max(0.0, 1.0 - min(s, pit_tot - s) / 35.0)
        w_box = 1.0 if (-100 <= x <= 400 and n < -190) else max(0.0, 1.0 - max(0.0, d - 18.0) / 15.0)
        w_t = max(w_end, 0.85 * w_box, max(0.0, 1.0 - d / 24.0))
        pit_y_raw.append(ty * w_t + dy * (1.0 - w_t))
    pit_y = smooth_arr(pit_y_raw, 4, False)
    pit_y[0] = closest_seg(pit_xy[0], track_xy, track_y, True)[3]
    pit_y[-1] = closest_seg(pit_xy[-1], track_xy, track_y, True)[3]

    # 3. Driving Center main loop (way 562879458) & Pit Building / Helipad grading anchors
    dc_raw = [nodes[r] for r in ways[562879458][0][:-1]]
    dc_xy, _, _ = resample_polyline(dc_raw, 4.0, True)
    dc_y = smooth_arr([dem_bicubic(x, n) for x, n in dc_xy], 4, True)

    box_pts = [nodes[r] for r in ways[PIT_BOX_ID][0][:-1]]
    p_e, p_w = [357.56, -220.0], [74.78, -296.52]
    ax, an = p_w[0] - p_e[0], p_w[1] - p_e[1]
    al = math.hypot(ax, an)
    ux, un = ax / al, an / al
    vx, vn = un, -ux
    box_us = [p[0] * ux + p[1] * un for p in box_pts]
    box_vs = [p[0] * vx + p[1] * vn for p in box_pts]
    bu0, bu1 = min(box_us), max(box_us)
    bv0, bv1 = min(box_vs), max(box_vs)

    heli_pts = [nodes[r] for r in ways[HELIPAD_ID][0][:-1]]
    heli_c = (sum(p[0] for p in heli_pts) / len(heli_pts), sum(p[1] for p in heli_pts) / len(heli_pts))
    heli_y = dem_bicubic(*heli_c)

    # 4. Terrain grid grading (321 x 271 @ 10m step)
    W = (XMAX - XMIN) // STEP + 1
    H = (NMAX - NMIN) // STEP + 1
    grid = [0.0] * (W * H)
    CELL = 40.0

    def index_segs(poly, ys, closed=True, pad=65.0):
        bins = {}
        m = len(poly) if closed else len(poly) - 1
        for i in range(m):
            a, b = poly[i], poly[(i + 1) % len(poly)]
            ya, yb = ys[i], ys[(i + 1) % len(poly)]
            x0, x1 = min(a[0], b[0]) - pad, max(a[0], b[0]) + pad
            n0, n1 = min(a[1], b[1]) - pad, max(a[1], b[1]) + pad
            for jj in range(int(math.floor(n0 / CELL)), int(math.floor(n1 / CELL)) + 1):
                for ii in range(int(math.floor(x0 / CELL)), int(math.floor(x1 / CELL)) + 1):
                    bins.setdefault((ii, jj), []).append((i, a, b, ya, yb))
        return bins

    t_bins = index_segs(track_xy, track_y, True, 65.0)
    p_bins = index_segs(pit_xy, pit_y, False, 45.0)
    dc_bins = index_segs(dc_xy, dc_y, True, 30.0)

    def query_track(x, n):
        cand = t_bins.get((int(math.floor(x / CELL)), int(math.floor(n / CELL))))
        if not cand:
            return None
        best_d = 1e9
        hits = []
        for i, a, b, ya, yb in cand:
            dx, dn = b[0] - a[0], b[1] - a[1]
            l2 = dx * dx + dn * dn or 1.0
            t = max(0.0, min(1.0, ((x - a[0]) * dx + (n - a[1]) * dn) / l2))
            rx, rn = x - (a[0] + dx * t), n - (a[1] + dn * t)
            d = math.hypot(rx, rn)
            y = ya * (1.0 - t) + yb * t
            nx, nn = track_nor[i]
            gw = gw_l[i] if (rx * nx + rn * nn) >= 0 else gw_r[i]
            flat_r = 12.0 + (gw + 1.5 if gw > 0.5 else 0.0)
            hits.append((d, y, flat_r))
            if d < best_d:
                best_d = d
        if best_d > 62.0:
            return None
        sig = 0.8 if best_d < 12.0 else 3.0
        wsum = ysum = fsum = 0.0
        for d, y, fr in hits:
            if d < best_d + 6.0:
                w = math.exp(-((d - best_d) / sig) ** 2)
                wsum += w
                ysum += w * y
                fsum += w * fr
        return best_d, ysum / wsum, fsum / wsum

    def query_simple(x, n, bins):
        cand = bins.get((int(math.floor(x / CELL)), int(math.floor(n / CELL))))
        if not cand:
            return None
        bd = 1e9
        by = 0.0
        for _, a, b, ya, yb in cand:
            dx, dn = b[0] - a[0], b[1] - a[1]
            l2 = dx * dx + dn * dn or 1.0
            t = max(0.0, min(1.0, ((x - a[0]) * dx + (n - a[1]) * dn) / l2))
            d = math.hypot(x - a[0] - dx * t, n - a[1] - dn * t)
            if d < bd:
                bd = d
                by = ya * (1.0 - t) + yb * t
        return bd, by

    for j in range(H):
        n = NMIN + j * STEP
        for i in range(W):
            x = XMIN + i * STEP
            y = dem_bicubic(x, n)
            u = x * ux + n * un
            v = x * vx + n * vn
            if (bu0 - 38) <= u <= (bu1 + 38) and (bv0 - 24) <= v <= (bv1 + 42):
                px_ref, pn_ref = u * ux + (bv0 - 8) * vx, u * un + (bv0 - 8) * vn
                res_p = query_simple(px_ref, pn_ref, p_bins)
                if res_p:
                    du = max(0.0, bu0 - 8 - u, u - (bu1 + 8))
                    dv = max(0.0, bv0 - 8 - v, v - (bv1 + 14))
                    wb = 1.0 - smoothstep(0.0, 26.0, math.hypot(du, dv))
                    y = y * (1.0 - wb) + res_p[1] * wb
            dh = math.hypot(x - heli_c[0], n - heli_c[1])
            if dh < 32.0:
                wh = 1.0 - smoothstep(14.0, 32.0, dh)
                y = y * (1.0 - wh) + heli_y * wh
            res_dc = query_simple(x, n, dc_bins)
            if res_dc and res_dc[0] < 22.0:
                wdc = 1.0 - smoothstep(5.5, 22.0, res_dc[0])
                y = y * (1.0 - wdc) + res_dc[1] * wdc
            res_p = query_simple(x, n, p_bins)
            if res_p and res_p[0] < 28.0:
                wp = 1.0 - smoothstep(8.5, 26.0, res_p[0])
                y = y * (1.0 - wp) + res_p[1] * wp
            res_t = query_track(x, n)
            if res_t:
                d_t, y_t, flat_r = res_t
                blend_r = flat_r + 22.0
                if d_t < blend_r:
                    wt = 1.0 - smoothstep(flat_r, blend_r, d_t)
                    recess = -0.06 * (1.0 - smoothstep(7.0, 14.0, d_t))
                    y = y * (1.0 - wt) + (y_t + recess) * wt
            assert math.isfinite(y), f'Non-finite terrain height at ({x}, {n})'
            grid[j * W + i] = y

    def ground_tri(x, n):
        fx = max(0.0, min(W - 1.0001, (x - XMIN) / STEP))
        fn = max(0.0, min(H - 1.0001, (n - NMIN) / STEP))
        i, j = int(math.floor(fx)), int(math.floor(fn))
        u, v = fx - i, fn - j
        h00, h10, h01, h11 = grid[j * W + i], grid[j * W + i + 1], grid[(j + 1) * W + i], grid[(j + 1) * W + i + 1]
        return (h00 + (h10 - h00) * u + (h01 - h00) * v) if (u + v <= 1.0) else (h11 + (h01 - h11) * (1.0 - u) + (h10 - h11) * (1.0 - v))

    # Post-pass: trim only cell corners where terrain triangle could poke above asphalt/kerbs
    for _ in range(2):
        for k in range(n_pts):
            px, pn = track_xy[k]
            yc = track_y[k]
            nx, nn = track_nor[k]
            for off in (-9.0, -6.5, -3.25, 0.0, 3.25, 6.5, 9.0):
                sx, sn = px + nx * off, pn + nn * off
                max_g = yc + 0.09
                gt = ground_tri(sx, sn)
                if gt > max_g:
                    fx = max(0.0, min(W - 1.0001, (sx - XMIN) / STEP))
                    fn = max(0.0, min(H - 1.0001, (sn - NMIN) / STEP))
                    ci, cj = int(math.floor(fx)), int(math.floor(fn))
                    diff = gt - max_g + 0.01
                    for di, dj in ((0, 0), (1, 0), (0, 1), (1, 1)):
                        idx = (cj + dj) * W + (ci + di)
                        if grid[idx] > max_g:
                            grid[idx] -= diff

    min_a = 1e9
    max_a = -1e9
    min_k = 1e9
    for k in range(n_pts):
        p = track_xy[k]
        yc = track_y[k]
        nx, nn = track_nor[k]
        for off in (-6.5, -3.25, 0.0, 3.25, 6.5):
            c = (yc + 0.16) - ground_tri(p[0] + nx * off, p[1] + nn * off)
            min_a = min(min_a, c)
            max_a = max(max_a, c)
        for off in (-8.7, 8.7):
            c = (yc + 0.18) - ground_tri(p[0] + nx * off, p[1] + nn * off)
            min_k = min(min_k, c)

    # 5. Extract OSM map layers
    stands = {}
    for wid in sorted(STAND_IDS):
        refs, t = ways[wid]
        pts = [round_pt(nodes[r]) for r in refs[:-1] if r in nodes]
        stands[str(wid)] = {
            'id': wid,
            'name': t.get('name', f'Stand {wid}'),
            'p': pts,
        }

    pit_building = {
        'id': PIT_BOX_ID,
        'p': [round_pt(nodes[r]) for r in ways[PIT_BOX_ID][0][:-1] if r in nodes],
    }

    helipad = {
        'id': HELIPAD_ID,
        'center': round_pt(heli_c),
        'y': round(heli_y, 2),
        'p': [round_pt(p) for p in heli_pts],
    }

    hotel = None
    if HOTEL_ID in ways:
        refs, t = ways[HOTEL_ID]
        hotel = {
            'id': HOTEL_ID,
            'name': t.get('name', 'Landhotel Schönberghof'),
            'p': [round_pt(nodes[r]) for r in refs[:-1] if r in nodes],
        }

    landmarks = {
        'bull': round_pt(nodes[BULL_NODE_ID]),
        'start': round_pt(nodes[START_NODE_ID]),
        'finish': round_pt(nodes[FINISH_NODE_ID]),
    }

    road_widths = {
        'primary': 9.0, 'secondary': 8.0, 'tertiary': 7.0, 'unclassified': 6.0,
        'residential': 5.0, 'service': 4.4, 'pedestrian': 4.5, 'footway': 2.2,
        'track': 3.2, 'path': 1.8, 'cycleway': 2.5,
    }
    area_types = {
        'water': 'water', 'wood': 'forest', 'forest': 'forest',
        'grass': 'grass', 'meadow': 'grass', 'grassland': 'grass', 'scrub': 'forest',
    }

    driving_center = []
    gravel = []
    waters = []
    buildings = []
    roads = []
    areas = []
    seen_area_ids = set()

    for wid, (refs, t) in ways.items():
        if any(r not in nodes for r in refs) or len(refs) < 2:
            continue
        p = [nodes[r] for r in refs]
        closed = refs[0] == refs[-1] and len(refs) >= 4
        poly = p[:-1] if closed else p

        # Driving Center non-F1 raceways
        if t.get('highway') == 'raceway' and wid not in EXCLUDED_RACEWAY_IDS:
            if any(-1100 <= x <= 1100 and -700 <= n <= 900 for x, n in poly):
                w_rc = 9.0 if wid in (562879458, 823820477) else 6.5
                driving_center.append({
                    'id': wid,
                    'closed': closed,
                    'w': w_rc,
                    'p': [round_pt(pt) for pt in poly],
                })
            continue

        # Gravel traps (natural=shingle or surface=gravel area)
        if closed and (t.get('natural') == 'shingle' or (t.get('surface') == 'gravel' and t.get('landuse') == 'recreation_ground')):
            if any(-1200 <= x <= 1200 and -800 <= n <= 900 for x, n in poly):
                gravel.append({'id': wid, 'p': [round_pt(pt) for pt in poly]})
            continue

        # Water bodies
        if closed and (t.get('natural') == 'water' or t.get('landuse') == 'reservoir'):
            if any(-1400 <= x <= 1400 and -1100 <= n <= 1200 for x, n in poly):
                waters.append({'id': wid, 'p': [round_pt(pt) for pt in poly]})
            continue

        # Roads (preserve tunnel=yes underpasses!)
        highway = t.get('highway')
        if highway in road_widths and not t.get('bridge'):
            is_tunnel = (t.get('tunnel') == 'yes') or (wid in TUNNEL_WAY_IDS)
            if not (t.get('covered') and not is_tunnel):
                if any(-1400 <= x <= 1400 and -1050 <= n <= 1200 for x, n in p):
                    w_str = t.get('width', '').split(' ')[0]
                    w_road = float(w_str) if w_str.replace('.', '', 1).isdigit() and 1 <= float(w_str) <= 25 else road_widths[highway]
                    lanes = int(t['lanes']) if t.get('lanes', '').isdigit() else (2 if is_tunnel else 1)
                    roads.append({
                        'id': wid,
                        'kind': highway,
                        'w': round(w_road, 1),
                        'lanes': lanes,
                        'surface': t.get('surface', ''),
                        'tunnel': bool(is_tunnel),
                        'p': [round_pt(pt) for pt in p],
                    })

        # Buildings (excluding 9 stands, pit building, hotel)
        if closed and (t.get('building') or t.get('building:part')) and wid not in STAND_IDS and wid not in (PIT_BOX_ID, HOTEL_ID):
            cx = sum(pt[0] for pt in poly) / len(poly)
            cn = sum(pt[1] for pt in poly) / len(poly)
            if -1350 <= cx <= 1350 and -1000 <= cn <= 1150 and poly_area(poly) >= 9.0:
                h_str = t.get('height', '').split(' ')[0]
                lvl_str = t.get('building:levels', '')
                b_kind = t.get('building') or t.get('building:part') or 'yes'
                if h_str.replace('.', '', 1).isdigit():
                    bh = float(h_str)
                elif lvl_str.replace('.', '', 1).isdigit():
                    bh = float(lvl_str) * 3.5
                elif b_kind in ('industrial', 'commercial', 'warehouse', 'hangar'):
                    bh = 6.5
                else:
                    bh = 5.5
                flat = []
                for pt in poly:
                    flat.extend(round_pt(pt))
                buildings.append({'id': wid, 'p': flat, 'h': round(bh, 1), 'm': 0, 'kind': b_kind})

        # Closed land cover areas
        if closed and any(-1500 <= x <= 1500 and -1150 <= n <= 1350 for x, n in poly):
            kind = area_types.get(t.get('natural')) or area_types.get(t.get('landuse'))
            if t.get('amenity') == 'parking':
                kind = 'parking'
            elif t.get('area:highway') in road_widths or (t.get('highway') == 'pedestrian' and t.get('area') == 'yes'):
                kind = 'paved'
            if kind and poly_area(poly) >= 16.0:
                seen_area_ids.add(wid)
                simp = simplify_ring(poly, 5.0 if kind == 'forest' else 2.5)
                areas.append({'id': wid, 'kind': kind, 'p': [round_pt(pt) for pt in simp]})

    # Forest/grass/parking multipolygon relations
    for rid, (mems, t) in rels.items():
        if t.get('type') != 'multipolygon':
            continue
        kind = area_types.get(t.get('landuse')) or area_types.get(t.get('natural'))
        if t.get('amenity') == 'parking':
            kind = 'parking'
        if not kind:
            continue
        outer_refs = [ways[mid][0] for mt, mid, role in mems if mt == 'way' and role == 'outer' and mid in ways and all(r in nodes for r in ways[mid][0])]
        for ring in stitch_rings(outer_refs):
            poly = [nodes[r] for r in ring]
            if any(-1500 <= x <= 1500 and -1150 <= n <= 1350 for x, n in poly) and poly_area(poly) >= 100.0:
                simp = simplify_ring(poly, 8.0 if kind == 'forest' else 3.5)
                areas.append({'id': rid, 'kind': kind, 'p': [round_pt(pt) for pt in simp]})

    OUT.mkdir(parents=True, exist_ok=True)
    write_json = lambda name, data: (OUT / name).write_text(
        json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8'
    )

    write_json('projection.json', {
        'LAT0': LAT0,
        'lon0': LON0,
        'R': R,
        'M': [-500, 25],
        'r': [1, 0],
        'd': [0, 1],
    })

    write_json('terrain-data.json', {
        'xmin': XMIN,
        'nmin': NMIN,
        'step': STEP,
        'w': W,
        'h': H,
        'datum': DATUM,
        'scale': 100,
        'elev': [int(round(y * 100)) for y in grid],
    })

    far_path = RAW / 'eudem25m_far.json.gz'
    if far_path.exists():
        with gzip.open(far_path, 'rt', encoding='utf-8') as f:
            far_dem = json.loads(f.read())
        write_json('far-terrain-data.json', {
            'xmin': far_dem['xmin'],
            'nmin': far_dem['nmin'],
            'step': far_dem['step'],
            'w': far_dem['w'],
            'h': far_dem['h'],
            'datum': DATUM,
            'scale': 10,
            'elev': [int(round((v - DATUM) * 10)) for v in far_dem['elev']],
        })
        print(f'Far terrain: {far_dem["w"]}x{far_dem["h"]} @ {far_dem["step"]}m')

    write_json('map-data.json', {
        'venue': [-1250, -900, 1250, -900, 1250, 1150, -1250, 1150],
        'track': [[round(x, 2), round(n, 2), round(y, 2)] for (x, n), y in zip(track_xy, track_y)],
        'pit': [[round(x, 2), round(n, 2), round(y, 2)] for (x, n), y in zip(pit_xy, pit_y)],
        'pitBuilding': pit_building,
        'stands': stands,
        'drivingCenter': driving_center,
        'gravel': gravel,
        'waters': waters,
        'helipad': helipad,
        'hotel': hotel,
        'landmarks': landmarks,
        'buildings': buildings,
        'roads': roads,
        'areas': areas,
    })

    tunnel_count = sum(1 for r in roads if r['tunnel'])
    forest_count = sum(1 for a in areas if a['kind'] == 'forest')
    print(f'Track: {n_pts} pts, 2D={len_2d:.2f} m, 3D={len_3d:.2f} m (FIA 4326 m), y=[{min(track_y):.2f}, {max(track_y):.2f}] m')
    print(f'Pit: {len(pit_xy)} pts, y=[{min(pit_y):.2f}, {max(pit_y):.2f}] m')
    print(f'Terrain: {W}x{H} @ {STEP}m, y=[{min(grid):.2f}, {max(grid):.2f}] m')
    print(f'Clearance: asphalt=[{min_a:.4f}, {max_a:.4f}] m, kerb_min={min_k:.4f} m')
    print(f'Features: {len(stands)} stands, {len(driving_center)} drivingCenter, {len(gravel)} gravel, {len(waters)} waters, {len(buildings)} buildings, {len(roads)} roads ({tunnel_count} tunnels), {len(areas)} areas ({forest_count} forests)')


if __name__ == '__main__':
    main()
