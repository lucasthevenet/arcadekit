---
"@arcadekit/vgpu": minor
"arcadekit": minor
---

Run compute and offscreen passes from a node with `Vgpu.paint`, and share one device between canvases.

```ts
const points = Vgpu.resource(gpu => V.storage(gpu, 4096))
const image = Vgpu.resource(gpu => V.target(gpu, { size: [320, 180], depth: true }))
const step = Vgpu.resource((gpu, use) => V.compute(gpu, stepShader, { set: { points: use(points) } }))
const mesh = Vgpu.resource((gpu, use) => V.draw(gpu, { shader: meshShader, vertices: 6, set: { points: use(points) } }))

yield* Vgpu.paint(h => Effect.map(field.wind, wind => [
  h.frame("field", ({ frame, use }) => {
    use(step).set({ wind })
    frame.computePass(pass => pass.dispatch(use(step), 64))
    frame.pass(use(image), use(mesh))
  }),
  h.effect("show", showShader, { image })
]))
```

`h.frame` runs each time the panel is drawn, before the canvas. The adapter makes a `Vgpu.resource` on first use and makes it again after the device is lost. Once no node uses it, the next frame of any panel releases it.

All panels of one `Vgpu.configure` now draw with one device, from the first panel until the game leaves the page. They share its resources, its uploaded images and its compiled pipelines, so a return to an earlier panel compiles nothing again. While no panel draws, the images and resources of the last one stay in GPU memory. Resources you create in `beforeRender` used to go with their panel and now live as long as that device. Move them to `Vgpu.resource` if they should go earlier.

A renderer of your own receives the scope of the running game as the fourth argument of `open`. It closes after every surface of the game, so it can hold what they share.
