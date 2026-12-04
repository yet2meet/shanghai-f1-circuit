#!/usr/bin/env python3
"""Download Red Bull Ring (Spielberg) OpenStreetMap XML extract and bacinger centerline."""
import gzip
import json
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent
OUT_GZ = OUT_DIR / 'venue.osm.gz'
GEOJSON_OUT = OUT_DIR / 'at-1969.geojson'

# bbox covering Red Bull Ring + surrounding Styrian valley hills, parking, roads & Spielberg edge
W, S, E, N = 14.7420, 47.2100, 14.7840, 47.2360
OVERPASS_QUERY = (
    f'[out:xml][timeout:90][bbox:{S},{W},{N},{E}];'
    f'(node;way;relation["type"="multipolygon"];relation["route"="raceway"];);'
    f'out body;>;out skel qt;'
)


def curl_get(url, post_data=None, max_time=240):
    cmd = ['curl.exe', '-sS', '-L', '--compressed', '--max-time', str(max_time), '-A', 'shanghai-f1-circuit-viewer/1.0']
    if post_data is not None:
        cmd += ['--data-urlencode', f'data={post_data}']
    cmd.append(url)
    res = subprocess.run(cmd, capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f'curl exit {res.returncode}: {res.stderr.decode("utf-8", errors="replace").strip()}')
    return res.stdout


def parse_and_validate(raw, label, min_nodes=500, min_ways=100):
    head = raw[:512].decode('utf-8', errors='replace').lstrip()
    if head.startswith('<!DOCTYPE') or '<html' in head.lower() or not head.startswith('<?xml'):
        raise ValueError(f'Non-XML response from {label}: {head[:160]!r}')
    root = ET.fromstring(raw)
    if root.tag != 'osm':
        raise ValueError(f'Unexpected root tag {root.tag!r} from {label}')
    nodes = len(root.findall('node'))
    ways = len(root.findall('way'))
    rels = len(root.findall('relation'))
    if nodes < min_nodes or ways < min_ways:
        raise ValueError(f'Insufficient OSM data from {label}: {nodes} nodes, {ways} ways')
    return root, nodes, ways, rels


def fetch_tiled_osm_api(grid=3):
    """Fetch grid x grid tiles from OSM API 0.6 and merge into a single valid <osm> XML."""
    merged_nodes, merged_ways, merged_rels = {}, {}, {}
    dw = (E - W) / grid
    ds = (N - S) / grid
    idx = 0
    total = grid * grid
    for iy in range(grid):
        for ix in range(grid):
            idx += 1
            tw = W + ix * dw
            te = W + (ix + 1) * dw
            ts = S + iy * ds
            tn = S + (iy + 1) * ds
            url = f'https://api.openstreetmap.org/api/0.6/map?bbox={tw:.6f},{ts:.6f},{te:.6f},{tn:.6f}'
            print(f'  Tile {idx}/{total}: {url}', flush=True)
            raw = curl_get(url, max_time=150)
            root, nn, nw, nr = parse_and_validate(raw, f'OSM API tile {idx}', min_nodes=10, min_ways=1)
            print(f'    -> {nn} nodes, {nw} ways, {nr} rels', flush=True)
            for el in root.findall('node'):
                merged_nodes[el.attrib['id']] = el
            for el in root.findall('way'):
                merged_ways[el.attrib['id']] = el
            for el in root.findall('relation'):
                merged_rels[el.attrib['id']] = el
    if len(merged_nodes) < 500 or len(merged_ways) < 100:
        raise ValueError(f'Merged OSM too small: {len(merged_nodes)} nodes, {len(merged_ways)} ways')
    out_root = ET.Element('osm', {'version': '0.6', 'generator': f'fetch_osm.py (OSM API 0.6 {grid}x{grid})'})
    ET.SubElement(out_root, 'bounds', {'minlat': str(S), 'minlon': str(W), 'maxlat': str(N), 'maxlon': str(E)})
    for el in merged_nodes.values():
        out_root.append(el)
    for el in merged_ways.values():
        out_root.append(el)
    for el in merged_rels.values():
        out_root.append(el)
    raw = ET.tostring(out_root, encoding='utf-8', xml_declaration=True)
    return raw, len(merged_nodes), len(merged_ways), len(merged_rels)


def download_osm():
    try:
        print('Trying OSM API 0.6 (3x3 tiled)...', flush=True)
        raw, nn, nw, nr = fetch_tiled_osm_api(grid=3)
        with gzip.open(OUT_GZ, 'wb', compresslevel=9) as f:
            f.write(raw)
        print(f'  Saved {OUT_GZ} ({OUT_GZ.stat().st_size} bytes gz): {nn} nodes, {nw} ways, {nr} rels', flush=True)
        return 'OSM API 0.6 (3x3 tiled)', 'https://api.openstreetmap.org/api/0.6/map'
    except Exception as exc:
        print(f'  3x3 tiled OSM API failed: {exc}', flush=True)

    overpass_mirrors = [
        ('Overpass DE', 'https://overpass-api.de/api/interpreter'),
        ('Overpass FR', 'https://overpass.openstreetmap.fr/api/interpreter'),
        ('Overpass PrivateCoffee', 'https://overpass.private.coffee/api/interpreter'),
        ('Overpass Kumi', 'https://overpass.kumi.systems/api/interpreter'),
    ]
    for label, url in overpass_mirrors:
        print(f'Trying {label}: {url}', flush=True)
        try:
            raw = curl_get(url, post_data=OVERPASS_QUERY, max_time=90)
            _, nn, nw, nr = parse_and_validate(raw, label)
            with gzip.open(OUT_GZ, 'wb', compresslevel=9) as f:
                f.write(raw)
            print(f'  Saved {OUT_GZ} ({OUT_GZ.stat().st_size} bytes gz): {nn} nodes, {nw} ways, {nr} rels', flush=True)
            return label, url
        except Exception as exc:
            print(f'  Failed {label}: {exc}', flush=True)
    raise RuntimeError('All OSM download sources failed')


def download_bacinger():
    url = 'https://raw.githubusercontent.com/bacinger/f1-circuits/master/circuits/at-1969.geojson'
    print(f'Fetching bacinger reference: {url}', flush=True)
    raw = curl_get(url, max_time=30)
    data = json.loads(raw.decode('utf-8'))
    if not data.get('features'):
        raise ValueError('at-1969.geojson has no features')
    GEOJSON_OUT.write_bytes(raw)
    print(f'  Saved {GEOJSON_OUT} ({len(raw)} bytes)', flush=True)


if __name__ == '__main__':
    download_bacinger()
    label, url = download_osm()
    print(f'Done (source={label}: {url})', flush=True)
