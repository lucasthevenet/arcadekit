# @arcadekit/native

Present ArcadeKit scenes on a React Native Fabric surface using Effect UI Native. Use a React Native application configured for [@effect/ui-native](https://github.com/Effect-TS/effect/tree/main/packages/ui/native). Install matching versions of `arcadekit`, `@arcadekit/native`, `effect` and `@effect/ui-native`.

```ts
import { Native, NativeHost } from "@arcadekit/native"
import { ArenaLogic, Boost } from "./game"

const MobileArena = Native.scene(ArenaLogic).make({
  view: (h, model) => h.view(
    h.viewport((node, frame) => node.text(frame.props.map)),
    h.view.props({ accessible: true, role: "button", accessibilityLabel: "Boost" })
      .on("press", new Boost()).children(h.text(`Boost · ${model.boosts}`))
  )
})

NativeHost.register(MobileArena, { map: "training" })
```

Each registered surface owns a running session. Pass the required service Layer as the third argument when the game needs one. Use `NativeHost.attach(screen, session)` within a surface scope if the game lives longer than the surface.

`h.viewport` passes native elements and a committed scene frame to a drawing function. It can return a standard native view or a custom surface created with Effect UI Native's `defineView`. A custom GPU surface needs device code. Browser Canvas calls stay in the browser implementation.

Use `@arcadekit/native/Native` for view definitions in a JavaScript host test. The main entry imports React Native's app registration modules. The workspace test substitutes an in-memory UIManager for the platform, uses the real Fabric host, and compares checkpoints against headless play.
