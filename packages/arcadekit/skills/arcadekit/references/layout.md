# Set up a game project

## Check versions and imports

Use the game's package manager, bundler and module conventions. Read the installed manifest and lockfile first. These references target the 1.0 API with Effect 4. For a new TypeScript ESM app targeting the 1.0 alpha, install `arcadekit@alpha` and `effect@^4.2.1`. Check the resolved versions and peer requirements before using these APIs.

Use the public entry points in the package's `exports` map. Follow `types` to inspect declarations. Keep `dist` paths out of application imports. Match each optional adapter to the core version and satisfy its peer dependencies. With preview builds, take core and adapters from the same commit.

| Target | Packages |
| --- | --- |
| Rules, headless play, Canvas 2D, input and testing helpers | `arcadekit` and `effect` |
| Test runner | `vitest` and `@effect/vitest` as dev dependencies compatible with the installed Effect version |
| PixiJS | `@arcadekit/pixi` and `pixi.js` |
| Three.js | `@arcadekit/three` and `three`, plus `@types/three` for TypeScript |
| WebGPU | `@arcadekit/vgpu` and `vgpu` in a capable browser |
| Rapier | `@arcadekit/rapier` and the [solver peer for the chosen dimension](./worlds.md) |

Read the [getting started tutorial](https://arcadekit.dev/start/), [API reference](https://arcadekit.dev/api/) and [renderer guide](https://arcadekit.dev/guides/renderers/).

## Find your way around Beacon Run

The snippets show the files below. Artwork and unrelated handlers are omitted.

```text
beacon-run/
  src/
    run/          Course.ts, controls.ts, Run.ts        the shared rules and the actions they use
    harbor/       Harbor.ts, Traffic.ts                 course selection and ferry traffic
    game/         Campaign.ts                           which screen is open, and what follows a run
                  PauseMenu.ts, Results.ts              the screens around a run
    web/          CampaignScreen.ts, panels.ts          drawing
                  main.ts                               entry, devices and services
    profile/      BestTimes.ts                          versioned local records
    crew/         Online.ts                             the same boat over a network
    server/       matches.ts                            the authority of an online match
    editor/       DockPreview.ts                        optional physics preview
  test/           Run.test.ts, Property.test.ts         the rules
                  Campaign.test.ts                      real bindings, services and replay
                  Resume.test.ts                        checkpoints
                  Crew.test.ts                          two machines and a slow link
```

Follow a lamp press from [the action](./building-blocks.md) to the decision in `Run`, then [a story that tests it](./testing.md). The [online crew](./multiplayer.md) reaches the same decision through a server. The snippets use explicit `.ts` imports and `@effect/vitest`. Keep the target project's module and test conventions.

## Keep imports flowing one way

A contract knows no other scene's logic, so any file can import it. Logic imports the contracts it uses and the logic of the children it selects. A view imports the logic it draws and the views it places. Nothing imports a view except another view and the entry.

| Responsibility | Owns | May depend on |
| --- | --- | --- |
| Actions | Names, control kinds and default bindings | Nothing else in the game |
| Contract | Props, model, input, `accepts`, `emits`, `shares`, `captures` | Actions, schemas and other contracts' types |
| Logic | Handlers, timers, children, `uses` | Contracts, pure gameplay modules, children's logic. In a local scene, services too. |
| View | Drawing, layout and feedback | Its logic, contracts it reads, the renderer |
| Entry | Startup, service Layers, asset lifetimes and shutdown | The root view and platform implementations |
| Tests | Stories, invariants, device sequences and replay fixtures | The narrowest boundary that exercises the behavior |

Put a contract and its logic in one file while only the parent uses them. Split them when two scenes need each other, or when a scene is read from a file its logic already imports. Give each kind of entity a file with its contract and logic, and the world they share a file of its own. Keep a message next to the contract that accepts or emits it. Group by gameplay feature as the code grows.

A multiplayer client and server share the simulation. Keep credentials, authorization and private data in the server.

## Wire services at the edge

The entry supplies storage to the campaign. The same rules run in a test without IndexedDB or a canvas. Call the returned cleanup when the page or component goes away.

```ts
// src/web/main.ts
import { Effect, Fiber } from "effect"
import { Browser } from "arcadekit/browser"
import { IndexedDB } from "arcadekit/save"
import { Boat, Menu } from "../run/controls.ts"
import { CampaignScreen } from "./CampaignScreen.ts"

export function mount(element: HTMLElement) {
  const play = Browser.run(CampaignScreen, element, { actions: [Boat, Menu] }).pipe(
    Effect.scoped,
    Effect.provide(IndexedDB.layer("beacon-run")),
    Effect.tapError(error => Effect.logError(error))
  )
  const fiber = Effect.runFork(play)
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}
```

`actions` lists every group the game binds. A group left out has no devices.

See [scene rules](./building-blocks.md), [composition](./runtime.md), [browser integration](./browser.md) and [testing](./testing.md).
