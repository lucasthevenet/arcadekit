---
"arcadekit": minor
"@arcadekit/devtools": minor
---

A coding agent can play your running game, when you allow it:

```ts
import { DevToolsVite } from "@arcadekit/devtools/node"

export default { plugins: [DevToolsVite.plugin({ input: true })] }
```

- `list_actions` tells which actions the page has and which messages its matches take. `play` holds actions and sends messages for exact numbers of ticks. A paused game runs those ticks and stands still again.
- The input joins the keys of the person at the seat, so it is routed, recorded and rolled back like them. No tool sets the state of a node.
- `arcadekit-devtools --input` and `DevToolsServer.layer({ input: true })` allow it without Vite, and `webMcp: { input: true }` for an agent in the browser.
- The handle of `Browser.attach` has `controls`, for a tool that plays: `hold` keeps an action held for a seat, and `tell` sends a message. `Inspect.Host` has them too, with the type `Inspect.Controls`.
