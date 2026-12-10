# Scenes prototype

Throwaway. It checks the shape that [issue 764](https://github.com/lucasthevenet/arcadekit/issues/764) decided on, on the kit's real `Driver`, before any of it is built. Nothing here is kit code: it follows no lint rule of `src`, and it is deleted once the issue's steps start.

- `protocol.ts`: a keyed protocol, which stands for `View.protocol` and `Bridge.make(protocol)`.
- `scene.ts`: `Scene.make`, `Scene.run` and `Scene.start`, which would live in `arcadekit`.
- `sceneCanvas.ts`: a canvas of scenes, which would replace `Canvas.make` in `@arcadekit/effect-ui`.

Run the tests with `bunx vitest run packages/effect-ui/test/prototype`.
