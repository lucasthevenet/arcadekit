---
"@arcadekit/three": patch
---

`Three.instances` with `color: Color.Rgb` allocates nothing per instance in the frames after it has clamped a channel in `Color.Srgb` below 0 or over 1. Once one colour had been clamped, every frame after it could put three numbers on the heap for each coloured instance, in range or not: 48 bytes an instance a frame in Node 22, for the collector to take back. A colour is drawn as it was, and nothing a game writes changes.
