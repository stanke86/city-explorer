"""Convert raw Overpass JSON (data/raw.json) into the compact map the game loads (data/map.json).

Coordinates are metres in a local flat frame: x points east, z points south
(so "north" is -z, which matches three.js's default forward direction).
"""
import json
import math
import sys

SRC = sys.argv[1] if len(sys.argv) > 1 else "data/raw.json"
DST = sys.argv[2] if len(sys.argv) > 2 else "data/map.json"

ORIGIN = (44.7615, 20.4680)  # roughly the middle of Banjica
M_PER_DEG_LAT = 111_320.0
M_PER_DEG_LON = 111_320.0 * math.cos(math.radians(ORIGIN[0]))


def xz(lat, lon):
    return [round((lon - ORIGIN[1]) * M_PER_DEG_LON, 1), round(-(lat - ORIGIN[0]) * M_PER_DEG_LAT, 1)]


ROAD_WIDTH = {
    "motorway": 14, "trunk": 13, "primary": 12, "secondary": 10, "tertiary": 9,
    "unclassified": 7, "residential": 7, "living_street": 6, "service": 4.5,
    "pedestrian": 6, "footway": 2.5, "path": 2, "cycleway": 2.5, "steps": 2.5, "track": 3,
}
SKIP_ROADS = {"proposed", "construction", "platform", "corridor", "elevator", "bus_stop"}

AREA_KIND = {
    ("leisure", "park"): "park", ("leisure", "garden"): "park", ("leisure", "playground"): "play",
    ("leisure", "pitch"): "pitch", ("leisure", "stadium"): "pitch", ("leisure", "sports_centre"): "sport",
    ("leisure", "track"): "track",
    ("landuse", "forest"): "forest", ("natural", "wood"): "forest", ("natural", "scrub"): "scrub",
    ("landuse", "grass"): "grass", ("landuse", "meadow"): "grass", ("natural", "grassland"): "grass",
    ("landuse", "recreation_ground"): "grass", ("landuse", "village_green"): "grass",
    ("landuse", "cemetery"): "cemetery", ("landuse", "allotments"): "garden", ("landuse", "orchard"): "garden",
    ("landuse", "farmland"): "farm", ("natural", "water"): "water", ("landuse", "reservoir"): "water",
    ("landuse", "residential"): "residential", ("landuse", "commercial"): "commercial",
    ("landuse", "retail"): "commercial", ("landuse", "industrial"): "industrial",
    ("landuse", "military"): "military",
}

POI_KEYS = ["amenity", "shop", "leisure", "tourism", "historic", "public_transport", "railway",
            "healthcare", "office", "place", "sport", "highway", "building", "landuse", "natural"]


def ring(geom):
    return [xz(p["lat"], p["lon"]) for p in geom if p]


def stitch(ways):
    """Join open member ways of a multipolygon into closed rings."""
    ways = [w[:] for w in ways if len(w) > 1]
    rings = []
    while ways:
        cur = ways.pop(0)
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, w in enumerate(ways):
                if w[0] == cur[-1]:
                    cur += w[1:]
                elif w[-1] == cur[-1]:
                    cur += w[::-1][1:]
                elif w[-1] == cur[0]:
                    cur = w[:-1] + cur
                elif w[0] == cur[0]:
                    cur = w[::-1][:-1] + cur
                else:
                    continue
                ways.pop(i)
                changed = True
                break
        if len(cur) >= 4:
            rings.append(cur)
    return rings


def polys_of(el):
    if el["type"] == "way":
        g = ring(el.get("geometry", []))
        return [g] if len(g) >= 4 and g[0] == g[-1] else []
    if el["type"] == "relation":
        outers = [ring(m.get("geometry", [])) for m in el.get("members", []) if m.get("role") == "outer" and m.get("geometry")]
        return stitch(outers)
    return []


def centroid(poly):
    xs = [p[0] for p in poly[:-1]]
    zs = [p[1] for p in poly[:-1]]
    return [round(sum(xs) / len(xs), 1), round(sum(zs) / len(zs), 1)]


def area(poly):
    a = 0.0
    for (x1, z1), (x2, z2) in zip(poly, poly[1:]):
        a += x1 * z2 - x2 * z1
    return abs(a) / 2


def num(v):
    try:
        return float(str(v).split(";")[0].replace("m", "").replace(",", ".").strip())
    except ValueError:
        return None


def building_height(t, a):
    h = num(t.get("height"))
    if h:
        return h
    lv = num(t.get("building:levels"))
    if lv:
        return lv * 3.0 + 1.0
    b = t.get("building")
    if b in ("house", "detached", "semidetached_house", "bungalow"):
        return 7.0
    if b in ("garage", "garages", "shed", "kiosk", "roof", "carport", "hut"):
        return 3.0
    if b in ("apartments",):
        return 15.0 if a > 400 else 10.0
    if b in ("hospital", "school", "university", "commercial", "retail", "office", "public", "civic"):
        return 12.0
    return 9.0 if a > 250 else 7.0


CYR = dict(zip("абвгдђежзијклљмнњопрстћуфхцчџшАБВГДЂЕЖЗИЈКЛЉМНЊОПРСТЋУФХЦЧЏШ",
               ["a","b","v","g","d","đ","e","ž","z","i","j","k","l","lj","m","n","nj","o","p","r","s","t","ć","u","f","h","c","č","dž","š",
                "A","B","V","G","D","Đ","E","Ž","Z","I","J","K","L","Lj","M","N","Nj","O","P","R","S","T","Ć","U","F","H","C","Č","Dž","Š"]))


def name_of(t):
    n = t.get("name:sr-Latn") or t.get("name")
    return "".join(CYR.get(ch, ch) for ch in n) if n else n


def main():
    raw = json.load(open(SRC, encoding="utf-8"))
    roads, buildings, areas, pois = [], [], [], []
    seen_poi = set()

    for el in raw["elements"]:
        t = el.get("tags", {})
        if el["type"] == "way" and "highway" in t and "area" not in t:
            hw = t["highway"]
            if hw in SKIP_ROADS:
                continue
            pts = ring(el.get("geometry", []))
            if len(pts) < 2:
                continue
            road = {"t": hw, "w": ROAD_WIDTH.get(hw.replace("_link", ""), 5), "p": pts}
            n = name_of(t)
            if n:
                road["n"] = n
            if t.get("tunnel") in ("yes", "building_passage"):
                road["tunnel"] = 1
            roads.append(road)
            continue

        if "building" in t or "building:part" in t:
            for poly in polys_of(el):
                a = area(poly)
                b = {"h": round(building_height(t, a), 1), "p": poly, "k": t.get("building", "yes")}
                n = name_of(t)
                if n:
                    b["n"] = n
                buildings.append(b)
            continue

        kind = None
        for k in ("leisure", "landuse", "natural"):
            if (k, t.get(k)) in AREA_KIND:
                kind = AREA_KIND[(k, t.get(k))]
                break
        if kind is None and t.get("amenity") in ("hospital", "school", "kindergarten", "university", "college"):
            kind = "campus"
        if kind:
            for poly in polys_of(el):
                areas.append({"k": kind, "p": poly})

        n = name_of(t)
        if n and el["type"] in ("node", "way", "relation"):
            if el["type"] == "node":
                pos = xz(el["lat"], el["lon"])
            else:
                ps = polys_of(el)
                if ps:
                    pos = centroid(ps[0])
                elif el.get("geometry"):
                    g = ring(el["geometry"])
                    pos = g[len(g) // 2]
                else:
                    continue
            cat = next((f"{k}={t[k]}" for k in POI_KEYS if k in t), "other")
            if cat.startswith("highway=") and cat != "highway=bus_stop":
                continue
            key = (n, cat)
            if key in seen_poi:
                continue
            seen_poi.add(key)
            pois.append({"n": n, "c": cat, "x": pos[0], "z": pos[1]})

    out = {
        "origin": ORIGIN,
        "attribution": "© OpenStreetMap contributors (ODbL)",
        "roads": roads,
        "buildings": buildings,
        "areas": areas,
        "pois": pois,
    }
    json.dump(out, open(DST, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"roads={len(roads)} buildings={len(buildings)} areas={len(areas)} pois={len(pois)}")


if __name__ == "__main__":
    main()
