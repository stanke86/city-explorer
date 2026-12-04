# City Explorer: Banjica

A cozy 3D browser game for learning the streets and landmarks of Banjica, Belgrade.

Play: https://stanke86.github.io/city-explorer/

## Controls
- **W A S D** or arrow keys: walk. Hold **Shift** to run.
- Drag the mouse to look around. Scroll to zoom.
- **M**: map view. **L**: labels on or off. **H**: hide the help card.

## How it's built
- `tools/query.overpassql` is the OpenStreetMap query for the area.
- The **Fetch OSM data** workflow downloads it to `data/raw.json` and runs `tools/build_map.py`, which writes the compact `data/map.json` the game loads.
- `src/` has the game, written in plain JavaScript with three.js (vendored in `vendor/`). There's no build step.
- The **Deploy to GitHub Pages** workflow publishes the site on every push.

To run it locally, use `python3 -m http.server` and open http://localhost:8000.

Map data © OpenStreetMap contributors, available under the ODbL.
