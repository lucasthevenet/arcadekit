# @arcadekit/devtools

The inspector and the profiler for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install it as a development dependency with the matching version of `arcadekit` and `effect@^4.2.1`.

Provide `DevTools.layer` beside the other layers of your page. The panel finds the page by itself:

```ts
import { Effect, Layer } from "effect"
import { Input } from "arcadekit"
import { DevTools } from "@arcadekit/devtools"
import { Browser, Canvas } from "arcadekit/browser"

const run = Browser.run(GameView, element).pipe(
  Effect.provide([
    Canvas.layer, Input.layer(PadKeys),
    import.meta.env.DEV ? DevTools.layer({ open: true }) : Layer.empty
  ]),
  Effect.scoped
)
```

You can pause and step the game, read every node, message, log and ECS entity, scrub back through its history, and export a checkpoint or a recording. The panel runs in the page and sends nothing anywhere. See [Inspect a running game](https://arcadekit.dev/guides/inspector/).

`Profiler.attach(session)` measures ticks, nodes, systems, memory and traffic without a panel, for a bench or a test. `Collisions.lines` gives the outlines of the physics solvers. See [Inspector and profiling](https://arcadekit.dev/guides/profiling/).
