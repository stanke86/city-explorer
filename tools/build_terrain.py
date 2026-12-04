"""Download elevation tiles (AWS Terrain Tiles, "terrarium" format) for the map
area and write a compact heightmap the game can drape everything over.

Output:
  data/terrain.bin   uint16 little-endian, heights in decimetres above `base`
  data/terrain.json  grid size, spacing and origin in the game's metre frame
"""
import io, json, math, struct, sys, urllib.request
from PIL import Image

# Same flat frame as build_map.py
ORIGIN = (44.7615, 20.4680)
M_LAT = 111_320.0
M_LON = 111_320.0 * math.cos(math.radians(ORIGIN[0]))

SOUTH, WEST, NORTH, EAST = 44.7355, 20.4515, 44.7790, 20.5085
Z = 14
STEP = 10.0  # metres between height samples
URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


def merc(lat, lon):
    n = 2 ** Z
    return (lon + 180) / 360 * n * 256, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n * 256


x0, y0 = merc(NORTH, WEST)
x1, y1 = merc(SOUTH, EAST)
tx0, ty0, tx1, ty1 = int(x0 // 256), int(y0 // 256), int(x1 // 256), int(y1 // 256)
W, H = (tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256
elev = [0.0] * (W * H)
for ty in range(ty0, ty1 + 1):
    for tx in range(tx0, tx1 + 1):
        req = urllib.request.Request(URL.format(z=Z, x=tx, y=ty), headers={"User-Agent": "city-explorer-game"})
        img = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=60).read())).convert("RGB")
        px = img.load()
        for j in range(256):
            row = ((ty - ty0) * 256 + j) * W + (tx - tx0) * 256
            for i in range(256):
                r, g, b = px[i, j]
                elev[row + i] = r * 256 + g + b / 256 - 32768
        print("tile", tx, ty, file=sys.stderr)


def sample(px, py):
    px -= tx0 * 256; py -= ty0 * 256
    i, j = int(px), int(py)
    fx, fy = px - i, py - j
    i = max(0, min(W - 2, i)); j = max(0, min(H - 2, j))
    a, b = elev[j * W + i], elev[j * W + i + 1]
    c, d = elev[(j + 1) * W + i], elev[(j + 1) * W + i + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def to_xz(lat, lon):
    return (lon - ORIGIN[1]) * M_LON, -(lat - ORIGIN[0]) * M_LAT


minX, minZ = to_xz(NORTH, WEST)
maxX, maxZ = to_xz(SOUTH, EAST)
gw, gh = int((maxX - minX) / STEP) + 1, int((maxZ - minZ) / STEP) + 1
heights = []
for gz in range(gh):
    z = minZ + gz * STEP
    lat = ORIGIN[0] - z / M_LAT
    for gx in range(gw):
        x = minX + gx * STEP
        lon = ORIGIN[1] + x / M_LON
        heights.append(sample(*merc(lat, lon)))

base = math.floor(min(heights))
open("data/terrain.bin", "wb").write(struct.pack(f"<{len(heights)}H", *[max(0, min(65535, round((h - base) * 10))) for h in heights]))
meta = {"minX": round(minX, 1), "minZ": round(minZ, 1), "step": STEP, "w": gw, "h": gh, "base": base,
        "maxHeight": round(max(heights) - base, 1),
        "attribution": "Terrain: AWS Terrain Tiles (Mapzen), SRTM and other public sources"}
json.dump(meta, open("data/terrain.json", "w"), indent=1)
print(meta)
