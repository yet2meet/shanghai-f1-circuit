"""OSM XML loading, multipolygon ring stitching, and tag height/width extraction."""
import gzip
import xml.etree.ElementTree as ET


def tags_of(el):
    """Extract {k: v} tag dictionary from an OSM XML element."""
    return {t.attrib['k']: t.attrib['v'] for t in el.findall('tag')}


def parse_osm_gz(osm_path, project_fn, with_node_tags=False):
    """
    Parse gzipped OSM XML and project node coordinates via project_fn(lon, lat).
    Returns (nodes, ways, rels) or (nodes, node_tags, ways, rels) when with_node_tags=True.
    """
    with gzip.open(osm_path, 'rb') as f:
        osm = ET.parse(f).getroot()

    nodes = {}
    node_tags = {}
    for el in osm.findall('node'):
        nid = int(el.attrib['id'])
        nodes[nid] = project_fn(float(el.attrib['lon']), float(el.attrib['lat']))
        if with_node_tags:
            t = tags_of(el)
            if t:
                node_tags[nid] = t

    ways = {
        int(el.attrib['id']): (
            [int(nd.attrib['ref']) for nd in el.findall('nd')],
            tags_of(el),
        )
        for el in osm.findall('way')
    }
    rels = {
        int(el.attrib['id']): (
            [(m.attrib['type'], int(m.attrib['ref']), m.attrib.get('role', '')) for m in el.findall('member')],
            tags_of(el),
        )
        for el in osm.findall('relation')
    }
    if with_node_tags:
        return nodes, node_tags, ways, rels
    return nodes, ways, rels


def stitch_rings(way_refs_list):
    """Stitch closed or open OSM member ways from both ends into closed node-id rings."""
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


def build_rings(way_seqs):
    """Forward-chaining ring stitcher matching Melbourne/Vegas lake & area multipolygons."""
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


def parse_building_height(tags, area_m2, default_heights, *, lv_mul=3.4, lv_add=0.8, area_tiers):
    """
    Resolve building height from explicit OSM `height`, `building:levels`, `default_heights`,
    or area-tier fallbacks `(threshold_m2, height)`.
    """
    raw_h = tags.get('height', '').split(' ')[0].replace('m', '').strip()
    if raw_h.replace('.', '', 1).isdigit():
        return round(float(raw_h), 2)
    raw_lv = tags.get('building:levels', '').split(';')[0].strip()
    if raw_lv.replace('.', '', 1).isdigit():
        return round(float(raw_lv) * lv_mul + lv_add, 2)
    btype = tags.get('building', '') or tags.get('building:part', '')
    if btype in default_heights:
        return default_heights[btype]
    for max_area, fallback_h in area_tiers:
        if area_m2 < max_area:
            return fallback_h
    return area_tiers[-1][1]
