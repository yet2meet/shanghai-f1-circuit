#!/usr/bin/env python3
"""Rebuild Las Vegas Strip Circuit's site data from retained OSM & centerline extracts.

Run: python -X utf8 tools/gen-vegas.py
Outputs:
  src/circuits/vegas/projection.json
  src/circuits/vegas/map-data.json
"""
import gzip
import json
import math
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / 'tools' / 'osm-raw-vegas'
OSM_SOURCE = RAW_DIR / 'venue.osm.gz'
CENTERLINE_SOURCE = RAW_DIR / 'us-2023.geojson'
OUT = ROOT / 'src' / 'circuits' / 'vegas'

# Projection aligned with src/satellite.js (-500 + (de - M[0]), 25 + (dn - M[1])).
LAT0, LON0, R = 36.1147, -115.1680, 6371000
PROJECTION = dict(LAT0=LAT0, R=R, lon0=LON0, M=[-500, 25], r=[1, 0], d=[0, 1])
KY = math.pi / 180 * R
KX = KY * math.cos(math.radians(LAT0))

# Venue scene bounding box [xmin, nmin, xmax, nmax] covering circuit + Strip resort skyline.
XMIN, NMIN, XMAX, NMAX = -1050.0, -1020.0, 980.0, 1750.0

PIT_LANE_WAY_ID = 1223479152
GRAND_PRIX_PLAZA_ID = 1198427833
SPHERE_ID = 976405284
EIFFEL_ID = 27831699
HIGH_ROLLER_ID = 402543930
BELLAGIO_LAKE_ID = 22971030
MONORAIL_WAY_IDS = (43875943, 395310512)

ROAD_WIDTHS = {
    'trunk': 16.0, 'trunk_link': 8.0,
    'primary': 14.0, 'primary_link': 7.5,
    'secondary': 11.0, 'secondary_link': 7.0,
    'tertiary': 9.0, 'tertiary_link': 6.5,
    'unclassified': 7.0, 'residential': 6.0,
    'service': 4.5, 'pedestrian': 5.0,
    'footway': 2.6, 'steps': 2.4,
}

DEFAULT_HEIGHTS = {
    'hotel': 42.0, 'commercial': 18.0, 'retail': 9.0, 'casino': 18.0,
    'apartments': 26.0, 'office': 20.0, 'parking': 18.0, 'garage': 15.0,
    'conference_centre': 16.0, 'theatre': 22.0, 'roof': 6.0, 'bridge': 7.5,
    'house': 6.0, 'residential': 8.0, 'service': 5.0, 'yes': 12.0,
}

# Explicit resort height/style overrides where OSM footprint lacks complete height
BUILDING_OVERRIDES = {
    115672893: {'n': 'Caesars Palace', 'h': 26.0, 'resort': 'caesars'},
    116761428: {'n': 'Flamingo Las Vegas', 'h': 68.0, 'resort': 'flamingo'},
    128622185: {'n': "Harrah's Las Vegas", 'h': 88.0, 'resort': 'harrahs'},
    115773426: {'n': 'The LINQ Hotel & Casino', 'h': 62.0, 'resort': 'linq'},
    116867081: {'n': 'Horseshoe Las Vegas', 'h': 82.0, 'resort': 'horseshoe'},
    180584269: {'n': 'The Palazzo', 'h': 24.0, 'resort': 'venetian'},
    33959894: {'n': 'Treasure Island Hotel & Casino', 'h': 98.0, 'resort': 'ti'},
    33974140: {'n': 'Paris Las Vegas', 'h': 16.0, 'resort': 'paris'},
    27831697: {'n': 'Le Boulevard at Paris', 'h': 112.0, 'resort': 'paris'},
    25723909: {'n': 'Bellagio Las Vegas', 'h': 120.0, 'resort': 'bellagio'},
    25723910: {'n': 'Bellagio Spa Tower', 'h': 100.0, 'resort': 'bellagio'},
    134795273: {'n': 'The Cosmopolitan', 'h': 184.0, 'resort': 'cosmo'},
    27897905: {'n': 'The Cosmopolitan Chelsea Tower', 'h': 184.0, 'resort': 'cosmo'},
    134921373: {'n': 'Planet Hollywood', 'h': 122.0, 'resort': 'ph'},
    205501268: {'n': 'Wynn Las Vegas', 'h': 187.0, 'resort': 'wynn'},
    27910891: {'n': 'Encore Las Vegas', 'h': 192.0, 'resort': 'wynn'},
    30424125: {'n': 'Palazzo Tower', 'h': 196.0, 'resort': 'venetian'},
    30618090: {'n': 'Venetian Tower', 'h': 145.0, 'resort': 'venetian'},
    111380666: {'n': 'Trump International Hotel', 'h': 196.0, 'resort': 'trump'},
    364846544: {'n': 'Paris Balloon', 'h': 46.0, 'resort': 'paris_balloon'},
}


def project(lon, lat):
    return [round((lon - LON0) * KX, 2), round((lat - LAT0) * KY, 2)]


def tags_of(el):
    return {t.attrib['k']: t.attrib['v'] for t in el.findall('tag')}


def in_bounds(x, n, margin=0.0):
    return (XMIN - margin) <= x <= (XMAX + margin) and (NMIN - margin) <= n <= (NMAX + margin)


def signed_area(poly):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1])) / 2.0


def pip(pt, poly):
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


def seg_dist(pt, a, b):
    dx, dn = b[0] - a[0], b[1] - a[1]
    l2 = dx * dx + dn * dn
    if l2 == 0:
        return math.hypot(pt[0] - a[0], pt[1] - a[1])
    t = max(0.0, min(1.0, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dn) / l2))
    return math.hypot(pt[0] - a[0] - dx * t, pt[1] - a[1] - dn * t)


def cross2(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def segments_intersect(a, b, c, d):
    return cross2(a, b, c) * cross2(a, b, d) < 0 and cross2(c, d, a) * cross2(c, d, b) < 0


def dist_to_polyline(pt, poly, closed=False):
    pairs = zip(poly, poly[1:] + poly[:1]) if closed else zip(poly, poly[1:])
    return min(seg_dist(pt, a, b) for a, b in pairs)


def build_rings(way_seqs):
    segs = [s[:] for s in way_seqs if len(s) >= 2]
    rings = []
    while segs:
        ring = segs.pop(0)
        guard = 0
        while ring[0] != ring[-1] and guard < 500:
            guard += 1
            end = ring[-1]
            idx = next((i for i, s in enumerate(segs) if s[0] == end or s[-1] == end), None)
            if idx is None:
                break
            s = segs.pop(idx)
            if s[-1] == end:
                s = s[::-1]
            ring.extend(s[1:])
        if len(ring) >= 4 and ring[0] == ring[-1]:
            rings.append(ring[:-1])
    return rings


def parse_height(t, area_m2):
    raw_h = t.get('height', '').split(' ')[0].replace('m', '').strip()
    if raw_h.replace('.', '', 1).isdigit():
        return round(float(raw_h), 2)
    raw_lv = t.get('building:levels', '').split(';')[0].strip()
    if raw_lv.replace('.', '', 1).isdigit():
        return round(float(raw_lv) * 3.5 + 1.0, 2)
    btype = t.get('building', '') or t.get('building:part', '')
    if btype in DEFAULT_HEIGHTS:
        return DEFAULT_HEIGHTS[btype]
    if area_m2 < 120:
        return 5.5
    if area_m2 < 600:
        return 10.0
    return 14.0


def clip_polyline_box(pts, xmin=XMIN, nmin=NMIN, xmax=XMAX, nmax=NMAX):
    """Clip polyline to venue bounding box using Liang-Barsky per segment."""
    pieces = []
    cur = []

    def clip_seg(a, b):
        dx, dn = b[0] - a[0], b[1] - a[1]
        t0, t1 = 0.0, 1.0
        for p, q in (
            (-dx, a[0] - xmin), (dx, xmax - a[0]),
            (-dn, a[1] - nmin), (dn, nmax - a[1]),
        ):
            if abs(p) < 1e-12:
                if q < 0:
                    return None
            else:
                r = q / p
                if p < 0:
                    if r > t1:
                        return None
                    if r > t0:
                        t0 = r
                else:
                    if r < t0:
                        return None
                    if r < t1:
                        t1 = r
        p0 = [round(a[0] + t0 * dx, 2), round(a[1] + t0 * dn, 2)]
        p1 = [round(a[0] + t1 * dx, 2), round(a[1] + t1 * dn, 2)]
        return p0, p1, t0, t1

    for i in range(len(pts) - 1):
        res = clip_seg(pts[i], pts[i + 1])
        if not res:
            if len(cur) >= 2:
                pieces.append(cur)
            cur = []
            continue
        p0, p1, t0, t1 = res
        if not cur:
            cur = [p0, p1]
        else:
            if math.dist(cur[-1], p0) > 0.05:
                if len(cur) >= 2:
                    pieces.append(cur)
                cur = [p0, p1]
            else:
                cur.append(p1)
        if t1 < 1.0 - 1e-6:
            if len(cur) >= 2:
                pieces.append(cur)
            cur = []
    if len(cur) >= 2:
        pieces.append(cur)
    return [seg for seg in pieces if sum(math.dist(a, b) for a, b in zip(seg, seg[1:])) >= 5.0]


def clip_outside_track(pts, track_poly, min_dist=7.8):
    """Split ground-level road polylines so they terminate cleanly before entering track asphalt."""
    out = []
    cur = []
    # Subsample long segments to 8 m for clean cutoff near track edge
    dense = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        d = math.dist(a, b)
        steps = max(1, int(math.ceil(d / 8.0)))
        for s in range(1, steps + 1):
            f = s / steps
            dense.append([round(a[0] + (b[0] - a[0]) * f, 2), round(a[1] + (b[1] - a[1]) * f, 2)])
    for p in dense:
        if dist_to_polyline(p, track_poly, closed=True) >= min_dist:
            cur.append(p)
        else:
            if len(cur) >= 2:
                out.append(cur)
            cur = []
    if len(cur) >= 2:
        out.append(cur)
    return [seg for seg in out if sum(math.dist(a, b) for a, b in zip(seg, seg[1:])) >= 4.0]


def resort_tag(name, btype):
    nl = (name or '').lower()
    for key, tag in (
        ('wynn', 'wynn'), ('encore', 'wynn'),
        ('venetian', 'venetian'), ('palazzo', 'venetian'),
        ('caesars', 'caesars'), ('augustus', 'caesars'), ('octavius', 'caesars'), ('forum', 'caesars'),
        ('bellagio', 'bellagio'),
        ('cosmopolitan', 'cosmo'), ('chelsea tower', 'cosmo'), ('boulevard tower', 'cosmo'),
        ('paris', 'paris'), ('eiffel', 'paris'),
        ('planet hollywood', 'ph'), ('miracle mile', 'ph'),
        ('flamingo', 'flamingo'), ('linq', 'linq'), ('harrah', 'harrahs'),
        ('horseshoe', 'horseshoe'), ('cromwell', 'cromwell'),
        ('treasure island', 'ti'), ('aria', 'aria'), ('veer', 'aria'),
        ('mgm', 'mgm'), ('signature', 'mgm'), ('waldorf', 'waldorf'), ('trump', 'trump'),
    ):
        if key in nl:
            return tag
    if btype in ('parking', 'garage'):
        return 'parking'
    return 'city'


def noaa_solar(lat_deg, lon_deg, jd):
    """Return (azimuth_cw_from_north_deg, elevation_deg) for a Julian Day."""
    t = (jd - 2451545.0) / 36525.0
    l0 = (280.46646 + t * (36000.76983 + 0.0003032 * t)) % 360.0
    m = 357.52911 + t * (35999.05029 - 0.0001537 * t)
    e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)
    m_rad = math.radians(m)
    c = (1.914602 - t * (0.004817 + 0.000014 * t)) * math.sin(m_rad) \
        + (0.019993 - 0.000101 * t) * math.sin(2 * m_rad) \
        + 0.000289 * math.sin(3 * m_rad)
    true_long = l0 + c
    omega = 125.04 - 1934.136 * t
    app_long = true_long - 0.00569 - 0.00478 * math.sin(math.radians(omega))
    eps0 = 23.0 + (26.0 + (21.448 - t * (46.815 + t * (0.00059 - 0.001813 * t))) / 60.0) / 60.0
    eps = eps0 + 0.00256 * math.cos(math.radians(omega))
    decl = math.degrees(math.asin(math.sin(math.radians(eps)) * math.sin(math.radians(app_long))))
    y = math.tan(math.radians(eps / 2.0)) ** 2
    l0_rad = math.radians(l0)
    eot = 4.0 * math.degrees(
        y * math.sin(2 * l0_rad) - 2 * e * math.sin(m_rad)
        + 4 * e * y * math.sin(m_rad) * math.cos(2 * l0_rad)
        - 0.5 * y * y * math.sin(4 * l0_rad) - 1.25 * e * e * math.sin(2 * m_rad)
    )
    utc_min = ((jd + 0.5) % 1.0) * 1440.0
    tst = (utc_min + eot + 4.0 * lon_deg) % 1440.0
    ha = tst / 4.0 - 180.0
    lat_r, decl_r, ha_r = math.radians(lat_deg), math.radians(decl), math.radians(ha)
    cos_z = max(-1.0, min(1.0, math.sin(lat_r) * math.sin(decl_r) + math.cos(lat_r) * math.cos(decl_r) * math.cos(ha_r)))
    zen = math.degrees(math.acos(cos_z))
    el = 90.0 - zen
    sin_z = math.sin(math.radians(zen)) or 1e-6
    cos_az = (math.sin(lat_r) * cos_z - math.sin(decl_r)) / (math.cos(lat_r) * sin_z)
    cos_az = max(-1.0, min(1.0, cos_az))
    az_from_s = math.degrees(math.acos(cos_az))
    az = (180.0 + az_from_s) % 360.0 if ha > 0 else (540.0 - az_from_s) % 360.0
    return round(az, 2), round(el, 2)


def main():
    with gzip.open(OSM_SOURCE, 'rb') as f:
        osm = ET.parse(f).getroot()

    nodes = {
        int(el.attrib['id']): project(float(el.attrib['lon']), float(el.attrib['lat']))
        for el in osm.findall('node')
    }
    ways = {
        int(el.attrib['id']): ([int(nd.attrib['ref']) for nd in el.findall('nd')], tags_of(el))
        for el in osm.findall('way')
    }
    rels = {
        int(el.attrib['id']): (
            [(m.attrib['type'], int(m.attrib['ref']), m.attrib.get('role', '')) for m in el.findall('member')],
            tags_of(el),
        )
        for el in osm.findall('relation')
    }

    # 1. Track centerline (17-turn counter-clockwise Las Vegas Strip Circuit)
    gj = json.loads(CENTERLINE_SOURCE.read_text(encoding='utf-8'))
    raw_coords = gj['features'][0]['geometry']['coordinates']
    if raw_coords[0] == raw_coords[-1]:
        raw_coords = raw_coords[:-1]
    track = [project(lon, lat) for lon, lat in raw_coords]
    assert signed_area(track) > 0, 'Track must run counter-clockwise in [x, n]'
    assert track[1][0] > track[0][0] and track[1][1] > track[0][1], 'Track must start NE on Grand Prix Plaza straight'
    track_len = sum(math.dist(a, b) for a, b in zip(track, track[1:] + track[:1]))
    assert abs(track_len - 6201.0) < 40.0, f'Unexpected track length {track_len:.2f} m'

    # 2. Pit lane (entry -> Grand Prix Plaza straight -> exit, on left/NW of Start/Finish straight)
    pit_refs, _ = ways[PIT_LANE_WAY_ID]
    pit = [nodes[r] for r in pit_refs]
    # Ensure pit runs SW (entry near Harmon/Koval) -> NE (exit after T1)
    if pit[-1][1] < pit[0][1]:
        pit = pit[::-1]
    pit_len = sum(math.dist(a, b) for a, b in zip(pit, pit[1:]))

    # 3. Grand Prix Plaza (Pit Building) 4-corner frame [entry_pit, entry_paddock, exit_paddock, exit_pit]
    gpp_refs, gpp_tags = ways[GRAND_PRIX_PLAZA_ID]
    gpp_pts = [nodes[r] for r in gpp_refs[:-1]]
    p_entry, p_exit = pit[12], pit[13]
    dx, dn = p_exit[0] - p_entry[0], p_exit[1] - p_entry[1]
    axis_len = math.hypot(dx, dn)
    ux, un = dx / axis_len, dn / axis_len
    vx, vn = -un, ux  # inward into paddock (NW, left of NE travel direction)
    # Fit garage front box along the main track-facing wing (exclude rear NW plaza protrusion beyond 35 m depth)
    us = [p[0] * ux + p[1] * un for p in gpp_pts]
    vs = [p[0] * vx + p[1] * vn for p in gpp_pts]
    u0, u1 = min(us) + 2.0, max(us) - 2.0
    v0 = min(vs)
    v1 = v0 + 34.0
    to_xn = lambda u, v: [round(u * ux + v * vx, 2), round(u * un + v * vn, 2)]
    garage = [to_xn(u0, v0), to_xn(u0, v1), to_xn(u1, v1), to_xn(u1, v0)]

    def in_grand_prix_plaza(p):
        cx = sum(q[0] for q in p) / len(p)
        cn = sum(q[1] for q in p) / len(p)
        for q in [*p, (cx, cn)]:
            if pip(q, gpp_pts):
                return True
            u = q[0] * ux + q[1] * un
            v = q[0] * vx + q[1] * vn
            if (u0 - 3.0 <= u <= u1 + 3.0) and (v0 - 3.0 <= v <= v1 + 3.0):
                return True
        return False

    # 4. Hero Landmarks extracted from OSM
    def extract_poly(wid):
        refs, _ = ways[wid]
        pts = [nodes[r] for r in refs[:-1] if r in nodes]
        return pts

    sphere_pts = extract_poly(SPHERE_ID)
    sphere_xs, sphere_ns = [p[0] for p in sphere_pts], [p[1] for p in sphere_pts]
    sphere = {
        'center': [round((min(sphere_xs) + max(sphere_xs)) / 2, 2), round((min(sphere_ns) + max(sphere_ns)) / 2, 2)],
        'radius': round((max(sphere_xs) - min(sphere_xs)) / 2, 2),
        'height': 112.0,
        'polygon': sphere_pts,
    }

    eiffel_pts = extract_poly(EIFFEL_ID)
    eiffel_xs, eiffel_ns = [p[0] for p in eiffel_pts], [p[1] for p in eiffel_pts]
    eiffel = {
        'center': [round((min(eiffel_xs) + max(eiffel_xs)) / 2, 2), round((min(eiffel_ns) + max(eiffel_ns)) / 2, 2)],
        'height': 164.6,
        'polygon': eiffel_pts,
    }

    hr_pts = extract_poly(HIGH_ROLLER_ID)
    hr_xs, hr_ns = [p[0] for p in hr_pts], [p[1] for p in hr_pts]
    high_roller = {
        'center': [round((min(hr_xs) + max(hr_xs)) / 2, 2), round((min(hr_ns) + max(hr_ns)) / 2, 2)],
        'height': 167.6,
        'diameter': 158.5,
        'axisAngle': round(math.atan2(
            max(hr_pts, key=lambda p: p[1])[0] - min(hr_pts, key=lambda p: p[1])[0],
            max(hr_pts, key=lambda p: p[1])[1] - min(hr_pts, key=lambda p: p[1])[1],
        ), 4),
    }

    bellagio_lake = extract_poly(BELLAGIO_LAKE_ID)
    if signed_area(bellagio_lake) < 0:
        bellagio_lake = bellagio_lake[::-1]

    # 5. Buildings (p, h, m, n, k, r)
    excluded_bldgs = {
        GRAND_PRIX_PLAZA_ID, SPHERE_ID, EIFFEL_ID, HIGH_ROLLER_ID, 364846544,
        395437078, 395437079, 1243659189,  # Monorail station hulls rendered with monorail
    }
    buildings = []
    seen_bids = set()

    def add_building(bid, p, t, is_part=False):
        if len(p) < 3 or bid in excluded_bldgs or bid in seen_bids:
            return
        if in_grand_prix_plaza(p):
            return
        cx = sum(q[0] for q in p) / len(p)
        cn = sum(q[1] for q in p) / len(p)
        if not in_bounds(cx, cn):
            return
        area_m2 = abs(signed_area(p))
        btype = t.get('building', '') or t.get('building:part', '') or 'yes'
        if btype in ('shed', 'roof', 'terrace', 'house', 'detached') and area_m2 < 60:
            return
        if area_m2 < 45:
            return
        d_track = min(dist_to_polyline(q, track, closed=True) for q in p)
        raw_h = parse_height(t, area_m2)
        if d_track > 360 and raw_h < 18.0:
            return
        if not is_part and any(dist_to_polyline(q, track, closed=True) < 7.2 for q in p):
            return
        if any(pip(v, p) for v in track[::2]):
            return

        ov = BUILDING_OVERRIDES.get(bid, {})
        name = ov.get('n') or t.get('name:en') or t.get('name', '')
        h = ov.get('h', raw_h)
        raw_mh = t.get('min_height', '').split(' ')[0].replace('m', '').strip()
        m = round(float(raw_mh), 2) if raw_mh.replace('.', '', 1).isdigit() else 0.0
        if h <= m:
            h = round(m + 4.0, 2)
        rtag = ov.get('resort') or resort_tag(name, btype)
        seen_bids.add(bid)
        buildings.append({'id': bid, 'p': p, 'h': h, 'm': m, 'n': name, 'k': btype, 'r': rtag})

    for wid, (refs, t) in ways.items():
        is_part = bool(t.get('building:part'))
        if not (t.get('building') or is_part):
            continue
        if len(refs) < 4 or refs[0] != refs[-1] or any(r not in nodes for r in refs):
            continue
        add_building(wid, [nodes[r] for r in refs[:-1]], t, is_part=is_part)

    for rid, (mems, t) in rels.items():
        if not (t.get('building') or t.get('building:part')):
            continue
        outer_ways = [ways[mid][0] for mt, mid, role in mems if mt == 'way' and (role or 'outer') == 'outer' and mid in ways]
        for ring in build_rings(outer_ways):
            if any(r not in nodes for r in ring):
                continue
            add_building(rid, [nodes[r] for r in ring], t, is_part=bool(t.get('building:part')))
            break

    # Deduplicate coplanar nested OSM building / building:part overlaps to prevent Z-fighting
    b_meta = []
    for b in buildings:
        p = b['p']
        cx = sum(q[0] for q in p) / len(p)
        cn = sum(q[1] for q in p) / len(p)
        b_meta.append((b, abs(signed_area(p)), (cx, cn)))

    kept_buildings = []
    for i, (bi, ai, ci) in enumerate(b_meta):
        drop = False
        podium_top = bi['m']
        for j, (bj, aj, _) in enumerate(b_meta):
            if i == j or aj <= ai * 1.05:
                continue
            if not pip(ci, bj['p']):
                continue
            if abs(bi['h'] - bj['h']) < 2.8 and abs(bi['m'] - bj['m']) < 2.8:
                drop = True
                break
            if bj['h'] <= 34.0 and bi['h'] > bj['h'] + 0.5 and bj['m'] <= bi['m'] + 0.5:
                podium_top = max(podium_top, bj['h'] - 0.3)
        if not drop:
            if podium_top > bi['m']:
                bi['m'] = round(min(podium_top, bi['h'] - 2.0), 2)
            kept_buildings.append(bi)
    buildings = kept_buildings

    # 6. Water & Landscape Areas
    water = [{'id': BELLAGIO_LAKE_ID, 'name': 'Fountains of Bellagio', 'p': bellagio_lake, 'hero': True}]
    areas = []
    for wid, (refs, t) in ways.items():
        if wid == BELLAGIO_LAKE_ID or t.get('building') or t.get('building:part'):
            continue
        if len(refs) < 4 or refs[0] != refs[-1] or any(r not in nodes for r in refs):
            continue
        p = [nodes[r] for r in refs[:-1]]
        cx = sum(q[0] for q in p) / len(p)
        cn = sum(q[1] for q in p) / len(p)
        if not in_bounds(cx, cn, 20.0):
            continue
        area_m2 = round(abs(signed_area(p)), 1)
        if area_m2 < 120:
            continue
        if t.get('natural') == 'water' or t.get('water') or t.get('leisure') == 'swimming_pool':
            if signed_area(p) < 0:
                p = p[::-1]
            water.append({'id': wid, 'name': t.get('name', ''), 'p': p, 'hero': False})
        elif t.get('leisure') == 'golf_course':
            areas.append({'id': wid, 'k': 'golf', 'name': t.get('name', ''), 'p': p})
        elif t.get('golf') in ('fairway', 'green', 'rough'):
            areas.append({'id': wid, 'k': f"golf_{t['golf']}", 'name': '', 'p': p})
        elif t.get('leisure') in ('park', 'garden') or t.get('landuse') in ('grass', 'recreation_ground'):
            areas.append({'id': wid, 'k': 'park', 'name': t.get('name', ''), 'p': p})
        elif t.get('highway') == 'pedestrian' and t.get('area') == 'yes':
            areas.append({'id': wid, 'k': 'plaza', 'name': t.get('name', ''), 'p': p})

    # 7. Roads, Pedestrian Bridges, and Las Vegas Monorail
    roads = []
    raw_bridges = []
    arterial_segs = []
    track_segs = list(zip(track, track[1:] + track[:1]))
    for wid, (refs, t) in ways.items():
        if wid == PIT_LANE_WAY_ID or any(r not in nodes for r in refs):
            continue
        if t.get('highway') == 'raceway':
            continue
        hw = t.get('highway')
        if hw == 'corridor' and t.get('bridge') == 'yes':
            hw = 'footway'
        if hw not in ROAD_WIDTHS or t.get('area') == 'yes':
            continue
        pts = [nodes[r] for r in refs]
        if not any(in_bounds(x, n) for x, n in pts):
            continue
        is_bridge = bool(t.get('bridge') and t.get('bridge') != 'no')
        is_tunnel = bool(t.get('tunnel') and t.get('tunnel') != 'no')
        if is_tunnel:
            continue
        w = ROAD_WIDTHS[hw]
        if t.get('lanes', '').isdigit() and hw in ('trunk', 'primary', 'secondary', 'tertiary', 'unclassified'):
            w = round(max(w, int(t['lanes']) * 3.3 + 1.2), 2)
        for box_seg in clip_polyline_box(pts):
            if is_bridge and hw in ('footway', 'pedestrian'):
                seg_len = sum(math.dist(a, b) for a, b in zip(box_seg, box_seg[1:]))
                if seg_len >= 18.0:
                    raw_bridges.append({'id': wid, 'kind': hw, 'name': t.get('name', ''), 'w': max(w, 4.2), 'p': box_seg})
                continue
            if hw in ('footway', 'steps') and not is_bridge:
                continue  # omit dense unlit sidewalk stubs to keep urban ground clean
            if hw == 'steps':
                continue
            if hw == 'service' and min(dist_to_polyline(q, track, closed=True) for q in box_seg) > 160.0:
                continue
            if hw in ('trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link'):
                arterial_segs.extend(zip(box_seg, box_seg[1:]))
            for clean_seg in clip_outside_track(box_seg, track, min_dist=7.8):
                if sum(math.dist(a, b) for a, b in zip(clean_seg, clean_seg[1:])) < 7.0:
                    continue
                roads.append({
                    'id': wid, 'kind': hw, 'w': w, 'name': t.get('name', ''),
                    'p': clean_seg, 'bridge': is_bridge,
                })

    # Keep only genuine over-street/over-track skybridges (discard internal resort walkway loops)
    cross_targets = track_segs + arterial_segs
    bridges = [
        b for b in raw_bridges
        if any(segments_intersect(a, c, t0, t1) for a, c in zip(b['p'], b['p'][1:]) for t0, t1 in cross_targets)
    ]

    monorail = []
    for wid in MONORAIL_WAY_IDS:
        refs, _ = ways[wid]
        pts = [nodes[r] for r in refs if r in nodes]
        for seg in clip_polyline_box(pts):
            monorail.append({'id': wid, 'p': seg})

    # Solar position for Sat Nov 21 2026 14:30 PST (22:30 UTC): JD = 2461366.4375
    az, el = noaa_solar(LAT0, LON0, 2461366.4375)

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'projection.json').write_text(json.dumps(PROJECTION, indent=2) + '\n', encoding='utf-8')
    payload = {
        'bounds': [XMIN, NMIN, XMAX, NMAX],
        'track': track,
        'pit': pit,
        'garage': garage,
        'landmarks': {
            'sphere': sphere,
            'eiffel': eiffel,
            'highRoller': high_roller,
        },
        'water': water,
        'areas': areas,
        'buildings': buildings,
        'roads': roads,
        'bridges': bridges,
        'monorail': monorail,
        'solar': {'az': az, 'el': el, 'utc': '2026-11-21T22:30:00Z'},
    }
    (OUT / 'map-data.json').write_text(json.dumps(payload, separators=(',', ':')) + '\n', encoding='utf-8')

    print(
        f'Generated vegas data: track={len(track)} pts ({track_len:.1f} m), '
        f'pit={len(pit)} pts ({pit_len:.1f} m), garage={garage}, '
        f'buildings={len(buildings)}, water={len(water)}, areas={len(areas)}, '
        f'roads={len(roads)}, bridges={len(bridges)}, monorail={len(monorail)}, '
        f'solar=az:{az} el:{el}'
    )


if __name__ == '__main__':
    main()
