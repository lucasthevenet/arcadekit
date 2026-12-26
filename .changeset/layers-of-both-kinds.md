---
"arcadekit": minor
"@arcadekit/vgpu": patch
---

A `Draw2D.layer` can lie over a world in space, on the same canvas, when one renderer draws both as `@arcadekit/gpu` does. What such a layer draws has places in the plane, whatever its node stands on. A shape in a picture of the wrong kind now stops the page with an error that says where to put it.

`Pictures` of `arcadekit/browser` has what a renderer for a graphics card needs from the browser: CSS colors as numbers, texts as pictures, and the size and state of an image.
