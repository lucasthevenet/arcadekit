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

The snippets show selected files from a larger game. Start with the parts relevant to the change. The paths below explain the imports across references. App setup, other screens and unrelated handlers are omitted.

```text
beacon-run/
  src/
    run/          Course.ts, Run.actions.ts, Run.ts    shared race rules
    harbor/       Harbor.ts, Traffic.ts                 course selection and ferry traffic
    game/         Campaign.ts, RecordBest.ts            routes and confirmed effects
                  Practice.ts, Pause.ts, Results.ts     practice mode and campaign screens
    web/          controls.ts, CampaignScreen.ts        devices and drawing
                  panels.ts, main.ts, inspect.ts        artwork, entry and diagnostics
    profile/      BestTimes.ts                          versioned local records
    crew/         Local.ts, Online.ts                   two ways to control the same boat
    server/       matches.ts                            authoritative sessions
    editor/       DockPreview.ts                        optional physics preview
  test/           Run.test.ts, controls.test.ts         rules and bindings
                  Resume.test.ts, LampReplay.test.ts    checkpoints and replay
                  Crew.test.ts                          late inputs and rollback
```

Follow a lamp press from [web controls](./browser.md) to [the decision in Run](./building-blocks.md) and [a story that tests it](./testing.md). The [online crew](./multiplayer.md) reaches the same decision through a different driver. The snippets use explicit `.ts` imports and `@effect/vitest`. Keep the target project's module and test conventions.

## Separate rules from the host

A small game can start with one scene, one view and a test. Keep the rules importable from a headless test without constructing a canvas, connecting to a service or starting the game.

| Responsibility | Owns | May depend on |
| --- | --- | --- |
| Scene | Props, model schema, control names, messages, decisions and tick rules | Pure gameplay modules and simulation data |
| Simulation | Registered scenes, routes, policies, preparation and resource hooks | Scene definitions and service contracts |
| Presentation | Device bindings, drawing, UI selectors and feedback | Scenes, shared selectors, the renderer and UI libraries |
| Host | Startup, service Layers, asset lifetimes, event listeners and shutdown | The game, presentation and platform implementations |
| Tests | Stories, invariants, device sequences and replay fixtures | The narrowest boundary that exercises the behavior |

Keep a message and its exclusive outcomes near the rule they describe. Extract shared definitions when several scenes or consumers need them. Define scenes before wiring routes and policies so imports flow in one direction. Group by gameplay feature as the code grows.

A multiplayer client and server can share the input protocol and deterministic rules. Keep credentials, authorization and private data in the server. A browser entry point should acquire the canvas after it exists and release the mount on disposal or hot reload.

## Wire services at the edge

The browser entry point supplies storage to the campaign's record policy. The same rules can run in a test without IndexedDB or a canvas. Call the returned cleanup when the component releases its canvas.

```ts
// src/web/main.ts
import { Effect, Fiber } from "effect"
import { BrowserHost } from "arcadekit/browser"
import { IndexedDB } from "arcadekit/save"
import { CampaignScreen } from "./CampaignScreen.ts"

export function mount(canvas: HTMLCanvasElement) {
  const play = BrowserHost.run(CampaignScreen, {}, canvas).pipe(
    Effect.provide(IndexedDB.layer("beacon-run")),
    Effect.tapError(error => Effect.logError(error))
  )
  const fiber = Effect.runFork(play)
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}
```

See [scene rules](./building-blocks.md), [runtime ownership](./runtime.md), [browser integration](./browser.md) and [testing](./testing.md).
