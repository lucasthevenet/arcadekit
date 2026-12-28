---
"arcadekit": minor
"@arcadekit/devtools": minor
---

A coding agent can read and pause your running game over MCP. With Vite, add one plugin, and the game does not change:

```ts
import { DevToolsVite } from "@arcadekit/devtools/node"

export default { plugins: [DevToolsVite.plugin()] }
```

`vite dev` then shows the inspector panel and serves the tools at `http://127.0.0.1:4784/mcp`. Install `@effect/platform-node` beside `@arcadekit/devtools` for it.

- The agent reads the logs, the activity, the profile, the nodes and the ECS worlds, at the live tick or at an earlier one that is still kept. It can compare two ticks, wait for a log or an event, and save a checkpoint, a recording or a profile to a file.
- `pause`, `step` and `resume` move the same clock as the panel. The launcher says **Paused** while the game stands still.
- The logs stay after a page is loaded again, and a game that broke says why. The last three games that ended can still be read.
- `DevToolsHeadless.layer` adds the rooms of a server that has no page. `DevToolsServer.layer` and the command `arcadekit-devtools` run the server without Vite.
- In a browser with WebMCP, the page offers the same tools without a server. Set `webMcp: false` to turn that off.
- `Inspect.install` gives sources to every game that is provided with none, for a tool that is loaded beside a program.

**Breaking:** in `Inspect.Sources`, the function that `register` returns now gets the `Exit` with which the game ended.
