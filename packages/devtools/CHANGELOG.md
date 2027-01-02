# @arcadekit/devtools

## 1.0.0-alpha.3

### Minor Changes

- 023c3d2: A coding agent can play your running game, when you allow it:
  
  ```ts
  import { DevToolsVite } from "@arcadekit/devtools/node"
  
  export default { plugins: [DevToolsVite.plugin({ input: true })] }
  ```
  
  - `list_actions` tells which actions the page has and which messages its matches take. `play` holds actions and sends messages for exact numbers of ticks. A paused game runs those ticks and stands still again.
  - The input joins the keys of the person at the seat, so it is routed, recorded and rolled back like them. No tool sets the state of a node.
  - `arcadekit-devtools --input` and `DevToolsServer.layer({ input: true })` allow it without Vite, and `webMcp: { input: true }` for an agent in the browser.
  - The handle of `Browser.attach` has `controls`, for a tool that plays: `hold` keeps an action held for a seat, and `tell` sends a message. `Inspect.Host` has them too, with the type `Inspect.Controls`.
- 3338cb5: A coding agent can read and pause your running game over MCP. With Vite, add one plugin, and the game does not change:
  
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
- 6ada15c: The inspector, the profiler and the collision lines move out of the core into `@arcadekit/devtools`. A game that does not install it no longer downloads them. Attach the panel with a layer. Provide `DevTools.layer` to `Browser.run` or `Browser.attach`, and it finds the page by itself:
  
  ```ts
  import { DevTools } from "@arcadekit/devtools"
  
  Browser.run(GameView, element).pipe(
    Effect.provide([
      Canvas.layer, Input.layer(PadKeys),
      import.meta.env.DEV ? DevTools.layer({ open: true, maxTicks: 600 }) : Layer.empty
    ]),
    Effect.scoped
  )
  ```
  
  - The panel lists every game that runs under the layer, grouped by game in its picker. A page that `Browser.game` made goes by the name of its game, a room by its own name, and with more than one game each part names its game, such as `Depot · Page`. It keeps the ticks of each, so a game that you pick later shows what it did before.
  - When the game on show ends, the panel shows the next one. It keeps its tab and its corner, and stays open or minimized.
  - Minimizing the panel, or leaving a game, resumes a game that the panel paused. A game that another tool paused stays paused.
  - Other tools, such as a `Profiler`, can watch the same games.
  - `DevTools.DevTools` is the panel as a service, with `open`, `close`, `checkpoint`, `recording` and `profile`. Its `watch` adds a session that you step yourself.
  - `Inspect` from `arcadekit/inspect` is what the panel is built on, for a tool of your own. It hears of every running game, reads the nodes and worlds of a commit, and opens checkpoints and recordings.
  
  **Breaking:** `arcadekit/inspector` is gone, and so are `Inspector.mount`, `Inspector.layer(source, options)` and `Inspector.Handle`. Install `@arcadekit/devtools` in the version of your `arcadekit`.
  
  | Before | Now |
  | --- | --- |
  | `import { Collisions, Profiler } from "arcadekit/inspector"` | `import { Collisions, Profiler } from "@arcadekit/devtools"` |
  | `Inspector.mount(handle, options)` and `Browser.drive` | `Effect.provide(DevTools.layer(options))` around `Browser.run` |
  | `Inspector.mount(session, options)` | `devtools.watch(session)` on the `DevTools.DevTools` service |
  | `panel.stop` | Close the scope of the layer |
  | `Inspector.Unavailable` when another tool watches the game | Both tools watch it |
- 8eb9474: The inspector shows what your nodes log. **Activity** has a **Log** row for each entry, in the tick it belongs to, and `devtools.logs` returns the last thousand entries of all the games with their game, node, tick and level:
  
  ```ts
  const devtools = yield* DevTools.DevTools
  const logs = yield* devtools.logs
  ```
  
  - You need no logger for it, and the loggers of your program go on as before. A tick that a rollback ran again is in the log once, and the entries of a game stay after it ends.
  - A room that `Room.open` opens under `DevTools.layer` is in the panel under its own name.
  - A session that you step yourself is measured against the rate of its game, not against 60 ticks a second. `hz` still sets another one.
  - A tool of your own can hear the logs too. Give `Inspect.Sources` a `logger`, and `Inspect.originOf` says which node an entry is from. `register` gets the name of the game as its second argument.
  - What the nodes log while the panel reads a checkpoint or a recording goes nowhere.

### Patch Changes

- 62f8456: Give the keyboard back to the game when the inspector minimizes. Its keys did nothing until the player clicked the page.
- Updated dependencies [2461a85]
- Updated dependencies [023c3d2]
- Updated dependencies [3338cb5]
- Updated dependencies [d5995e6]
- Updated dependencies [f8d0535]
- Updated dependencies [a820fa6]
- Updated dependencies [2f16042]
- Updated dependencies [1f9bc9f]
- Updated dependencies [f911937]
- Updated dependencies [3cc1019]
- Updated dependencies [a962bba]
- Updated dependencies [3b4c7fd]
- Updated dependencies [f911937]
- Updated dependencies [f911937]
- Updated dependencies [bde27ae]
- Updated dependencies [135e0e7]
- Updated dependencies [7c2eb97]
- Updated dependencies [68d1738]
- Updated dependencies [0e39621]
- Updated dependencies [072b4fd]
- Updated dependencies [9a27dc3]
- Updated dependencies [0b131b6]
- Updated dependencies [80edc72]
- Updated dependencies [191a35d]
- Updated dependencies [919330e]
- Updated dependencies [57fc423]
- Updated dependencies [4b82e6f]
- Updated dependencies [850d0cf]
- Updated dependencies [332da2c]
- Updated dependencies [a6c4cc1]
- Updated dependencies [73f6015]
- Updated dependencies [553039a]
- Updated dependencies [dce8685]
- Updated dependencies [9a27dc3]
- Updated dependencies [b53307d]
- Updated dependencies [8b5a9c6]
- Updated dependencies [2e5922c]
- Updated dependencies [e7871d6]
- Updated dependencies [53c0b94]
- Updated dependencies [0e39621]
- Updated dependencies [9a27dc3]
- Updated dependencies [7d78e01]
- Updated dependencies [c3bd0dc]
- Updated dependencies [6ada15c]
- Updated dependencies [1049bef]
- Updated dependencies [a01f86a]
- Updated dependencies [dee1486]
- Updated dependencies [38a616d]
- Updated dependencies [4954ef1]
- Updated dependencies [383fea9]
- Updated dependencies [d36ef16]
- Updated dependencies [75ab8bb]
- Updated dependencies [73f6015]
- Updated dependencies [919330e]
- Updated dependencies [6aea66a]
- Updated dependencies [9ae07ac]
- Updated dependencies [1667e95]
- Updated dependencies [fe83f91]
- Updated dependencies [f996847]
- Updated dependencies [50ff2a7]
- Updated dependencies [8eb9474]
- Updated dependencies [f664d14]
- Updated dependencies [91ba7d9]
- Updated dependencies [3138662]
- Updated dependencies [b23e9aa]
- Updated dependencies [9a27dc3]
- Updated dependencies [8ee1b7f]
- Updated dependencies [af56f2c]
- Updated dependencies [07de725]
- Updated dependencies [f3fd273]
- Updated dependencies [c3bd0dc]
- Updated dependencies [c0536f0]
- Updated dependencies [c3bd0dc]
- Updated dependencies [8fc1bc3]
- Updated dependencies [9a27dc3]
- Updated dependencies [a0c9d61]
- Updated dependencies [9a27dc3]
- Updated dependencies [ba296a3]
- Updated dependencies [f911937]
- Updated dependencies [c1cc2ec]
- Updated dependencies [fe83f91]
- Updated dependencies [e2983c9]
- Updated dependencies [39acdae]
- Updated dependencies [0e39621]
- Updated dependencies [a242b56]
- Updated dependencies [3863f2a]
- Updated dependencies [411e78a]
- Updated dependencies [a09ab48]
- Updated dependencies [e1c2b92]
- Updated dependencies [3cbe0de]
- Updated dependencies [c8f6c6c]
- Updated dependencies [f911937]
- Updated dependencies [f911937]
- Updated dependencies [dd4b80f]
- Updated dependencies [73f6015]
- Updated dependencies [e948c9b]
- Updated dependencies [f911937]
- Updated dependencies [4d3ea62]
- Updated dependencies [9a27dc3]
- Updated dependencies [c8fbcf9]
- Updated dependencies [c3bd0dc]
- Updated dependencies [6ada15c]
- Updated dependencies [c99560e]
- Updated dependencies [f245b2f]
- Updated dependencies [fe83f91]
- Updated dependencies [0e39621]
- Updated dependencies [dbcaa8c]
- Updated dependencies [c9f6824]
- Updated dependencies [4c9be0c]
- Updated dependencies [39acdae]
- Updated dependencies [ef98062]
- Updated dependencies [6ad1d65]
- Updated dependencies [aa3e819]
- Updated dependencies [2461a85]
- Updated dependencies [8cf3ab7]
- Updated dependencies [9ab6c54]
- Updated dependencies [1e1cad9]
- Updated dependencies [c3bd0dc]
- Updated dependencies [21ca9c4]
- Updated dependencies [6640142]
- Updated dependencies [2c6c56c]
- Updated dependencies [75ab8bb]
- Updated dependencies [b14b99a]
- Updated dependencies [7409826]
- Updated dependencies [e948c9b]
- Updated dependencies [6a00b80]
- Updated dependencies [a94e1f6]
  - arcadekit@1.0.0-alpha.3
