---
title: "Let an agent debug your game"
topics: [devtools]
---

A coding agent can read the game that you are playing, pause it, and play it when you allow that. It sees the logs, the timeline, the profile, every node and every ECS entity, at the live tick or at one that the [inspector](/guides/inspector/) still keeps. It uses the Model Context Protocol (MCP), so any agent that supports MCP over HTTP can connect.

## Add the Vite plugin

Install the tools and the Node platform of Effect:

```sh
pnpm add -D @arcadekit/devtools@alpha @effect/platform-node
```

Add the plugin to your Vite configuration. Your game does not change:

```ts
import { defineConfig } from "vite"
import { DevToolsVite } from "@arcadekit/devtools/node"

export default defineConfig({
  plugins: [DevToolsVite.plugin()]
})
```

`vite dev` now starts a server for agents beside your page, and shows the inspector panel on every page. The plugin does nothing in a build, a preview or a test. Point your agent at the address that Vite prints. Many agents read a `.mcp.json` in your project:

```json
{
  "mcpServers": {
    "arcadekit": { "type": "http", "url": "http://127.0.0.1:4784/mcp" }
  }
}
```

Open your game in a browser and ask the agent about it. The page has to stay open and visible, because a browser runs no frames for a hidden tab.

| Option | What it does |
| --- | --- |
| `panel` | `false` hides the panel. The agent reads the game all the same. An object sets `open`, `tab`, `position` and `maxTicks`. |
| `port` | The port of the server for agents. Use another one for each project that you run at the same time. |
| `keep` | How many closed pages to keep the logs of. The default is 5. |
| `input` | `true` lets the agent [play](#let-the-agent-play). It is off by default. |
| `webMcp` | `false` stops the page from offering the tools itself, as in [without a server](#without-a-server). |

If your program provides a `DevTools.layer` of its own, the page shows that panel only, and the agent reads the same games.

## What the agent can do

| Tool | What it does |
| --- | --- |
| `list_games` | Lists the games that run and the last ones that ended, with their matches, players and links, and what broke them. |
| `read_logs` | Reads what your nodes log with `Effect.log`, why a game stopped, and page errors that nobody caught. |
| `list_activity` | Lists the input, the messages, and the nodes that came or went. |
| `get_profile` | Tells what the ticks, the nodes and the systems cost, and which ticks were slowest. |
| `get_tick` | Reads everything about one tick. |
| `list_nodes`, `get_node` | Reads the nodes of the page or of a match. |
| `diff_nodes` | Tells what changed in a match between two ticks. |
| `query_world` | Reads the entities of an [ECS world](/guides/ecs/), by component. |
| `pause`, `step`, `resume` | Stops the page, also at an earlier tick, runs a number of ticks, and lets it run on. |
| `wait` | Waits for a tick, a log or an event. |
| `save_file` | Writes a checkpoint, a recording or a profile to a new file in the temporary folder of your system. |
| `list_actions`, `play` | Tells what a person can do in the game, and does it. Only with `input: true`. |

The agent and the panel share one clock. When the agent pauses the game, the panel shows the same tick, and its launcher says **Paused** while it is minimized. **Resume** in the panel ends the pause of an agent. Minimizing the panel does not.

A page that you load again is a new program. Its games get a new number, such as `Arena@2` after `Arena@1`, and the logs of the old one stay. The agent has to name a game only when more than one runs. Logs go to the server as they come. Everything else stays in the page until the agent asks for it, so the server adds nothing to the time of a tick.

Pausing an online match stops only the page of the agent. The other players go on.

## Let the agent play

An agent that can play reproduces a bug by itself, and checks its own fix. Allow it in the plugin:

```ts
import { DevToolsVite } from "@arcadekit/devtools/node"

export default { plugins: [DevToolsVite.plugin({ input: true })] }
```

`list_actions` tells which [actions](/guides/input/) the page has, and which messages each match takes from a player. `play` takes a list of steps. Each one says what is held, what is sent and for how many ticks. This one drives for 30 ticks and jumps in the last of them:

```json
{
  "steps": [
    { "ticks": 29, "hold": { "Kart.Steer": 1 } },
    { "hold": { "Kart.Steer": 1, "Kart.Jump": true } }
  ]
}
```

A step holds only what it names, and everything is let go after the last one. One call plays up to 600 ticks. A paused game runs exactly these ticks and stands still again, so the agent can take its time between two calls. All steps are checked first. A name or a value that does not fit moves nothing.

The input of the agent joins your keys before any node hears it. A menu in front of the match holds it back too, and an online match predicts it and rolls it back like yours. You can play at the same time, and the agent goes on when the window loses the focus. No tool sets the state of a node, so whatever the agent reaches, a player can reach.

A recording has this input as well. When the page runs with `record: true`, ask the agent for `save_file` with the kind `recording`, and keep the file as a test with [`Replay.verify`](/guides/replay/).

A room on a server has no seats, so the agent plays on the page of a player who joined it.

## Read a server that runs rooms

A program without a page uses `DevToolsHeadless.layer`. Each room that `Room.open` opens under it is in `list_games`, beside the pages that joined it:

```ts
import { Effect } from "effect"
import { Room } from "arcadekit/server"
import { DevToolsHeadless } from "@arcadekit/devtools"

export const serve = Effect.gen(function*() {
  const room = yield* Room.open(ArenaGame, { name: "lobby" })
  return yield* Room.pace(room)
}).pipe(Effect.scoped, Effect.provide(DevToolsHeadless.layer({ maxTicks: 120 })))
```

It looks for the server at `http://127.0.0.1:4784`, before or after that one starts. Set `server` for another address. A room has no clock that a tool can stop, so `pause` and `step` fail for it. Read an earlier tick with `tick` instead.

## Use another bundler

Run the server yourself, and give its address to the layer:

```sh
pnpm exec arcadekit-devtools --port 4784
```

```ts
import { DevTools } from "@arcadekit/devtools"

export const tools = DevTools.layer({ server: "http://127.0.0.1:4784" })
```

Add `--input` to let the agent play. `DevToolsServer.layer` from `@arcadekit/devtools/node` is the same server as a layer, for a Node program of your own.

## Without a server

Some browsers let a page offer tools to an agent, with [WebMCP](https://webmachinelearning.github.io/webmcp/). In such a browser, `DevTools.layer` and `DevToolsHeadless.layer` register the same tools as `arcadekit_list_games` and so on, and no server is needed. `save_file` is not among them, because a page cannot write a file. Set `webMcp` to `{ input: true }` to let such an agent play, or to `false` to turn the tools off. For an agent that comes through a server, the server decides whether it can play.

## Who can connect

The server listens on `127.0.0.1` only. It refuses a web page that asks for the tools, and only a page from your own machine can add its games. There is no password, so any program on your machine can connect, as it can to the development server. The agent reads whatever your game holds, except a `Redacted` value. With `input: true` it also acts as you do, in an online match too. Do not provide the layer in a build that you publish.
