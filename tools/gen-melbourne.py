#!/usr/bin/env python3
"""Rebuild Melbourne Albert Park's site data from the retained OSM & circuit extracts.

Run: python -X utf8 tools/gen-melbourne.py
Outputs:
  src/circuits/melbourne/projection.json
  src/circuits/melbourne/map-data.json
"""
import gzip
import json
import math
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / 'tools' / 'osm-raw-melbourne'
OSM_SOURCE = RAW_DIR / 'venue.osm.gz'
CENTERLINE_SOURCE = RAW_DIR / 'au-1953.geojson'
OUT = ROOT / 'src' / 'circuits' / 'melbourne'

# Projection aligned with src/satellite.js (-500 + (de - M[0]), 25 + (dn - M[1])).
LAT0, LON0, R = -37.8497, 144.968, 6371000
PROJECTION = dict(LAT0=LAT0, R=R, lon0=LON0, M=[-500, 25], r=[1, 0], d=[0, 1])
KY = math.pi / 180 * R
KX = KY * math.cos(math.radians(LAT0))

# Venue scene bounding box [xmin, nmin, xmax, nmax] covering Albert Park & perimeter streets.
XMIN, NMIN, XMAX, NMAX = -820.0, -880.0, 1180.0, 1585.0
CIRCUIT_REL_ID = 280443
LAKE_REL_ID = 346429
PARK_WAY_ID = 15865305
PIT_LANE_WAY_ID = 28119448
PIT_BUILDING_IDS = (993669986, 321789097, 321789093, 321789092, 321789094, 321789095)
PIT_PART_IDS = (993669985, 321789096, 1368388402, 1368388403, 1368388404, 1368388405, 1368388406, 1368388407)

ROAD_WIDTHS = {
    'trunk': 16.0, 'trunk_link': 8.0,
    'primary': 14.0, 'primary_link': 7.5,
    'secondary': 11.0, 'secondary_link': 7.0,
    'tertiary': 9.0, 'tertiary_link': 6.5,
    'unclassified': 7.0, 'residential': 6.0,
    'service': 4.5, 'pedestrian': 5.0,
    'footway': 2.4, 'cycleway': 2.6, 'path': 1.8, 'steps': 2.2, 'track': 3.0,
}

DEFAULT_HEIGHTS = {
    'apartments': 24.0, 'hotel': 28.0, 'office': 18.0, 'commercial': 12.0,
    'retail': 6.5, 'school': 9.0, 'hospital': 20.0, 'stadium': 14.0,
    'grandstand': 12.0, 'sports_centre': 11.0, 'sports_hall': 11.0,
    'pavilion': 6.0, 'clubhouse': 7.0, 'house': 5.5, 'semidetached_house': 5.5,
    'terrace': 6.5, 'residential': 8.0, 'shed': 3.2, 'toilets': 3.4,
    'kiosk': 3.5, 'shelter': 3.4, 'roof': 5.5, 'bridge': 7.5, 'military': 8.0,
}

# Known park buildings whose OSM footprint lacks a name or has an anomalous tag.
BUILDING_OVERRIDES = {
    154881920: {'n': 'Melbourne Sports & Aquatic Centre (MSAC)', 'k': 'sports_centre'},
    321791822: {'n': 'MSAC Canopy', 'k': 'roof', 'm': 5.5, 'h': 10.0},
    58946757: {'n': 'MSAC Multi-Storey Car Park', 'k': 'parking'},
    321791693: {'n': 'MSAC East Hall', 'k': 'roof', 'm': 7.0, 'h': 11.0},
    321791694: {'n': 'MSAC Aquatic Roof', 'k': 'roof', 'm': 13.0, 'h': 17.0},
    321791696: {'n': 'MSAC Main Aquatic Hall', 'k': 'roof', 'm': 13.0, 'h': 17.0},
    26811631: {'n': 'Albert Park Golf Course Clubhouse', 'k': 'clubhouse'},
    26812017: {'n': 'The Point Restaurant', 'k': 'restaurant', 'h': 7.5},  # OSM has bogus levels=11
    45381088: {'n': 'Lakeside Stadium West Grandstand', 'k': 'grandstand'},
    154181818: {'n': 'Lakeside Stadium North Stand', 'k': 'grandstand'},
    619251112: {'n': 'Victorian Institute of Sport', 'k': 'sports_centre'},
    1135836112: {'n': 'CombatAus National Performance Centre', 'k': 'sports_centre'},
    208150113: {'n': 'Albert Park Boathouse', 'k': 'boathouse'},
    205284426: {'n': 'Albert Park Yacht Club', 'k': 'boathouse'},
    45380085: {'n': 'Carousel Lakeside', 'k': 'pavilion'},
    45390514: {'n': 'Albert Park Driving Range Pavilion', 'k': 'pavilion'},
    698804415: {'n': 'Albert Park Sports Pavilion', 'k': 'pavilion'},
    340058998: {'n': 'Albert Park Sports Centre', 'k': 'sports_centre'},
    1380183873: {'n': 'Junction Oval Pavilion', 'k': 'pavilion'},
    733176937: {'n': 'Junction Oval Grandstand', 'k': 'grandstand'},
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


def dist_to_polyline(pt, poly, closed=False):
    pairs = zip(poly, poly[1:] + poly[:1]) if closed else zip(poly, poly[1:])
    return min(seg_dist(pt, a, b) for a, b in pairs)


def cross2(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def segments_intersect(a, b, c, d):
    return cross2(a, b, c) * cross2(a, b, d) < 0 and cross2(c, d, a) * cross2(c, d, b) < 0


def line_intersection(a, b, c, d):
    x1, y1 = a; x2, y2 = b; x3, y3 = c; x4, y4 = d
    denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(denom) < 1e-9:
        return None
    px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / denom
    py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / denom
    return [round(px, 2), round(py, 2)]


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
        return round(float(raw_lv) * 3.4 + 0.8, 2)
    btype = t.get('building', '') or t.get('building:part', '')
    if btype in DEFAULT_HEIGHTS:
        return DEFAULT_HEIGHTS[btype]
    if area_m2 < 100:
        return 4.2
    if area_m2 < 500:
        return 6.8
    return 9.5


def main():
    with gzip.open(OSM_SOURCE, 'rb') as f:
        osm = ET.parse(f).getroot()

    nodes = {}
    node_tags = {}
    for el in osm.findall('node'):
        nid = int(el.attrib['id'])
        nodes[nid] = project(float(el.attrib['lon']), float(el.attrib['lat']))
        t = tags_of(el)
        if t:
            node_tags[nid] = t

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

    # 1. Track centerline (2022+ 14-turn clockwise Albert Park Grand Prix Circuit)
    gj = json.loads(CENTERLINE_SOURCE.read_text(encoding='utf-8'))
    raw_coords = gj['features'][0]['geometry']['coordinates']
    if raw_coords[0] == raw_coords[-1]:
        raw_coords = raw_coords[:-1]
    track = [project(lon, lat) for lon, lat in raw_coords]
    assert signed_area(track) < 0, 'Track must run clockwise in [x, n]'
    assert track[1][1] > track[0][1] and track[1][0] < track[0][0], 'Track must start northbound/NW on Pit Straight'
    track_len = sum(math.dist(a, b) for a, b in zip(track, track[1:] + track[:1]))
    assert abs(track_len - 5278.0) < 20.0, f'Unexpected track length {track_len:.2f} m'
    track_segs = list(zip(track, track[1:] + track[:1]))

    # Track ways belonging to OSM Relation 280443 (used to tag road segments coincident with circuit)
    circuit_rel_ways = {mid for mt, mid, role in rels[CIRCUIT_REL_ID][0] if mt == 'way' and role != 'pit_lane'}

    # 2. Pit lane (entry -> garage apron -> exit on east/inside of Pit Straight)
    pit_refs, _ = ways[PIT_LANE_WAY_ID]
    pit = [nodes[r] for r in pit_refs]
    pit_len = sum(math.dist(a, b) for a, b in zip(pit, pit[1:]))
    # Ensure pit runs entry (SE) -> exit (NW)
    if pit[-1][1] < pit[0][1]:
        pit = pit[::-1]

    # 3. Pit Building 4-corner polygon [entry_pit, entry_paddock, exit_paddock, exit_pit]
    pit_bldg_pts = []
    for wid in PIT_BUILDING_IDS:
        pit_bldg_pts.extend(nodes[r] for r in ways[wid][0][:-1])
    p_entry, p_exit = pit[12], pit[13]
    dx, dn = p_exit[0] - p_entry[0], p_exit[1] - p_entry[1]
    axis_len = math.hypot(dx, dn)
    ux, un = dx / axis_len, dn / axis_len
    vx, vn = un, -ux  # inward into paddock (NE)
    us = [p[0] * ux + p[1] * un for p in pit_bldg_pts]
    vs = [p[0] * vx + p[1] * vn for p in pit_bldg_pts]
    u0, u1 = min(us), max(us)
    v0, v1 = min(vs), max(vs)
    to_xn = lambda u, v: [round(u * ux + v * vx, 2), round(u * un + v * vn, 2)]
    garage = [to_xn(u0, v0), to_xn(u0, v1), to_xn(u1, v1), to_xn(u1, v0)]

    # 4. Albert Park Lake (outer + island holes)
    lake_mems, _ = rels[LAKE_REL_ID]
    outer_rings = build_rings([ways[mid][0] for mt, mid, role in lake_mems if mt == 'way' and role == 'outer'])
    inner_rings = build_rings([ways[mid][0] for mt, mid, role in lake_mems if mt == 'way' and role == 'inner'])
    assert len(outer_rings) == 1 and len(inner_rings) >= 1, 'Unexpected lake multipolygon topology'
    lake_outer = [nodes[r] for r in outer_rings[0]]
    lake_holes = [[nodes[r] for r in ring] for ring in inner_rings]
    # Ensure outer is CCW (>0) and holes are CW (<0)
    if signed_area(lake_outer) < 0:
        lake_outer = lake_outer[::-1]
    lake_holes = [h[::-1] if signed_area(h) > 0 else h for h in lake_holes]
    lake = {'outer': lake_outer, 'holes': lake_holes}

    park_poly = [nodes[r] for r in ways[PARK_WAY_ID][0][:-1] if r in nodes]
    fawkner_poly = [nodes[r] for r in ways[12273713][0][:-1] if r in nodes] if 12273713 in ways else []

    CANTERBURY_DENOM = math.hypot(1.0, -0.8822)

    def in_fawkner_exclusion(x, n):
        dx_sk = x - (-0.2902 * n + 1096.1)
        return (bool(fawkner_poly) and pip((x, n), fawkner_poly)) or (
            (n > 440.0 and dx_sk > 150.0) or (n > 1360.0 and dx_sk > 115.0)
        )

    def d_canterbury_ne(x, n):
        return (x - (-0.8822 * n - 199.5)) / CANTERBURY_DENOM

    def in_sw_grid_exclusion(x, n):
        return d_canterbury_ne(x, n) < -65.0

    def in_north_sprawl_exclusion(x, n):
        return n > 1450.0 and x < 210.0

    def is_excluded_zone(x, n):
        return in_fawkner_exclusion(x, n) or in_sw_grid_exclusion(x, n) or in_north_sprawl_exclusion(x, n)

    def clip_polyline_halfplane(pts, fn):
        if len(pts) < 2:
            return []
        pieces = []
        cur = []
        for i in range(len(pts)):
            p = pts[i]
            v = fn(p[0], p[1])
            if i == 0:
                if v >= 0.0:
                    cur.append(p)
                continue
            p0 = pts[i - 1]
            v0 = fn(p0[0], p0[1])
            if (v0 >= 0.0) != (v >= 0.0):
                t = v0 / (v0 - v)
                ix = round(p0[0] + (p[0] - p0[0]) * t, 2)
                in_ = round(p0[1] + (p[1] - p0[1]) * t, 2)
                mid = [ix, in_]
                if v0 >= 0.0:
                    cur.append(mid)
                    if len(cur) >= 2:
                        pieces.append(cur)
                    cur = []
                else:
                    cur = [mid, p]
            elif v >= 0.0:
                cur.append(p)
        if len(cur) >= 2:
            pieces.append(cur)
        return [
            seg for seg in pieces
            if sum(math.dist(a, b) for a, b in zip(seg, seg[1:])) >= 4.0
        ]

    # Helper to build polygons from way or multipolygon relation
    def poly_geoms(refs_list):
        return [[nodes[r] for r in ring if r in nodes] for ring in refs_list]

    # 5. Piers around Albert Park Lake
    piers = []
    for wid, (refs, t) in ways.items():
        if t.get('man_made') not in ('pier', 'jetty') or len(refs) < 4 or refs[0] != refs[-1]:
            continue
        if any(r not in nodes for r in refs):
            continue
        p = [nodes[r] for r in refs[:-1]]
        cx = sum(q[0] for q in p) / len(p)
        cn = sum(q[1] for q in p) / len(p)
        if in_bounds(cx, cn) and pip((cx, cn), park_poly):
            piers.append({'id': wid, 'name': t.get('name', ''), 'p': p})

    # 6. Buildings (p, h, m, n, k)
    excluded_bldgs = set(PIT_BUILDING_IDS) | set(PIT_PART_IDS)
    buildings = []
    seen_bldg_ids = set()

    def add_building(bid, p, t, is_part=False):
        if len(p) < 3 or bid in excluded_bldgs or bid in seen_bldg_ids:
            return
        cx = sum(q[0] for q in p) / len(p)
        cn = sum(q[1] for q in p) / len(p)
        if not in_bounds(cx, cn):
            return
        in_park = pip((cx, cn), park_poly)
        d_track = min(dist_to_polyline(q, track, closed=True) for q in p)
        area_m2 = abs(signed_area(p))
        # Outside the park, keep buildings near the circuit/park perimeter or tall skyline buildings.
        btype = t.get('building', '')
        raw_h = parse_height(t, area_m2)
        if not in_park:
            if is_excluded_zone(cx, cn):
                return
            if btype in ('shed', 'garage', 'garages') or area_m2 < 45:
                return
            if d_track > 280 and raw_h < 14.0:
                return
        # Skip if building overlaps track asphalt or pit lane
        if not is_part and any(dist_to_polyline(q, track, closed=True) < 8.0 for q in p):
            return
        if any(pip(v, p) for v in track[::3]):
            return

        ov = BUILDING_OVERRIDES.get(bid, {})
        name = ov.get('n') or t.get('name:en') or t.get('name', '')
        kind = ov.get('k') or (t.get('building:part') if is_part else None) or btype or 'yes'
        if kind == 'yes' and t.get('golf'):
            kind = t['golf']
        if kind == 'yes' and t.get('leisure'):
            kind = t['leisure']
        h = ov.get('h', raw_h)
        raw_mh = t.get('min_height', '').split(' ')[0].replace('m', '').strip()
        m = ov.get('m', round(float(raw_mh), 2) if raw_mh.replace('.', '', 1).isdigit() else 0.0)
        if kind == 'roof' and m == 0.0 and h > 4.5:
            m = round(h - 0.8, 2)
        if h <= m:
            h = round(m + 3.0, 2)
        seen_bldg_ids.add(bid)
        buildings.append({'id': bid, 'p': p, 'h': h, 'm': m, 'n': name, 'k': kind})

    # Pre-check building:part centroids for buildings other than MSAC (where base hull + roof vaults coexist)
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

    # 7. Areas (parks, golf fairways/greens/tees/bunkers/rough, woods/scrub, grass, pitches, parking, paved)
    areas = []
    woods = []

    def area_kind(t):
        if t.get('golf') in ('fairway', 'green', 'tee', 'bunker', 'rough'):
            return f"golf_{t['golf']}"
        if t.get('natural') in ('wood', 'scrub') or t.get('landuse') == 'forest':
            return 'wood'
        if t.get('natural') == 'sand':
            return 'sand'
        if t.get('natural') == 'water' or t.get('water'):
            return 'water'
        if t.get('leisure') == 'golf_course':
            return 'golf_course'
        if t.get('leisure') in ('park', 'garden'):
            return 'park'
        if t.get('leisure') == 'stadium':
            return 'stadium'
        if t.get('leisure') in ('pitch', 'track', 'sports_centre', 'playground', 'swimming_pool'):
            return t['leisure']
        if t.get('landuse') in ('grass', 'meadow', 'recreation_ground'):
            return 'grass'
        if t.get('amenity') == 'parking' and not t.get('building'):
            return 'parking'
        if t.get('area:highway') or (t.get('highway') == 'pedestrian' and t.get('area') == 'yes'):
            return 'paved'
        return None

    for wid, (refs, t) in ways.items():
        if wid == PARK_WAY_ID or wid == 12273713 or t.get('building') or t.get('building:part'):
            continue
        if len(refs) < 4 or refs[0] != refs[-1] or any(r not in nodes for r in refs):
            continue
        k = 'grass' if wid == 23704337 else area_kind(t)
        if not k:
            continue
        p = [nodes[r] for r in refs[:-1]]
        if not any(in_bounds(x, n, 40.0) for x, n in p):
            continue
        cx_a = sum(q[0] for q in p) / len(p)
        cn_a = sum(q[1] for q in p) / len(p)
        if is_excluded_zone(cx_a, cn_a):
            continue
        area_m2 = round(abs(signed_area(p)), 1)
        if area_m2 < 8.0:
            continue
        entry = {'id': wid, 'k': k, 'p': p, 'name': t.get('name', '')}
        areas.append((area_m2, entry))
        if k == 'wood':
            woods.append({'id': wid, 'k': t.get('natural') or 'forest', 'p': p})

    for rid, (mems, t) in rels.items():
        if rid == LAKE_REL_ID or t.get('building'):
            continue
        k = 'grass' if wid == 23704337 else area_kind(t)
        if not k:
            continue
        outers = build_rings([ways[mid][0] for mt, mid, role in mems if mt == 'way' and (role or 'outer') == 'outer' and mid in ways])
        inners = build_rings([ways[mid][0] for mt, mid, role in mems if mt == 'way' and role == 'inner' and mid in ways])
        for o_refs in outers:
            if any(r not in nodes for r in o_refs):
                continue
            o_pts = [nodes[r] for r in o_refs]
            if not any(in_bounds(x, n, 40.0) for x, n in o_pts):
                continue
            cx_o = sum(q[0] for q in o_pts) / len(o_pts)
            cn_o = sum(q[1] for q in o_pts) / len(o_pts)
            if is_excluded_zone(cx_o, cn_o):
                continue
            holes = [
                [nodes[r] for r in ir]
                for ir in inners
                if all(r in nodes for r in ir) and pip(nodes[ir[0]], o_pts)
            ]
            area_m2 = round(abs(signed_area(o_pts)), 1)
            entry = {'id': rid, 'k': k, 'p': o_pts, 'name': t.get('name', '')}
            if holes:
                entry['holes'] = holes
            areas.append((area_m2, entry))
            if k == 'wood':
                woods.append({'id': rid, 'k': t.get('natural') or 'forest', 'p': o_pts})

    # Include Albert Park outer boundary as base park polygon, sorted largest first
    areas.append((round(abs(signed_area(park_poly)), 1), {'id': PARK_WAY_ID, 'k': 'park', 'p': park_poly, 'name': 'Albert Park'}))
    areas.sort(key=lambda item: -item[0])
    areas_out = [entry for _, entry in areas]

    # 8. Roads, bridges, crossings, gates, walkLinks
    roads = []
    bridges = []
    crossings = []
    walk_endpoints = []  # (point, way_id, is_walk)
    walk_segments = []

    for wid, (refs, t) in ways.items():
        if wid == PIT_LANE_WAY_ID or any(r not in nodes for r in refs):
            continue
        if t.get('disused:highway') == 'raceway' and not t.get('highway'):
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
        w = ROAD_WIDTHS[hw]
        raw_w = t.get('width', '').split(' ')[0].replace('m', '').strip()
        if raw_w.replace('.', '', 1).isdigit() and 1.0 <= float(raw_w) <= 30.0:
            w = round(float(raw_w), 2)
        elif t.get('lanes', '').isdigit() and hw in ('trunk', 'primary', 'secondary', 'tertiary', 'unclassified'):
            w = round(max(w, int(t['lanes']) * 3.4 + 1.5), 2)

        on_track = wid in circuit_rel_ways
        name = t.get('name', '')
        if on_track:
            sub_polys = [pts]
        else:
            sw_kept = clip_polyline_halfplane(pts, lambda x, n: d_canterbury_ne(x, n) + 65.0)
            sub_polys = [
                seg for piece in sw_kept
                for seg in clip_polyline_halfplane(piece, lambda x, n: NMAX - n)
            ]
        for sub in sub_polys:
            if not on_track:
                f_hits = sum(1 for x, n in sub if in_fawkner_exclusion(x, n) or in_north_sprawl_exclusion(x, n))
                mid_pt = sub[len(sub) // 2]
                if f_hits * 2 >= len(sub) or in_fawkner_exclusion(*mid_pt) or in_north_sprawl_exclusion(*mid_pt):
                    continue
            entry = {
                'id': wid, 'kind': hw, 'w': w, 'name': name, 'p': sub,
                'tunnel': is_tunnel, 'bridge': is_bridge, 'onTrack': on_track,
            }
            roads.append(entry)

            if is_bridge:
                bridges.append({'id': wid, 'kind': hw, 'name': name, 'w': w, 'p': sub})

            if hw in ('footway', 'cycleway', 'path', 'pedestrian', 'steps'):
                walk_endpoints.append((sub[0], wid, True))
                walk_endpoints.append((sub[-1], wid, True))
                walk_segments.extend(zip(sub, sub[1:]))
            elif hw in ('service', 'unclassified', 'tertiary', 'primary', 'residential') and not on_track:
                walk_endpoints.append((sub[0], wid, False))
                walk_endpoints.append((sub[-1], wid, False))

            # Detect crossings where non-circuit roads/footways/tunnels/bridges cross the track
            if not on_track:
                hit_pts = []
                for a, b in zip(sub, sub[1:]):
                    for c, d in track_segs:
                        if segments_intersect(a, b, c, d):
                            inter = line_intersection(a, b, c, d)
                            if inter:
                                hit_pts.append(inter)
                if hit_pts:
                    ctype = 'tunnel' if is_tunnel else 'bridge' if is_bridge else 'at_grade'
                    crossings.append({
                        'id': wid, 'kind': hw, 'type': ctype, 'name': name,
                        'at': hit_pts[0], 'p': sub,
                    })

    # 9. Gates / spectator & park entrance nodes
    gates = []
    for nid, t in sorted(node_tags.items()):
        x, n = nodes[nid]
        if not in_bounds(x, n):
            continue
        is_gate = (
            t.get('barrier') in ('gate', 'entrance', 'turnstile')
            or t.get('entrance') in ('yes', 'main')
            or 'gate' in t.get('name', '').lower()
        )
        if not is_gate:
            continue
        # Keep park/venue gates (inside park or within 260 m of track, skipping Queens Rd apartment doors)
        if t.get('addr:street', '').startswith('Queens ') and not t.get('barrier'):
            continue
        if not pip((x, n), park_poly) and (dist_to_polyline((x, n), track, closed=True) > 260 or is_excluded_zone(x, n)):
            continue
        gates.append({
            'id': nid,
            'p': [x, n],
            'kind': t.get('barrier') or ('entrance_' + t.get('entrance', 'yes')),
            'name': t.get('name', ''),
        })

    # 10. WalkLinks: connect gate nodes to nearest footpath vertex (without crossing the track)
    walk_nodes = [pt for pt, _, is_walk in walk_endpoints if is_walk]
    walk_links = []
    seen_links = set()
    for g in gates:
        gp = g['p']
        if not walk_nodes:
            continue
        best = min(walk_nodes, key=lambda q: math.dist(gp, q))
        d = math.dist(gp, best)
        if 0.5 < d <= 45.0 and not any(segments_intersect(gp, best, c, d2) for c, d2 in track_segs):
            key = (tuple(gp), tuple(best))
            if key not in seen_links:
                seen_links.add(key)
                walk_links.append([gp, best])

    # 11. Trees and tree rows from OSM
    trees = []
    bldg_polys = [b['p'] for b in buildings] + [garage]
    for nid, t in sorted(node_tags.items()):
        if t.get('natural') != 'tree':
            continue
        pt = nodes[nid]
        if not in_bounds(pt[0], pt[1]) or is_excluded_zone(pt[0], pt[1]):
            continue
        if dist_to_polyline(pt, track, closed=True) < 10.5 or dist_to_polyline(pt, pit, closed=False) < 7.0:
            continue
        if pip(pt, lake_outer) and not any(pip(pt, h) for h in lake_holes):
            continue
        if any(pip(pt, bp) for bp in bldg_polys):
            continue
        trees.append(pt)

    tree_rows = []
    for wid, (refs, t) in ways.items():
        if t.get('natural') != 'tree_row' or any(r not in nodes for r in refs):
            continue
        pts = [nodes[r] for r in refs]
        if any(in_bounds(x, n) for x, n in pts):
            for piece in clip_polyline_halfplane(pts, lambda x, n: d_canterbury_ne(x, n) + 65.0):
                for sub in clip_polyline_halfplane(piece, lambda x, n: NMAX - n):
                    f_hits = sum(1 for x, n in sub if in_fawkner_exclusion(x, n) or in_north_sprawl_exclusion(x, n))
                    mid_pt = sub[len(sub) // 2]
                    if f_hits * 2 < len(sub) and not in_fawkner_exclusion(*mid_pt) and not in_north_sprawl_exclusion(*mid_pt):
                        tree_rows.append({'id': wid, 'p': sub})

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'projection.json').write_text(
        json.dumps(PROJECTION, ensure_ascii=False, separators=(',', ':')) + '\n',
        encoding='utf-8',
    )
    map_data = {
        'bounds': [XMIN, NMIN, XMAX, NMAX],
        'track': track,
        'pit': pit,
        'garage': garage,
        'lake': lake,
        'piers': piers,
        'buildings': buildings,
        'areas': areas_out,
        'roads': roads,
        'walkLinks': walk_links,
        'crossings': crossings,
        'bridges': bridges,
        'gates': gates,
        'trees': trees,
        'treeRows': tree_rows,
        'woods': woods,
    }
    (OUT / 'map-data.json').write_text(
        json.dumps(map_data, ensure_ascii=False, separators=(',', ':')) + '\n',
        encoding='utf-8',
    )

    print(f'Track: {len(track)} pts, length={track_len:.2f} m (FIA 5278 m, diff={track_len - 5278.0:+.2f} m)')
    print(f'Pit: {len(pit)} pts, length={pit_len:.2f} m; garage={garage}')
    print(f'Lake: {len(lake_outer)} outer pts, {len(lake_holes)} holes {[len(h) for h in lake_holes]}')
    print(f'Buildings: {len(buildings)}, Piers: {len(piers)}, Areas: {len(areas_out)}, Woods: {len(woods)}')
    print(f'Roads: {len(roads)}, WalkLinks: {len(walk_links)}, Crossings: {len(crossings)}, Bridges: {len(bridges)}, Gates: {len(gates)}')
    print(f'Trees: {len(trees)}, TreeRows: {len(tree_rows)}')


if __name__ == '__main__':
    main()
