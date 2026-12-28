# @arcadekit/devtools

The inspector, the profiler and an MCP server for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install it as a development dependency with the matching version of `arcadekit` and `effect@^4.2.1`.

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

You can pause and step the game, read every node, message, log and ECS entity, scrub back through its history, and export a checkpoint or a recording. See [Inspect a running game](https://arcadekit.dev/guides/inspector/).

A coding agent can read and pause the same games over MCP. With Vite, one plugin starts the server and shows the panel, and the game does not change. Install `@effect/platform-node` for it:

```ts
import { DevToolsVite } from "@arcadekit/devtools/node"

export default { plugins: [DevToolsVite.plugin()] }
```

The agent connects to `http://127.0.0.1:4784/mcp`. The server listens on your machine only. `DevToolsVite.plugin({ input: true })` lets the agent play too, through the same input as your keys. `DevToolsHeadless.layer` adds the rooms of a server, and `arcadekit-devtools` runs the server without Vite. See [Let an agent debug your game](https://arcadekit.dev/guides/agents/).

`Profiler.attach(session)` measures ticks, nodes, systems, memory and traffic without a panel, for a bench or a test. `Collisions.lines` gives the outlines of the physics solvers. See [Inspector and profiling](https://arcadekit.dev/guides/profiling/).
