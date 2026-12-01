---
title: "Drawing performance"
description: "What @arcadekit/three costs a frame, as measured by its benchmark: instances and objects, flat and smooth drawing, colours, and looks built from assets."
---

The **drawing benchmark** measures what [`@arcadekit/three`](drawing-with-three.md) costs a frame. This page lists its results, and how to run it yourself. [Performance](performance.md) lists what the rest of arcadekit costs.

## Instances and objects

The benchmark measures the work that `@arcadekit/three` does before Three.js draws: 10,000 entities, one frame, with a renderer that draws nothing. The numbers in the table are medians after warm-up, measured on 2026-11-28 on a shared cloud VM with four cores of an Intel Xeon at 2.1 GHz, under Node 22.23, at a load average under 1.5. [Performance](performance.md#how-the-numbers-were-measured) was measured on the same kind of machine the day before.

| Variant | ns/entity | Bytes allocated per frame |
| --- | --- | --- |
| `Three.instances`: a position | 9.8 | 6,900 |
| `Three.instances`: a position and a scale | 10.4 | 6,100 |
| `Three.instances`: a position and a rotation | 18.3 | 6,900 |
| `Three.instances`: all three | 21.2 | 6,000 |
| `Three.instances`, flat: a position | 8.6 | 6,000 |
| `Three.instances`, flat: a position and a scale | 9.1 | 5,700 |
| `Three.instances`, flat: a position and a rotation | 44.8 | 5,800 |
| `Three.instances`, flat: all three | 46.3 | 5,900 |
| `Three.instances`, smooth: a position | 29.4 | 6,700 |
| `Three.instances`, smooth: all three | 80.0 | 6,700 |
| `Three.instances`, smooth, flat: a position | 27.2 | 6,500 |
| `Three.instances`, smooth, flat: all three | 97.5 | 6,500 |
| `Three.instances`, a colour each: a position | 19.2 | 5,900 |
| `Three.instances`, a colour each, as the renderer has it: a position | 14.0 | 5,900 |
| `Three.instances`, a colour each, smooth: a position | 58.7 | 7,100 |
| `Three.instances`, of a batch from a bundle: a position | 8.7 | 6,600 |
| `Three.objects`: an Object3D each, all three copied | 127.3 | 5,600 |
| `Three.objects`, flat: an Object3D each, all three copied | 131.5 | 5,500 |
| By hand: `world.get` and `setMatrixAt`, per entity | 439.3 | 2,480,000 |

- Ten thousand moving objects, drawn where the last tick left them, cost 0.09 to 0.46 ms of a frame. The six or seven kilobytes allocated are per-frame overhead, the same for one entity as for ten thousand. A test holds the system to under 4 bytes per object per tick and frame, where allocating one number per object would take 12 bytes.
- An object per entity costs six times as much as an instance with all three in 3D, and three times as much in a flat game. A third of an object's time in 3D, and two fifths in a flat game, goes to Three.js keeping its Euler angles in sync with its quaternion. Crowds therefore use instances.
- An unrotated flat entity costs slightly less than a 3D one. A rotated flat entity costs more than twice as much as a rotated 3D one, 45 ns, because it takes a sine and a cosine where a quaternion takes a few multiplications.
- With `smooth`, an entity costs three times as much for a position, 29 ns, and nearly four times as much for all three, 80 ns. Each value is read, stored, and blended with the previous one. Ten thousand entities cost 0.27 to 0.98 ms of a frame, still with no allocation per entity.
- A colour per instance costs about 9 ns more per entity, mostly the conversion. A colour in `Color.Linear`, the renderer's own numbers, costs 4 ns more. Interpolated, a colour costs 29 ns more, half as much again as interpolating the position.
- A look built from assets adds no cost per entity, because the loops are the same. The check that the assets are still loaded runs twice per frame, and what it costs in time and in bytes is too small to measure.
- On 2026-11-16, in headless Chromium, the example page with 10,000 lit cubes grew its heap by 7 to 58 KB per frame, the renderer's own allocations included. With a hundred cubes it grew by 17 KB, so per-frame allocation doesn't grow with what is drawn. Headless Chromium draws in software, so these numbers say nothing about how fast a GPU draws.

## Run the benchmark

The benchmark is in the repository, not in the published package. Run it from a checkout:

```sh
pnpm --filter @arcadekit/three bench
```

It is in [`packages/three/bench`](../../../../../packages/three/bench).

## Read more

- [Instances and objects](instances-and-objects.md), for when to use each, and [interpolation](between-two-ticks.md), for `smooth`.
