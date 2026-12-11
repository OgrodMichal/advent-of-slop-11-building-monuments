# Dachshund Enlightening the World

Day 11 of [Advent of AI Slop](https://advent-of-slop.quesma.com/day/11/), "Building monuments": build a monument
to someone or something you are grateful for.

A bronze statue of a dachshund on its own island in New York Harbor, in the manner of the Statue of Liberty. The
skyline stands behind it and the Staten Island ferries pass by. Drag to look around.

Live: https://ogrodmichal.github.io/advent-of-slop-11-building-monuments/

## Sources

All in `public/textures/`:

- Bronze: [Rusty Metal 02](https://polyhaven.com/a/rusty_metal_02), Poly Haven, CC0.
- Pedestal: [Medieval Blocks 05](https://polyhaven.com/a/medieval_blocks_05), Poly Haven, CC0.
- Star fort: [Defense Wall](https://polyhaven.com/a/defense_wall), Poly Haven, CC0.
- Island: [Aerial Grass Rock](https://polyhaven.com/a/aerial_grass_rock), Poly Haven, CC0.
- Sky and light: [Qwantani Late Afternoon (Pure Sky)](https://polyhaven.com/a/qwantani_late_afternoon_puresky),
  Poly Haven, CC0.
- Water ripples: `waternormals.jpg` from the [three.js examples](https://github.com/mrdoob/three.js/tree/dev/examples/textures), MIT.

The dog, the island, the skyline and the ferries are built in code with [three.js](https://threejs.org); there are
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
