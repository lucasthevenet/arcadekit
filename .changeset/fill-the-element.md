---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
---

A panel can follow the size of its element. Give it `size: "fill"`, and let the page stretch the canvas:

```ts
const View = Three.scene(GameLogic).make({
  size: "fill",
  view: h => h.group("world", h.camera("eye"), h.box("crate"))
})
```

- `h.size` is the size of the element now, in CSS pixels, and the drawing buffer has the display's own pixels. `pixelRatio` replaces the display's ratio, and `resolution` multiplies either one.
- A resize shows no blank or stretched frame: the host draws again at the new size before the browser paints.
- `Input.pointer(axis, { surface: true })` follows the same size, also for a pointer that rests while the canvas changes under it. It now leaves out a border and a padding of the canvas, for a fixed size as well.
- It works with Canvas, PixiJS, Three.js and vgpu. A device of your own supports it with `resize`, and one without it fails with a `Renderer.Unavailable` that says so. The message of `Renderer.Unavailable` now ends with the reason.
- A crossfade goes on when the resolution of the canvas changes. It used to end there.
- `Three` rounds a drawing buffer with a fraction of a pixel to the nearest one, as the other renderers do. It used to round down.
