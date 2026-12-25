---
"@arcadekit/vgpu": minor
---

Choose the pixel format, color space and alpha mode of a vgpu canvas.

```ts
const vivid = Vgpu.configure({ format: "rgba16float", colorSpace: "display-p3" })
const overlay = Vgpu.configure({ alphaMode: "premultiplied" })
```

The defaults stay as they were. Images are converted to the color space and keep their colors, while fills, tints, the background and shader output are numbers in it. With `alphaMode: "premultiplied"` and no `background`, the page shows through wherever nothing is drawn.
