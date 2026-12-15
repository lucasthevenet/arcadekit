# arcadekit

Write a game as a synchronous TypeScript scene. Step it in a test, drive it with a browser clock, or open a headless match with Effect services. The same rules run in each case.

This branch is the **1.0.0-alpha.0** remake. It targets Effect 4. The core and each optional renderer are separate ESM packages. Earlier versions of `arcadekit` have a different API.

Run `pnpm run docs:dev` after installation to open the [documentation site](apps/docs/README.md) locally. Start with a playable scene, browse the guides or search the API reference generated from the package exports and JSDoc.

## Run the examples

Use Node 24 and pnpm 11 in this checkout. The root `package.json` pins the exact pnpm version.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm run example
pnpm run example:relay
pnpm run example:save
pnpm run example:replay
pnpm run example:inspector
pnpm run example:input
pnpm run example:spatial
pnpm run example:navigation
pnpm run example:ai
pnpm run example:level
pnpm run example:inventory
pnpm run example:abilities
pnpm run example:dialogue
pnpm run example:progression
pnpm run example:turns
pnpm run example:timers
pnpm run example:constraints
pnpm run example:animation
pnpm run example:timeline
pnpm run example:camera
pnpm run example:sprites
pnpm run example:lighting
pnpm run example:particles
pnpm run example:quality
pnpm run example:accessibility
pnpm run example:commands
pnpm run example:plugins
pnpm run example:worker
pnpm run example:outbox
pnpm run example:server
pnpm run example:rooms
pnpm run example:replication
pnpm run example:testing
pnpm run example:profiling
pnpm run example:multiplayer
pnpm run example:multiplayer:web
pnpm run example:ecs
pnpm run example:physics
pnpm run example:physics3d
pnpm run example:assets
pnpm run example:audio
```

[The console example](examples/play.ts) queues boosts at ticks 1, 2 and 31. The middle boost is refused. The runner finishes at tick 76, and a score service prints the result. No graphics or external services are required.

The [relay example](examples/play-relay.ts) starts in a lobby, pauses the race for 20 match ticks, reaches results at match tick 97 and returns to the lobby. The race itself still takes 76 ticks.

The [save example](examples/play-save.ts) closes a paused match, restores both scenes in a new scope and saves the result as a second revision.

The [replay example](examples/play-replay.ts) moves the first boost from tick 1 to tick 3 on a separate timeline. Inspecting tick 31 explains why the runner finishes 12 ticks later.

The [inspector example](examples/inspector.ts) builds a self-contained `dist/inspector.html`. Open it in a browser, send a parcel with Space and pause to inspect it in **World**. Press X with the game focused to see a rejected dispatch in **Activity**.

[Gate Rush](examples/input.ts) builds a self-contained `dist/input.html`. Steer two ships with A/D and the arrows, a mouse or pen, two fingers or two gamepads. Press Space to start or pause. Swap the keyboard controls during a run.

[Orbit Survey](examples/spatial.ts) builds `dist/spatial.html`. Click or drag to find nearby satellites and moons. Pause the orbits, adjust the radius and switch between a grid and a bounding volume hierarchy (BVH).

[Harbor Pilot](examples/navigation.ts) builds a self-contained `dist/navigation.html`. Place a buoy in the narrow channel on the dotted route, then set sail. Move the flag or block a passage while underway to see the boat replan. With the map focused, use the arrows and Enter to edit, Space to sail or pause and R to reset.

[Pollen Patrol](examples/ai.ts) builds `dist/ai.html`. Choose a flower and trigger rain while the bee carries nectar. Watch the active behavior switch to shelter, then finish delivery when the weather clears. With the meadow focused, use 1–3 to select a flower, R to change the weather, Space to pause and N to advance one tick.

[Alpine Post](examples/level.ts) builds a self-contained `dist/level.html` from [five Tiled maps](examples/levels). Drive east to collect the mail. Reverse to watch unloaded sections return with their letters still collected. The track shows scheduled and active sections. Zoom changes the view while the train determines which sections load. With the game focused, use the arrow keys to travel, Space to stop and R to reset.

[Moonbrew](examples/inventory.ts) builds a self-contained `dist/inventory.html`. Gather ingredients and brew three orders. Select a stack in the satchel, then choose another slot to move, merge or swap it. **Split one** moves a single unit. **Return one** gives an ingredient back to the garden. Deliver each order to earn its coins.

[Skybloom](examples/abilities.ts) builds a self-contained `dist/abilities.html`. Water each floating island with Rain, then channel Sunbeam to grow its tree. Spend nine sunlight on Bloom to restore the garden. Tap an island or aim with the arrow keys. Cast with the buttons or 1–3, cancel Sunbeam with Escape and restart with R.

[The Last Ferry](examples/dialogue.ts) builds a self-contained `dist/dialogue.html`. Talk to Moss, relight three buoys and guide the ferry to Moon Cove or Bellwick Village. Each route has its own signal sequence and ending. Tap the replies and buoys, or use 1–2 to reply, A–C to signal and R to restart.

[Reef Runner](examples/progression.ts) builds a self-contained `dist/progression.html`. Collect pearls, spend skill points and reach the vault at level 5 before your air runs out. Tap glowing tiles and upgrades, or move with the arrow keys or WASD. Use 1–3 for Fins, Tank and Magnet, Q/E/Z/C for diagonal moves with Fins and R to restart. Reassign points mid-dive to try a different route. Changing tanks preserves the air already spent.

[Orchard Draft](examples/turns.ts) builds `dist/turns.html`. Predict the fruit that will remain, then pick one fruit each. A correct prediction earns four extra points. The trailing player picks first in the next round. Tap the cards or use 1–3, Enter to continue and R to restart.

[Starfall](examples/timers.ts) builds `dist/timers.html`. Tap a star or press its letter before it fades. Changing the sky leaves the star sequence intact. Press Escape to pause.

[Bell Walk](examples/constraints.ts) builds `dist/constraints.html`. Hold an arrow key, A/D or an on-screen arrow to walk the hiker up two steps. Push the hanging bell and walk back through its swing. R resets the trail.

[Puffin Post](examples/animation.ts) builds `dist/animation.html`. Tap the scene or press Space when the letter is in the striped zone. A marker at the top of the jump checks whether the puffin caught the letter.

[Moonrise Crossing](examples/timeline.ts) builds `dist/timeline.html`. Pause the crossing, scrub the playhead or skip to the harbor. The moon, sail and lights run on independent tracks.

[Twin Trails](examples/camera.ts) builds `dist/camera.html`. Guide two rovers from their own cameras or the shared minimap.

[Cloud Cart](examples/sprites.ts) builds `dist/sprites.html`. Switch rails to collect stars along a scrolling mountain route.

[Lantern Hill](examples/lighting.ts) builds `dist/lighting.html`. Watch a windmill at sunset and pull back to lower its detail.

[Night Bloom](examples/particles.ts) builds `dist/particles.html`. Draw a trail of sparks and trigger bursts.

[Star Census](examples/quality.ts) builds `dist/quality.html`. Pan across a star field and simulate rendering costs to exercise adaptive resolution.

[Bell Garden](examples/accessibility.ts) builds `dist/accessibility.html`. Play a melody in English or Arabic with sound on or off.

[Trail Radio](examples/commands.ts) builds `dist/commands.html`. Change routes to cancel a forecast or disconnect a simulated radio feed.

[Kite Festival](examples/plugins.ts) builds `dist/plugins.html`. Save and restore a flight with matching wind and kite plugins.

[Little Current](examples/worker.ts) builds `dist/worker.html` with a bundled worker. Guide the shoal while its simulation runs off the main thread.

[Parcel Pier](examples/outbox.ts) builds `dist/outbox.html`. Simulate a lost reply and recover the same delivery after a reload.

[Rally Bay](examples/server.ts) builds `dist/server.html` for offline play against the computer. For live WebSockets, run `pnpm run serve:server` and open `http://127.0.0.1:3000` in one or two tabs. Drag on the court or use the arrow keys to move. Press Space to serve. The first player to five points wins.

[Windward Cup](examples/rooms.ts) builds `dist/rooms.html` for solo racing. Run `pnpm run serve:rooms` for live rooms at `http://127.0.0.1:3000`. Use **Quick match** in two tabs or open a **Private room** and follow its player and spectator links. Both skippers must be ready. Press Space or tap **Trim sail** when the needle enters the green zone. Try **Drop link** and **Reconnect** during a race.

[Lantern Reef](examples/replication.ts) builds `dist/replication.html` for offline play. Run `pnpm run serve:replication` and open `http://127.0.0.1:3000` in two tabs for live play. Tap to steer or use WASD and the arrow keys. Find five specimens matching your private targets to score. Toggle **Interpolate** to see the ten updates per second, or **Spectate** to see the public view. Extra tabs join as spectators.

[Echo Pass](examples/testing.ts) builds `dist/testing.html`. Hold Space or touch the course to climb through eight hoops. Release to dive. Change the connection to **Storm** to see the blue plane follow delayed, lossy updates. **Run checks** exercises 64 generated flights and a full autopilot run. Select **Lower speed limit** to try an intentionally false property and see the shortest failing sequence the runner found.

[Peg Drop](examples/profiling-view.ts) builds `dist/profiling.html`. Tap the board to drop a marble or press Space for a burst of 20. In **Profile**, click a slow tick to inspect its systems, toggle **Collisions** and follow the score packets on **Network**. The scoreboard uses a local transport pair and works offline.

The [multiplayer example](examples/play-multiplayer.ts) delays one player's first packet, then compares the host and both clients after rollback. The [interactive version](examples/rollback.ts) builds `dist/rollback.html`. Adjust the delay, drive with A, D and Space, then pause and step through a correction. Its three sessions run locally.

The [courier example](examples/play-couriers.ts) dispatches two parcels, saves the world at tick 3 and delivers them at ticks 4 and 6 after restoring.

The [physics example](examples/play-physics.ts) restores a falling ball halfway through a sensor crossing and detects the landing on tick 60.

[Domino Run](examples/dominoes.ts) builds a self-contained `dist/dominoes.html`. Tap the board to tip the first of 57 tiles, switch cameras and watch the collision count. With the board focused, Space starts the chain and R resets it.

The [asset example](examples/play-assets.ts) verifies and loads a course, clears the cache, then finishes the race on tick 204 from a saved checkpoint. All its sources are inline, so it works offline.

The [audio example](examples/play-audio.ts) runs the same race cues on a silent mixer and reports what played. The [browser example](examples/feedback-canvas.ts) adds Web Audio and an Effect UI control.

The repository root is a private pnpm workspace. [The core](packages/arcadekit) and the three optional renderers live under `packages/`. Run `pnpm run build` at the root to build all four packages or `pnpm run build:core` for the core alone.

To try this branch in another app, run `pnpm --filter arcadekit pack` at the root and install the resulting tarball alongside `effect@^4.2.1`. To pack a renderer, use its workspace name, for example `pnpm --filter @arcadekit/vgpu pack`. Install its tarball alongside the matching core and renderer peer. `pnpm --filter './packages/*' pack` builds all four tarballs.

| Import | Use |
| --- | --- |
| `arcadekit` | Scenes, tick clocks, typed messages, policies and scoped sessions |
| `arcadekit/ecs` | Optional entity worlds, components, queries, systems and relationships |
| `arcadekit/math` | Vectors, angles, unit quaternions, matrices and axis-aligned bounds |
| `arcadekit/spatial` | 2D and 3D transform hierarchies, grids and bounding volume hierarchies |
| `arcadekit/navigation` | Weighted grids, convex 2D navigation meshes, deterministic A* searches and steering |
| `arcadekit/ai` | Hierarchical statecharts, behavior trees and per-agent memory |
| `arcadekit/level` | Typed Tiled, LDtk and glTF imports, 2D and 3D regions and scheduled activation |
| `arcadekit/inventory` | Fixed slots, stack limits, transfers, recipe batches and retained tools |
| `arcadekit/abilities` | Typed targets, costs, charges, cooldowns, windups, channels and interruptions |
| `arcadekit/dialogue` | Branching conversations, guarded replies and one-time choices |
| `arcadekit/quests` | Quest prerequisites, objective counts, abandonment and reward claims |
| `arcadekit/progression` | XP thresholds, level unlocks, ranked skills, prerequisites and refunds |
| `arcadekit/turns` | Rounds, sequential and simultaneous phases, initiative and tick deadlines |
| `arcadekit/animation` | Sprite sheet regions, clip transitions, weighted poses and tick markers |
| `arcadekit/timeline` | Easing, sequences, parallel tracks, playback controls and ordered cues |
| `arcadekit/camera` | 2D follow, minimaps, split screens and 3D picking |
| `arcadekit/particles` | Fixed-capacity emitters, GPU batch writers and fading trails |
| `arcadekit/quality` | Renderer capability selection, adaptive resolution and frustum culling |
| `arcadekit/accessibility` | Scoped DOM preferences, focus, captions, translations and haptics |
| `arcadekit/commands` | Typed Effect services, request concurrency and keyed streams |
| `arcadekit/plugins` | Dependency planning, typed Layers, ECS contributions and compatibility manifests |
| `arcadekit/worker` | Scoped worker sessions, transferable frames and OffscreenCanvas |
| `arcadekit/outbox` | Atomic result storage, leased delivery, retries and recovery on SQLite and IndexedDB |
| `arcadekit/server` | Fixed-rate and manually driven multiplayer servers, input budgets and per-player queues |
| `arcadekit/transport` | Scoped, bounded WebSocket and in-memory packet connections |
| `arcadekit/rooms` | Guest credentials, authenticated lobbies, matchmaking, teams, invitations, spectators and reconnects |
| `arcadekit/replication` | Per-connection views, acknowledged deltas, interest filters and interpolation |
| `arcadekit/physics2d` | Scoped Rapier 2D simulation, collision events and spatial queries |
| `arcadekit/physics3d` | Scoped Rapier 3D simulation, quaternion poses, compound shapes and collision queries |
| `arcadekit/assets` | Typed asset references, versioned manifests, scoped loading and caching |
| `arcadekit/save` | Versioned progress, migrations, revision checks and memory or IndexedDB storage |
| `arcadekit/replay` | Record and verify runs, inspect a tick, branch from a checkpoint and compare results |
| `arcadekit/inspector` | Browser inspector, scoped profiling, ECS timings, Rapier overlays, memory and transport counters |
| `arcadekit/multiplayer` | Predict controls, correct late inputs, confirm ticks and reconcile network clients |
| `arcadekit/audio` | Scoped mixer, confirmed cues, streaming and a silent test device |
| `arcadekit/ui` | Selectors and HUDs for Effect UI or custom views |
| `arcadekit/testing` | Scene stories, generated schedules, virtual devices, simulated connections and resource leak checks |
| `arcadekit/browser` | Canvas 2D views, scoped device input, Web Audio and a scoped animation loop |
| `@arcadekit/pixi` | Optional PixiJS views, sprite frames, text, graphics and particle batches |
| `@arcadekit/three` | Optional Three.js views, cameras, lights, meshes, instancing and glTF |
| `@arcadekit/vgpu` | WebGPU views, batched 2D graphics, WGSL effects and custom draws |

## Run the tests

`pnpm test` builds all four packages, checks the TypeScript contracts and runs the Vitest `unit` project in Node. Use `it.effect` from `@effect/vitest` for scoped tests with a test clock. Use `it.live` when the test depends on real timers or browser events. For a focused run after building, use `pnpm exec vitest run --project unit test/race.test.ts`.

Install Chromium once for the browser projects. On Linux, Playwright can install its system dependencies with `--with-deps`.

```sh
pnpm exec playwright install --no-shell chromium
pnpm run test:browser
pnpm run test:e2e
```

- `browser` runs tests directly in Chromium with Vitest Browser Mode and the Playwright provider. It checks canvas input, IndexedDB and graphics recovery.
- `e2e` runs Vitest in Node and drives complete games with Playwright. Tests build their own HTML, open multiple pages and start local servers as needed. Use a focused command such as `pnpm run test:rooms` to run one game.
- `validation` runs the [cross-browser and sustained load checks](VALIDATION.md). Its JSON reports feed the GitHub Actions summary.

## A first scene

```ts
import { Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"

const Rink = Scene.define({
  name: "Rink",
  clock: Tick.fixed(60),
  input: { steer: Input.axis() },
  model: Schema.Struct({ x: Schema.Finite })
}).logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({
    x: x => Math.max(8, Math.min(312, x + $.input.steer * 120 * $.dt))
  })
})

const start = Rink.initial({})
const next = Rink.step(start, { input: { steer: 1 } })
console.log(next.state.model.x) // 162
```

A tick samples a complete input state. An omitted axis is zero and an omitted button is false. `$.dt` is the step duration in seconds. Use `$.random()` for seeded draws and keep wall time, I/O and mutable external data out of rules. The engine freezes committed records and arrays. Avoid mutable containers and use synchronous schemas with JSON-compatible encodings.

### Draw the same scene

```ts
import { Effect, Fiber, Layer } from "effect"
import { BrowserHost, Canvas } from "arcadekit/browser"

const screen = Canvas.scene(Rink).make({
  size: [320, 180],
  bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") },
  view: (h, frame) => h.circle("skater", {
    x: frame.lerp(m => m.x), y: 90, radius: 8, fill: "#137c72"
  })
})

export function mount(canvas: HTMLCanvasElement) {
  const fiber = Effect.runFork(Layer.launch(BrowserHost.mount(screen, {}, canvas)))
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}
```

Use `mount` with a canvas in a browser app and click or tab into it to steer. The [complete example](examples/rink.ts) exports the running fiber. The host samples held keys each tick. Map one-shot actions with `onPress` using keyboard codes such as `Space`. Repeats are ignored. Losing focus clears the keys and resets the clock.

The clock rounds absolute timestamps to microseconds. The local default runs up to five ticks per frame, discards any excess elapsed time and reports the dropped count to the view. Use `{ backlog: "retain" }` to catch up across frames. Drawing interpolates between the last two committed states.

### Draw with PixiJS, Three.js or vgpu

Import the renderer from its scoped package. The former `arcadekit/pixi` and `arcadekit/three` subpaths have been removed. Canvas and headless apps only need the core and Effect.

| Renderer package | Packages tested |
| --- | --- |
| [`@arcadekit/pixi`](packages/pixi) | `pixi.js@8.23.0` |
| [`@arcadekit/three`](packages/three) | `three@0.187.0` and `@types/three@0.187.0` for TypeScript |
| [`@arcadekit/vgpu`](packages/vgpu) | `vgpu@0.6.0` in a WebGPU-capable browser |

The same `Rink` can draw a 2D circle or a lit 3D sphere. Each view uses its own rendering library's coordinates. Pass any screen to `BrowserHost.mountEffect(screen, {}, canvas)`, `BrowserHost.mount` or `BrowserHost.run`.

```ts
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"

const bindings = { steer: Input.keys("ArrowLeft", "ArrowRight") }
const side = Pixi.scene(Rink).make({
  size: [320, 180], bindings,
  view: (h, f) => h.container("rink",
    h.circle("skater", { x: f.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 }))
})

const webgpu = Vgpu.scene(Rink).make({
  size: [320, 180], bindings,
  view: (h, f) => h.circle("skater", { x: f.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 })
})

const front = Three.scene(Rink).make({
  size: [320, 180], bindings,
  view: (h, f) => h.group("rink",
    h.camera("eye", { projection: "orthographic", height: 180 }),
    h.directionalLight("sun", { position: [2, 3, 5], intensity: 3 }),
    h.sphere("skater", {
      position: [f.lerp(m => m.x) - 160, 0, -10], scale: 16, color: 0x52dfc4, lit: true
    }))
})
```

The [PixiJS](examples/pixi-circuit.ts), [Three.js](examples/three-circuit.ts) and [vgpu](examples/vgpu-circuit.ts) versions of Coral Loop share one game, course and restart transition. Import `play` from any example and run `Effect.runFork(play(canvas))` on localhost or HTTPS. Focus the canvas and press Space to restart. Interrupt the fiber to close the host.

**Keys and ownership.** Return a node or an array of nodes. Keys must be unique among siblings. PixiJS and Three.js keep a native tree per visible scene instance. Compatible nodes retain their native objects across frames and sibling reordering. Changing a node's kind, removing it or replacing the scene retires that object. The vgpu adapter uses a flat draw list with keyed shader bindings per scene. Sleeping scenes keep their asset leases and rebuild their views on wake.

- `Pixi` draws `rect`, `circle`, `text`, `sprite` and `batch` nodes inside containers. Register a bitmap with `Pixi.scene(Rink).withAssets({ car: Asset.texture("/car.png") })` and draw `h.sprite("car", f.assets.car, { frame: [0, 0, 24, 16] })`. The asset store owns the bitmap. Use `Pixi.configure({ scaleMode: "nearest" })` for pixel art. Native Pixi textures retain their own sampling and ownership.
- `Three` supports one perspective or orthographic camera per panel, defaulting to a perspective camera at `[0, 0, 5]`. Boxes, planes and spheres have unit dimensions and use unlit materials unless `lit: true`. Add ambient, directional or point lights as needed. Supply your own geometry and material to `h.mesh` or `h.instances` and dispose them after their last use.
- `Three.gltf("/car.glb")` loads a self-contained GLB or embedded glTF with the asset store. Use it in `withAssets` and pass `f.assets.car` to `h.model`. Instances have separate transforms and skeletons. The store releases shared geometry, materials and textures on eviction. External image and buffer URLs fail at decode. The store accounts for the encoded byte length. GPU memory and decoded model sizes are outside that estimate.
- [`Vgpu`](packages/vgpu/README.md) submits one WebGPU frame with panels in scene order. It batches adjacent rectangles, circles and sprites sharing an image. Use `h.batch(key, image, count, write)` for explicit instance data, with `null` as the image for solid rectangles. Use `h.effect` for a prepared WGSL fragment shader or `h.draw` for a custom vgpu draw. The example uses `prepareShader` from `@vgpu/wgsl/prepare`. The built-in shapes require no shader loader.
- For large groups in PixiJS and Three.js, write directly into retained particles with `h.batch(key, image, count, (particle, i) => { ... })` or instance transforms with `h.instances(key, geometry, material, count, (matrix, i) => { ... })`. Write all changing particle fields each frame. The instance callback gets a scratch matrix reset to identity for each index.

**Surface lifetime.** The browser host drives one game clock. `yield* handle.resize([width, height])` updates the logical `frame.size` for subsequent views without changing the game. `Pixi.configure`, `Three.configure` and `Vgpu.configure` accept `pixelRatio` (default 1), `background`, `antialias` and a synchronous `beforeRender` hook. The hook receives `(stage, renderer)` in PixiJS, `(scene, camera, renderer)` per panel in Three.js or `(gpu, surface)` in vgpu. Native references can change on remount or recovery. Keep them out of game state.

WebGL and WebGPU startup failures use `Renderer.Unavailable` from `arcadekit/browser`. During context or device loss the game continues ticking and presentation pauses. WebGL rebuilds the visible tree on restoration. The vgpu adapter requests a new WebGPU device, then rebuilds pipelines and reuploads active images from their asset leases. For another backend, `Renderer.define({ draw, open })` combines a drawing vocabulary with a scoped device implementing `resize` and `present`.

Run `pnpm run test:renderers` with Playwright Chromium, `/usr/bin/chromium` or a binary selected by `CHROMIUM_PATH`. The browser checks movement, cleared pixels, object reuse, resize, five forced losses per renderer and same-canvas remounts.

PixiJS 8.23's bitmap font declarations and vgpu 0.6's optional depth declarations conflict with `exactOptionalPropertyTypes`. The wgpu-matrix declarations also contain extensionless ESM imports. This checkout applies `skipLibCheck` to the PixiJS and vgpu workspaces and their fixtures. Projects encountering those dependency errors can use the same workaround.

## Decisions and facts

[The race](examples/race.ts) declares the facts that each action can emit and the reasons a player can be refused.

```ts
import { Action, Event, Rejection } from "arcadekit"

class Boosted extends Event.make("Boosted", { readyAt: Schema.Int }) {}
class CoolingDown extends Rejection.make("CoolingDown", { remaining: Schema.Int }) {}
class Boost extends Action.make("Boost", {
  events: [Boosted],
  rejects: [CoolingDown]
}) {}
```

1. `decide.Boost` reads the current state and returns an array of facts or one refusal.
2. `evolve.Boosted` applies each fact before the next action is decided. Each action gets its own receipt.
3. `step` advances the world once. It may record additional declared facts such as `Finished`.
4. The scene validates the final model and checks its invariants before publishing a frame. If a check fails, the previous state is still valid.

Use `scene.decodeAction(unknown)` at input boundaries. It checks the tag and rejects unexpected fields. Use `scene.checkpoint(state)` and `yield* scene.restore(json)` to replay from a validated snapshot. Checkpoints contain the scene name, version, frequency, props, tick, model and random state. They exclude pending actions, live services and policy work. Bump the scene version when changing the meaning of saved data.

## Input and local multiplayer

Describe the data a scene reads with `Input.axis()` and `Input.button()`. Choose the devices in the view. Canvas, PixiJS, Three.js and vgpu all use the same controls. Each tick receives one complete sample with axes in `[-1, 1]` and boolean buttons. Replays store those values and the actions that ran. Changing a binding leaves old recordings playable.

```ts
import { Input } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Rink } from "./examples/rink.ts"
import { Boost, Race } from "./examples/race.ts"

const steer = Input.strongest(
  Input.keys("KeyA", "KeyD"),
  Input.analog(Input.gamepadAxis("LeftX"), { deadZone: 0.15, curve: 1.4, quantize: 64 }),
  Input.touchAxis("x")
)
const rink = Canvas.scene(Rink).make({
  size: [320, 180], bindings: { steer },
  view: (h, f) => h.circle("skater", { x: f.model.x, y: 90, radius: 8, fill: "teal" })
})

const boost = Input.any(Input.key("Space"), Input.mouse(), Input.touch(), Input.gamepad("South"))
const run = Canvas.scene(Race).make({
  size: [320, 180], triggers: [Input.press(boost, new Boost())],
  view: (h, f) => h.circle("runner", { x: f.model.distance, y: 90, radius: 8, fill: "coral" })
})
```

Use `bindings` for held values. Use `triggers` for one-shot actions, including taps that begin and end between ticks. A combined button fires when its overall value changes. Commands preserve event order. Browser key repeats are ignored. `Input.repeat(source, action, { delay: 18, interval: 4 })` fires immediately, again 18 ticks later, then every four ticks. `Input.release` fires on the falling edge. The command queue uses `inputCapacity` (default 256) and reports `Game.InputFull` on overflow.

| Source | Behavior |
| --- | --- |
| `key(code)`, `keys(negative, positive)` | Physical keyboard codes. Opposing keys cancel. The canvas leaves Ctrl, Alt, Meta and text composition to the browser. |
| `mouse("left")`, `pointer("x")` | Mouse or pen buttons and position relative to the canvas. Left and top are −1, center is zero, right and bottom are 1. |
| `delta("x", 80)`, `wheel("y", 100)` | Accumulate motion or scroll until the next tick, divide by the scale, clamp and reset. Wheel line and page units use 16 pixels and the canvas height. |
| `touch(zone)`, `touchAxis("y", zone)` | The default zone spans the canvas. Set `{ x, y, width, height }` in fractions from the top left. The first finger that starts in a zone drives its axis, clamped to that zone even during a drag outside. |
| `gamepad("South", 1)`, `gamepadAxis("LeftX", 1)`, `gamepadValue("RightTrigger", 1)` | Read a button, stick or analog button value from slot 1. The default slot is 0. Use standard names or numeric indices. Missing devices are neutral. |
| `buttons(negative, positive)`, `threshold(axis, -0.5)` | Convert two buttons to an axis or an axis to a button. A negative threshold selects the negative direction. |
| `any(...)`, `chord(...)`, `strongest(...)` | Hold any button, hold every button, or select the largest absolute axis value. Earlier axes win ties. |
| `analog(axis, options)` | Rescale after a dead zone, apply an exponent, optionally invert and quantize. The step count is per direction. |

Click or tab into the canvas for keyboard and gamepad input. Gamepads are polled once per tick, so a tap entirely between polls can be missed. The host captures active pointers and disables browser touch gestures on the canvas while touch bindings are active. Blur, visibility changes, inspector suspension, foreground changes and rebinding clear held state and pending commands. A held gamepad button must be released before it can fire again.

### Rebind controls and open a context

```ts
const handle = yield* BrowserHost.mountEffect(rink, {}, canvas)
yield* handle.input.rebind({ bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") } })
yield* Effect.scoped(Effect.gen(function*() {
  yield* handle.input.context({})
  yield* showSettings
}))
yield* handle.input.reset
```

Changes belong to one mount. A patch updates named bindings, with `null` clearing one. Supplying `triggers`, `onPress` or `onTransition` replaces that list or table. `reset` restores the original profile. For a stage, use `handle.input(Race)` to configure that panel, even while another scene is in front.

A context takes over controls for its Effect scope. Closing it restores the previous mapping, including changes made to the base while the context was open. The simulation keeps ticking. Pass `{ blockBelow: false }` as the second argument to keep lower bindings and triggers. Higher bindings override matching control names and both trigger lists run, top first.

### Local players and custom drivers

```ts
const seats = Input.seats(["coral", "mint"], { move: Input.axis() })
const bindings = seats.bindings({
  coral: { move: Input.keys("KeyA", "KeyD") },
  mint: { move: Input.gamepadAxis("LeftX", 1) }
})
const controller = Input.controller(seats.layout, { bindings })
controller.key("KeyD", true)
const { input } = controller.sample()
console.log(seats.read(input, "coral").move) // 1
```

Pass `seats.layout` as a scene's `input` and use `seats.read($.input, player)` in its rules. The layout uses flat names like `"mint.move"`. [Gate Rush](examples/input.ts) combines local seats with shared pointer controls. The DOM-free controller accepts virtual key, pointer and wheel events and an optional array of gamepads at `sample(pads)`.

For your own tick loop, open a scoped reader from `arcadekit/browser`. With the [multiplayer race](examples/multiplayer.ts), the sample is already a client submission.

```ts
import { BrowserInput } from "arcadekit/browser"
import { Race as OnlineRace } from "./examples/multiplayer.ts"

const reader = yield* BrowserInput.open(canvas, OnlineRace.input, {
  bindings: { move: Input.keys("KeyA", "KeyD") },
  triggers: [Input.press(Input.gamepad("South"), "dash")]
})
// Once per local prediction tick
const frame = yield* client.step(yield* reader.sample)
```

`BrowserHost` already owns a reader. Only open a separate one for a canvas you drive yourself. Run `pnpm run test:input` for the Chromium checks, including touch cancellation, simulated gamepads and scope cleanup.

## Run a match

`Game.fromScene(Race)` creates a local game. Attach an Effect with `Game.withPolicy`, as in [the score policy](examples/ranked.ts). Its service requirements follow the game into `Game.open` and `Canvas.game`. Supply services with `Effect.provideService` or an Effect Layer.

```ts
import { Game } from "arcadekit"
import { Boost, Race } from "./examples/race.ts"

const run = Effect.gen(function*() {
  const match = yield* Game.open(Game.fromScene(Race), { runId: "practice" })
  const ticket = yield* match.send(new Boost())
  yield* match.step()
  return yield* ticket.awaitConfirmed
})

const receipt = await Effect.runPromise(Effect.scoped(run))
```

The caller drives a headless session. A browser host drives its own session. `BrowserHost.mountEffect` returns a scoped handle, `run` surfaces failures to the caller, and `mount` logs runtime failures while its Layer owns the host.

| Operation | Semantics |
| --- | --- |
| `send` | Enqueue for the next tick. `InputFull` signals the input bound, which defaults to 256. |
| `step` | Confirm one local tick. `PolicyBusy` leaves state and tickets untouched so a manual driver can retry. The browser host stops on overload. |
| `read(select)` and `changes(select)` | Read the latest state or stream the initial selection and distinct updates. Slow readers can skip intermediate states. |
| `events` | Stream new confirmed facts with a tick and zero-based index. `Lagged` identifies the first missed fact if the subscriber's buffer fills. The default is 256 facts. |
| `checkpoint` | Serialize the last committed state, including after a tick failure. |
| `awaitExit` and `stop` | Observe policy errors or a failed tick. Stopping interrupts outstanding work, closes pending tickets and ends active streams. |

One match-owned worker runs policies in fact order and then registration order. Its default queue holds 64 frames. Confirmation means the simulation committed the action. A policy can still be running or fail later. Wait for any required acknowledgment before leaving the scope. The queue is in memory. For persistent results see [durable results and delivery](#durable-results-and-delivery).

## Compose scenes

[Wind Relay](examples/relay.ts) connects a lobby, race, pause menu and results screen. The game declares its initial scene and the complete set of scenes it can enter. Use the same fixed tick rate for all scenes. Names must be unique, and a scene definition may have one live instance at a time.

```ts
import { Game, Route, Scene } from "arcadekit"
import { Finished, Race } from "./examples/race.ts"
import { Lobby, Pause, Results, Resumed, RunRequested } from "./examples/relay.ts"

const game = Game.make({
  name: "WindRelay",
  initial: Lobby,
  scenes: [Lobby, Race, Pause, Results],
  routes: [
    Route.on(Lobby, RunRequested, e => Scene.replace(Race, { runId: e.runId })),
    Route.on(Pause, Resumed, () => Scene.pop()),
    Route.on(Race, Finished, (e, state) => Scene.replace(Results, {
      runId: state.props.runId, ticks: e.ticks
    }))
  ]
})
```

`Game.open(game, {})` takes the initial scene's props. Send actions with `match.send(Race, new Boost())`, and pass continuous input to `match.step` keyed by scene name. `match.read(s => s.current)` returns the foreground instance. Check its `name` to narrow its model and props. `s.scenes` includes all instances in draw order. Each instance has a unique ID, a status and a local simulation tick. The match has its own tick counter.

Each step evaluates active scenes from the bottom of the stack upward, with siblings in insertion order. All scenes must succeed before the match publishes anything. A route sees a fact and its scene's final state for that tick. The first route to return a transition wins. Return `undefined` to keep looking. A routed request supersedes any pending manual request. The resulting frame contains the source scenes' receipts and a snapshot of the new stack. A new scene starts at tick zero and first advances on the following step.

| Request | Effect at the boundary |
| --- | --- |
| `Scene.replace(scene, props)` | Replace the foreground layer and its siblings. Replacing a scene with itself starts a fresh instance. |
| `Scene.push(scene, props)` | Cover the previous layer. By default it stays visible and paused. Pass `{ below: "sleep" }` to hide it or `{ below: "continue" }` to keep it running. |
| `Scene.pop()` | Close the foreground layer and uncover the previous one, preserving its local activity and state. |
| `Scene.parallel(scene, props)` | Add an independently ticking sibling to the foreground layer. It closes with that layer. |
| `Scene.pause(scene)`, `Scene.sleep(scene)`, `Scene.resume(scene)` | Freeze visibly, freeze and hide, or restore local activity. A covering layer still takes precedence. |
| `Scene.stop(scene)` | Remove a sibling or a whole layer. Use `match.stop` to close the last layer. |

### Load and switch safely

For scenes without a `prepared` schema, `Game.withPreparation(Scene.prepare(Race, state => acquireCourse(state.props.runId)))` runs after initialization. These resource hooks run in registration order and discard their results. Use `Effect.acquireRelease` or `Effect.addFinalizer` to tie resource lifetimes to the instance. A scene that needs data in `init` can declare a `prepared` schema as shown below. `Scene.resources` adds an after-init hook to either kind of scene.

The initial scene finishes preparation before `Game.open` returns. Later loads run in the background while the old stack keeps ticking.

A manual driver can wait for readiness, advance the boundary, then observe the outcome.

```ts
const move = yield* match.transition(Scene.push(Pause, {}))
yield* move.awaitReady
yield* match.step()
yield* move.awaitCommitted
```

A browser driver advances automatically. Watch `snapshot.pending` and `snapshot.lastTransition` for routed requests. A failed load reports `Game.TransitionFailed` with its key and Effect cause. The old stack stays playable. A newer request interrupts the previous load and fails its outstanding waits with `Game.Superseded`. A late completion cannot install an obsolete scene. Retiring a scene starts cleanup in the background. Match shutdown joins outstanding cleanup. Match-owned policies, including a score submission, can outlive their source scene.

### Mount the relay

[The Canvas example](examples/relay-canvas.ts) supplies a typed view for every registered scene using `Canvas.game(Relay).make({ size, views })`. In a browser app, start `Effect.runFork(play(canvas))` and interrupt the returned fiber to unmount. Focus the canvas, press Enter to start, Space to boost, P to pause and Enter to resume or leave results.

Only the active foreground scene receives device input. Use `onPress` for keyboard actions and `onTransition` for local shortcuts. A transition can also use any button source, such as `onTransition: [Input.press(Input.gamepad("Start"), Scene.push(Pause, {}))]`. Input clears on a foreground change. On Canvas 2D, set `crossfadeMs: 150` beside `size` for an optional visual transition. The host blends the prior canvas bitmap with the incoming scene without retaining the old instance or delaying input. The WebGL and WebGPU adapters use immediate switches and report `Renderer.Unavailable` if a crossfade is requested.

## Save and resume a match

Both single-scene sessions and composed matches expose `checkpoint`. The result is a JSON string. `Game.restore` takes the original game definition and that string. It returns a fresh scoped session or match, ready for the next tick.

```ts
import { Effect } from "effect"
import { Game, Scene } from "arcadekit"
import { Continue, Pause, Relay } from "./examples/relay.ts"

const saved = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const match = yield* Game.open(Relay, {}, { seed: 123 })
  const menu = yield* match.transition(Scene.push(Pause, {}))
  yield* menu.awaitReady
  yield* match.step()
  return yield* match.checkpoint
})))

const resume = Effect.gen(function*() {
  const match = yield* Game.restore(Relay, saved)
  yield* match.send(Pause, new Continue())
  return (yield* match.step()).state.current.name // Lobby
})
```

In a browser, use `yield* handle.checkpoint` and `yield* BrowserHost.restore(screen, saved, canvas)`. The host draws the restored state immediately. Keyboard input, interpolation and wall-clock timing start fresh.

- A composed checkpoint keeps layer order, parallel ownership, local activity, cover rules, the match tick, the seed for future scenes and the instance and transition counters. Each scene keeps its own tick, random state, props, prepared data, model and optional world, including Rapier snapshots.
- Capture reads the last committed stack. A pending transition, queued action, ticket, transition notification or outstanding policy stays with its original runtime. Wait for any required confirmations before saving. Restore starts with clean queues and emits no past events.
- Restore validates the whole stack before running resource hooks. It skips `init` and prepared data loaders. It reacquires `Scene.resources`, resource-only `Scene.prepare` hooks and view assets in scene order. Failure or interruption releases everything acquired for that attempt.
- Treat checkpoints as trusted data for a compatible game build. `Game.InvalidCheckpoint` covers incompatible or malformed data. The game name, initial scene, registered names and versions must match. Set `version` in `Game.make` (default 1) and bump it when changing the meaning of routes or other game rules. Scene versions cover individual models and worlds.

### Store progress across releases

Use `Save.define` for domain data such as settings, unlocks and personal bests. The [save example](examples/play-save.ts) also shows how to keep a checkpoint in a slot with `Schema.String`. The game still checks checkpoint compatibility when restoring it.

```ts
import { Effect, Option, Schema } from "effect"
import { IndexedDB, Save } from "arcadekit/save"

const ProfileV1 = Schema.Struct({ best: Schema.Int })
const Profile = Save.define("profile", {
  version: 2,
  schema: Schema.Struct({ best: Schema.Int, sound: Schema.Boolean }),
  migrations: [Save.migrate(1, 2, ProfileV1, old => ({ ...old, sound: true }))]
})

const record = (ticks: number) => Effect.gen(function*() {
  const slot = "local"
  const saved = Option.getOrUndefined(yield* Profile.read(slot))
  return yield* Profile.write({
    slot, expectedRevision: saved?.revision ?? 0,
    value: { best: Math.min(saved?.value.best ?? ticks, ticks), sound: saved?.value.sound ?? true }
  })
})

await Effect.runPromise(record(76).pipe(Effect.provide(IndexedDB.layer("wind-relay"))))
```

`IndexedDB.layer(database)` owns a connection to a dedicated browser database. Use `Save.memory` for an isolated headless store. Provide it around the whole program to share records across scopes. To implement another backend, provide `Save.Store` with `read` and an atomic `compareAndSet`.

- **Version** describes the schema. Reads return an Effect `Option` containing `value`, `storedVersion` and `revision`. Synchronous migrations receive decoded values. Each output is checked against the next schema. Reading leaves storage unchanged. Writing the migrated value upgrades the stored version.
- **Revision** counts successful writes for a name and slot. Use `expectedRevision: 0` to create one. For updates, supply the revision you read. A successful write returns the new revision. A stale writer gets `Save.Conflict` and can reread the slot before applying a game-specific merge rule. A newer stored schema returns `Save.NewerVersion` and blocks downgrades.
- **Recovery** uses `Profile.readPrevious(slot)`. Each successful write retains one prior revision. `Save.CorruptSave` reports unreadable data or failed migrations. `Save.InvalidValue` reports invalid writes. A full database reports `Save.QuotaExceeded`. Other backend failures use `Save.StorageError`. A failed transaction preserves both revisions.

Run `pnpm run test:save` in Chromium to check a restored Canvas session, concurrent writers, quota exhaustion and connection cleanup. `pnpm run test:cross-browser` also checks recovery after page reloads across all five targets.

## Replay and debug a run

Attach a recorder to an open session, composed match or browser handle. The [replay example](examples/play-replay.ts) records a race, closes it, then runs a second timeline from the same starting checkpoint.

```ts
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Boost, Race } from "./examples/race.ts"

const game = Game.fromScene(Race)
const inspect = Effect.gen(function*() {
  const live = yield* Game.open(game, { runId: "practice" })
  const recorder = yield* Replay.record(live, { checkpointInterval: 15 })
  for (let tick = 1; tick <= 76; tick++) {
    if (tick === 1 || tick === 31) yield* live.send(new Boost())
    yield* live.step()
  }
  const json = Replay.encode(yield* recorder.stop)
  const recording = yield* Replay.decode(json)
  const finish = yield* Replay.verify(game, recording)
  const boost = yield* Replay.seek(game, recording, 31)
  const fork = yield* Replay.branch(game, recording, 30)
  const withoutBoost = yield* fork.step()
  return [finish.tick, boost.state.model.distance, withoutBoost.state.model.distance] // [76, 55, 43]
})

await Effect.runPromise(Effect.scoped(inspect))
```

### What to inspect

| Operation | Result |
| --- | --- |
| `yield* recorder.snapshot` | An immutable recording so far. `yield* recorder.stop` also detaches the recorder. Closing the scope detaches it automatically. |
| `yield* Replay.verify(game, recording)` | Re-executes every retained tick from the initial checkpoint, checking inputs, receipts, facts, state, routes and checkpoint fingerprints. Returns the final position. |
| `yield* Replay.seek(game, recording, tick)` | Replays from the closest **earlier** checkpoint. Uses absolute ticks. The requested tick still runs, so its receipts and events are available. Use `verify` to check the entire prefix. |
| `yield* Replay.branch(game, recording, tick)` | A fresh scoped headless handle at that position. Send new actions and step it independently. You can attach another recorder to this handle. |
| `Replay.diff(left, right)` | The first difference between two recordings with a common starting point, or `undefined`. |
| `Snapshot.hash(json)` and `Snapshot.diff(left, right)` | Fingerprint a checkpoint or locate its first different field, including nested scene and world data. Keys are compared in canonical order. Array order matters. |

A position contains `tick`, `state`, `hash` and a JSON `checkpoint`. A single-scene position has `frame`. A composed position has `frames` for the source scenes that stepped, in simulation order. Its `state.current` and `state.scenes` show the stack after the transition. The initial position has no frame to report.

`Replay.Diverged` gives the first mismatching `tick`, the scene when applicable, a field `path` and the `expected` and `actual` values. `Replay.SimulationFailed` includes the tick, scene and thrown cause. Malformed, incompatible or out-of-range requests fail with `Replay.InvalidReplay`. If encoding a live tick fails, the recorder detaches and reports `Replay.RecordingError` through its snapshot and stop effects. The game keeps running.

### Recording boundaries and cost

- The recorder observes committed ticks, including the sampled controls and ordered actions with their outcomes. A failed tick or unprocessed command stays out of the recording. Async transitions apply at the recorded tick using the props and prepared data that actually loaded. Failed and pending transitions have markers. The recording excludes loader errors, resources, policy results and browser timing.
- Verification and seeking run the synchronous scene rules and routes. They never call live policies, data loaders or resource hooks. Keep the simulation engine alive for Rapier scenes. A branch starts with fresh queues and no pending load. For future entries requiring prepared data, pass pure fixtures such as `{ prepare: { Course: props => ({ speed: props.index + 1 }) } }` as the fourth argument to `Replay.branch`.
- The default retains up to 3,600 ticks with a checkpoint every 60. Set `maxTicks` and `checkpointInterval` to change the budget. Old ticks expire in whole checkpoint intervals. Check `recording.initial.tick` and `recording.endTick` for the retained range.
- Recording computes a fingerprint every tick and stores model values and outcomes. ECS worlds use per-tick hashes and periodic full checkpoints. Use `{ worlds: "full" }` for exact world field paths on every tick. This can be expensive for large worlds and physics snapshots. Sessions without recorders skip this work.
- Supply the same optional `{ build: "rules-and-content-v2" }` to recording and playback when code or assets affect compatibility beyond the checkpoint versions. Fingerprints are diagnostic. Only load trusted recordings, and review props, actions and model data before sharing them.

Run `pnpm run test:replay` to replay a Node Rapier recording in Chromium and verify browser keyboard input in Node. This checks the installed builds on the same machine.

## Inspect a running game

Mount the inspector in the same Effect scope as your game during development. It works with any renderer hosted by `BrowserHost`. The overlay runs in a local iframe and has no server, network connection or dependency on Effect UI.

```ts
import { Effect } from "effect"
import { BrowserHost } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"
import { RelayScreen } from "./examples/relay-canvas.ts"

export function debug(canvas: HTMLCanvasElement) {
  return Effect.scoped(Effect.gen(function*() {
    const game = yield* BrowserHost.mountEffect(RelayScreen, {}, canvas)
    yield* Inspector.mount(game, { open: true, maxTicks: 600 })
    yield* game.awaitExit
  }))
}
```

**Pause** stops simulation ticks. Use the arrows to browse history or advance one tick at the live edge. Dragging the timeline previews a committed tick without running policies or changing live state. The host redraws historical scenes while their original instances still own their resources. If an instance has retired, the canvas stays at the latest tick and the panel labels the difference. **Resume** and Escape return to the latest simulation state, clear held keys and reset the frame clock. Background effects and loading can still finish while paused.

| Panel | What to look for |
| --- | --- |
| **Scenes** | Select a scene instance to see its status, local tick, model, sampled input, props, prepared data and random state. Changed scalar fields show the preceding value. |
| **Activity** | Filter actions, rejections, events and transitions by kind, name or scene. Select a row to inspect its tick and expand the payload or rejection reason. |
| **World** | Enter an entity index or step between live entities. Inspect its generation, components, incoming and outgoing relations, resources and scheduled systems. |
| **Profile** | Select a slow tick, inspect its system timings and compare display frames, memory and network samples. |

Pass a `Game.open` handle instead to follow a manually stepped game in a browser. **Freeze history** pins the displayed window while the simulation continues. Return to live to see new commits.

The default launcher starts in `"BottomRight"`. Set `position` to another corner or use the panel menu. `yield* inspector.open` expands the panel, `yield* inspector.close` minimizes it and `yield* inspector.stop` removes it. Scope exit releases history and resumes a paused host. `Inspector.layer(game, options)` mounts for a layer's lifetime. Mounting twice on the same handle, passing an invalid history size or mounting without a browser document fails with `Inspector.Unavailable`.

History holds references to the last `maxTicks` completed ticks (default 300) and their starting state, even when minimized. Lower the limit for memory-heavy worlds. **Clear history** starts a new window at the live tick. Encoding happens on export, so large replays can take time.

- **Checkpoint** downloads the selected state. `yield* inspector.checkpoint` returns its JSON for `Game.restore`.
- **Replay** downloads the whole retained window. `yield* inspector.recording` returns a `Replay.Recording` for `Replay.verify`, `Replay.seek` or `Replay.branch`. Use the same optional `build` key during playback. Encoding failures surface as `Replay.RecordingError` and leave the game running.

Review checkpoints and replays before sharing files. They include full simulation data even when a value is collapsed or shortened on screen. Run `pnpm run test:inspector` to exercise the overlay in Chromium and check an exported replay in Node.

## Inspector and profiling

Run `pnpm run example:profiling` and open `dist/profiling.html`. Click a bar in **Profile** to inspect that tick in **World**, **Scenes** or **Activity**. The same slider moves all four panels. On a narrow screen, open **Inspect** first.

| View | Measurements |
| --- | --- |
| **Ticks** | Mean, 95th percentile, peak and count over the fixed tick budget. Each scene lists systems in execution order with their phase, start offset and elapsed time. Skipped systems are absent. |
| **Frames** | Browser display intervals, mean FPS, CPU draw time, steps, backlog and dropped steps. Frames can contain zero or several ticks. Idle redraws while paused are excluded. |
| **Memory** | Live entities, allocated entity slots, typed columns and presence maps, Rapier snapshot bytes, bodies and active contacts. JS heap use appears when available. |
| **Network** | UTF-8 bytes, packets and backpressure, plus prediction lead and rollback totals on multiplayer sessions. Dedicated hosts also report connections and queued packets. |

For a Rapier game, set `collisions` on the browser inspector. The projection converts each solver endpoint to logical canvas coordinates. This example uses 50 pixels per metre with positive Y pointing down.

```ts
import { Inspector } from "arcadekit/inspector"

const inspector = yield* Inspector.mount(game, {
  open: true, tab: "profile", maxTicks: 240,
  collisions: {
    project: ({ x, y }) => ({ x: x * 50, y: y * 50 })
  }
})
const report = yield* inspector.profile
```

**Collisions** draws Rapier's debug lines over the selected state. For a 3D camera use `x`, `y` and `z` in `project` and return `undefined` for points behind the camera. The callback also receives `size`, `scene`, `instance`, `dimension` and `tick`. Use `Collisions.lines(scene, state)` for a custom renderer while the solver scope is open. Geometry is requested on demand.

### Profile without a browser

`Profiler.attach` accepts an open game, composition, multiplayer session, dedicated server or browser host. The recorder keeps independent bounded windows for committed ticks and display frames. Each defaults to 300 entries. The **Profile** download and `snapshot` contain names, timings and counters. They omit game state, input payloads and packet contents.

```ts
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Profiler } from "arcadekit/inspector"
import { Couriers, Dispatch } from "./examples/couriers.ts"

const report = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const session = yield* Game.open(Game.fromScene(Couriers), {})
  const profiler = yield* Profiler.attach(session, { maxTicks: 120 })
  yield* session.send(new Dispatch({ parcel: "local", speed: 1 }))
  for (let i = 0; i < 12; i++) yield* session.step()
  return yield* profiler.snapshot
})))
console.log(report.summary, report.ticks.at(-1)?.scenes)
```

Only one profiler can own a session. `Inspector.mount` starts one by default. Set `profile: false` to skip timing or to use a separate recorder. `yield* profiler.clear` resets its window and internal traffic counters. `yield* profiler.stop` and scope exit release the recorder. Existing reports stay immutable.

Simulation time sums synchronous scene steps. A tick excludes asynchronous policies, rendering and time spent waiting for confirmation. Multiplayer retains the final simulation of each confirmed frame. Predictions made before attachment have `ms: null`. Browser draw times measure CPU work through renderer submission. GPU completion time, JavaScript object overhead and native solver allocations are outside these measurements. The memory graph adds column and snapshot bytes for each tick individually. Shared data can be present in several ticks.

### Measure a transport

`ServerHost` counts traffic automatically. On a client, wrap the `Transport.Connection` that the game actually uses. A meter can aggregate several connections.

```ts
const traffic = Profiler.traffic()
const link = traffic.wrap(connection)
const profiler = yield* Profiler.attach(client, { network: traffic.read })
yield* link.send(packet)
const counters = (yield* profiler.snapshot).network
```

Counters advance after a successful send or receive. Packet sizes exclude WebSocket and lower-level headers. Call `traffic.reset()` to reset an external meter. For a custom link, call `traffic.packet("sent", packet)` and `traffic.packet("received", reply)` at the transport boundary. The [rollback lab](examples/rollback.ts) measures round-trip time and queue length this way.

For a mounted inspector, use `profile: { network: traffic.read }`. A custom `network` callback can supply additional readings such as `rttMs` and `lostPackets`. Provide `heapUsed` for platforms without `performance.memory` and `now` for a custom monotonic clock in milliseconds. Invalid samples increment `summary.sampleErrors`.

Run `pnpm run test:profiling` for desktop and touch Chromium checks. `pnpm run bench:profiling` compares the same ECS and Rapier games with profiling disabled and enabled and verifies matching final checkpoints.

## Multiplayer prediction and rollback

`Multiplayer.define` binds a fixed roster to a deterministic `Game.fromScene` game. Each player sends one complete control sample per tick and optional one-shot commands. The game decides how these become scene controls and actions. The [race](examples/multiplayer.ts) uses the authenticated player's slot to construct each `Dash`.

```ts
import { Effect, Schema } from "effect"
import { Game, Input } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Dash, Track } from "./examples/multiplayer.ts"

const race = Multiplayer.define(Game.fromScene(Track), {
  players: ["coral", "mint"],
  input: { move: Input.axis() },
  command: Schema.Literal("dash"),
  build: "track-1",
  batch: ({ players, order }) => ({
    input: { coral: players.coral.input.move, mint: players.mint.input.move },
    actions: order.flatMap(player => players[player].commands.map(() => new Dash({ player })))
  })
})

const round = Effect.scoped(Effect.gen(function*() {
  const host = yield* Multiplayer.host(race, {}, { match: "practice-1", seed: 17 })
  const snapshot = yield* host.snapshot
  const coral = yield* Multiplayer.client(race, "coral", snapshot)
  const mint = yield* Multiplayer.client(race, "mint", snapshot)

  const a = yield* coral.step({ input: { move: 1 } })
  const b = yield* mint.step({ commands: ["dash"] })
  yield* host.receive("coral", a.packet)
  yield* host.step() // Predict Mint's missing controls.
  const late = yield* host.receive("mint", b.packet)
  const frame = yield* host.confirm()
  yield* coral.receive(frame)
  yield* mint.receive(frame)
  return { rollback: late.rollback, model: yield* coral.read(s => s.confirmed.model) }
}))
```

### Drive the two clocks

1. Start the host with a unique match ID. Give each client a trusted `host.snapshot` and its assigned player ID. The snapshot includes the last confirmed checkpoint and the prior controls for prediction.
2. On each client tick, call `client.step({ input, commands })`. Render `result.frame.state` immediately and send `result.packet` to the host. Read `s.predicted` again after corrections. Keep one fixed-tick driver per session.
3. Call `host.receive(player, packet)` with the identity assigned by your connection. Packets can arrive before or after `host.step()`. The host buffers future inputs. A changed past input replaces the unconfirmed suffix starting at that tick. A matching input pins the value in case an earlier tick changes later.
4. Call `host.confirm()` once per tick you want to finalize, oldest first. Broadcast each returned string to every client, including the sender. Confirm immediately for the lowest latency or keep a few ticks open for late inputs. A confirmed tick is final.
5. Call `client.receive(frame)` for each authority packet. Clients buffer gaps, validate the contiguous prefix and replay the affected predictions with the original local inputs. `update.rollback` holds the inclusive `from` and `through` ticks when work was repeated. The update tag is `Applied`, `Buffered`, `Duplicate` or `Stale`.

Missing players hold their last controls, initially neutral. Override `predict({ player, previous, tick })` to return a partial control sample, for example `predict: () => ({})` for neutral input. Commands never repeat automatically. Use an Effect Schema with a synchronous JSON encoding for commands. Keep `predict` and `batch` pure, and use `order` for deterministic action ordering.

### Read state and handle corrections

| API | Behavior |
| --- | --- |
| `session.read(select)` and `session.changes(select)` | Observe `predicted`, `confirmed`, the latest tick's `missing` players, `rollbacks` and `lastRollback`. State streams coalesce changes. |
| `session.frames` and `session.events` | Receive final frames with receipts or individual confirmed facts in order. The default subscriber capacity is 256 items. A slow subscriber fails with `Game.Lagged`. |
| `session.checkpoint`, `Replay.record(session)` and `Inspector.mount(session)` | Operate on confirmed state. Preview a speculative state with `session.read(s => s.predicted)`. |
| `host.snapshot` | Produce a join or reconnect packet. A reconnect starts a fresh client from the latest confirmation and discards old speculation. |
| `session.stop` and `session.awaitExit` | Release the session or observe shutdown and policy failures. Closing the scope also stops the session. |

Only the host runs authority policies, once per confirmed fact. If its policy queue is full, `host.confirm()` fails with `Game.PolicyBusy` and leaves the frame available to retry. No loader or policy runs during resimulation. A failed simulation reports `Game.TickFailed` and preserves the previous timeline. Keep the Rapier scope alive for physics rewinds.

### Transport and recovery

- The packets are JSON strings. [ServerHost and Transport](#dedicated-servers-and-transport) provide fixed-rate hosting and ordered delivery. You can also drive both clocks yourself. Authenticate senders and validate game-specific permissions in your rules. Treat snapshots and authority frames as trusted server data. Input packets are capped at 65,536 characters. Enforce transport limits before buffering data.
- Use `maxPrediction` (default 12) on both sides to bound the number of speculative ticks and the future packet window. At `WindowExceeded`, stop advancing and fill missing confirmations. Identical retransmissions are safe. A conflicting unconfirmed packet for one slot returns `Conflict`. Inputs for finalized ticks are stale.
- The host sends a state fingerprint every `hashInterval` ticks (default 30). The client checks it before committing the received batch. A `Desync` includes the tick and both fingerprints. Request a fresh snapshot and replace the client if a gap cannot be filled or state diverges. Fingerprints detect drift and provide no authentication. Bump `build` for rule, codec or content changes.
- A session covers one simulation scene, including its ECS world, random state and prepared data. Handle loading, menus and scene changes outside the rollback window. Start a new match for a roster or scene change.

Run `pnpm run test:multiplayer` for a Node host and two isolated Chromium clients exchanging delayed, duplicated and reordered frames over HTTP.

## Load assets

Declare references once and reuse them across scenes. Declaring a reference, bundle or manifest does no I/O.

```ts
import { Effect, Schema } from "effect"
import { Game, Scene, Tick } from "arcadekit"
import { Asset, Manifest } from "arcadekit/assets"

const Course = Schema.Struct({ start: Schema.Int, speed: Schema.Int })
const Art = Asset.bundle("sprint", {
  course: Asset.json("/course.json", Course),
  car: Asset.texture("/car.webp", { fallback: "/car.png" }),
  chime: Asset.sound("/finish.ogg")
})
const manifest = Manifest.version("1", Art)

const Sprint = Scene.define({
  name: "Sprint", clock: Tick.fixed(60),
  prepared: Schema.Struct({ course: Course }),
  model: Schema.Struct({ x: Schema.Int })
}).logic({
  init: $ => ({ x: $.prepared.course.start }),
  step: $ => $.evolve({ x: x => x + $.prepared.course.speed })
})

const Circuit = Game.make({ name: "Circuit", scenes: [Sprint], initial: Sprint }).pipe(
  Game.withPreparation(Scene.prepare(Sprint, Effect.gen(function*() {
    const course = yield* Asset.acquire(Art.course)
    return { course }
  })))
)
```

A scene with `prepared` needs one data preparation. Its callback can read validated `props`. The engine checks the result against the type side of the schema, freezes it and passes it to `init`, ticks and views. Checkpoints encode that data so restore works offline. Keep it small and JSON-compatible. For a story or a standalone scene, supply a fixture with `Sprint.initial({}, { prepared: { course: { start: 0, speed: 2 } } })`. `Story.start`, `Story.make`, `Game.fromScene` and `Canvas.scene` accept the same options.

### Give each view its own assets

```ts
import { BrowserHost, Canvas } from "arcadekit/browser"

const screen = Canvas.game(Circuit).withAssets({
  Sprint: { car: Art.car }
}).make({
  size: [480, 160],
  views: {
    Sprint: {
      view: (h, f) => h.image("car", {
        image: f.assets.car, x: f.lerp(m => m.x), y: 68, width: 48, height: 32
      })
    }
  }
})

const play = (canvas: HTMLCanvasElement) =>
  BrowserHost.run(screen, {}, canvas).pipe(Effect.provide(Asset.layer({ retries: 2 })))
```

Provide the layer around the entire game or host so the store outlives its leases. The browser waits for the incoming view's assets before switching. A paused or sleeping scene keeps its leases. A failed transition releases its candidate resources. The headless game loads only the course. Run the [Canvas example](examples/assets-canvas.ts) on localhost or HTTPS with `Effect.runFork(play(canvas))` and press Space to restart.

### Loading and lifetime

| API | Behavior |
| --- | --- |
| `Asset.acquire(ref)` | Return a typed value and hold a lease until the current scope closes. |
| `Asset.load(Art)` | Load a bundle or record and return its named values. A failed batch releases successful siblings. |
| `Asset.preload([Art.car, Art.chime], { concurrency: 2 })` | Hold leases for a list of references. `Asset.prefetch` warms the cache and immediately drops the leases. |
| `Asset.progress` | Stream queue, transfer, retry, fallback, completion, cancellation and eviction events. A slow subscriber retains the latest 256 events. Batch `onProgress` reports completed items and total. |
| `Asset.stats` | Read loading, resident, idle and lease counts with estimated CPU and GPU bytes. |
| `Asset.invalidate(ref)` | Let the next acquisition reload. Existing leases keep their original value until released. |
| `Asset.clear` | Release idle entries. Closing the store releases all remaining resources. |

The cache key is the reference object. Concurrent callers sharing a reference share the work, including dependency loads. Interrupting the last waiter cancels the fetch. Reusing a URL with a different schema or loader creates a separate entry. `yield* Asset.Store` returns the service, including a synchronous `peek(ref)` that returns an `Option` without taking a lease. `yield* Asset.make(settings)` creates an independent scoped store.

The in-memory cache defaults to 256 entries, 64 MiB of CPU data and 128 MiB of GPU data. Set `maxEntries`, `cpuBytes` and `gpuBytes` to change the limits. Eviction selects the least recently used idle entry. Leased values can exceed the budgets. Use `maxEntries: 0` for immediate release after the last lease.

### Sources and loaders

- Set `sha256` to the hex digest of the downloaded bytes to pin simulation data. Web Crypto verifies it before decode. Verified references need a hash on each alternative source too. A mismatch stops loading with `Asset.LoadError` at stage `integrity`. The [course definition](examples/assets.ts) includes a working digest.
- `Manifest.version` produces serializable source metadata. Set `variants: { mobile: "/small.png" }` on a reference and `variants: ["mobile"]` on the store to select a source. The first matching variant wins, or the default URL if none match. An explicit `fallback` handles a fetch, decode or upload failure.
- The store runs up to six transfers and decodes concurrently. Higher `priority` values go first among queued requests. Dependencies acquire leases before a dependent takes a slot. Retries default to zero. Network errors, 408, 429 and server errors can retry with exponential backoff starting at `retryDelayMs` (100 ms by default). Override `fetch` for testing or authenticated requests.
- `Asset.bytes` and `Asset.text` load binary data and UTF-8. `Asset.json` checks a synchronous Effect Schema and rejects excess fields. `Asset.texture` creates a browser `ImageBitmap` and closes it on release. `Asset.sound` supplies encoded bytes to the mixer. `Asset.gltf` exposes encoded `{ kind, url, bytes }` for a renderer. Treat shared buffers as read-only.
- For another format use `Asset.from(url, Asset.loader(kind, { decode, upload, size, release }))`. Only `decode` is required. Decode and upload return scoped Effects. Use `Effect.acquireRelease` for intermediate resources. `size(value, byteLength)` reports `{ cpuBytes, gpuBytes }` and defaults to the download length on CPU. The optional `release(value)` Effect can await pending device work before freeing the resource.

## Add a HUD

[RaceHud](examples/hud.ts) is a standard `Html.component` from `effect/ui/html`. It displays two props and emits a tagged request when the player clicks a native button. The component's status text announces changes to the boost count and the finish without reading every tick aloud.

```ts
import { Select, Ui } from "arcadekit/ui"
import { Boost, Race } from "./examples/race.ts"
import { RaceHud } from "./examples/hud.ts"

const Hud = Ui.overlay(Race, RaceHud, {
  props: Select.struct({
    charges: m => m.charges,
    finished: m => m.finished
  }),
  actions: { RequestedBoost: () => new Boost() }
})
```

Use `const hud = yield* Ui.mount(game, Hud, panel)` with a session, match or browser handle and a dedicated DOM element. The overlay observes the current state and subsequent changes on the game's clock. It reuses the same component while the instance is active, setting props only when the selection changes. Use `props: (model, state) => ...` for selectors that need the tick or scene props, or provide `equals` for a custom comparison.

Each event handler returns a scene action or `undefined`. Actions enter the same bounded queue as other gameplay input. The bridge also buffers up to 64 pending emissions. Overflow fails `hud.awaitExit` with `Game.InputFull`. The caller can stop the overlay with `hud.stop` or close its scope. Pausing, sleeping or replacing the scene unmounts its HUD. An old button cannot submit to a new instance. Custom UI toolkits can implement `Ui.custom` with a scoped mount that returns a prop setter.

The Effect UI API is experimental in Effect 4.2.1. This checkout uses TypeScript 7.0.2. TypeScript 5.9.3 reports declaration errors even for a standalone `effect/ui/html` import. Projects using 5.9 can use `skipLibCheck` for that dependency check.

## Play sounds

```ts
import { Effect, Layer } from "effect"
import { Game, Scene } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { Finished, Race } from "./examples/race.ts"

const finish = Asset.sound("/finish.ogg")
const Chime = Audio.on(Race, Finished, {
  clip: finish, bus: "effects", priority: 5, delivery: "confirmed"
})
const practice = Game.make({ name: "Practice", initial: Race, scenes: [Race] }).pipe(
  Game.withPreparation(Scene.resources(Race, () => Audio.prepare(finish))),
  Game.withPolicy(Chime)
)
const devices = Layer.merge(Asset.layer(), WebAudio.layer({ maxVoices: 32 }))
```

Provide `devices` around the whole host. Call `yield* WebAudio.unlockOn(canvas.ownerDocument)` during setup to resume audio inside a pointer, click or keyboard gesture. Alternatively run `Audio.unlock` directly in the gesture handler. A suspended device rejects playback with `AudioError` and reason `"suspended"`. `Audio.prepare` can fetch and decode a clip while suspended. Use `WebAudio.layer({ context })` to share an existing `AudioContext`. The owner of a supplied context closes it.

`Audio.on` runs as a confirmed, match-owned policy. Each cue uses the match tick and event index to ignore duplicate delivery within that match. Policies also receive the originating scene instance in `confirmation.instance`. Fetch and playback run independently of other policies. A cue can finish across scene replacement. It logs a load or playback failure by default, or calls its `onError` callback. Preparing a required sound during scene entry makes a failure block that transition.

| API | Behavior |
| --- | --- |
| `yield* Audio.play(clip, { loop: true, gain: 0.5 })` | Return a voice holding an asset lease. For a scene loop, play it inside `Scene.resources`. |
| `yield* Audio.stream(url, { bus: "music" })` | Stream a long track through a media element. Cross-origin servers must allow the request. |
| `voice.fade(gain, ms)`, `voice.pan(value)`, `voice.spatial({ x, y, z })` | Schedule gain changes, pan from −1 to 1 or move a source. `Audio.listener` sets the listener position. |
| `voice.stop`, `voice.awaitEnd` | Stop early or wait for cleanup. End reasons include natural completion, voice stealing and scope release. |
| `Audio.bus("effects").mute(true)`, `Audio.snapshot({ music: 0.4, effects: 1 }, 250)` | Route named buses through `master` and change levels. Gains are linear. Fade durations are milliseconds. |
| `yield* Audio.duck("music", 0.25, 100)` | Hold music at one quarter of its level until scope exit. The strongest active attenuation wins. |
| `const music = yield* Audio.music` | Use `yield* music.transition(clipOrUrl, { fadeMs: 500 })` to crossfade looping tracks. `music.stop` stops both sides. |
| `yield* Audio.stats` | Inspect device state, active and pending counts, and bus levels. |

The mixer defaults to 32 voices. `maxPending` separately bounds downloads and decodes awaiting playback and defaults to the voice limit. Configure individual buses with `buses: { effects: { maxVoices: 12, gain: 0.8 } }`. When full, the mixer retires the oldest voice at the lowest eligible priority. A lower-priority request fails with reason `"limit"`. Encoded clips use the asset budget. Each Web Audio device caches decoded buffers by the corresponding asset value, with decoded memory outside that budget.

To try both features, run `Effect.runFork(play(canvas, panel))` from [feedback-canvas.ts](examples/feedback-canvas.ts) with a canvas and a separate empty div. Click Boost or focus the canvas and press Space. Press R with the canvas focused to restart. Interrupt the fiber to remove the controls and release the device. For a headless run, substitute `Audio.silent({ trace })` for the Web Audio layer. It simulates short clips with the Effect clock and leaves loops running until stopped.

## Add an entity component system

Keep scene-wide rules such as the score in the model. Give each moving entity its own components. The [courier example](examples/couriers.ts) combines both approaches. Accepting a dispatch spawns a parcel, a motion system moves it and a delivery system emits a fact that updates the score.

```ts
import { Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"

const Position = Component.struct("Position", { x: Field.i32(), y: Field.i32() })
const Velocity = Component.struct("Velocity", { x: Field.i32(), y: Field.i32() })
const Frozen = Component.tag("Frozen")
const Courier = Prefab.make("Courier", { position: Position, velocity: Velocity })

const Movers = Query.make({
  read: { v: Velocity },
  write: { p: Position },
  without: [Frozen]
})

const Drift = System.define("Drift", {
  phase: Phase.motion, query: Movers
}).make(({ rows }) => {
  rows.forEach(({ p, v }) => {
    p.x += v.x
    p.y += v.y
  })
})

const Course = World.define({
  components: [Position, Velocity, Frozen],
  systems: [Drift]
})

const Demo = Scene.define({
  name: "Demo", clock: Tick.fixed(60), world: Course, model: Schema.Struct({})
}).logic({
  init({ world }) {
    world.spawn(Courier, {
      position: { x: 32, y: 18 }, velocity: { x: 1, y: 0 }
    })
    return {}
  }
})

const start = Demo.initial({})
const next = Demo.step(start).state
console.log(next.world.rows(Movers)[0]?.p.x) // 33
console.log(start.world.rows(Movers)[0]?.p.x) // 32
```

`World.define` compiles a reusable plan. Each scene instance gets fresh storage. For isolated edits, `Course.initial(build)` and `Course.commands(previous, edit)` produce immutable snapshots without advancing the clock.

### Choosing data and access

| Declaration | Use |
| --- | --- |
| `Component.struct` | Packed numeric fields. Choose signed or unsigned 8, 16 or 32-bit integers, or 32 or 64-bit floats. |
| `Component.tag` | Membership. Filter with `with` and `without`. A prefab attaches its tags automatically. |
| `Component.value("Cargo", schema)` | Sparse schema-backed data. Replace the entire value when writing. |
| `Resource.make("FinishLine", Schema.Int, () => 12)` | One value per world. Register it in `resources` and declare system access with `read` or `write`. |
| `Relation.one`, `Relation.many`, `Relation.parent` | One outgoing target, any number of targets, or a cycle-checked child-to-parent link. Register links in `relations` on the world and each system that uses them. |

Use `world.relate(child, Parent, owner)` and `world.unrelate(child, Parent, owner)` to edit links. Read either direction with `targets` or `sources`. When a target disappears, `onDelete` defaults to `"detach"`. Choose `"cascade"` to delete the sources too, or `"restrict"` to block deletion while surviving sources reference the target.

### How a tick runs

The phases are `input`, `decisions`, `intent`, `motion`, `physics`, `contacts`, `gameplay`, `cleanup` and `commit`. The scene processes actions before the decisions systems and calls `step` after the gameplay systems. A system can declare `input` and `events`. Its emitted facts run through the scene's `evolve` handlers in order when the system returns. They can also drive routes and Effect policies.

- Inspect the compiled order with `Course.plan`. Registration order breaks ties. Order same-phase writers to the same component or resource explicitly with `System.before`, `System.after` or `System.group(A, B, C)`. Missing dependencies, cycles and ambiguous writes fail at definition time. Use `.pipe(System.every(3), System.when(({ tick }) => tick <= 60))` to limit a system's runs.
- Numeric row writes and value replacements are visible to the next system. Structural commands such as `spawn`, `attach`, `detach`, `despawn` and link edits become visible at the end of the phase. A spawn reserves its handle immediately. Set `commands: true` to enable these operations inside a system.
- `init`, `step` and the third argument of `evolve` expose a world writer. Decisions and invariants receive a read-only view. If a handler throws or an invariant fails, the prior snapshot remains valid.

### Reading and replaying a world

Read a snapshot through `state.world` or `frame.world` in Canvas. `get(id, Position)` returns an Effect `Option`. `rows(Movers)` returns immutable rows in entity index order. Use `count(Movers)` for a count alone. Each reader can call `World.diff(previous, current, Movers)` with two world snapshots to get added, changed and removed rows. Removed rows carry their previous values.

Scene checkpoints include the world layout, components, resources, links and slot reuse order. A live handle belongs to its own world. To keep a reference across a restore, save `Entity.ref(id)` and call `restored.world.resolve(ref)`. A recycled slot has a new generation, so a stale reference resolves to `Option.none`. Bump the world version when changing the meaning of saved component data.

### Hot loops

Keep system callbacks synchronous. `rows.forEach` reuses a cursor and checks each numeric write. For packed queries, the body of `Drift` can also use `rows.chunks`.

```ts
rows.chunks(({ p, v, length }) => {
  for (let i = 0; i < length; i++) {
    p.x[i] = p.x[i]! + v.x[i]!
    p.y[i] = p.y[i]! + v.y[i]!
  }
})
```

Keep rows and chunks inside their callbacks. Chunks use temporary typed arrays and copy back only writable columns. Integer assignments follow native typed-array overflow rules. Run `pnpm run bench:ecs` to compare both paths at 10,000 and 100,000 movers. It times whole simulation ticks and verifies the final coordinates. Rendering and checkpoint encoding are excluded.

## Math and spatial queries

```ts
import { Option, pipe } from "effect"
import { Bounds2, Mat3, Mat4, Quat, Scalar, Vec2, Vec3 } from "arcadekit/math"

const heading = pipe(Vec2.unitX, Vec2.rotate(Scalar.radians(90)), Vec2.scale(20))
const rotation = Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
const matrix = Mat4.compose(Vec3.make(1, 2, 3), rotation, Vec3.one)
const point = Mat4.transformPoint(matrix, Vec3.unitX)
const inverse = Mat4.inverse(matrix)
if (Option.isSome(inverse)) console.log(Mat4.transformPoint(inverse.value, point))
```

Vectors are frozen records with `x`, `y` and optional third dimension `z`. Use `Vec3.toTuple` for Three.js position props. The math types expose Effect schemas, for example `Vec2.schema`, which you can use directly in a scene model. Normalizing a zero vector returns zero. A rotation needs a nonzero axis or quaternion.

Angles are radians. `Scalar.sin`, `Scalar.cos` and `Scalar.atan2` use the same arithmetic as the rotation helpers to avoid differences in the last bit of native trigonometric results during replay. A positive 2D rotation maps +X toward +Y, clockwise on a Y-down canvas. 3D rotations are right-handed. `Quat.fromEuler` uses intrinsic XYZ order and `Quat.slerp` follows the shortest arc.

Matrix values are immutable column-major tuples. `Mat3` acts on 2D points and `Mat4` on 3D points. Compose applies scale, rotation and translation in that order. In `multiply(parent, child)`, the child acts first. Use `transformDirection` to ignore translation and `inverse` to handle singular matrices as `Option.none()`.

### Parent transforms

```ts
import { Prefab, World } from "arcadekit/ecs"
import { Spatial2D, Transform2D } from "arcadekit/spatial"

const { Local, Parent, local } = Transform2D
const Part = Prefab.make("Part", { local: Local })
const plan = World.define({ components: [Local], relations: [Parent] })
const view = plan.initial(world => {
  const ship = world.spawn(Part, { local: local({ x: 10, angle: Math.PI / 2 }) })
  const light = world.spawn(Part, { local: local({ x: 2 }) })
  world.relate(light, Parent, ship)
})
const tree = Transform2D.hierarchy(view)
const light = tree.entries[1]!.entity
console.log(Mat3.position(tree.world(light))) // { x: 10, y: 2 }
const detached = plan.commands(view, world => {
  Transform2D.reparent(world, light, undefined, { keepWorld: true })
})
```

Use `Transform2D.world(view, entity)` for a single chain. `hierarchy(view)` resolves each local once and keeps the result independent of later writes. In a system declare `query: Transform2D.query` and `relations: [Transform2D.Parent]`, then call `Transform2D.hierarchy($)`. Every ancestor needs a local component. A stale entity or a missing transform fails the lookup. Use `Transform3D` with `rotation: Quat.identity` for the 3D version.

Packed locals store translation and the columns of the linear transform. Assign `local.x` directly in a writing query. `fromMatrix` accepts affine matrices, including shear and reflections. Removing a parent detaches its children. Reparenting an existing entity preserves the local value by default. With `keepWorld: true`, the new local is computed from the current world matrices and requires an invertible destination. The parent link and local change together at the phase boundary. For other component writes that must take effect alongside structural edits, use `world.set(entity, component, value, { defer: true })`.

### Build an index

```ts
const entries = tree.bounds(Bounds2.fromCenter(Vec2.zero, Vec2.make(2, 2)))
const index = Spatial2D.grid(entries, { cellSize: 8 })
const nearby = index.within(Vec2.make(9, 2), 5)
const closest = index.nearest(Vec2.zero, { maxDistance: 32, exclude: light })
const contact = index.raycast(Vec2.zero, Vec2.unitX, 20)
```

Use `tree.bounds(entity => localBox)` for per-entity boxes and return `undefined` to skip a node. Or supply `{ entity, bounds }` records directly, one per slot. `Bounds2.fromCenter` and `Bounds3.fromCenter` take full dimensions. A point is a zero-size box. The index copies bounds and portable references. Rebuild after a world change or restore and resolve hits with `world.resolve(hit.entity)`. No derived index is stored in checkpoints.

Both `Spatial2D` and `Spatial3D` offer `grid(entries, { cellSize })` and `bvh(entries)`. A uniform grid is useful for short-range queries over similarly sized objects. Oversized queries and unbounded nearest searches fall back to a scan. A BVH splits boxes by center and prunes distant branches during searches.

- `overlap(box)` includes touching edges and returns references in entity order.
- `within(point, radius)` measures distance to the nearest point on each box. Hits include the reference, point and distance, sorted by distance and then entity index.
- `nearest(point, options)` and `raycast(origin, direction, maxDistance)` return an optional hit. Ray directions are normalized. A ray starting inside returns distance zero. All queries accept an optional `exclude` reference.

These queries test world-space axis-aligned boxes. Use Rapier for shape-accurate physics contacts. Run `pnpm run test:spatial` for a cross-runtime replay and interactive Chromium checks.

`pnpm run bench:spatial` compares a scan, a grid and a BVH over the same 10,000 2D boxes. It reports median build time separately from 500 overlap queries and checks every result against a direct scan. Include the rebuild cost when choosing an index for moving objects.

## Navigation and steering

Use `Nav.findPath(map, from, to)` for an immediate answer. For a large map, keep the search in the scene and call `Nav.advance` once per tick. This courier explores up to two cells per tick, avoids the expensive middle cell and follows the route at three cells per second.

```ts
import { Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Nav, Steering } from "arcadekit/navigation"

const map = Nav.grid([
  [1, 1, 1, 1],
  [1, 9, 1, 1],
  [1, 0, 0, 1]
])
const start = Vec2.make(0, 1)
const goal = Vec2.make(3, 1)
const Courier = Scene.define({
  name: "Courier",
  clock: Tick.fixed(60),
  model: Schema.Struct({
    position: Vec2.schema, route: Nav.searchSchema, next: Schema.Int
  })
}).logic({
  init: () => ({ position: start, route: Nav.start(map, start, goal), next: 0 }),
  step({ model, dt }) {
    const route = Nav.advance(model.route, 2)
    if (route._tag !== "Found" || model.next === route.path.length) return { ...model, route }
    const { position, next } = Steering.follow(model.position, route.path, model.next, 3 * dt)
    return { position, next, route }
  }
})
```

### Choose a map

- `Nav.grid(rows)` uses integer cell coordinates `(x, y)` and reads `rows[y][x]`. A zero blocks movement. Positive integers give the cost of entering a cell. Pass `{ diagonal: true }` as the second argument for diagonal movement at 1.4 times the entry cost. Both adjacent side cells must be open. The solver minimizes total cost.
- `Nav.update(map, [{ x: 2, y: 0, cost: 0 }])` returns a grid that shares untouched rows. An existing search keeps its original map. Start a new search from the agent's current cell after an edit.
- `Nav.mesh(polygons)` takes strictly convex, non-overlapping 2D faces. Supply each face as an array of `Vec2` vertices in perimeter order, in either direction. A passage requires a complete shared edge with identical endpoints. A* selects a corridor by distances between face centers. The funnel algorithm tightens the path inside that corridor. Its cost is the resulting length in world units. Other corridors may have shorter paths. Allow for agent radius when authoring the mesh because routes treat agents as points.

`Nav.walkable(map, point)` tests whether a point lies on the map and can be occupied. On a mesh boundary shared by multiple faces, the first matching face in input order wins.

### Follow and save a search

Every search exposes `expanded`. A `Searching` value can be advanced again, including from an earlier tick. Use `Nav.explored(search)` for a debug overlay. A `Found` result has a nonempty `path` including both endpoints and a `cost`. An `Unreachable` result gives the reason `Start`, `Goal` or `Disconnected`. Advancing a completed result or spending zero expansions returns the same value.

The budget counts expanded cells or faces. Equal A* scores favor the higher cost already traveled, then grid row order or mesh input order. Changing the budget changes the completion tick and preserves the route. For several agents, assign budgets in a stable order each tick.

`Steering.follow` carries remaining travel through turns and reports `arrived` when `next` reaches the path length. For velocity-based motion, use `Steering.seek(position, target, speed)` or `Steering.arrive(position, target, speed, slowingRadius)` and apply the desired velocity in your movement system.

Use `Nav.gridSchema`, `Nav.meshSchema`, `Nav.searchSchema` and `Nav.resultSchema` in scene models and ECS resources. A checkpoint stores the map, endpoints and expansion count for each pending search. Restoring it rebuilds the search by repeating those expansions once. For many agents sharing a large map, saving completed results alone reduces checkpoint size and restore work.

Run `pnpm run test:navigation` to check a 450-tick replay across Node and Chromium and exercise the Harbor Pilot controls. `pnpm run bench:navigation` compares immediate and budgeted searches on the same 96 × 64 grid, checks that each result matches and reports total and per-tick timings.

## Statecharts and behavior trees

Use a statechart to decide which mode is active and a behavior tree to decide what an agent does next. Either works alone. Build each definition once and give each agent its own immutable state. Both APIs run synchronously and measure time in simulation ticks.

### React to events and timers

This weather chart accepts events declared with the same `Event.make` as scene facts. A light shower enters drizzle directly. A heavier one enters the default child of `Wet`. Both children inherit the parent's response to `Clear`.

```ts
import { Schema } from "effect"
import { Event } from "arcadekit"
import { Statechart } from "arcadekit/ai"

class Shower extends Event.make("Shower", { strength: Schema.Int }) {}
class Clear extends Event.make("Clear") {}

const Sky = Statechart.make({
  name: "Sky", initial: "Sunny", events: [Shower, Clear],
  states: {
    Sunny: { on: { Shower: [{ target: "Drizzle", when: e => e.strength < 2 }, "Wet"] } },
    Wet: { initial: "Rain", on: { Clear: "Sunny" } },
    Rain: { parent: "Wet", after: { ticks: 240, target: "Drizzle" } },
    Drizzle: { parent: "Wet", after: { ticks: 120, target: "Sunny" } }
  }
})

const start = Sky.send(Sky.initial(), new Shower({ strength: 3 }))
const sky = Sky.step(start.state).state
Sky.matches(sky, "Wet") // true
sky.value // "Rain"
sky.elapsed // 1
```

`send` consumes one event without advancing timers. It tries guards in order from the active leaf up through its parents. Guards receive the narrowed event and current state. A string target is unconditional. The first match wins. `step` advances all active timers once. If several expire together the deepest one wins, and an overdue parent still active on the next tick can fire then.

Both calls return `{ state, exited, entered }`. Exits run from the leaf out and entries from the outside in. Consume these lists in your scene to produce facts. A sibling switch preserves the parent's elapsed time. Explicitly targeting an active state re-enters it and resets its timer. Each chart has one active leaf. Use separate charts for independent modes.

### Choose work and handle interruptions

An agent's `board` is the data it remembers across ticks. The optional `input` supplies observations for this tick. This bee pauses work in wet weather. In dry weather it waits two ticks and adds one unit of honey on the third.

```ts
import { Behavior } from "arcadekit/ai"

const Bee = Behavior.tree({
  name: "Bee", board: Schema.Struct({ honey: Schema.Int }), input: Schema.Boolean
}, b => b.priority(
  b.when(({ input }) => input, b.action("Shelter", $ => $.running())),
  b.sequence(
    b.wait("Gather", 2),
    b.action("Deposit", $ => $.success({ honey: $.board.honey + 1 }))
  )
))

const first = Bee.step(Bee.initial({ honey: 0 }), false)
const next = Bee.step(first.state, Sky.matches(sky, "Wet"))
next.state.active // "Shelter"
next.interrupted // "Gather"
```

| Builder | Rule |
| --- | --- |
| `b.action(name, run)` | Return `$.running()`, `$.success()` or `$.failure()`. Pass a replacement board to any of the three. Later nodes in the same tick see the update. |
| `b.condition(name, test)` | Succeed or fail immediately according to a boolean predicate. |
| `b.wait(name, ticks)` | Stay running for the given number of ticks, then succeed on the next visit. |
| `b.sequence(...children)` | Run in order until one fails or stays running. Resume at the running child next tick. |
| `b.selector(...children)` | Try alternatives until one succeeds or stays running. Resume at the running child next tick. |
| `b.priority(...children)` | Try alternatives from the beginning every tick so earlier branches can interrupt later ones. |
| `b.when(test, child)` | Recheck a guard every visit, including while the child is running. A false guard fails the branch. |
| `b.invert(child)` | Exchange success and failure. Preserve running work. |

Use unique leaf names in a tree. A step returns `status`, `visited`, `interrupted` and the next `state`. Each leaf runs at most once per step. `$.elapsed` counts prior consecutive ticks running that leaf, starting at zero. A skipped running leaf loses its progress and appears in `interrupted`. Board changes persist. Store any work that must survive interruption on the board. A completed tree starts at the root on its next step.

Put `Sky.schema` and `Bee.schema` in a scene model, `Component.value` or `Resource.make`. Checkpoints store active states, timers, the running leaf and the board. Keep callbacks pure and pass changing observations explicitly so rollback can repeat each decision. Bump the scene version when changing the meaning of saved states or leaf names.

Run `pnpm run test:ai` to verify a 610-tick recording in Chromium, seek into two active tasks and exercise the controls. `pnpm run bench:ai` measures 1,000 independent statecharts and behavior trees over 300 ticks and checks a second run from a checkpoint. The timed loop includes steering and excludes rendering, ECS and serialization.

## Authored worlds and region streaming

Give each object type in your editor an Effect Schema for its properties. `Level.decode` accepts JSON text or a parsed object and returns an Effect that produces an immutable spawn plan or fails with `Level.InvalidLevel`. The error includes the format, path and reason. Use `Level.asset` for files managed by the asset store.

```ts
import { Effect, Schema } from "effect"
import { Asset } from "arcadekit/assets"
import { Component, Prefab, World } from "arcadekit/ecs"
import { Level, Partition, Region } from "arcadekit/level"
import { Bounds2, Vec2, Vec3 } from "arcadekit/math"

const Cave = Level.define({
  Coin: Schema.Struct({ points: Schema.Int }),
  Start: Schema.Struct({})
})
type MapData = typeof Cave.schema.Type
const catalog = Partition.make([{
  id: "mine",
  bounds: Bounds2.make(Vec2.zero, Vec2.make(640, 480)),
  value: Level.asset(Cave, "tiled", "/levels/mine.tmj")
}])
const regions = Region.initial<MapData>()
const player = Bounds2.fromCenter(Vec2.make(120, 60), Vec2.make(320, 240))
const wanted = Partition.interest(catalog, [player])
const { enter, leave } = Region.diff(regions, wanted)
const load = Effect.scoped(Region.load(catalog, enter)).pipe(Effect.provide(Asset.layer()))
```

For this first batch, `yield* load` prepares the map outside simulation time. A running game can share one asset layer across batches. A server can choose tick 30 after peers have the data. Apply the same announcement on every peer.

```ts
const Position = Component.value("Position", Vec3.schema)
const Points = Component.value("Points", Schema.Int)
const Coin = Prefab.make("Coin", { position: Position, points: Points })
const caveWorld = World.define({ components: [Position, Points] })

function start(loaded: readonly Region.Chunk<MapData>[]) {
  const queued = Region.schedule(regions, { tick: 30, enter: loaded, leave })
  const frame = Region.activate(queued, 30)
  const world = caveWorld.initial(writer => {
    for (const { value } of frame.entered) {
      Level.spawn(value, {
        Coin: item => writer.spawn(Coin, { position: Level.position(item), points: item.props.points }),
        Start: () => undefined
      })
    }
  })
  return { world, regions: frame.state }
}
```

### Choose an editor format

| Format | What the plan contains |
| --- | --- |
| `"tiled"` | Orthogonal JSON maps, nested groups, layer offsets, typed objects and finite or chunked tile layers. Use uncompressed JSON arrays and embed templates. The object class or legacy type selects the schema. Untyped objects are skipped. |
| `"ldtk"` | Entities with their identifiers, fields, pivots and layer offsets, plus IntGrid CSV values. Pass one world with embedded levels or the contents of a separate `.ldtkl` file. Linear layouts use level order. Free and grid layouts use world coordinates. |
| `"gltf"` | glTF 2.0 JSON metadata in the default scene, falling back to scene zero. Mark a node with `extras.arcadekit` set to `{ "type": "Coin", "id": "gold", "props": { "points": 5 } }`. The ID defaults to the node index. Parent transforms compose with each local matrix or translation, rotation and scale. |

The readers import gameplay data only. They never follow editor file references, load meshes or parse binary GLB. Keep visual assets in the renderer. A spawn has a stable string ID within its plan, a name, layer, affine transform, size, pivot and typed properties. `Level.position(item)` extracts the translation. For 2D maps the coordinates are pixels with positive Y down. Add a region origin when the editor uses local coordinates.

`Level.tileAt(plan, "Room/Walls", point)` looks up a cell in map coordinates. It returns zero for empty space and gaps. Tiled global tile IDs have their four transform flags removed for lookup. The raw values remain in `plan.grids`. Keep grid layer names unique where they overlap. The first matching grid containing the point wins.

### Stream around players

1. Index section bounds with `Partition.make` or `Partition.make3D`. Query the union of player bounds with `Partition.interest`. Touching a shared edge includes both sections. IDs are sorted and deduplicated. Use fixed simulation distances so changing camera zoom cannot move a collision boundary.
2. `Region.diff` accounts for changes already scheduled. Acquire the entering maps in an Effect scope with `Region.load`. An unknown ID fails with `Region.UnknownRegion`. A failed batch releases its leases. Compare the result with current interest again if a player could have moved during loading.
3. Have the authority announce one batch per activation tick. `Region.schedule` requires strictly increasing future ticks and consistent membership. Pass the new state into `Region.activate(state, tick)` each tick. Skipping a scheduled change throws. The game decides how to handle slow loads. [Alpine Post](examples/level.ts) waits at the boundary until the next section is active.
4. Keep the links returned by `Level.spawn` for each entered section using `Level.linksSchema`. Return `undefined` for a marker or an already collected item. On exit, `Level.despawn(world, links)` resolves each original entity generation, so another entity can safely reuse a collected item's slot. Keep permanent progress separately, keyed by region and spawn ID.

Use `Region.changeSchema(Cave.schema)` for announcements and `Region.schema(Cave.schema)` for scene state. The plan schema validates the data at import and restore. Reuse the same definition for live plans. Checkpoints carry both active and pending payloads so playback works offline. Large grids increase checkpoint and recording size. For a shared, versioned atlas, you can schedule compact IDs as the region values instead.

The [multiplayer test](test/level.test.ts) reserves a dispatcher seat for the host. Only commands from that seat can announce maps. A client that predicts past the activation tick rolls back when the announcement arrives. A reconnecting client picks up the same pending change from its snapshot. For large maps, agree on a content version outside the input stream and send the ID and tick within the packet size limit.

Run `pnpm run test:level` to replay a 1,840-tick round trip from Node in Chromium with fetching disabled and exercise the browser controls. `pnpm run bench:level` measures interest, scheduling, activation and state validation for four players in 10,000 regions. It checks membership every tick and repeats the run from a checkpoint.

## Inventory and crafting

Define the layout once and give each player, chest or merchant a separate state. Inventory edits return an Effect `Result` synchronously, so a scene can check the outcome in `decide` and commit it in `evolve`. The original slots stay intact on success and failure.

```ts
import { Result, Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"
import { Crafting, Inventory } from "arcadekit/inventory"

const Pack = Inventory.define({
  name: "Pack", slots: 3,
  items: { Clay: { stack: 4 }, Cup: { stack: 2 }, Mold: { stack: 1 } }
})
const Pottery = Crafting.define(Pack, {
  Fire: { take: { Clay: 2 }, keep: { Mold: 1 }, give: { Cup: 1 } }
})

class Crafted extends Event.make("Crafted", { pack: Pack.schema }) {}
class Blocked extends Rejection.make("Blocked", { reason: Pack.failure }) {}
class Craft extends Action.make("Craft", {
  input: { recipe: Pottery.recipe, batches: Schema.Literals([1, 2]) },
  events: [Crafted], rejects: [Blocked]
}) {}

const Workshop = Scene.define({
  name: "Workshop", clock: Tick.fixed(30), model: Pack.schema, actions: [Craft]
}).logic({
  init: () => Pack.initial({ Clay: 4, Mold: 1 }),
  decide: {
    Craft: ({ model }, { recipe, batches }) =>
      Result.match(Pottery.craft(model, recipe, batches), {
        onSuccess: pack => [new Crafted({ pack })],
        onFailure: reason => new Blocked({ reason })
      })
  },
  evolve: { Crafted: (_, event) => event.pack }
})

const turn = Workshop.step(Workshop.initial({}), {
  actions: [new Craft({ recipe: "Fire", batches: 2 })]
})
Pack.count(turn.state.model, "Cup") // 2
Pack.count(turn.state.model, "Mold") // 1
```

`Pottery.craft` consumes all inputs for the requested batch, checks the retained tools once, then places all outputs. The clay can free a slot for the cups. A missing tool or insufficient space rejects the entire batch. An output from one repetition cannot fund the next repetition within that batch. Preview a recipe by checking the same result in a view. Check it again against the current model when the action arrives.

### Work with slots

| Call | Behavior |
| --- | --- |
| `Pack.count(bag, item)`, `Pack.space(bag, item)` | Count all units or the number that would fit if only this item were added. |
| `Pack.add(bag, { Clay: 3 })` | Fill partial stacks from left to right, then empty slots. Multi-item operations process IDs in sorted order. |
| `Pack.remove(bag, { Clay: 2 })` | Consume from the last matching slot first. |
| `Pack.move(bag, from, to, quantity?)` | Move to an empty slot, merge with a matching stack or swap two different whole stacks. Omit the quantity to move everything. |
| `Pack.discard(bag, slot, quantity?)` | Remove from this specific slot. Omit the quantity to clear it. |
| `Pack.transfer(bag, chest, { Cup: 1 })` | Return both updated owners as `{ source, target }` on success. Both use the same inventory definition. |
| `Pack.exchange(bag, { take, keep, give }, times)` | Apply the same atomic rules as crafting to a one-off exchange. Only `take` and `give` scale with the multiplier. |

Use `Pack.item`, `Pack.slot` and `Pottery.recipe` in input schemas. Slots are zero-based. A failure carries a `_tag` of `MissingItem`, `NoSpace`, `EmptySlot` or `OccupiedSlot`. The first two report the item, units needed and units available. Invalid definitions, unknown IDs, out-of-range indices, unsafe arithmetic and nonpositive quantities throw. Validate player requests at the boundary and derive prices, quantities and ownership from trusted rules.

Put `Pack.schema` in a scene model, an ECS value component or a save profile. It validates the inventory name, slot count, item IDs and stack sizes. Migrate saved layouts when changing the catalogue. The game chooses who can transfer items and when a recipe finishes. [Moonbrew](examples/inventory.ts) uses a second inventory for deliveries and derives earnings from its contents so duplicate requests cannot pay twice.

Run `pnpm run test:inventory` for the browser controls and a Node-to-Chromium replay with rejected actions. `pnpm run bench:inventory` measures 128 crafts and 128 transfers per turn across 256 inventories and repeats 300 turns from a checkpoint. Timings exclude serialization and rendering.

## Abilities

Define a set of abilities once. Give each actor its own state in the scene model or an ECS value component. Process cast and cancel requests first, then call `step` once per actor per simulation tick. A pulse tells the scene when to apply a gameplay effect.

```ts
import { Result, Schema } from "effect"
import { Ability } from "arcadekit/abilities"

const Flight = Ability.define({
  name: "Flight",
  resources: { energy: 8 },
  groups: { wings: 4 },
  abilities: {
    Boost: { group: "wings", cooldown: 30, charges: { max: 2, recharge: 90 } },
    Land: {
      target: Schema.Struct({ pad: Schema.FiniteFromString }),
      cost: { energy: 3 }, group: "wings", windup: 2,
      channel: { pulses: 3, every: 2 }, recovery: 2
    }
  }
})

const pilot = Flight.initial()
const cast = Flight.cast(pilot, { _tag: "Land", target: { pad: 7 } })
let state = Result.getOrThrow(cast)
for (let tick = 1; tick <= 7; tick++) {
  const frame = Flight.step(state)
  state = frame.state
  const pulse = frame.pulse
  if (pulse?.request._tag === "Land") {
    console.log(tick, pulse.request.target.pad, pulse.index) // ticks 3, 5, 7 on pad 7
  }
}
```

The cast starts on tick 1. Its two-tick windup puts the first pulse on tick 3. The channel emits twice more, then recovery blocks casts on ticks 8 and 9. With zero windup, the first pulse fires in the starting tick. Cooldowns and recharge run throughout casting and recovery. A 30-tick cooldown started on tick 1 expires before decisions on tick 31.

### Decide and apply a cast

Use `Flight.request` as an action field. The ability tag determines the target type. Here `Land` takes a numeric pad in memory and encodes it as a string. `Boost` takes no target. Check range, ownership and other world rules in the scene. Each pulse carries the original request, a zero-based index and the total pulse count. Recheck the target when the pulse arrives if it can move or disappear.

| Operation | Behavior |
| --- | --- |
| `Flight.initial({ energy: 4 })` | Start with four energy. Omitted resources and all charges start full. |
| `Flight.status(state, "Boost")` | Read readiness, the first blocking reason, personal and shared cooldowns, charges and time to the next charge. |
| `Flight.cast(state, request)` | Return an Effect `Result`. Success spends all costs and one charge if applicable, starts cooldowns and captures the target. A refusal leaves the actor unchanged. |
| `Flight.cancel(state)` | Stop pending pulses immediately. Cooldowns keep running and the actor gets no refund. Only a completed cast starts recovery. Cancellation can fail with `Idle` or `Uninterruptible`. |
| `Flight.gain(state, "energy", 2)` | Add energy up to its cap. The game decides when to regenerate resources. |
| `Flight.grant(state, "Boost")` | Restore one charge up to the maximum. An optional third argument sets the amount. |

Each actor state allows one active cast. Set `interruptible: false` to prevent cancellation. Omit `charges` for unlimited uses, or supply only `max` for charges restored by grants. Timed charges recover one at a time. Using another charge preserves progress toward the next one. Durations and amounts use safe integers.

Handle refusals with `Result.isFailure` and use `Flight.failure` in a rejection. A scene can record `Flight.pulse` in an event and store `Flight.schema` in a model, component or save profile. The state includes the target, elapsed ticks, resource balances and timers. Keep external effects such as audio on confirmed ticks so rollback can safely repeat a pulse. [Skybloom](examples/abilities.ts) shows how to award sunlight only for new growth when a player cancels and retries a channel.

Run `pnpm run test:abilities` to play through the garden in Chromium and verify a Node replay with two mid-cast seeks. `pnpm run bench:abilities` steps 512 actors for 300 ticks and checks the final state and pulse count after restoring a checkpoint. Timings exclude rendering and serialization.

## Dialogue and quests

Use either module independently. For a quest giver, keep the conversation and journal in the scene model. Pass the current quest status to the conversation each time you display or answer a line.

```ts
import { Result, Schema } from "effect"
import { Dialogue } from "arcadekit/dialogue"
import { Quest } from "arcadekit/quests"

const Watch = Quest.define({
  name: "Watch",
  quests: {
    Lights: { objectives: { lanterns: 3 } },
    Crossing: { requires: ["Lights"], objectives: { dock: 1 } }
  }
})
const Captain = Dialogue.define({
  name: "Captain", initial: "pier",
  context: Schema.Struct({ ready: Schema.Boolean }),
  nodes: {
    pier: {
      speaker: "Moss", text: "Is the channel clear?",
      choices: [
        { id: "help", text: "What do I do?", to: "hint", once: true },
        { id: "ring", text: "Ring the bell", to: "sail", when: ({ ready }) => ready }
      ]
    },
    hint: { text: "Light all three lanterns.", next: "pier" },
    sail: { text: "All aboard!" }
  }
})

const started = Result.getOrThrow(Watch.accept(Watch.initial(), "Lights"))
const lit = Result.getOrThrow(Watch.advance(started, { quest: "Lights", objective: "lanterns" }, 3))
const context = { ready: Watch.status(lit, "Lights") === "Ready" }
const cursor = Captain.initial()
const line = Captain.view(cursor, context)
const ring = line.choices.find(c => c.reply.choice === "ring")!
const sailed = Result.getOrThrow(Captain.respond(cursor, ring.reply, context))
const log = Result.getOrThrow(Watch.claim(lit, "Lights"))
console.log(sailed.node, Watch.status(log, "Crossing")) // sail Available
```

### Present a line and answer it

`view` returns the speaker, text and choices in authored order. A line can have choices, a linear `next` or no outgoing link. Use `line.next` as the reply for a Continue button. A terminal line has `ended` set to true. Loops are allowed. Duplicate choice IDs within one line, missing destinations and unreachable nodes fail at definition time.

Use `Captain.reply` as an action field and send the reply returned by the view. It carries the node, turn and choice ID. A delayed reply returns `Stale` even after looping back to the same line. A choice with `once: true` disappears after use. A guarded choice stays visible with `enabled: false` until its condition passes. `respond` checks again using the current context. Keep guards pure and synchronous. Omit `context` and the last argument to `view` and `respond` for a self-contained conversation.

### Track progress and award rewards

| Operation | Result |
| --- | --- |
| `Watch.view(log, "Lights")` | Read the status, missing prerequisites and each objective’s current and target counts. |
| `Watch.accept(log, "Lights")` | Start an available quest with zero progress. All prerequisites must have been claimed. |
| `Watch.advance(log, target, amount)` | Add a positive integer to one objective, capped at the goal. The amount defaults to one. |
| `Watch.abandon(log, "Lights")` | Clear an active or ready quest and its progress. It can be accepted again. |
| `Watch.claim(log, "Lights")` | Mark a ready quest completed and unlock dependents. A second claim returns `AlreadyCompleted`. |

Each change returns an Effect `Result`. Use `Watch.objective` for a typed quest and objective pair, and `Watch.failure` or `Captain.failure` for rejections. In a scene, check both changes in `decide` before accepting a reply that claims a quest. Apply the reward in `evolve` on the claim event. Run external work from a confirmed policy so a predicted reward can be rolled back.

Store `Captain.schema` and `Watch.schema` in a model, ECS value component or save profile. They preserve the conversation position, used choices and quest progress. Keep IDs stable and migrate saved data when changing the graph or objectives.

Run `pnpm run test:dialogue` to check both ferry routes and compare a Node replay against Chromium. `pnpm run bench:dialogue` measures 64 headless ferry scenes over 330 turns, then repeats the trips from checkpoints and compares claims and final states.

## Progression and leveling

Define a track once and store one state per player. Levels start at 1. Each `xp` is a cumulative threshold, starting at zero. Each `points` award adds to the player's budget. Skills are optional.

```ts
import { Result } from "effect"
import { Progression } from "arcadekit/progression"

const Diver = Progression.define({
  name: "Diver",
  levels: [
    { xp: 0 }, { xp: 10, points: 1 }, { xp: 30, points: 1 },
    { xp: 50, points: 1 }, { xp: 80, points: 1, unlocks: ["Vault"] }
  ],
  skills: {
    Fins: { costs: [1] },
    Tank: { costs: [1, 2] },
    Magnet: { costs: [1], level: 3, requires: { Fins: 1 } }
  }
})

const gain = Diver.gain(Diver.initial(), 35)
const fins = Result.getOrThrow(Diver.train(gain.state, "Fins"))
const diver = Result.getOrThrow(Diver.train(fins, "Magnet"))
console.log(gain.levels, Diver.view(diver).points) // [2, 3] 0
```

Use nonnegative safe integers for XP and points. `initial(xp)` starts with all awards through the starting level, including any grants at level 1. `gain` returns the new state, XP applied as `gained`, excess XP as `overflow`, the points awarded and all newly crossed levels and unlocks in order. XP stops at the last threshold. At the cap, another award leaves the state unchanged and reports the whole amount as overflow.

| Operation | Result |
| --- | --- |
| `Diver.view(diver)` | Read the current level, its XP floor, the next threshold or `null`, XP remaining, points earned, points spent and available `points`. |
| `Diver.unlocked(diver, "Vault")` | Check a named level reward. |
| `Diver.status(diver, "Tank")` | Read the rank, maximum rank, next cost and the same eligibility check used by `train`. |
| `Diver.train(diver, "Tank")` | Buy one rank. Tank costs one point for rank 1 and two more for rank 2. |
| `Diver.refund(diver, "Fins")` | Return the last rank's cost. A learned Magnet blocks this refund with `RequiredBy`. |
| `Diver.respec(diver)` | Return a state with all ranks reset, preserving XP, points earned and level unlocks. |

`train` and `refund` return an Effect `Result`. Handle failures in the scene's decision and apply accepted changes in its event handlers. Each branch must be affordable at maximum level, counting shared prerequisites once. Branches can compete for the same points. Definitions reject cycles, missing ranks and duplicate unlocks.

Use `Diver.skill`, `Diver.level`, `Diver.unlock` and `Diver.failure` as action, event and rejection fields. [Reef Runner](examples/progression.ts) awards XP from collected pearls and emits an event for every level crossed. Run external rewards from a confirmed policy so a rolled-back prediction cannot pay out.

Store `Diver.schema` in your scene, ECS value component or save profile. It records the track name, XP and ranks. Restoring checks rank limits, level gates, prerequisites and the total budget. Level, unlocks and balances follow from the definition. Migrate old saves when changing skill IDs, prices or thresholds.

Run `pnpm run test:progression` to play both routes in Chromium and compare replay checkpoints with Node. `pnpm run bench:progression` times 512 actors gaining XP and changing skills over 300 ticks, then repeats the run from a saved checkpoint and compares results.

## Turn order and simultaneous decisions

Use `Turns.define` to describe a repeating sequence of phases. In a sequential phase each player has a separate decision window. In a simultaneous phase all players submit to the same window. Each window has a unique `turn` number starting at 1.

```ts
import { Result, Schema } from "effect"
import { Turns } from "arcadekit/turns"

const Draft = Turns.define({
  name: "Draft", players: ["Fox", "Hare"], rounds: 3,
  phases: [{ id: "Predict", mode: "simultaneous", timeout: 90 }, { id: "Pick" }],
  decision: Schema.Literals(["Apple", "Pear", "Plum"])
})

const start = Draft.initial({ Hare: 2 })
const fox = Result.getOrThrow(Draft.submit(start, { turn: 1, player: "Fox", decision: "Pear" }))
const hare = Result.getOrThrow(Draft.submit(fox.state, { turn: 1, player: "Hare", decision: "Plum" }))
console.log(hare.resolved?.answers, Draft.view(hare.state).pending) // Hare answers first and picks first
```

- `view` gives the round, phase, active players, pending players and ticks remaining. Omit `timeout` for untimed play and `rounds` for unlimited rounds. Drive an untimed match with explicit moves.
- `submit` returns an Effect `Result`. A successful change includes the new state. Its `resolved` field stays null until the window closes. Apply the answers in their returned order. The game handles decision legality and scoring. A duplicate, stale, out-of-turn or post-game submission gives a typed rejection.
- Call `step` once per elapsed simulation tick for timed play. The final tick resolves the window with the answers already in and the `missed` players. Apply defaults in the scene. To give every window its full duration, skip the countdown on the tick that opened it.
- Higher initiative goes first. Ties follow declaration order. `initiative(state, scores)` replaces scores for the next round and later rounds. Unspecified players receive zero.
- Store `Draft.schema` in your model and use `Draft.submission` and `Draft.failure` for messages. A saved state contains partial answers. Keep secret decisions on the authority and authenticate the player before submission.

Run `pnpm run test:turns` to compare Node and Chromium replays, and `pnpm run bench:turns` to measure 128 concurrent drafts and check restored results.

## Schedule actions and split random streams

The `init`, `evolve` and `step` handlers can schedule typed scene actions. Delays are positive integer simulation ticks. Pausing the scene pauses its timers.

```ts
import { Schema } from "effect"
import { Action, Event, Scene, Tick } from "arcadekit"

class Grew extends Event.make("Grew") {}
class Grow extends Action.make("Grow", { events: [Grew] }) {}
const Garden = Scene.define({
  name: "Garden", clock: Tick.fixed(30), model: Schema.Int, actions: [Grow]
}).logic({
  init($) {
    $.after("first", 1, new Grow())
    $.every("season", 30, new Grow())
    return 0
  },
  decide: { Grow: () => [new Grew()] },
  evolve: {
    Grew(count, _, $) {
      if (count >= 5) $.cancel("season")
      return count + 1 + Math.floor($.random.for("growth")() * 2)
    }
  }
})
```

- A key identifies one pending timer. Scheduling with that key replaces it. `cancel(key)` returns whether it removed a timer. A recurring timer schedules its next occurrence before dispatch, so it can cancel itself.
- At tick start the scene takes the complete due batch. It runs those actions in ascending key order before external actions. Handlers can only change future ticks. `frame.scheduled` pairs timer keys with receipts, and `frame.receipts` corresponds to external actions alone.
- `$.random()` keeps the original seeded sequence. `$.random.for(key)` returns a draw function for a separate stream derived from the initial seed. Reusing the same name continues that stream. Use stable keys, since the scene retains each used cursor. ECS systems can also use named streams. Keep all draw functions inside their callback.
- Checkpoints include future timers, action payloads and stream cursors. Replay compares scheduled receipts and regenerates them from simulation state. Old checkpoints without an original seed start new named streams from the saved default cursor.

Run `pnpm run test:timers` for a browser replay and `pnpm run bench:timers` for 512 recurring timers across 16 streams.

## Joints and character movement

Both Rapier adapters export `Joint` alongside `Body` and `Shape`. Declare joints on the child body. The parent is an ECS reference, including its generation. Anchors use each body's local space and default to the origin.

```ts
import { Body, Joint, Shape } from "arcadekit/physics2d"
import type { Entity } from "arcadekit/ecs"

const pendulum = (parent: Entity.Ref) => Body.dynamic({
  shape: Shape.circle(0.3),
  joints: [Joint.revolute({ parent, anchor: { x: 0, y: 2 }, limits: [-1.2, 1.2] })]
})
```

Use `fixed` to lock relative pose, `revolute` for a hinge, `prismatic` for a slider, `rope` to limit separation or `spring` for a damped connection. The 3D adapter also supports `spherical`. Supply a nonzero `axis` for sliders and 3D hinges. Hinges and sliders accept `limits` and a velocity `motor` with `speed` and `factor`. Use metres and radians. Set `contacts: true` to enable collisions between connected bodies.

The solver retains joints while both bodies stay unchanged. Replacing a body's config rebuilds its incident joints. Removing a parent disconnects the child. A recycled entity slot cannot reconnect an old joint. Solver checkpoints preserve the live constraints.

Call `frame.moveCharacter(entity, displacement, options)` on the last physics frame from a motion system. It returns an Effect `Option` with the safe movement, grounded flag and collisions. Missing or stale references return `None`. Use a kinematic body and divide the movement by `dt` to write its next velocity. The query ignores sensors and never applies impulses. Options include `offset`, `up`, `step`, `snap`, `slide`, slope limits, groups and a body to exclude.

Run `pnpm run test:constraints` to resume a mid-swing Node checkpoint in Chromium. `pnpm run bench:constraints` runs the hiker for 600 ticks and verifies the restored solver.

## Clips and animation state

Use `Animation.sheet` for a grid of sprites. Its `frame(index)` returns a zero-based pixel region as `[x, y, width, height]` for PixiJS, vgpu or a custom view. The sheet accepts optional pixel spacing and margins.

```ts
import { Animation } from "arcadekit/animation"

const sheet = Animation.sheet({ width: 32, height: 48, columns: 4, rows: 2 })
const Bird = Animation.define({
  name: "Bird", sheet, initial: "Idle",
  clips: {
    Idle: { frames: [0, 1], ticks: 8, on: { Jump: { to: "Fly", blend: 3 } } },
    Fly: { frames: [2, 3, { frame: 4, ticks: 6 }], ticks: 3,
      markers: [{ tick: 6, name: "Peak" }], next: "Idle" }
  }
})
const flying = Bird.send(Bird.initial(), "Jump")
const { state, markers } = Bird.step(flying)
const poses = Bird.sample(state).map(p => ({ region: sheet.frame(p.frame), weight: p.weight }))
```

Store `Bird.schema` in a model or ECS value component. Clips loop by default. Set `loop: false` to hold the final frame or specify `next` to transition automatically. `send` follows a named transition on the current clip. `play` selects a clip directly and accepts `blend` in ticks and `restart` to replay the same clip.

Call `step` once per tick. Markers run from tick 1 through the duration, including the final tick before a loop or transition. `completed` names the clip on its last tick. `finished` reports a held final pose. Use `Bird.signal` and `Bird.marker` in typed actions and events.

`sample(state, alpha)` is read-only. It interpolates blend weights between simulation ticks. Interrupting a blend captures the current mixture and fades from those poses. Use the weights for sprite layers or to mix corresponding pose values in a view.

Run `pnpm run test:animation` for cross-runtime replay and `pnpm run bench:animation` to step and sample 512 birds.

## Tweens and cutscene timelines

Declare numeric channels and combine tweens, delays and cues. A sequence runs each part in order. Parallel branches begin together and finish when the longest branch ends. Overlapping writes to the same channel fail at definition time.

```ts
import { Timeline, Tween } from "arcadekit/timeline"

const Entrance = Timeline.define({
  name: "Entrance", initial: { x: -80, opacity: 0 },
  timeline: Timeline.sequence(
    Timeline.wait(5),
    Timeline.parallel(Tween.to("x", 0, 24, "outCubic"), Tween.to("opacity", 1, 10)),
    Timeline.cue("Ready", { onSkip: true })
  )
})
const frame = Entrance.advance(Entrance.initial(), 12)
const { x, opacity } = Entrance.sample(frame.state, 0.5)
```

`Tween.sample(from, to, progress, ease)` accepts a built-in curve name or four cubic Bézier coordinates. Positions and durations use integer ticks. `sample` interpolates playback between ticks, and `at` previews a fractional time directly.

`advance` returns the new state, all crossed cues in order and a one-time `completed` flag. A cue at zero fires on the first positive advance. `pause` and `resume` preserve position. `cancel` stops without cues. `skip` reaches the final pose and delivers remaining cues marked `onSkip`. `seek` moves silently and can reopen a finished or cancelled timeline. Seeking backward allows cues to play again. Store the cursor with `Entrance.schema` and use `Entrance.cue` for typed events.

Run `pnpm run test:timeline` to check playback controls. `pnpm run bench:timeline` measures full crossings with fractional samples.

## Cameras and viewports

```ts
import { Camera2D, Viewport } from "arcadekit/camera"
import { Vec2 } from "arcadekit/math"

const surface = Viewport.make(960, 480)
const left = Viewport.split(surface, 2, 1, 6)[0]!
const camera = Camera2D.make({ viewport: left, center: Vec2.zero, zoom: 2 })
const next = Camera2D.follow(camera, Vec2.make(40, 90), {
  deadZone: Vec2.make(24, 24), response: 0.2
})
const point = next.screenToWorld(Viewport.center(left))
```

Viewports use top-left pixel coordinates and exclude the far edges. Convert client coordinates with `Viewport.pointer(surface, canvas.getBoundingClientRect(), event)` and check `Viewport.contains` before picking. Fit a letterboxed view with `Viewport.fit`. Use `h.camera(key, camera, ...children)` in Canvas panels or `Canvas.withCamera` for custom drawing. Give each view its own camera. Set world `bounds` for follow, use `Camera2D.minimap` to fit a whole region, and sample `Camera2D.shake` on the view using elapsed ticks. Pick against the camera actually displayed.

`Camera3D.make` takes a viewport, eye, target, optional up, positive near and far distances and either a perspective vertical field of view in radians or an orthographic height. It uses right-handed coordinates looking down local −Z. `worldToScreen` includes depth from zero to one inside the frustum. Pass that depth to `screenToWorld` or call `ray(point)` for a normalized picking ray starting at the near plane.

Run `pnpm run test:camera` for touch picking on scaled surfaces and `pnpm run bench:camera` for follow and projection timings.

## Sprites and tilemaps

The `Canvas` panel builder from `arcadekit/browser` also works directly via `Canvas.draw` and `Canvas.drawNodes(ctx, nodes)`. Siblings draw in array order and require unique keys.

```ts
import { Canvas } from "arcadekit/browser"
import { Animation } from "arcadekit/animation"

const h = Canvas.draw
const atlas = Animation.sheet({ width: 16, height: 16, columns: 4, rows: 1 })
const cart = (image: CanvasImageSource) => h.group("train", { smoothing: false },
  h.sprite("cart", { image, region: atlas.frame(1), x: 20, y: 32, width: 32, height: 32 }))
```

Use `h.batch` for an ordered list sharing one image. Each item issues a Canvas draw. Pass a `Level.Grid`, an atlas image and a region lookup to `h.tilemap`. Zero means empty. Enable `tiled` for orthogonal Tiled transform flags. Supply `visible: camera.visible` to skip off-screen cells. Draw `h.parallax` outside the camera using a repeated image, scroll displacement and per-axis scroll factors.

`h.group` scopes an affine transform, a `Path2D` mask, sampling, opacity, blend and native Canvas filters to the enclosed draws. `h.path` fills a path. `h.nineSlice` takes top, right, bottom and left source insets. `h.bitmapText` maps Unicode code points to regions with tracking, line height and optional fallback. Run `pnpm run test:sprites` to check pixels and controls or `pnpm run bench:sprites` to measure dispatch over a million-cell map.

## Three.js lighting and render passes

The Three.js package exports `RenderGraph` alongside `Three`. A pass writes to its own target. The named output writes to the current drawing surface. The adapter renders the entire scene stack into a scene pass, so a shader can process overlays along with the world.

```ts
import { RenderGraph, Three } from "@arcadekit/three"

const graph = RenderGraph.define({
  world: { kind: "scene" },
  grade: { kind: "shader", inputs: { picture: "world" },
    fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * vec4(1., .9, .8, 1.); }" }
}, "grade")
const renderer = Three.configure({ graph, shadows: true })
```

The graph checks dependencies and rejects cycles or unused passes. Intermediate targets accept `scale` and `hdr` for half-float color on supporting devices. Shader inputs are sampler uniforms. `resolution` gives this pass's pixel size, `time` gives presentation seconds and the output converts from linear color. Use `castShadow` on lights and meshes, `receiveShadow` on surfaces, and `lit: true` on primitives. `Three.lod(distance, [[0, near], [10, far]])` selects a distance band. Environment maps remain caller-owned.

Run `pnpm run test:lighting` for the WebGL example, `pnpm run test:renderers` for adapter lifetimes and `pnpm run bench:lighting` for graph planning.

## Particle emitters and trails

```ts
import { Particles, Trail } from "arcadekit/particles"
import { Vec2 } from "arcadekit/math"

const sparks = Particles.make({
  capacity: 2000, lifetime: [16, 35], speed: [1, 4],
  rate: 2.5, size: [6, 0], seed: 91, colors: [0xffaa66, 0x88ffff]
})
const path = Trail.make({ capacity: 40, lifetime: 30, minDistance: 1 })
sparks.burst(Vec2.zero, 40)
sparks.step(Vec2.unitX)
path.step(Vec2.unitX)
```

Advance once per presentation tick. Pass a point for continuous emission or omit it to age existing particles. All rates, motion and lifetimes use these ticks. Angles use radians. Independent random state resets with `reset()`. Excess births increment `dropped`, and expired rows compact in place. Indices may change. Keep these mutable pools outside the simulation model. Rebuild from recorded events on seek if the effect must match a replay.

Pass `sparks.count, sparks.write` as the final arguments to a vgpu batch, or create a Pixi writer with `sparks.sprite(textureWidth, textureHeight)`. `Trail.forEach` visits samples oldest first with strength from one down to zero. Run `pnpm run test:particles` for browser controls, `pnpm run test:renderers` for GPU integration and `pnpm run bench:particles` for CPU updates and batch writes.

## Quality and visibility

```ts
import { Quality } from "arcadekit/quality"
import { Canvas } from "arcadekit/browser"

const controller = Quality.adaptive({ budgetMs: 16.67, window: 30 })
const renderer = Canvas.configure({ resolution: controller.resolution })
controller.sample(12.3)
```

Supply measured render cost in milliseconds once per frame. Higher costs lower the scale after a sample window. Sustained headroom raises it. `Canvas`, `Pixi`, `Three` and `Vgpu` multiply `pixelRatio` by the current `resolution()`. Keep the CSS size fixed. Camera and simulation coordinates remain logical and resizing the Canvas drawing buffer ends an active fade. `Quality.presets` exposes low, medium and high defaults for scale, antialiasing, particles and shadows. Apply those choices when configuring a view.

Yield `Quality.probe` in a browser and pass its result to `Quality.select(caps, [{ name: "Three", requires: ["webgl2"] }, { name: "Canvas", requires: ["canvas"] }])`. The first supported choice wins or the Effect fails with `Quality.Unsupported`. Device creation can still fail. `Visibility.visible(camera2D, bounds)` tests the visible rectangle. Reuse `Visibility.frustum(camera3D)` to reject off-screen boxes and spheres for one frame.

Run `pnpm run test:quality` for adaptive scaling, `pnpm run test:renderers` for GPU resize tests and `pnpm run bench:quality` for a million sphere tests.

## Accessibility and localization

```ts
import { Effect } from "effect"
import { Accessibility, Focus, Locale } from "arcadekit/accessibility"

const messages = Locale.define("en", { score: "{n} points" }, { es: { score: "{n} puntos" } })
const menu = (root: HTMLElement) => Effect.gen(function*() {
  const text = messages("es-MX")
  const ui = yield* Accessibility.mount(root, { locale: text.locale })
  const buttons = yield* Focus.group(root, { columns: 2 })
  buttons.move("first")
  ui.announce(text.text("score", { n: 12 }))
  yield* Effect.never
})
```

Run the menu in a scope. Mount on a dedicated root to own its language, direction, `--text-scale`, safe-area variables, data attributes and a polite live region. Apply text scaling and motion or contrast rules in CSS. `ui.read()` reflects media queries until overridden by `ui.update`. Announce meaningful changes. Native buttons retain Tab and Enter behavior. Feed the active menu one gamepad sample per frame with `buttons.gamepad(pad)`. Use `BrowserInput` profiles for gameplay remapping.

`Locale.define` checks placeholder names. Text, number and plural helpers use the chosen catalog locale. `Captions.track(cues).at(time)` returns overlapping cues with inclusive starts and exclusive ends. Use the same units for both. Call `Haptics.pulse` from an input gesture with explicit opt-in. Unavailable hardware returns false. Run `pnpm run test:accessibility` for keyboard, simulated controller and RTL checks and `pnpm run bench:accessibility` for formatting.

## Commands and subscriptions

```ts
import { Command } from "arcadekit/commands"
import { Effect, Schema } from "effect"

class Load extends Command.Service<Load>()("menu/Load", {
  args: { id: Schema.String }, success: Schema.String, error: Schema.Literal("Offline")
}) {}
const live = Load.toLayer(({ id }) => Effect.succeed("Loaded " + id))
const menu = Effect.gen(function*() {
  const owner = yield* Command.open<string>(message => console.log(message))
  yield* owner.run(Load.make({ id: "orchard" }).pipe(
    Command.latest("selection"),
    Command.match({ onSuccess: title => title, onFailure: reason => reason })
  ))
  yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(live))
```

Keep the providing Layer alive for the lifetime of the owner. Acquire one owner inside `Scene.resources` for each scene instance or in an overlay scope. Its synchronous receiver handles local messages. Send gameplay changes through the session's recorded actions at the point of acceptance. Replay does not rerun requests. `Command.make(name, effect)` handles inline work. `Command.Service` checks declared argument and response schemas. Map typed failures with `Command.match` before dispatch. Use `onDefect` to report unexpected defects.

Within a key, `latest` invalidates older replies, `serial` waits for prior cleanup, `dropWhileBusy` returns `"dropped"` during an active request and `parallel(key, { limit })` bounds active work. The owner rejects overflow with `Command.Full`. `cancel(key)` invalidates queued and active requests. `owner.subscriptions([Subscription.make(key, stream)])` reconciles a complete list. A retained key preserves its original subscription, so include changing dependencies in the key. Scope closure interrupts the work and prevents late delivery.

Run `pnpm run test:commands` for interactive races and `pnpm run bench:commands` for dispatch throughput.

## Plugins and compatibility

```ts
import { Plugin } from "arcadekit/plugins"

const wind = Plugin.define({
  id: "wind", version: 1, config: { strength: 2 },
  capabilities: ["headless", "replay", "rollback"]
})
const kite = Plugin.define({
  id: "kite", version: 2, requires: { wind: 1 }, owns: ["altitude"],
  capabilities: ["headless", "replay"]
})
const plan = Plugin.assemble([kite, wind], { require: ["replay"], build: "festival/1" })
```

Register `components`, `resources`, `relations` and `systems` with the plugins and pass `plan.world` to `Scene.define`. The ECS scheduler still enforces system access and ordering. Keep all mutable simulation state in that world. `Plugin.contract(plan, state.world)` verifies a capture, restore and digest round trip. A capability declaration is a claim to test against gameplay, including replay and rollback.

Declare exact plugin dependencies in `requires`, exclusive responsibilities in `owns` and host requirements in `needs`. Pass available host features as `host` to assembly. If a plugin contributes an Effect `layer`, declare dependencies on its providers. Supply `plan.layer` to the host with `Effect.provide`. External service requirements and errors remain in the type. Layers own external resources, which are outside checkpoints.

`plan.manifest` lists resolved plugins and deterministic configuration. Bump the version when behavior changes and pass `plan.build` to replay recording, verification and multiplayer. This diagnostic fingerprint also versions the ECS checkpoint layout. Run `pnpm run test:plugins` for configuration changes and `pnpm run bench:plugins` for dependency assembly.

## Worker simulation

Install `WorkerHost.serve(scene, self, { project, draw })` inside a dedicated worker. The project function receives the committed scene state and an optional reusable buffer. The drawing hook runs only when an `OffscreenCanvas` was supplied. See [the worker entry](examples/worker-thread.ts) and [the host](examples/worker-view.ts).

```ts
import { Effect } from "effect"
import { WorkerHost } from "arcadekit/worker"
import { Current, Turn } from "./examples/worker.ts"

const advance = Effect.scoped(Effect.gen(function*() {
  const port = new Worker(new URL("./worker-thread.js", import.meta.url), { type: "module" })
  const host = yield* WorkerHost.open(Current, port, { props: {}, seed: 12 })
  const frame = yield* host.step({ actions: [new Turn()] }, host.initial.buffer)
  return { tick: frame.tick, events: frame.events, checkpoint: yield* host.checkpoint }
}))
```

This driver runs one fixed-tick scene. Keep DOM input, activation and accessibility on the host. Supply the same `build` on both ends. The handshake checks protocol, scene, version and clock. Start from props and optional prepared data or from `{ checkpoint }`. Pass `canvas.transferControlToOffscreen()` once as the `canvas` option for worker drawing. Returning a buffer to `step` transfers ownership and detaches it on the sender. Keep one request outstanding. Timeouts and interrupted requests close the port because commit status is unknown. Scope closure terminates the owned worker.

Run `pnpm run test:worker` to compare local simulation with a Chromium worker and exercise both drawing paths. `pnpm run bench:worker` measures round trips through a local message channel.

## Durable results and delivery

```ts
import { Effect, Schema } from "effect"
import { Game, Policy } from "arcadekit"
import { Outbox, IndexedDB } from "arcadekit/outbox"
import { Race, Finished } from "./examples/race.ts"

const start = Effect.gen(function*() {
  const store = yield* IndexedDB.make("cup-results")
  const box = Outbox.make(store, {
    name: "cup", version: 1, result: Schema.Int,
    message: Schema.Struct({ run: Schema.String, ticks: Schema.Int })
  })
  const award = Policy.durable(box).on(Race, Finished, ({ props, event }) => ({
    key: props.runId, result: event.ticks,
    message: { run: props.runId, ticks: event.ticks }
  }))
  const session = yield* Game.open(Game.fromScene(Race).pipe(Game.withPolicy(award)), { runId: "cup/42" })
  return { session, box }
})
```

Keep `start` and the session in one Effect scope. On an authority server use `SQLite.make(db)` with a caller-owned synchronous SQLite connection, for example Node's `DatabaseSync`. `Outbox.memory()` is for isolated tests. Storage backends commit the business result and pending message together under the queue name and a stable business key. Repeating identical data returns `"duplicate"`. Reuse with different data fails with `reason: "conflict"`. Use a dedicated database for IndexedDB.

**Durability starts at storage commit.** The match policy worker consumes confirmed facts asynchronously. Simulation confirmation alone cannot establish that the result reached disk. Before acknowledging an award, wait for `box.awaitStored(key)` with a timeout and monitor session failures. A crash before this point requires resubmitting or rederiving the authoritative result. Calling `box.commit(entry)` directly also waits for the transaction. Retain delivered rows for the entire deduplication window.

Run `box.run(send)` in a supervised delivery scope or call `box.deliver(send)` for one due item. Pass the key to the receiver and enforce uniqueness there. An interruption or lost acknowledgement can cause another attempt after `leaseMs`. A later claim invalidates the old acknowledgement. Typed delivery failures back off exponentially from `retryMs` to `maxRetryMs`. After `maxAttempts` the row becomes dead until `box.redrive(key)`. Handle storage errors and defects separately from typed delivery failures. This gives at-least-once attempts with idempotent effects when the receiver enforces the key.

`pnpm test` exercises SQLite rollback, process death and stale leases. `pnpm run test:outbox` tests IndexedDB across browser reloads. `pnpm run bench:outbox` measures in-memory SQLite transactions.

## Dedicated servers and transport

`ServerHost.start` drives one fixed-roster `Multiplayer.define` game at its scene rate. The [Node example](examples/server-node.ts) assigns each accepted socket a player and runs `server.serve(player, link)` in its own Effect fiber. The [browser](examples/server-view.ts) sends inputs and consumes confirmed frames. The example uses `ws` on Node and the browser's native WebSocket. The published package has no dependency on `ws`.

Here is the same exchange in one scope with an in-memory transport.

```ts
import { Effect, Fiber } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Rally } from "./examples/server.ts"

const play = Effect.scoped(Effect.gen(function*() {
  const server = yield* ServerHost.start(Rally, {}, {
    match: "court-1", seed: 17, confirmationDelay: 2, sendCapacity: 16
  })
  const [local, remote] = yield* Transport.pair()
  const peer = yield* Effect.forkScoped(server.serve("coral", remote))
  const client = yield* Multiplayer.client(Rally, "coral", yield* local.receive)
  const first = yield* client.step({ input: { active: true, aim: -0.5, start: true } })
  yield* local.send(first.packet)
  yield* client.receive(yield* local.receive)
  const score = yield* client.read(s => s.confirmed.model.coral.score)
  yield* server.stop
  yield* Fiber.join(peer)
  return score
}))
```

### Own the clock and the connections

- Give each run a unique `match`. `ServerHost.start` uses the Effect clock and `Tick.driver` with the scene's `hz`. Set `maxSteps` and `backlog` to control catch-up. For a shared clock or deterministic tests, use `ServerHost.open` and `yield* server.advance` once per tick.
- `confirmationDelay` defaults to zero. With a delay of two, the first two steps predict and the third commits tick one. Keep the delay below `maxPrediction`. If the policy queue fills, manual advancement fails with `Game.PolicyBusy`. Retry the same effect. The automatic driver retries on its next wake. Neither path steps past the blocked confirmation.
- Bind the player ID on the server after authentication. `serve` rejects unknown or duplicate players with `PlayerUnavailable`. By default it sends one snapshot followed by every committed frame in order. Use [state replication](#state-replication) for filtered views. The peer owns its connection until shutdown, failure or interruption. Handle peer errors in the connection fiber. Missing players follow the game's `predict` rule.
- Use `server.read`, `server.frames`, `server.events` and `Replay.record(server)` as for a multiplayer host. Check `server.stats` for queue depths, accepted inputs, sent packets, overflows, policy stalls and dropped clock steps. Monitor `server.awaitExit` for simulation and policy failures. `server.stop` and scope exit release connections and the host.

### Bound network work

`Transport.Connection` has one reader (`yield* link.receive`), one writer (`yield* link.send(packet)`) and an idempotent `link.close`. Supply an ordered text transport with interruptible reads and writes. Wrap an accepted socket with `yield* Transport.webSocket(socket)` or dial with `yield* Transport.connect(url)`. Configure a payload limit at the WebSocket server as well, since the runtime assembles each message before the adapter sees it.

| Limit | Default | When exceeded |
| --- | --- | --- |
| `inputBudget` | 32 packets per player per step | The sender disconnects. Duplicates and stale inputs count. |
| `sendCapacity` | 64 queued packets per peer in the default mode | The slow peer disconnects. Replication keeps just the newest unsent view. |
| `maxPacketBytes` | 1 MiB | Reject an oversized UTF-8 packet. Size this for the initial snapshot too. |
| `capacity` and `maxQueuedBytes` | 64 inbound packets and 2 MiB | The connection fails on either limit. |
| `maxBufferedBytes` and `drainTimeoutMs` | 2 MiB and 2 seconds | The WebSocket writer waits for buffer space, then fails if still full. |
| `openTimeoutMs` | 10 seconds | A pending WebSocket handshake closes. |

`Transport.Failure` reports a `reason` such as `"backpressure"` and the affected `direction` when applicable. Successful writes indicate local acceptance. The server's confirmed frame establishes the simulation outcome. Treat a broken stream as terminal. See [rooms and matchmaking](#rooms-and-matchmaking) for assigning authenticated players to a fixed roster and recovering a connection.

Run `pnpm run test:server` for offline touch controls and two Chromium clients playing through a Node WebSocket server. `pnpm run bench:server` times 1,000 two-player ticks including input, authority, broadcast and client reconciliation over in-memory links.

## Rooms and matchmaking

Open one `Rooms` directory for a multiplayer definition in the server scope. Each room gets its own authority when the lobby starts. The directory owns the match clock, policy services and reservation deadlines. Each connection owns a scoped membership. [Windward Cup](examples/rooms-service.ts) shows the lobby protocol and handoff to `ServerHost`.

```ts
import { Effect } from "effect"
import { Rooms, SessionAuth } from "arcadekit/rooms"
import { Cup } from "./examples/rooms.ts"

const fleet = Effect.scoped(Effect.gen(function*() {
  const guests = yield* SessionAuth.guests()
  const rooms = yield* Rooms.open(Cup, {}, {
    authenticate: guests.authenticate,
    teams: { red: "Coral", blue: "Azure" },
    graceMs: 30_000, server: { confirmationDelay: 2 }
  })
  const a = yield* guests.issue("Jade")
  const b = yield* guests.issue("River")
  const captain = yield* rooms.create(a.credential, { visibility: "private" })
  const invitation = yield* captain.invite({ team: "Azure" })
  const friend = yield* rooms.accept(b.credential, invitation)
  yield* captain.setReady(true)
  yield* friend.setReady(true)
  yield* captain.start

  yield* friend.disconnect
  const back = yield* rooms.reconnect(b.credential, friend.resumeToken)
  return yield* back.read
}))
```

### Admission and team selection

`SessionAuth.guests()` issues in-memory bearer credentials. They expire after one hour by default. `revoke(credential)` blocks future admissions and reconnects. Already admitted members keep their connection. For account-backed play supply `authenticate: (proof) => Effect.Effect<{ id: string, name: string }, E, R>`. Verify the proof on the server and use a stable account ID. The directory captures the required services at startup. Send credentials and reconnect tokens only to their owner over secure connections.

| Operation | Behavior |
| --- | --- |
| `rooms.matchmake(proof, { pool, team })` | Select the oldest public lobby in the pool with an eligible seat, or create one. Both filters are optional. |
| `rooms.list`, `rooms.join(proof, id, team?)` | List public rooms and join an open lobby. A private ID alone grants no access. |
| `captain.invite({ team })`, `captain.invite({ role: "spectator" })` | Create a single-use invitation valid for 60 seconds by default. `rooms.accept(proof, code)` consumes it on successful admission. The captain can `revoke(code)`. |
| `member.read`, `member.changes` | Read the current immutable view or subscribe to coalesced updates. Member IDs are room-local. Credentials, invitation codes and account keys stay out of the view. |
| `member.setTeam(team)`, `member.setReady(true)` | Move to a free slot and clear readiness, or signal readiness. The owner starts once all player slots are occupied, connected and ready. |
| `rooms.spectate(proof, id)` | Watch a public lobby or running game. Spectators take no player slots and cannot ready up or submit input. |

Map every simulation slot to a team. Repeat a team name for multiple players. Without a preference, the directory fills the least occupied team by proportion, using roster order to break ties. Each account holds at most one membership per directory. Defaults are 128 rooms, eight spectators and 32 outstanding invitations per room. Configure these with `maxRooms`, `maxSpectators` and `maxInvites`.

### Match handoff and recovery

1. When `view.phase` is `"playing"`, send the member's assigned role and slot to the client. Run `yield* member.serve(link)` for the lifetime of the connection. The first gameplay packet is a confirmed snapshot. By default `Multiplayer.client` and `Multiplayer.spectator` consume the same public frames. If any state must remain private, configure `server.replication` and use [replica clients](#state-replication).
2. Connection failure, scope exit and `member.disconnect` reserve the seat for `graceMs`, defaulting to 30 seconds. Keep the directory scope alive. Reauthenticate with `rooms.reconnect(proof, resumeToken)`. If the prior connection is still active, `RoomFailure` with reason `"busy"` lets you retry the same token after disconnect. On success, save the new token. The prior handle is stale. Once previously accepted inputs settle, the new connection gets a fresh snapshot. Discard the previous client's speculative state.
3. `member.leave` releases a lobby seat immediately. When the owner leaves, leadership passes to another player and outstanding invitations expire. A player leaving an active match or missing the reconnect deadline ends the fixed-roster match. Spectator departures have no effect on play. Use `rooms.close(id)` for server shutdown of a room and `member.awaitEnd` to observe the outcome, including policy failures.

The directory lives in one process. Route every participant in a room to the same host. A process restart discards its sessions and reservations. Run `pnpm run test:rooms` for the multi-browser flow and `pnpm run bench:rooms` to time matchmaking and seat recovery with 64 unrelated lobbies.

## State replication

Use `Replica.define` to specify exactly what a client can receive. `Replica.project` runs on the authority and selects the data for each connection. With a projection installed, the server sends views of **confirmed state**. Scene checkpoints, input batches, random state and rollback history stay on the server. The host still supports prediction, rollback, policies and `Replay.record`. Clients render the received views without running the simulation locally.

```ts
import { Effect, Schema } from "effect"
import { Interest, Replica } from "arcadekit/replication"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Race } from "./examples/multiplayer.ts"

const standings = Replica.define({
  name: "race", version: 1,
  shared: Schema.String, entity: Schema.Struct({ x: Schema.Finite }),
  owner: Schema.Struct({ dashReady: Schema.Int }),
  interpolate: (a, b, t) => ({ x: a.x + (b.x - a.x) * t })
})

const replication = Replica.project(Race, standings, {
  every: 3,
  shared: () => "Final",
  owner: ({ model }, player) => ({ dashReady: model.ready[player] }),
  entities: ({ model }) => Race.players.map(id => ({ id, x: model[id], y: 0 })),
  id: car => car.id,
  interest({ model }, player) {
    if (player === null) return () => true
    return Interest.radius({ x: model[player], y: 0 }, { enter: 40, exit: 45 })
  },
  entity: car => ({ x: car.x })
})

const session = Effect.scoped(Effect.gen(function*() {
  const server = yield* ServerHost.start(Race, {}, { match: crypto.randomUUID(), replication })
  const [link, peer] = yield* Transport.pair()
  yield* Effect.forkScoped(server.serve("coral", peer))
  const pilot = yield* Replica.player(standings, Race, "coral", link)
  yield* pilot.send(pilot.latest.tick + 2, { input: { move: 1 }, commands: ["dash"] })
  const view = yield* pilot.next
  return pilot.sample(view.tick - 1.5)
}))
```

### Choose a view

- `shared` carries match data. `owner` is optional and receives the player ID assigned by `server.serve`. Supply its schema and projection together. A spectator has player ID `null`. The server skips `owner` for spectators, including on joins and full refreshes. Decide explicitly which entities a spectator may see.
- `entities(state, player)` can enumerate model rows, ECS results or nearby candidates from a spatial index. Give each row a stable string ID. Include a generation if an ID can be reused. The server constructs `interest` once per view and checks each candidate before calling `entity`. The second predicate argument tells you whether the previous published view included this ID.
- `Interest.radius` supports circles and spheres. A larger exit radius reduces churn at the boundary. `Interest.box` supports rectangles and 3D boxes. `Interest.regions(ids)` tests a region ID against a subscription. Apply team or permission checks on every update, including to previously visible IDs.
- Keep projections synchronous and explicit. The codecs check for unexpected fields, but a field deliberately included in `shared` or `entity` is visible to its recipients. Clients can retain anything previously sent. Never rely on hiding UI or removing an entity to revoke knowledge. Keep sensitive rules and content out of client bundles.

### Connect and render

Set `replication` on `ServerHost.open` or `ServerHost.start`, or pass `server: { replication }` to `Rooms.open`. Keep assigning seats on the server. Pair `server.serve` with `Replica.player` and `server.spectate` with `Replica.spectator(standings, link)`. The [example host](examples/replication-node.ts) assigns available seats for a shared demo. Use authenticated rooms when an identity must own a seat. A reconnect gets a new stream and full view. Create a new client for that connection.

Both scoped clients wait for the first snapshot. The player can use just the definition's `players`, `input`, optional `command`, `hashInterval` and `signature`. Keep `yield* client.next` running to apply updates, acknowledge them and recover missing baselines. `client.latest` is immutable. `client.stats` counts full snapshots, deltas, resync requests and received UTF-8 bytes. Only a player can `send(tick, submission)`. Target a future tick within `maxPrediction` and account for network delay and the publication interval. Missing inputs follow the game's `predict` rule.

Call `client.sample(fractionalTick)` on the render clock. The [browser example](examples/replication-view.ts) renders one publication interval behind and advances the sampling tick using elapsed time. Sampling clamps to available history. The optional `interpolate` function blends continuously visible rows. Shared values, private values and membership follow the latest view immediately. Newly visible rows snap into place. Without an interpolator the client always returns its latest view.

### Delivery and limits

Each connection starts with a full snapshot identifying the game, contract version, match, player and stream. Bump `version` when changing the wire contract. Each delta references a snapshot that connection acknowledged. It carries changed or new rows, removed IDs and any changed shared or owner value. The server replaces unsent views when the writer falls behind. A lost baseline triggers a request for a fresh snapshot. Malformed edits fail atomically. A projection error closes the affected peer with `ReplicationFailure`.

| Option | Default | Applies to |
| --- | --- | --- |
| `every` | 1 confirmed tick | Publication interval after the immediate first view |
| `keyframeEvery` | 120 ticks | Periodic full refresh at the next publication |
| `history` | 32 views | Bounded history on each side of a connection |
| `maxEntities` | 10,000 | Visible rows per snapshot |
| `maxPacketBytes` | 1 MiB | Encoded view size on each side, in addition to transport limits |

Acknowledgements and refresh requests share a separate per-step budget of `Math.max(4, inputBudget)`. For custom transports, call `replication.open(match, player)` and `Replica.receiver(standings, { player, match })` once per connection. Send each defined `publisher.snapshot(confirmed)` result to `receiver.receive(packet)` and return its `reply` to `publisher.control`. A `false` result indicates a game input packet that still needs authenticated multiplayer validation.

Run `pnpm run test:replication` for touch controls, two players and a spectator over WebSockets. `pnpm run bench:replication` compares acknowledged deltas with full snapshots for 256 visible entities and checks every reconstructed view.

## 2D physics and collisions

Install `@dimforge/rapier2d-compat@0.21.0` alongside `arcadekit` in an app that uses physics. The core and ECS entry points run independently of Rapier. Acquire the engine once with Effect and keep its scope open around the scene, game or browser host.

```ts
import { Effect, Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Body, Physics2D, Rapier2D, Shape } from "arcadekit/physics2d"

const config = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })

const run = Effect.scoped(Effect.gen(function*() {
  const physics = yield* Rapier2D.make(config)
  const scene = Scene.define({
    name: "Drop", clock: Tick.fixed(60), world: World.define(physics),
    model: Schema.Struct({})
  }).logic({
    init({ world }) {
      const floor = Body.fixed({ shape: Shape.box(12, 0.5) })
      const ball = Body.dynamic({ shape: Shape.circle(0.25), ccd: true })
      world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.25 }))
      world.spawn(Body.prefab, Body.at(ball, { x: 0, y: 5 }))
      return {}
    }
  })
  let state = scene.initial({})
  for (let i = 0; i < 90; i++) state = scene.step(state).state
  const frame = state.world.resource(physics.frame)
  for (const { a, b, phase } of frame.contacts) {
    console.log(phase, a.index, b.index, frame.manifolds(a, b))
  }
}))

await Effect.runPromise(run)
```

The [landing example](examples/landing.ts) acquires `Physics2D.Engine` through `Rapier2D.layer(config)`. Its sensor detects the ball without stopping it. [The Canvas version](examples/landing-canvas.ts) routes the first solid contact to a results scene. Run `Effect.runFork(play(canvas))` in a browser, focus the canvas and press Space on the results screen for another drop. Interrupt the fiber to release both host and solver.

### Connecting game systems

```ts
const level = World.define({
  components: [...physics.components, Player],
  resources: physics.resources,
  systems: [Steer, ...physics.systems, DetectLanding]
})
```

- Compose prefabs with `Prefab.make("Skater", { ...Body.parts, player: Player })` where `Player` is a tag. The solver tracks entities with all four parts. Each body has one collider. `Shape.box` takes full dimensions. `Shape.capsule` takes the straight section length and radius. Distances are metres, time is seconds and angles are radians.
- Set `Body.Velocity` for a dynamic or velocity-controlled kinematic body. Add to `Body.Impulse` for a one-shot linear or angular impulse on a dynamic body. A direct edit to `Body.Pose` teleports the body. Keep player control in `Phase.intent` or `Phase.motion` and leave position integration to Rapier.
- `Phase.physics` synchronizes membership and component changes, consumes impulses once, advances equal substeps, then writes pose and velocity back to the ECS. Replacing `Body.Config` rebuilds the native body. Changes after physics reach the solver on the next tick.
- In `Phase.contacts`, declare `read: { physics: physics.frame }` and inspect `$.resources.physics.contacts`. Each record carries `a`, `b`, `phase`, `sensor` and a zero-based `substep`. Resolve a reference with `world.resolve(a)`. A removed body can be absent by the time its `end` arrives. Events are ordered by substep and entity pair. A persisting pair produces one `stay` per tick. A short overlap can produce both `begin` and `end` in one tick.
- To send contacts through scene handlers, routes and policies, set `events: true` on the physics config, declare `events: [Physics2D.Contact]` on the scene and implement `evolve.Contact`. For busy worlds, the default frame-only mode lets a system emit just the gameplay facts it needs.

### Filtering and queries

Use `Groups.make(membership, filter)` to combine two 16-bit masks. Each collider's filter must accept at least one membership bit of its counterpart. A collider with `sensor: true` reports overlap without physical response.

Read `state.world.resource(physics.frame)` for the last completed physics step. Its initial contents are empty. Cast directions are normalized. The optional final filter accepts `groups`, `exclude` (an entity reference) and `sensors` (`"include"`, `"exclude"` or `"only"`).

| Frame method | Result |
| --- | --- |
| `raycast(origin, direction, distance, filter?)` | Nearest hit as an Effect `Option` with entity reference, distance, point, normal and sensor flag |
| `castShape(shape, pose, direction, distance, filter?)` | Nearest hit along a swept shape |
| `overlap(shape, pose, filter?)` and `point(position, filter?)` | Matching entity references sorted by index |
| `manifolds(a, b)` | Solid contact normals from `a` towards `b`, solver points and summed normal impulses in the last substep |

### Checkpoints and lifetime

Each published physics frame holds an immutable binary snapshot. The scoped adapter reuses a working Rapier world and reloads it when stepping a branch or querying an earlier frame. Explicit checkpoints include the solver bytes, entity mappings and contacts. Restore with matching scene, engine version and settings. Use only trusted local saves. The checksum detects accidental damage.

When the scope closes, the native world and event queue are freed. Saved states can still be serialized. Stepping and spatial queries require a live engine. Use `pnpm run bench:physics` to time 128 dynamic bodies and verify 300 ticks of replay. Timings include ECS synchronization, contact processing and snapshot capture. Rendering and explicit JSON encoding are outside the timed loop.

## 3D physics and collisions

Install `@dimforge/rapier3d-compat@0.21.0` alongside `arcadekit` and `effect`. The 2D and 3D peers are independently optional. The simulation can run headlessly. [Domino Run](examples/dominoes-three.ts) adds a Three.js view to the same scene.

```ts
import { Effect, Option, Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Physics3D, Rapier3D, Shape } from "arcadekit/physics3d"

const run = Effect.gen(function*() {
  const physics = yield* Physics3D.Engine
  const scene = Scene.define({
    name: "Tumble", clock: Tick.fixed(60), world: World.define(physics),
    model: Schema.Struct({})
  }).logic({
    init({ world }) {
      const floor = Body.fixed({ shape: Shape.box(10, 0.5, 10) })
      const crate = Body.dynamic({ shape: Shape.box(1, 1, 1), friction: 0.7, ccd: true })
      world.spawn(Body.prefab, Body.at(floor, Vec3.make(0, -0.25, 0)))
      world.spawn(Body.prefab, Body.at(crate, {
        x: 0, y: 3, z: 0,
        rotation: Quat.fromAxisAngle(Vec3.unitY, Math.PI / 4),
        angular: Vec3.make(0, 0, 1)
      }))
      return {}
    }
  })
  let state = scene.initial({})
  for (let i = 0; i < 90; i++) state = scene.step(state).state
  const frame = state.world.resource(physics.frame)
  const hit = frame.raycast(Vec3.make(0, 8, 0), Vec3.make(0, -1, 0), 12)
  if (Option.isSome(hit)) console.log(hit.value.entity, hit.value.point)
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier3D.layer({ substeps: 2 }))))
```

Use `yield* Rapier3D.make(options)` inside `Effect.scoped` to acquire a solver directly. The same [physics phase, contact ordering, groups and snapshot rules](#connecting-game-systems) apply in 3D. The default gravity is `{ x: 0, y: -9.81, z: 0 }`. Keep the layer or scope alive for the entire session, including restores and historical queries. A restore requires matching dimension, Rapier version and settings.

Set `lengthUnit` to the typical size of a dynamic body in metres (default `1`). Rapier uses it to scale contact prediction and solver tolerances. [Domino Run](examples/dominoes.ts) uses `lengthUnit: 0.05` for 5 cm tiles, keeping the prediction distance smaller than the gap between neighbours. Gravity and the simulation clock stay the same.

### Poses and motion

The packed `Body.Pose` stores `x`, `y`, `z`, `qx`, `qy`, `qz` and `qw` as f32 columns. Use `Body.pose(position, rotation)` to teleport a body and `Body.rotation(pose)` to read a unit quaternion. For a Three.js node pass `position: Vec3.toTuple(pose)` and `quaternion: Quat.toTuple(Body.rotation(pose))`. The solver owns world-space poses. Parent transforms and visual scale do not change a collider.

`Body.at` accepts initial linear velocity as `vx`, `vy`, `vz` and angular velocity as a vector in radians per second. Use `Body.motion(linear, angular)` to set all six columns of `Body.Velocity` or `Body.Impulse`. In a writing query, assign individual columns directly, for example `velocity.z = -2` or `impulse.angularY += 0.5`. Only dynamic bodies accept impulses. The physics phase consumes them once, including when a tick has multiple substeps.

### Shapes and contacts

Each body has one collider. Use `Shape.sphere(radius)`, `Shape.box(width, height, depth)`, `Shape.capsule(length, radius)`, `Shape.cylinder(height, radius)` or `Shape.cone(height, radius)`. All dimensions are full lengths in metres. The last three use local Y as their axis. Capsule length measures the straight section.

```ts
const dumbbell = Shape.compound([
  { shape: Shape.cylinder(2, 0.12) },
  { shape: Shape.sphere(0.4), position: Vec3.unitY },
  { shape: Shape.sphere(0.4), position: Vec3.make(0, -1, 0) }
])
```

Compound parts accept local positions and quaternion rotations. They share material, sensor settings, collision masks and one entity reference. Parts must be primitives. For a sweep or overlap, pass either a packed pose or `{ x, y, z, rotation }`. Omit the rotation for an axis-aligned query. The [frame methods](#filtering-and-queries) return 3D points and normals. To emit contacts into scene logic use `events: true` on the solver, `events: [Physics3D.Contact]` on the scene and an `evolve.Contact` handler.

Run `pnpm run test:physics3d` to replay 300 recorded ticks in Chromium and exercise the Three.js controls. `pnpm run bench:physics3d` measures 600 simulation ticks with ECS, contacts and binary snapshots, then repeats those ticks from a checkpoint and checks the final state. Rendering and explicit JSON serialization are excluded from the timing.

## Test a scene

```ts
import { Story } from "arcadekit/testing"

Story.start(Rink, {})
  .step(30, { steer: 1 })
  .at(30)
  .expect({ x: 220 })
  .done()
```

`yield* Story.make(scene, props)` checks outstanding actions, events and refusals automatically on successful scope exit. [The race tests](test/race.test.ts) cover two actions on the same tick, the exact cooldown boundary and 5,565 schedules with checkpoint restores. [The type tests](test/contract.ts) exercise the public declarations, including invalid programs that must keep failing compilation.

## Advanced testing

`arcadekit/testing` uses the production scene, input and transport APIs. The [Echo Pass example](examples/testing.ts) combines all four helpers in an offline test. The same checks run in Node and a browser.

### Generate and replay scene inputs

`Property.check` starts each case from a fresh initial state. It derives actions from the scene's Effect schemas, generates buttons and signed axes, and submits an ordered batch each tick. The scene's built-in invariants run at initialization and on every tick. Add a synchronous `invariant` to check the resulting frame against its previous state. Return `false` or throw to report a violation.

```ts
import { Effect } from "effect"
import { Property } from "arcadekit/testing"
import { Race } from "./examples/race.ts"

const check = Property.check(Race, { runId: "final" }, {
  seed: "race-21", runs: 100, minTicks: 1, maxTicks: 110,
  checkpointEvery: 20,
  invariant: (frame, previous) => frame.state.model.distance >= previous.model.distance
})
await Effect.runPromise(check)
```

The default range is 1–60 ticks with up to two actions per tick. Set equal bounds for a fixed duration. `seed` controls Effect's generation and shrinking. `gameSeed` fixes the scene's random seed across cases. Otherwise each case includes its own generated seed. Supply `prepared` when the scene requires it. `checkpointEvery` optionally checks the encoded state after each restore and compares subsequent state, events, scheduled outcomes and receipts against uninterrupted play.

- Use `Property.batch(scene, { action, input, maxActions })` to customize generation. Pass the result as `batch` to `Property.check` or `Property.scenarios`. For example, provide an `Arbitrary` of player actions to exclude private timer actions. For correlated inputs and actions, provide your own `Arbitrary<Scene.Batch<D>>`. The default axis generator samples hundredths from −1 through 1.
- A failed check returns `Property.Failure` through the Effect error channel. For `error.result._tag === "Falsified"`, inspect `initialInput`, `shrunkInput`, `shrinks` and `replay`. The error message includes the failing tick. Pass the token as `replay` with the same generator and invariant to repeat the search path. To keep a regression test after fixing the bug, run the concrete `shrunkInput` with `Property.run(scene, props, scenario, options)`. A replay token can report `ReplayMismatch` once the property passes. Shrinking is bounded and may find a local minimum.
- For asynchronous or service-dependent properties, pass `Property.scenarios(scene, options)` to `Arbitrary.checkEffect` from `effect/Arbitrary`. Create mutable fixtures inside each evaluation, including during shrinking. [Property tests](test/property.test.ts) cover custom actions, shrinking, replay, prepared data and checkpoint divergence.

### Drive virtual devices

`Devices.make` accepts the same layout, bindings, triggers and command capacity as `Input.controller`. Schedule device changes at absolute ticks starting at one, or apply them immediately before the next sample.

```ts
import { Input } from "arcadekit"
import { Devices } from "arcadekit/testing"

const rig = Devices.make({ move: Input.axis() }, {
  bindings: { move: Input.strongest(Input.keys("KeyA", "KeyD"), Input.gamepadAxis("LeftX")) },
  onPress: { Space: "dash" }
})
rig.at(1, d => d.key("KeyD", true).tap("Space"))
   .at(3, d => d.key("KeyD", false).axis(0, "LeftX", -0.5))
const frames = rig.advance(3)
```

`sample()` advances one tick and returns `{ input, commands }`. Equal-tick callbacks run in insertion order. `pointer`, `touch` and `wheel` use the production coordinate conventions. Set individual gamepad axes or buttons by name or index, replace a full snapshot with `pad(slot, state)`, or unplug it with `pad(slot, null)`. `blur()` cancels held inputs and pending commands. [Device tests](test/devices.test.ts) cover focus changes, short taps, multiple touch contacts and controller disconnection.

### Simulate a connection

```ts
import { Effect } from "effect"
import { TestNetwork } from "arcadekit/testing"

const packets = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const link = yield* TestNetwork.pair({
    seed: 21, latency: 3, downstream: { jitter: 2, loss: 0.1, duplicate: 0.05, reorder: true }
  })
  yield* link.client.send("ready")
  link.advance(3)
  return yield* link.server.drain
})))
```

Both endpoints implement `Transport.Connection`. `advance(n)` advances only the link clock. Zero-delay packets arrive on send. Use `receive` for a waiting reader or `drain` for all packets currently available. Advance the link before blocking on a delayed packet, or put the reader in a separate fiber. Use Effect's `TestClock` separately to drive timed services.

| Setting | Behavior |
| --- | --- |
| `latency`, `jitter` | One-way delay in whole ticks plus a uniform integer from −jitter to +jitter, floored at zero |
| `loss`, `duplicate` | Probabilities from zero to one, applied in that order |
| `reorder` | Allow a later packet with a shorter delay to arrive first |
| `upstream`, `downstream` | Override defaults for client-to-server or server-to-client traffic. Each direction has its own random stream. |
| `capacity`, `maxPacketBytes`, `maxQueuedBytes` | Bound packets and UTF-8 bytes, including in-flight and unread copies. Overflow closes both endpoints. |

The default link is immediate, reliable and ordered. Enable faults to test protocols that handle them. `link.partition(true)` discards packets in transit and new traffic until `link.partition(false)`. Already delivered packets remain readable. Inspect `link.upstream` and `link.downstream` for delivery, loss and queue counts. [Network tests](test/test-network.test.ts) exercise an authority and replica through a scoped link and a 600-tick run with faults.

### Check resource lifetimes

`Leaks.check` opens a child scope and checks resources **after** finalizers finish, including on failure or interruption. It preserves the original failure alongside any `ResourceLeak`. Pass named Effect counters to check for growth relative to a baseline outside the child scope.

```ts
import { Effect } from "effect"
import { Leaks, TestNetwork } from "arcadekit/testing"

const sockets = new Set<unknown>()
await Effect.runPromise(Leaks.check(t => Effect.gen(function*() {
  const link = yield* TestNetwork.pair()
  t.track("connection", () => !link.closed)
  t.fiber("reader", yield* Effect.forkScoped(link.server.receive))
  yield* t.acquireRelease("client", Effect.sync(() => {
    sockets.add(link.client)
    return link.client
  }), client => Effect.sync(() => sockets.delete(client)))
}), { sockets: Effect.sync(() => sockets.size) }))
```

`track(label)` returns an idempotent callback to call on actual disposal. You can also pass a predicate that reports whether a handle is still live. `fiber` observes completion without taking ownership. `acquireRelease` tracks successful acquisition until its release effect succeeds. The checker observes registered resources and counter growth. For shared caches count active leases or voices, since idle entries may stay resident. See [resource tests](test/leaks.test.ts) for an escaped asset lease, a failed finalizer and interrupted work.

Run `pnpm run test:testing` to reproduce a Chromium failure in Node. `pnpm run bench:testing` measures generated races and simulated flights with cleanup checks.

## Production validation

Open [Production validation in GitHub Actions](https://github.com/lucasthevenet/arcadekit/actions/workflows/production-validation.yml) and select a run. Its **Summary** compares compatibility, recovery and one minute of sustained load in Chromium, Firefox, WebKit and two emulated phone profiles. Download the **production-validation** artifact for per-second measurements and failure details.

For local reproduction, run `pnpm run test:production` for a short check or `pnpm run test:soak` for a minute per target. The [validation guide](VALIDATION.md) covers browser installation, thresholds and longer trials.

This alpha supports local scene stacks and networked single-scene simulations.
