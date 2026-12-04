"""Download OSM data for the map area in tiles (one big query times out),
then merge everything into data/raw.json."""
import json, sys, time, urllib.parse, urllib.request

SOUTH, WEST, NORTH, EAST = 44.7355, 20.4515, 44.7790, 20.5085
SPLIT = 3
SERVERS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
TEMPLATE = open("tools/query.overpassql").read()


def fetch(bbox):
    q = TEMPLATE.replace("{{bbox}}", bbox)
    for attempt in range(6):
        url = SERVERS[attempt % len(SERVERS)]
        try:
            req = urllib.request.Request(url, data=urllib.parse.urlencode({"data": q}).encode(),
                                         headers={"User-Agent": "city-explorer-game/1.0 (github.com/stanke86/city-explorer)"})
            body = urllib.request.urlopen(req, timeout=400).read()
            d = json.loads(body)
            print(f"  {bbox}: {len(d['elements'])} elements from {url}", file=sys.stderr)
            return d["elements"]
        except Exception as e:  # noqa: BLE001
            print(f"  {bbox}: {url} failed ({e}), retrying", file=sys.stderr)
            time.sleep(20 * (attempt + 1))
    raise SystemExit(f"could not download {bbox}")


seen, out = set(), []
dlat, dlon = (NORTH - SOUTH) / SPLIT, (EAST - WEST) / SPLIT
for i in range(SPLIT):
    for j in range(SPLIT):
        bbox = f"{SOUTH + i * dlat:.5f},{WEST + j * dlon:.5f},{SOUTH + (i + 1) * dlat:.5f},{WEST + (j + 1) * dlon:.5f}"
        for el in fetch(bbox):
            key = (el["type"], el["id"])
            if key not in seen:
                seen.add(key)
                out.append(el)
        time.sleep(5)
json.dump({"elements": out}, open("data/raw.json", "w"), ensure_ascii=False)
print(len(out), "elements")
