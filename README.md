# Dachshund Enlightening the World

Day 11 of [Advent of AI Slop](https://advent-of-slop.quesma.com/day/11/), "Building monuments": build a monument
to someone or something you are grateful for.

A bronze statue of a dachshund on Liberty Island in New York Harbor, in the manner of the Statue of Liberty. Drag
to look around.

The harbor is laid out from real coordinates, 1 unit to 5 metres: Manhattan, Jersey City, Brooklyn, Staten Island,
Governors Island and Ellis Island are where they are, on real aerial photographs, with the better-known towers and
the East River bridges in their places. The sky is drawn in code: the sun and moon cross it, clouds drift, and the weather turns between
clear, cloudy, overcast, thunderstorm, fog and snow; the controls at the bottom right set the weather and the hour.
White visitors' boats make the real round trip from The Battery to the island's pier and on to Ellis Island: each
one lets a party ashore to see the monument and takes the earlier party home. The ferries sail the real Whitehall to St. George lane. The monument and the boats are larger than
life, about one and a half times. Add `?map` to the address to see it all from above.

Live: https://ogrodmichal.github.io/advent-of-slop-11-building-monuments/

## Sources

All in `public/textures/`:

- Bronze: [Rusty Metal 02](https://polyhaven.com/a/rusty_metal_02), Poly Haven, CC0.
- Pedestal: [Medieval Blocks 05](https://polyhaven.com/a/medieval_blocks_05), Poly Haven, CC0.
- Star fort: [Defense Wall](https://polyhaven.com/a/defense_wall), Poly Haven, CC0.
- Island: [Aerial Grass Rock](https://polyhaven.com/a/aerial_grass_rock), Poly Haven, CC0.
- Ground, shoreline and rooftops: aerial photographs from the [USGS National Map](https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer)
  (USGSImageryOnly), public domain. The land and park outlines are worked out from the same photographs.
- Building fronts: Facade 001, 005, 006, 018A, 020A, 021A and 023A from [ambientCG](https://ambientcg.com/list?q=facade), CC0.
- Water ripples: `waternormals.jpg` from the [three.js examples](https://github.com/mrdoob/three.js/tree/dev/examples/textures), MIT.

The dog, the islands, the cities, the bridges and the ferries are built in code with [three.js](https://threejs.org); there are
no 3D model files.

## How it was made

- Model: Claude Fable 5.2 (`claude-fable-5-2`).
- Agent: Claude Code.
- Tokens: not recorded.

## Commands

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build
```
