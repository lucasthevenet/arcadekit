---
"arcadekit": minor
---

`Noise.simplex` and `Noise.value` of `arcadekit/math` give smooth random numbers for ground, clouds, caves and shakes. They take a seed, a pattern and a place in one, two or three dimensions. `size` is the distance from one hilltop to the next, and `octaves` adds detail. The same seed gives the same bits on every machine, so a checkpoint holds the seed and not the ground. [Smooth random numbers](https://arcadekit.dev/guides/math/#smooth-random-numbers) shows how.
