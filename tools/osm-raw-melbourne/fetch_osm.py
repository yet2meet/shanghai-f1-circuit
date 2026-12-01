#!/usr/bin/env python3
"""Download Albert Park OpenStreetMap XML extract via curl.exe and verify validity."""
import gzip
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent
OUT_GZ = OUT_DIR / 'venue.osm.gz'
GEOJSON_OUT = OUT_DIR / 'au-1953.geojson'

# bbox: west=144.955, south=-37.861, east=144.983, north=-37.835
W, S, E, N = 144.955, -37.861, 144.983, -37.835
OVERPASS_QUERY = (
    f'[out:xml][timeout:60][bbox:{S},{W},{N},{E}];'
    f'(node;way;relation["type"="multipolygon"];);'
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


def parse_and_validate(raw, label):
    head = raw[:512].decode('utf-8', errors='replace').lstrip()
    if head.startswith('<!DOCTYPE') or '<html' in head.lower() or not head.startswith('<?xml'):
        raise ValueError(f'Non-XML response from {label}: {head[:140]!r}')
    root = ET.fromstring(raw)
    if root.tag != 'osm':
        raise ValueError(f'Unexpected root tag {root.tag!r} from {label}')
    nodes = len(root.findall('node'))
    ways = len(root.findall('way'))
    rels = len(root.findall('relation'))
    if nodes < 100 or ways < 50:
        raise ValueError(f'Insufficient OSM data from {label}: {nodes} nodes, {ways} ways')
    return root, nodes, ways, rels


def fetch_tiled_osm_api():
    """Fetch 2x2 tiles from OSM API 0.6 and merge into a single valid <osm> XML."""
    mw = (W + E) / 2
    ms = (S + N) / 2
    tiles = [(W, S, mw, ms), (mw, S, E, ms), (W, ms, mw, N), (mw, ms, E, N)]
    merged_nodes, merged_ways, merged_rels = {}, {}, {}
    for idx, (tw, ts, te, tn) in enumerate(tiles, 1):
        url = f'https://api.openstreetmap.org/api/0.6/map?bbox={tw:.6f},{ts:.6f},{te:.6f},{tn:.6f}'
        print(f'  Tile {idx}/4: {url}', flush=True)
        raw = curl_get(url, max_time=120)
        root, nn, nw, nr = parse_and_validate(raw, f'OSM API tile {idx}')
        print(f'    -> {nn} nodes, {nw} ways, {nr} rels', flush=True)
        for el in root.findall('node'):
            merged_nodes[el.attrib['id']] = el
        for el in root.findall('way'):
            merged_ways[el.attrib['id']] = el
        for el in root.findall('relation'):
            merged_rels[el.attrib['id']] = el
    out_root = ET.Element('osm', {'version': '0.6', 'generator': 'fetch_osm.py (OSM API 0.6)'})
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
    single_url = f'https://api.openstreetmap.org/api/0.6/map?bbox={W},{S},{E},{N}'
    try:
        print(f'Trying OSM API 0.6: {single_url}', flush=True)
        raw = curl_get(single_url, max_time=240)
        _, nn, nw, nr = parse_and_validate(raw, 'OSM API 0.6')
        with gzip.open(OUT_GZ, 'wb', compresslevel=9) as f:
            f.write(raw)
        print(f'  Saved {OUT_GZ} ({OUT_GZ.stat().st_size} bytes gz): {nn} nodes, {nw} ways, {nr} rels', flush=True)
        return 'OSM API 0.6', single_url
    except Exception as exc:
        print(f'  Single OSM API failed ({exc}), trying 2x2 tiled OSM API...', flush=True)

    try:
        raw, nn, nw, nr = fetch_tiled_osm_api()
        with gzip.open(OUT_GZ, 'wb', compresslevel=9) as f:
            f.write(raw)
        print(f'  Saved {OUT_GZ} ({OUT_GZ.stat().st_size} bytes gz): {nn} nodes, {nw} ways, {nr} rels', flush=True)
        return 'OSM API 0.6 (2x2 tiled)', single_url
    except Exception as exc:
        print(f'  Tiled OSM API failed: {exc}', flush=True)

    overpass_mirrors = [
        ('Overpass DE', 'https://overpass-api.de/api/interpreter'),
        ('Overpass FR', 'https://overpass.openstreetmap.fr/api/interpreter'),
        ('Overpass PrivateCoffee', 'https://overpass.private.coffee/api/interpreter'),
        ('Overpass Kumi', 'https://overpass.kumi.systems/api/interpreter'),
    ]
    for label, url in overpass_mirrors:
        print(f'Trying {label}: {url}', flush=True)
        try:
            raw = curl_get(url, post_data=OVERPASS_QUERY, max_time=75)
            _, nn, nw, nr = parse_and_validate(raw, label)
            with gzip.open(OUT_GZ, 'wb', compresslevel=9) as f:
                f.write(raw)
            print(f'  Saved {OUT_GZ} ({OUT_GZ.stat().st_size} bytes gz): {nn} nodes, {nw} ways, {nr} rels', flush=True)
            return label, url
        except Exception as exc:
            print(f'  Failed {label}: {exc}', flush=True)
    raise RuntimeError('All OSM download sources failed')


def download_bacinger():
    url = 'https://raw.githubusercontent.com/bacinger/f1-circuits/master/circuits/au-1953.geojson'
    print(f'Fetching bacinger reference: {url}', flush=True)
    raw = curl_get(url, max_time=30)
    GEOJSON_OUT.write_bytes(raw)
    print(f'  Saved {GEOJSON_OUT} ({len(raw)} bytes)', flush=True)


if __name__ == '__main__':
    label, url = download_osm()
    try:
        download_bacinger()
    except Exception as exc:
        print(f'Warning: failed to download bacinger geojson: {exc}', flush=True)
    print(f'Done (source={label}: {url})', flush=True)
