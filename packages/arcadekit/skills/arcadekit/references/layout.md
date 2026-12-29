# Set up a game project

## Check versions and imports

Use the game's package manager, bundler and module conventions. Read the installed manifest and lockfile first. These references target the 1.0 API with Effect 4. For a new TypeScript ESM app targeting the 1.0 alpha, install `arcadekit@alpha` and `effect@^4.2.1`. Check the resolved versions and peer requirements before using these APIs.

Use the public entry points in the package's `exports` map. Follow `types` to inspect declarations. Keep `dist` paths out of application imports. Match each optional adapter to the core version and satisfy its peer dependencies. With preview builds, take core and adapters from the same commit.

| Target | Packages |
| --- | --- |
| Rules, headless play, Canvas 2D, input and testing helpers | `arcadekit` and `effect` |
| Test runner | `vitest` and `@effect/vitest` as dev dependencies compatible with the installed Effect version |
| Inspector and profiler | `@arcadekit/devtools` as a dev dependency |
| PixiJS | `@arcadekit/pixi` and `pixi.js` |
| Three.js | `@arcadekit/three` and `three`, plus `@types/three` for TypeScript |
| WebGPU | `@arcadekit/gpu` in a capable browser, or `@arcadekit/vgpu` with `vgpu` for passes of your own |
| 2D physics with Rapier | `@arcadekit/rapier` and its [solver peer](./worlds.md) |
| 2D or 3D physics with Jolt | `@arcadekit/jolt` |

Read the [getting started tutorial](https://arcadekit.dev/start/), [API reference](https://arcadekit.dev/api/) and [renderer guide](https://arcadekit.dev/guides/renderers/).

## Find your way around Beacon Run

```text
beacon-run/
  src/
    run/          run.ts                      the root node of the game
                  boat.ts, beacon.ts          the nodes in it
                  controls.ts, course.ts      actions and fixed data
                  run-view.ts                 what draws the run
    harbor/       harbor.ts                   course selection
                  traffic.ts, traffic-view.ts the ferries behind it, and what draws them
    game/         campaign.ts                 what the screens may ask of the page
                  page.ts                     the root node of the page
                  voyage.ts, pause-menu.ts, results.ts    the screens around a run
    web/          views.ts, main.ts           the HTML, and the entry
    profile/      best-times.ts               versioned local records
    server/       matches.ts                  the room of an online run, and who may come in
    editor/       dock-preview.ts             a tool that uses physics
  test/           run, property, resume, campaign and crew tests
```

The snippets use explicit `.ts` imports and `@effect/vitest`. Keep the target project's module and test conventions.

## Keep imports flowing one way

A node imports the nodes it adds. A child never imports its parent. When it needs something of a node above it, declare that as a `Node.Contract` in a file both can import, and let the parent implement it. Only the page and the entry import a view, so a server never loads a renderer.

| Responsibility | Owns | May depend on |
| --- | --- | --- |
| Actions | Names, control kinds and default bindings | Nothing else in the game |
| Contract | What a node offers to those below it | Types only |
| Node | State, children, handlers, timers | The classes it adds, contracts above it, pure gameplay modules. On the page, services too. |
| View | Drawing, layout and feedback, in a follower or in HTML | The class it draws, contracts it reads, the renderer |
| Entry | Startup, service Layers and shutdown | The root view and platform implementations |
| Tests | Stories, properties, device sequences and replays | The narrowest boundary that exercises the behavior |

Give each node its own file, and keep a message next to the node that announces it. Group by gameplay feature as the code grows.

A multiplayer client and server share the game. Keep credentials, authorization and private data in the server.

## Wire services at the edge

The entry supplies storage and a renderer. The same nodes run in a test without IndexedDB or a canvas. Call the returned cleanup when the page or component goes away.

```ts
// src/web/main.ts
import { Effect, Fiber } from "effect"
import { Input } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { IndexedDB } from "arcadekit/save"
import { HelmKeys, MenuKeys } from "./keys.ts"
import { CampaignScreen } from "./views.ts"

export function mount(element: HTMLElement) {
  const play = Browser.run(CampaignScreen, element).pipe(
    Effect.scoped,
    Effect.provide([IndexedDB.layer("beacon-run"), Canvas.layer, Input.layer(HelmKeys, MenuKeys)]),
    Effect.tapError(error => Effect.logError(error))
  )
  const fiber = Effect.runFork(play)
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}
```

`Input.layer` takes the [table of keys](./nodes.md) of every group that the page or its games listen to. Without one of them the entry does not compile, and the error names the action.

See [nodes](./nodes.md), [the page](./page.md), [browser integration](./browser.md) and [testing](./testing.md).
