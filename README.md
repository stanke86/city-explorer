# City Explorer: Banjica

A cozy 3D browser game for learning the streets and landmarks of Banjica, Belgrade.

Play: https://stanke86.github.io/city-explorer/

## How to play
Each level has four tasks: get to a street, solve a riddle, photograph a landmark, and find any shop of a kind (a pharmacy, a café and so on). Every level gives you less time. Street signs fade out from level 2, the map locks from level 3, and from level 4 there are no labels at all. Progress is saved in your browser.

## Controls
- **W A S D** or arrow keys: walk. Hold **Shift** to ride the kick scooter.
- Drag the mouse to look around. Scroll to zoom.
- **F**: take a photo. **Q**: show a hint arrow, which costs 15 s.
- **M**: map view. **Esc**: pause or open the menu. **L**: labels on or off (explore mode only).

Riddles and photo spots are listed in `src/places.js`. Edit that file to add your own.

## How it's built
- `tools/query.overpassql` is the OpenStreetMap query for the area.
- The **Fetch OSM data** workflow downloads it to `data/raw.json` and runs `tools/build_map.py`, which writes the compact `data/map.json` the game loads.
- `src/` has the game, written in plain JavaScript with three.js (vendored in `vendor/`). There's no build step.
- The **Deploy to GitHub Pages** workflow publishes the site on every push.

To run it locally, use `python3 -m http.server` and open http://localhost:8000.

Map data © OpenStreetMap contributors, available under the ODbL.
