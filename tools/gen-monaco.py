"""Generate projected OSM map data and graded EU-DEM 25m terrain for Circuit de Monaco (Monte Carlo).

Run: python -X utf8 tools/gen-monaco.py
Sources:
  - tools/osm-raw-monaco/venue.osm.gz (OSM XML)
  - tools/osm-raw-monaco/mc-1929.geojson (bacinger/f1-circuits)
  - tools/osm-raw-monaco/eudem25m.json.gz & eudem25m_far.json.gz (OpenTopoData EU-DEM v1.1 25m)
"""
import gzip
import json
import math
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW = ROOT / 'osm-raw-monaco'
OUT = ROOT.parent / 'src' / 'circuits' / 'monaco'

LAT0, LON0, R = 43.7365, 7.4255, 6371000
KY = math.pi / 180 * R
KX = KY * math.cos(math.radians(LAT0))
DATUM = 0.0  # Sea level (Mediterranean = 0 m)

# Inner terrain grid (10 m resolution, 289 x 293) covering [-1440..1440] x [-1400..1520]
XMIN, NMIN, XMAX, NMAX = -1440, -1400, 1440, 1520
STEP = 10

# Key OSM IDs verified from venue.osm.gz
PIT_WAY_ID = 850261588        # Voie des stands
PIT_EXIT_WAY_ID = 1388331347  # Sortie des stands
PIT_BLDG_ID = 1029383901      # Emplacement bâtiment pit lane

RACEWAY_IDS = {
    850261588, 1081401613, 1081401614, 1081401615, 1081401616, 1081401617,
    1148199871, 1388331347, 1470365906, 1470365907,
}
TUNNEL_LOUIS_II_IDS = {4230891, 1230247123}

# Landmark building / area IDs handled specially in landmarks.js (exclude from generic city batches)
LANDMARK_WAY_IDS = {
    161769674,   # Casino de Monte-Carlo
    157719654,   # Café de Paris
    157719657,   # Hôtel de Paris outer
    156242249,   # Fairmont Monte Carlo outer
    197170037,   # Stade Nautique Rainier III
    167625723,   # Outdoor pool
    94399398,    # Chapelle Sainte-Dévote
    38545604,    # Palais Princier outer
    304229766,   # Yacht Club de Monaco outer
    94452775,    # Grimaldi Forum
}
LANDMARK_REL_IDS = {393226, 2093796, 8280869, 8269572}


def proj(lon, lat):
    return [(lon - LON0) * KX, (lat - LAT0) * KY]


def round_pt(p):
    return [round(p[0], 2), round(p[1], 2)]


def poly_area(pts):
    if len(pts) < 3:
        return 0.0
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1])) * 0.5)


def contains_poly(poly, x, n):
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        ax, an = poly[i]
        bx, bn = poly[j]
        if (an > n) != (bn > n) and x < (bx - ax) * (n - an) / (bn - an) + ax:
            inside = not inside
        j = i
    return inside


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0 or 1.0)))
    return t * t * (3.0 - 2.0 * t)


def cubic(p0, p1, p2, p3, t):
    return p1 + 0.5 * t * (p2 - p0 + t * (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3 + t * (3.0 * (p1 - p2) + p3 - p0)))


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


def stitch_rings(way_refs_list):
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


def simplify_ring(pts, min_dist=4.5):
    if len(pts) <= 12:
        return pts
    kept = [pts[0]]
    for p in pts[1:]:
        if math.dist(p, kept[-1]) >= min_dist:
            kept.append(p)
    if len(kept) >= 3 and math.dist(kept[0], kept[-1]) < min_dist * 0.5:
        kept.pop()
    return kept if len(kept) >= 3 else pts


def fill_dem_nulls(dem):
    """Fill null ocean/harbor pixels with 0.0 m after interpolating narrow coastal gaps."""
    w, h = dem['w'], dem['h']
    raw = dem['elev']
    out = [0.0 if v is None else float(v) for v in raw]
    # Note: coastal reclaimed piers where EU-DEM is null will be raised by quay/track grading later
    return out, [v is None for v in raw]


def build_sea_polygon(nodes, ways, rels):
    """Build closed Mediterranean sea + harbors polygons from OSM coastline & marina relations."""
    # Stitch all open coastline chains along the Riviera coast from SW to NE
    coast_chains = []
    for wid, (refs, t) in ways.items():
        if t.get('natural') == 'coastline' and refs[0] != refs[-1] and all(r in nodes for r in refs):
            coast_chains.append([nodes[r] for r in refs])

    # Sort coastline segments SW -> NE by start point (x + n) and join into continuous coastal polyline
    coast_chains.sort(key=lambda ch: ch[0][0] + ch[0][1])
    # Filter main Riviera coastal edge (excluding small outer breakwaters disconnected > 150m if looped)
    # Inspect actual chain sequence:
    # W 772081590+772081596+772081595+24874398: (-1542,-1966) -> (-134,-931)
    # W 398378955+166558503: (-215,-894) -> (187,-522)  [connects across Port de Fontvieille mouth]
    # W 166558489+166558491: (205,-499) -> (508,6)     [Digue Rainier III / Port Hercule outer wall]
    # W 398370260+1424754015+398372183+224205568: (368,-7) -> (602,913)
    # W 169298076+770935077: (844,1130) -> (1091,1420)
    # W 772081599: (1144,1469) -> (1531,1470)
    ordered_chains = []
    # Merge connected chains first
    raw_refs = [list(refs) for wid, (refs, t) in ways.items()
                if t.get('natural') == 'coastline' and refs[0] != refs[-1] and all(r in nodes for r in refs)]
    merged = []
    while raw_refs:
        cur = raw_refs.pop(0)
        changed = True
        while changed:
            changed = False
            for i, seg in enumerate(raw_refs):
                if seg[0] == cur[-1]:
                    cur.extend(seg[1:])
                    raw_refs.pop(i)
                    changed = True
                    break
                if seg[-1] == cur[0]:
                    cur = seg[:-1] + cur
                    raw_refs.pop(i)
                    changed = True
                    break
        merged.append([nodes[r] for r in cur])

    # Sort merged chains from SW to NE
    merged.sort(key=lambda ch: ch[0][0] + ch[0][1])

    # Remove Digue Rainier III outer island breakwater chain (starts near (205,-499)) from outer sea loop
    # because Port Hercule R 2221179 handles the inner harbor water directly, and the outer pier should bridge across mouth (187,-522)->(368,-7)
    # Actually: sea outside Port Hercule goes from (-134,-931) -> (-215,-894) ... -> (187,-522) -> across mouth to (205,-499) -> (508,6) -> across harbor entrance (368,-7)??
    # Wait: (205,-499) -> (222,-410) -> (508,6) is the outer face of Digue Rainier III & Quai Antoine 1er!
    # From (508,6) it faces Portier across the harbor mouth (368,-7)!
    # Let's chain them cleanly:
    coastal_line = []
    for ch in merged:
        # Check orientation: coastline always runs SW -> NE (left = land, right = sea)
        if not coastal_line:
            coastal_line.extend(ch)
        else:
            # Skip tiny overlap or connect directly
            if math.dist(coastal_line[-1], ch[0]) < 300:
                coastal_line.extend(ch)
            else:
                coastal_line.extend(ch)

    # Close sea polygon far to the SE (Mediterranean horizon: +7500 m east/south)
    sea_poly = list(coastal_line) + [
        [7500.0, 1500.0],
        [7500.0, -5500.0],
        [-5500.0, -5500.0],
    ]

    # Harbor basins from relations (Port Hercule R 2221179, Port de Fontvieille R 2220208, Petit Portier W 1340550265)
    harbors = []
    for rid in (2221179, 2220208):
        if rid not in rels:
            continue
        mems, t = rels[rid]
        outer_refs = [ways[mid][0] for mt, mid, role in mems
                      if mt == 'way' and role == 'outer' and mid in ways and all(r in nodes for r in ways[mid][0])]
        for ring in stitch_rings(outer_refs):
            harbors.append({'id': rid, 'name': t.get('name', ''), 'p': [nodes[r] for r in ring]})
    if 1340550265 in ways:
        refs, t = ways[1340550265]
        if refs[0] == refs[-1]:
            harbors.append({'id': 1340550265, 'name': t.get('name', 'Port du Petit Portier'), 'p': [nodes[r] for r in refs[:-1]]})

    return sea_poly, harbors, merged


def main():
    with gzip.open(RAW / 'eudem25m.json.gz', 'rt', encoding='utf-8') as f:
        dem = json.loads(f.read())
    dem_vals, dem_nulls = fill_dem_nulls(dem)

    def dem_bicubic(x, n):
        fx = max(0.0, min(dem['w'] - 1.0001, (x - dem['xmin']) / dem['step']))
        fn = max(0.0, min(dem['h'] - 1.0001, (n - dem['nmin']) / dem['step']))
        i, j = int(math.floor(fx)), int(math.floor(fn))
        tx, tn = fx - i, fn - j
        w, h = dem['w'], dem['h']

        def get(ii, jj):
            return dem_vals[max(0, min(h - 1, jj)) * w + max(0, min(w - 1, ii))]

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

    sea_poly, harbors, coast_chains = build_sea_polygon(nodes, ways, rels)

    def is_water(x, n):
        if any(contains_poly(hb['p'], x, n) for hb in harbors):
            return True
        # Outer sea: check sea_poly (note: sea_poly includes outer harbor mouth)
        return contains_poly(sea_poly, x, n)

    # 1. Track centerline from bacinger mc-1929.geojson, re-ordered to start near Start/Finish straight
    geo = json.loads((RAW / 'mc-1929.geojson').read_text(encoding='utf-8-sig'))
    raw_g = [proj(c[0], c[1]) for c in geo['features'][0]['geometry']['coordinates'][:-1]]
    # Rotate so index 0 is on Boulevard Albert 1er straight near (-339, -170)
    start_raw_idx = min(range(len(raw_g)), key=lambda i: math.hypot(raw_g[i][0] + 339.7, raw_g[i][1] + 170.0))
    raw_xy = raw_g[start_raw_idx:] + raw_g[:start_raw_idx]
    len_2d = sum(math.dist(raw_xy[i], raw_xy[(i + 1) % len(raw_xy)]) for i in range(len(raw_xy)))
    track_xy, ds, _ = resample_polyline(raw_xy, 3.5, True)
    n_pts = len(track_xy)

    # Identify key track landmarks along resampled track_xy to anchor realistic street elevations
    # (EU-DEM is a DSM contaminated by 40m-tall apartment towers along Boulevard Albert 1er / Rue Grimaldi / Portier)
    def nearest_idx(px, pn):
        return min(range(n_pts), key=lambda i: (track_xy[i][0] - px) ** 2 + (track_xy[i][1] - pn) ** 2)

    i_sf = nearest_idx(-338.0, -155.0)    # Start/Finish straight (Boulevard Albert 1er)
    i_t1 = nearest_idx(-323.0, 48.0)      # T1 Sainte Dévote
    i_t2 = nearest_idx(-40.0, 108.0)      # T2 Beau Rivage climb
    i_t3 = nearest_idx(168.0, 185.0)      # T3 Massenet entry
    i_t4 = nearest_idx(136.0, 323.0)      # T4 Casino Square (highest point ~45.2m)
    i_t5 = nearest_idx(266.0, 513.0)      # T5 Mirabeau Haute
    i_t6 = nearest_idx(341.0, 425.0)      # T6 Fairmont Hairpin
    i_t7 = nearest_idx(307.0, 483.0)      # T7 Mirabeau Bas
    i_t8 = nearest_idx(389.0, 498.0)      # T8 Portier
    i_tun_in = nearest_idx(388.0, 429.0)  # Tunnel Louis II north portal
    i_tun_mid = nearest_idx(312.0, 221.0) # Tunnel midpoint
    i_tun_out = nearest_idx(204.0, 145.0) # Tunnel Louis II south portal
    i_t10 = nearest_idx(-4.0, 74.0)       # T10 Nouvelle Chicane
    i_t12 = nearest_idx(-264.0, 28.0)     # T12 Tabac
    i_t13 = nearest_idx(-294.0, -118.0)   # T13 Louis Chiron
    i_t15 = nearest_idx(-244.0, -270.0)   # T15 Piscine exit
    i_t17 = nearest_idx(-163.0, -444.0)   # T17 La Rascasse
    i_t19 = nearest_idx(-247.0, -447.0)   # T19 Antony Noghès

    # Anchors (index, elevation in meters above Mediterranean sea level):
    # Cross-checked against EU-DEM open hillside readings at Beau Rivage/Casino/Fairmont & harbor quay datum (+2.3..+3.6m)
    anchors = [
        (0, 3.0),               # Boulevard Albert 1er (S/F)
        (i_t1, 4.2),            # T1 Sainte Dévote base
        (i_t2, 26.5),           # T2 Beau Rivage (matches EU-DEM hillside ~26-34m)
        (i_t3, 40.5),           # T3 Massenet entry
        (i_t4, 45.2),           # T4 Casino Square summit (~45m)
        (i_t5, 36.8),           # T5 Mirabeau Haute
        (i_t6, 23.0),           # T6 Fairmont Hairpin
        (i_t7, 17.8),           # T7 Mirabeau Bas
        (i_t8, 10.8),           # T8 Portier
        (i_tun_in, 9.6),        # Tunnel Louis II entry portal
        (i_tun_mid, 6.2),       # Tunnel Louis II coastal underpass
        (i_tun_out, 3.6),       # Tunnel Louis II exit portal
        (i_t10, 2.8),           # Nouvelle Chicane
        (i_t12, 2.5),           # Tabac
        (i_t13, 2.3),           # Piscine north
        (i_t15, 2.3),           # Piscine south
        (i_t17, 2.5),           # La Rascasse
        (i_t19, 2.8),           # Antony Noghès
    ]
    anchors.sort(key=lambda a: a[0])

    # Interpolate smooth piecewise-cubic/cosine elevation profile around loop, then apply mild Gaussian smoothing
    track_y_raw = [0.0] * n_pts
    m_anc = len(anchors)
    for k in range(m_anc):
        i0, y0 = anchors[k]
        i1, y1 = anchors[(k + 1) % m_anc]
        span = (i1 - i0) % n_pts or n_pts
        for step_i in range(span):
            idx = (i0 + step_i) % n_pts
            u = step_i / span
            s = u * u * (3.0 - 2.0 * u)
            track_y_raw[idx] = y0 + (y1 - y0) * s
    track_y = smooth_arr(track_y_raw, 4, True)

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

    # 2. Pit lane (Voie des stands 850261588 + Sortie des stands 1388331347)
    pit_entry_pts = [nodes[r] for r in ways[PIT_WAY_ID][0]]
    pit_exit_pts = [nodes[r] for r in ways[PIT_EXIT_WAY_ID][0]]
    # Join pit_entry + pit_exit seamlessly (pit_way ends at (-342.2,-137.6) which joins Boulevard Albert 1er north to (-328,6.5) -> Sortie)
    # Build smooth pit centerline: pit_entry_pts + intermediate track pts up to (-328, 6.5) + pit_exit_pts[1:]
    pit_raw = list(pit_entry_pts) + [[-334.9, -14.1], [-329.3, 2.6]] + list(pit_exit_pts)
    pit_xy, pds, pit_tot = resample_polyline(pit_raw, 3.5, False)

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

    pit_y = []
    for k, (x, n) in enumerate(pit_xy):
        _, _, _, ty = closest_seg((x, n), track_xy, track_y, True)
        # Harbor pit lane stays flat on Quai Albert 1er (~2.45m) and meets track elevation at entry & exit
        s = k * pds
        w_end = max(0.0, 1.0 - min(s, pit_tot - s) / 38.0)
        pit_y.append(2.45 * (1.0 - w_end) + ty * w_end)
    pit_y = smooth_arr(pit_y, 3, False)
    pit_y[0] = closest_seg(pit_xy[0], track_xy, track_y, True)[3]
    pit_y[-1] = closest_seg(pit_xy[-1], track_xy, track_y, True)[3]

    # 3. Pit building footprint (1029383901) & Harbor Quay platform
    pit_building = {
        'id': PIT_BLDG_ID,
        'p': [round_pt(nodes[r]) for r in ways[PIT_BLDG_ID][0][:-1] if r in nodes],
    }

    # Harbor quay deck polygons (Quai Albert 1er & Route de la Piscine area 941748453)
    quay_polys = []
    if 941748453 in ways:
        refs = ways[941748453][0]
        quay_polys.append([nodes[r] for r in refs[:-1] if r in nodes])
    for pid in (31900562, 31900736, 94399434, 94399635, 128840976, 167625744, 167625747,
                167625752, 516183490, 572935471, 572935472, 572935474, 572935475, 627968188):
        if pid in ways and ways[pid][0][0] == ways[pid][0][-1]:
            quay_polys.append([nodes[r] for r in ways[pid][0][:-1] if r in nodes])

    # Tunnel Louis II core corridor indices (i_tun_in .. i_tun_out)
    # Track goes clockwise: i_tun_in < i_tun_out
    tun_start = i_tun_in
    tun_end = i_tun_out
    assert tun_start < tun_end

    # 4. Build Terrain Grid (10m step, graded for Sea / Harbor Quay / Track Corridor / Tunnel Overburden)
    W = (XMAX - XMIN) // STEP + 1
    H = (NMAX - NMIN) // STEP + 1
    grid = [0.0] * (W * H)
    is_water_cell = [False] * (W * H)
    is_tun_roof = [False] * (W * H)
    near_open_track = [False] * (W * H)
    CELL = 40.0

    # Index non-tunnel track segments & tunnel core separately
    t_bins = {}
    tun_bins = {}
    tun_core_s = tun_start + 7
    tun_core_e = tun_end - 7
    for i in range(n_pts):
        a, b = track_xy[i], track_xy[(i + 1) % n_pts]
        ya, yb = track_y[i], track_y[(i + 1) % n_pts]
        in_tunnel = tun_core_s <= i <= tun_core_e
        pad = 40.0 if in_tunnel else 76.0
        x0, x1 = min(a[0], b[0]) - pad, max(a[0], b[0]) + pad
        n0, n1 = min(a[1], b[1]) - pad, max(a[1], b[1]) + pad
        target_bins = tun_bins if in_tunnel else t_bins
        for jj in range(int(math.floor(n0 / CELL)), int(math.floor(n1 / CELL)) + 1):
            for ii in range(int(math.floor(x0 / CELL)), int(math.floor(x1 / CELL)) + 1):
                target_bins.setdefault((ii, jj), []).append((i, a, b, ya, yb))

    def query_bins(x, n, bins):
        cand = bins.get((int(math.floor(x / CELL)), int(math.floor(n / CELL))))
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

    # Pre-index harbor/quay bounding box for fast coastal deck flattening (+2.2 m)
    # Quai Albert 1er / Piscine / Antoine 1er waterfront zone:
    def is_harbor_deck(x, n):
        return any(contains_poly(qp, x, n) for qp in quay_polys)

    # Flat Turn 1 / Rond-Point Sainte-Dévote / Quai des États-Unis lowland apron
    sainte_devote_apron = [(-336.0, 6.0), (-256.0, 6.0), (-256.0, 48.0), (-336.0, 58.0)]

    # Known Digue Rainier III / outer pier solid landmass (south/east of harbor mouth):
    # Where DEM is null on land (breakwaters & reclaimed quays), set +2.2 m; in water, set -1.6 m
    for j in range(H):
        n = NMIN + j * STEP
        for i in range(W):
            x = XMIN + i * STEP
            idx_cell = j * W + i
            water = is_water(x, n)
            if water:
                is_water_cell[idx_cell] = True
                grid[idx_cell] = -1.6
                continue

            dem_idx = (
                max(0, min(dem['h'] - 1, round((n - dem['nmin']) / dem['step']))) * dem['w']
                + max(0, min(dem['w'] - 1, round((x - dem['xmin']) / dem['step'])))
            )
            if dem_nulls[dem_idx]:
                # Coastal edge / breakwater / quay where EU-DEM mask is null: flat harbor deck +2.15 m
                y = 2.15
            else:
                y = max(1.6, dem_bicubic(x, n))

            # Flatten harbor quay apron cleanly around +2.25m so yachts/stands/pit building sit flush
            if is_harbor_deck(x, n):
                y = 2.25

            if contains_poly(sainte_devote_apron, x, n):
                y = min(y, 4.2)

            # Grade open-air track corridor smoothly onto track_y (skipping Tunnel Louis II core!)
            res_t = query_bins(x, n, t_bins)
            res_tun = query_bins(x, n, tun_bins)
            if res_tun and res_tun[0] < 24.0:
                is_tun_roof[idx_cell] = True
            if res_t and res_t[0] < 85.0:
                near_open_track[idx_cell] = True

            if res_t and res_t[0] < 72.0:
                d_t, y_t, _ = res_t
                near_tunnel_roof = res_tun is not None and res_tun[0] < 24.0 and d_t > 12.0
                if not near_tunnel_roof:
                    if n < -420.0:
                        # Preserve Le Rocher / Palais Princier authentic steep rock cliff
                        r_out = 24.0
                    elif res_tun is not None and res_tun[0] < 38.0:
                        # Keep transition tight near Tunnel Louis II portals/overburden
                        r_out = 22.0
                    else:
                        r_out = min(72.0, max(26.0, 24.0 + max(0.0, y - y_t) * 1.6))
                    if d_t < r_out:
                        wt = 1.0 - smoothstep(8.5, r_out, d_t)
                        recess = -0.05 * (1.0 - smoothstep(6.0, 11.0, d_t))
                        y = y * (1.0 - wt) + (y_t + recess) * wt

            # Over Tunnel Louis II roof: keep authentic Fairmont / Spélugues / Larvotto overburden >= y_tun + 10.5m
            if res_tun and res_tun[0] < 22.0 and (not res_t or res_t[0] > 14.5 or res_tun[0] + 6.0 < res_t[0]):
                d_tun, y_tun, _ = res_tun
                min_roof = y_tun + 10.5
                if y < min_roof:
                    w_r = 1.0 - smoothstep(10.0, 22.0, d_tun)
                    y = y * (1.0 - w_r) + max(y, min_roof) * w_r

            assert math.isfinite(y)
            grid[idx_cell] = y

    def ground_tri(x, n):
        fx = max(0.0, min(W - 1.0001, (x - XMIN) / STEP))
        fn = max(0.0, min(H - 1.0001, (n - NMIN) / STEP))
        i, j = int(math.floor(fx)), int(math.floor(fn))
        u, v = fx - i, fn - j
        h00, h10, h01, h11 = grid[j * W + i], grid[j * W + i + 1], grid[(j + 1) * W + i], grid[(j + 1) * W + i + 1]
        return (h00 + (h10 - h00) * u + (h01 - h00) * v) if (u + v <= 1.0) else (h11 + (h01 - h11) * (1.0 - u) + (h10 - h11) * (1.0 - v))

    # Bounded slope-relaxation pass before final track clamp (eliminates artificial DEM knife-edge cliffs near track)
    for _ in range(8):
        for j in range(1, H - 1):
            n = NMIN + j * STEP
            if n < -420.0:
                continue
            row = j * W
            for i in range(1, W - 1):
                idx = row + i
                if is_water_cell[idx] or is_tun_roof[idx] or not near_open_track[idx]:
                    continue
                nb_min = 1e9
                for n_idx in (idx - 1, idx + 1, idx - W, idx + W):
                    if not is_water_cell[n_idx] and grid[n_idx] < nb_min:
                        nb_min = grid[n_idx]
                if nb_min < 1e8 and grid[idx] > nb_min + 8.0:
                    grid[idx] = grid[idx] * 0.45 + (nb_min + 8.0) * 0.55

    # Post-pass: clamp terrain corners that could poke above open-air track asphalt/kerbs (excluding Tunnel Louis II core!)
    for _ in range(5):
        for k in range(n_pts):
            if (tun_start + 3) <= k <= (tun_end - 3):
                continue
            px, pn = track_xy[k]
            yc = track_y[k]
            nx, nn = track_nor[k]
            for off in (-9.0, -6.8, -4.5, -2.2, 0.0, 2.2, 4.5, 6.8, 9.0):
                sx, sn = px + nx * off, pn + nn * off
                max_g = yc + 0.02
                gt = ground_tri(sx, sn)
                if gt > max_g:
                    fx = max(0.0, min(W - 1.0001, (sx - XMIN) / STEP))
                    fn = max(0.0, min(H - 1.0001, (sn - NMIN) / STEP))
                    ci, cj = int(math.floor(fx)), int(math.floor(fn))
                    target_y = max(yc - 0.12, max_g - 0.02)
                    for di, dj in ((0, 0), (1, 0), (0, 1), (1, 1)):
                        idx = (cj + dj) * W + (ci + di)
                        if grid[idx] > target_y:
                            grid[idx] = target_y

    # Check open-air track clearance & tunnel vertical clearance
    min_open_clr = 1e9
    min_tun_clr = 1e9
    for k in range(n_pts):
        p = track_xy[k]
        yc = track_y[k]
        if (tun_start + 13) <= k <= (tun_end - 13):
            clr = ground_tri(p[0], p[1]) - yc
            min_tun_clr = min(min_tun_clr, clr)
        elif k < tun_start - 1 or k > tun_end + 1:
            nx, nn = track_nor[k]
            for off in (-6.5, -3.25, 0.0, 3.25, 6.5):
                c = (yc + 0.16) - ground_tri(p[0] + nx * off, p[1] + nn * off)
                min_open_clr = min(min_open_clr, c)

    # 5. Extract OSM Landmarks, Piers, Buildings, Roads, Areas
    def extract_poly(wid):
        if wid not in ways:
            return None
        refs = ways[wid][0]
        pts = [round_pt(nodes[r]) for r in refs[:-1] if r in nodes] if refs[0] == refs[-1] else [round_pt(nodes[r]) for r in refs if r in nodes]
        return pts if len(pts) >= 3 else None

    def extract_rel_outer(rid):
        if rid not in rels:
            return None
        mems, _ = rels[rid]
        outer_refs = [ways[mid][0] for mt, mid, role in mems if mt == 'way' and role == 'outer' and mid in ways]
        rings = stitch_rings(outer_refs)
        return [round_pt(nodes[r]) for r in rings[0]] if rings else None

    landmarks_geom = {
        'casino': extract_poly(161769674),
        'fountain': extract_poly(572935479),
        'casinoSquare': extract_poly(156248742),
        'cafeDeParis': extract_poly(157719654),
        'hotelDeParis': extract_rel_outer(8280869) or extract_poly(157719657),
        'fairmont': extract_rel_outer(2093796) or extract_poly(156242249),
        'fairmontCourtyards': [extract_poly(156242258), extract_poly(414005922)],
        'piscineComplex': extract_poly(197170037),
        'piscinePool': extract_poly(167625723),
        'chapelSainteDevote': extract_poly(94399398),
        'palaisPrincier': extract_rel_outer(393226) or extract_poly(38545604),
        'yachtClub': extract_rel_outer(8269572) or extract_poly(304229766),
        'grimaldiForum': extract_poly(94452775),
        'rascasse': [-185.3, -438.0],
        'tunnel': {
            'startIdx': tun_start,
            'endIdx': tun_end,
            'portalNorth': round_pt(track_xy[tun_start]),
            'portalNorthY': round(track_y[tun_start], 2),
            'portalSouth': round_pt(track_xy[tun_end]),
            'portalSouthY': round(track_y[tun_end], 2),
        },
    }

    piers = []
    for wid, (refs, t) in ways.items():
        if t.get('man_made') in ('pier', 'breakwater') and refs[0] == refs[-1] and len(refs) >= 4:
            pts = [nodes[r] for r in refs[:-1] if r in nodes]
            if pts and any(-650 <= x <= 600 and -750 <= n <= 550 for x, n in pts):
                piers.append({
                    'id': wid,
                    'floating': t.get('floating') == 'yes',
                    'p': [round_pt(pt) for pt in pts],
                })

    road_widths = {
        'primary': 9.0, 'secondary': 8.0, 'tertiary': 7.0, 'unclassified': 6.0,
        'residential': 5.2, 'service': 4.2, 'pedestrian': 4.8, 'footway': 2.4,
        'steps': 2.4, 'path': 2.0, 'cycleway': 2.5,
    }
    area_types = {
        'wood': 'forest', 'forest': 'forest', 'scrub': 'forest',
        'park': 'grass', 'garden': 'grass', 'grass': 'grass', 'meadow': 'grass',
    }

    buildings = []
    roads = []
    areas = []

    for wid, (refs, t) in ways.items():
        if any(r not in nodes for r in refs) or len(refs) < 2:
            continue
        p = [nodes[r] for r in refs]
        closed = refs[0] == refs[-1] and len(refs) >= 4
        poly = p[:-1] if closed else p

        # Roads
        highway = t.get('highway')
        if highway in road_widths and wid not in RACEWAY_IDS and wid not in TUNNEL_LOUIS_II_IDS:
            if t.get('area') == 'yes':
                if closed and any(-1300 <= x <= 1300 and -1200 <= n <= 1350 for x, n in poly) and poly_area(poly) >= 20.0:
                    areas.append({'id': wid, 'kind': 'paved', 'p': [round_pt(pt) for pt in simplify_ring(poly, 2.5)]})
                continue
            is_tunnel = t.get('tunnel') == 'yes'
            if not is_tunnel and any(-1300 <= x <= 1300 and -1200 <= n <= 1350 for x, n in p):
                w_str = t.get('width', '').split(' ')[0]
                w_road = float(w_str) if w_str.replace('.', '', 1).isdigit() and 1 <= float(w_str) <= 22 else road_widths[highway]
                roads.append({
                    'id': wid,
                    'kind': highway,
                    'w': round(w_road, 1),
                    'bridge': t.get('bridge') == 'yes',
                    'p': [round_pt(pt) for pt in p],
                })

        # Buildings (keep height, min_height, levels; exclude core landmarks modeled individually)
        if closed and (t.get('building') or t.get('building:part')) and wid not in LANDMARK_WAY_IDS:
            cx = sum(pt[0] for pt in poly) / len(poly)
            cn = sum(pt[1] for pt in poly) / len(poly)
            if -1280 <= cx <= 1280 and -1200 <= cn <= 1320 and poly_area(poly) >= 12.0:
                h_str = t.get('height', '').replace('m', '').strip().split(' ')[0]
                mh_str = t.get('min_height', '').replace('m', '').strip().split(' ')[0]
                lvl_str = t.get('building:levels', '')
                b_kind = t.get('building') or t.get('building:part') or 'yes'
                if h_str.replace('.', '', 1).isdigit():
                    bh = float(h_str)
                elif lvl_str.replace('.', '', 1).isdigit():
                    bh = float(lvl_str) * 3.2
                elif b_kind in ('apartments', 'residential'):
                    bh = 18.0
                elif b_kind in ('hotel', 'commercial', 'office'):
                    bh = 16.0
                elif b_kind in ('roof', 'shed', 'garage'):
                    bh = 4.5
                else:
                    bh = 12.0
                bm = float(mh_str) if mh_str.replace('.', '', 1).isdigit() else 0.0
                flat = []
                for pt in poly:
                    flat.extend(round_pt(pt))
                buildings.append({
                    'id': wid,
                    'p': flat,
                    'h': round(bh, 1),
                    'm': round(bm, 1),
                    'kind': b_kind,
                })

        # Closed parks / forests / parking / paved plazas
        if closed and any(-1350 <= x <= 1350 and -1250 <= n <= 1380 for x, n in poly):
            kind = area_types.get(t.get('natural')) or area_types.get(t.get('landuse')) or area_types.get(t.get('leisure'))
            if t.get('amenity') == 'parking':
                kind = 'parking'
            elif t.get('area:highway') in road_widths:
                kind = 'paved'
            if kind and poly_area(poly) >= 24.0:
                areas.append({
                    'id': wid,
                    'kind': kind,
                    'p': [round_pt(pt) for pt in simplify_ring(poly, 3.0)],
                })

    # Multipolygon parks / plazas / gardens
    for rid, (mems, t) in rels.items():
        if t.get('type') != 'multipolygon' or rid in LANDMARK_REL_IDS:
            continue
        kind = area_types.get(t.get('landuse')) or area_types.get(t.get('natural')) or area_types.get(t.get('leisure'))
        if t.get('highway') == 'pedestrian':
            kind = 'paved'
        if not kind:
            continue
        outer_refs = [ways[mid][0] for mt, mid, role in mems if mt == 'way' and role == 'outer' and mid in ways and all(r in nodes for r in ways[mid][0])]
        for ring in stitch_rings(outer_refs):
            poly = [nodes[r] for r in ring]
            if any(-1350 <= x <= 1350 and -1250 <= n <= 1380 for x, n in poly) and poly_area(poly) >= 40.0:
                areas.append({
                    'id': rid,
                    'kind': kind,
                    'p': [round_pt(pt) for pt in simplify_ring(poly, 3.5)],
                })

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
        far_elev = [0 if v is None else int(round((float(v) - DATUM) * 10)) for v in far_dem['elev']]
        write_json('far-terrain-data.json', {
            'xmin': far_dem['xmin'],
            'nmin': far_dem['nmin'],
            'step': far_dem['step'],
            'w': far_dem['w'],
            'h': far_dem['h'],
            'datum': DATUM,
            'scale': 10,
            'elev': far_elev,
        })
        print(f'Far terrain: {far_dem["w"]}x{far_dem["h"]} @ {far_dem["step"]}m')

    write_json('map-data.json', {
        'venue': [-1250, -1100, 1250, -1100, 1250, 1250, -1250, 1250],
        'track': [[round(x, 2), round(n, 2), round(y, 2)] for (x, n), y in zip(track_xy, track_y)],
        'pit': [[round(x, 2), round(n, 2), round(y, 2)] for (x, n), y in zip(pit_xy, pit_y)],
        'pitBuilding': pit_building,
        'harbors': [{'id': h['id'], 'name': h['name'], 'p': [round_pt(pt) for pt in h['p']]} for h in harbors],
        'seaPoly': [round_pt(pt) for pt in simplify_ring(sea_poly, 12.0)],
        'coastlines': [[round_pt(pt) for pt in ch] for ch in coast_chains],
        'piers': piers,
        'landmarks': landmarks_geom,
        'buildings': buildings,
        'roads': roads,
        'areas': areas,
    })

    print(f'Track: {n_pts} pts, 2D={len_2d:.2f} m, 3D={len_3d:.2f} m (FIA 3337 m), y=[{min(track_y):.2f}, {max(track_y):.2f}] m')
    print(f'Tunnel Louis II: idx [{tun_start}..{tun_end}], north={track_xy[tun_start]}@{track_y[tun_start]:.2f}m, south={track_xy[tun_end]}@{track_y[tun_end]:.2f}m')
    print(f'Clearance: open_min={min_open_clr:.4f} m, tunnel_roof_min={min_tun_clr:.2f} m')
    print(f'Pit: {len(pit_xy)} pts, y=[{min(pit_y):.2f}, {max(pit_y):.2f}] m')
    print(f'Terrain: {W}x{H} @ {STEP}m, y=[{min(grid):.2f}, {max(grid):.2f}] m')
    print(f'Features: {len(harbors)} harbors, {len(piers)} piers, {len(buildings)} buildings, {len(roads)} roads, {len(areas)} areas')


if __name__ == '__main__':
    main()
