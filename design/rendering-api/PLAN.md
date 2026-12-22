# Implementation plan: the scene API in DESIGN.md

This plan turns [DESIGN.md](DESIGN.md) into the `arcadekit` package. It is based on two read-only surveys of the current code, summarized in "Starting point". Each phase lands as its own pull request with CI green. The old API keeps working until the last phase deletes it.

## Starting point

### The runtime today

Paths are relative to `packages/arcadekit/src`.

- **Two runtimes call one compiled `scene.step`.** The host tree (`internal/match.ts`, `tree.ts`, `nodes.ts`) drives `Session.open`. The nested runtime (`internal/keyed.ts`, `simulation.ts`) drives multiplayer and leaf sessions.
- **Child to parent delivery is synchronous.** A child's `emit` runs the parent's `onEmit` reaction in the middle of the child's turn (`internal/keyed.ts:194-199`).
- **Nothing else crosses the tree.** Siblings cannot message each other. A handler cannot read another scene.
- **Children receive no input in the nested runtime** (`internal/keyed.ts:190-193`).
- **Focus is the last active child** (`internal/nodes.ts:208-215`). Unhandled commands climb by message tag in `browser/drivers.ts:100-113`.
- **The due timers of a tick are sealed before any handler runs** (`internal/timing.ts:105-112`). So a timer cancelled earlier in the same tick still fires, which the design forbids.
- **Async preparation** loads new children in a forked fiber. It installs them at a later tick boundary (`internal/tree.ts:212-276`).
- **A checkpoint nests each child's state inside its parent's** (`internal/keyed.ts:172-176`). The match checkpoint adds a node list with `status` and `onEmit` tags (`internal/checkpoint.ts:58-77`).

### The riskiest couplings

1. **Replay is a second copy of the tick.** `replay/playback.ts:88-223` reimplements `match.step` with `stageTree`, `bubble`, `children` and `assemble`.
2. **Multiplayer reaches into the nested runtime.** `multiplayer/timeline.ts:84-92` and `commit.ts:43-76` depend on `keyed.ts` internals (`Capture`, `layoutOf`, identity symbols).
3. **Browser input runs outside the runtime.** `browser/drivers.ts:82-119` and `viewport.ts:91-108` implement focus and bubbling through the hidden `instanceInputs` symbol.
4. **Hosts rebuild the tree from snapshots.** `ui/Presentation.ts:154-173` and `ui/Ui.ts:98` read `parentId`, `status` and `pending` from them.
5. **Recordings parse scene checkpoints** (`replay/evidence.ts:44-58`), so the checkpoint and recording formats change together.

### What must migrate

| Where | Files on the old scene API |
| --- | --- |
| `test/` | 62 files with `Scene.define`. 138 `Scene.child`, 39 `onEmit`, 36 `Input.layout` |
| `examples/` | 38 files with `Scene.define`. 119 test files import from examples |
| `apps/docs` | 21 `Scene.define`, 10 `onPress`, migration notes in `guides/game.md` |
| `packages/arcadekit/src` | `ui`, `browser`, `commands`, `ecs/System.ts` (`inputOf`), `audio`, `multiplayer`, `client`, `server`, `replication`, `worker`, `replay`, `inspector`, `testing` |
| Renderer adapters | None. Pixi, three, vgpu and rapier import only renderer, ECS, physics, math and assets |

These feature modules do not import `Scene` and need no change: dialogue, inventory, abilities, turns, quests, progression, timeline, level, ai, animation, camera, particles, navigation, spatial, math, accessibility, assets, quality, outbox, rooms, save, transport, physics and plugins.

The package is `1.0.0-alpha.2` in changeset `pre` mode, and it promises no stability. Format changes have been announced before as "make new saves and recordings". Breaking changesets must carry migration notes (`.changeset/README.md`).

## Strategy

**Build the new runtime beside the old one, then move callers, then delete.** A big-bang rewrite would leave about 100 test and example files red for weeks. Two runtimes side by side cost some duplication, but every phase can be released and every regression shows up in the phase that caused it.

**The model is the specification.** `design/rendering-api/model/kernel.ts` (415 lines) already runs every rule. Phase 0 turned its checks (49 after D4) into a conformance suite with a small driver interface. The production kernel must pass the same suite, so the semantics cannot drift during the port.

**One tick function.** The new kernel exposes one `tick(state, roster, frames)`. Local hosts, sessions, multiplayer rollback, replay and `Story` all call it. This removes couplings 1 and 2 instead of porting them.

## Decisions

The surveys found four conflicts that DESIGN.md did not settle. All four recommendations were accepted, and phase 0 writes them into DESIGN.md.

| | Conflict | Decision |
| --- | --- | --- |
| D1 | **Async prepared data.** The design commits synchronously, but `prepared` loaders run in a fiber and install children later (`tree.ts:212-276`). | Only local scenes may load data asynchronously. A local child is mounted when its data is ready, which is safe because the local tier is not replicated. A simulation scene gets its prepared data through props or the session's start data, which the local parent loads before it selects the `Session`. Today's `withPrepared` already covers fixtures and replicated scenes. |
| D2 | **How a `Policy` result enters a recording** (DESIGN.md section 15). | Add `Message.authority`, a message only the session authority may submit. It enters the frame like a player message, so it is recorded and replayed. |
| D3 | **ECS transactions are scoped to one scene** (`internal/world.ts:39-45`). | Keep them. `shares` sees the model, never the world. A scene that wants to publish world data projects it into its model. |
| D4 | **A race-wide dialog blocks capturing panels inside itself** (DESIGN.md known limit 2). | Refine the captor rule before porting it. An unowned captor beats player-owned captors only outside its own subtree. Inside it, the rule recurses. Extend the model check and the sabotage case first. |

## Phases

Sizes are relative: S fits in a day, M in a few days, L in a week or more. Each phase ends with a changeset and docs for what it adds.

### Phase 0: a conformance suite from the model (S, done)

- Move the checks of `model/run.ts` into a list that takes a kernel driver. `model/run.ts` keeps running that list under Node for `sabotage.ts`, and `test/scene-kernel.test.ts` runs it in the `unit` project. The first driver wraps `model/kernel.ts`, so the suite is green before any package code changes.
- Write D1 to D4 into DESIGN.md. D4 changes the model, its checks and `sabotage.ts`.
- `game/negative.ts` and Harbor Rush stay in `design/rendering-api/` until phase 2 exports the API they need.
- **Done when** the conformance suite runs in `pnpm test` against the model, and `sabotage.ts` still catches every rule.

### Phase 1: actions and frames (M)

- Add `Input.actions`, `Input.axis`, `Input.button({ global, repeat })`, seats, and the `Frame` type with `{ held, pressed }` buttons and press groups. If the names collide with today's `Input` exports, the new API lives in a temporary `Actions` module that phase 6 folds into `Input`.
- Add a sampler that finds presses as devices report them (`input/Devices.ts`, `testing/TestDevices.ts`), so sub-tick taps survive.
- Add a Schema codec for frames, and `predict`, which repeats held values and clears `pressed`, groups and messages.
- Phase 1 is standalone. It does not rewire the old runtime or bump the multiplayer wire. Lowering `Input.layout` onto actions would only serve code that phase 6 deletes, so sessions adopt the new frame in phase 3 instead, together with wire version 8.
- **Done when** unit tests cover short taps, repeats, groups, prediction and the codec, and the existing input, multiplayer and browser input suites pass unchanged.

### Phase 2: the simulation kernel (L)

This phase is the core. It adds `Scene.simulation` and leaves `Scene.define` on the old runtime.

- **Public types.** Port `api/Scene.ts`, `Message.ts` and `Event.ts` from the design. That covers `Scene.simulation`, `logic({ uses, children, owner, init, update, press, on, step })`, `Scene.child`, `Scene.optional`, `shares`, `captures`, `key`, the `InScope` requirement and the `$` context. Move the design's negative cases into `test/scene-api.contract.ts`.
- **A new kernel** in `internal/kernel/`, ported from `model/kernel.ts` with Schema codecs:
  - one flat node list in tree order, with path, mount serial, model, timers and random state per node;
  - round 0 (timers, player messages, presses, `step`), then rounds with inboxes sorted by sender position and call order, failing with `TickFailed` after 64 rounds;
  - round-start reads, the scope lookup, and `emit`/`send` delivery;
  - routing with captures, the amended captor rule, ownership, press groups and blocked actions;
  - the commit, which evaluates `children` with the new roster and reconciles nodes by contract, key and logic;
  - timers by key text, rechecked when they fire, and a random stream per node from seed, path and mount serial;
  - the development check for discarded transitions, built on the existing `Plan` in `internal/update.ts:8-52`.
- **Checkpoint format 5.** A flat node list in tree order with blocked actions per player. Restore re-derives the tree from `children` and rejects a mismatch with `InvalidCheckpoint`.
- **Headless only.** `Story.scene(logic, { stubs })` and a `Story.simulate(logic, frames)` helper run the kernel without a host.
- **Done when** the conformance suite passes against a second driver on the production kernel. Its sabotage list must also fail against that kernel, which takes a sabotage hook or a small mutation test per rule. Harbor Rush's simulation scenes (`Race`, `Boat`, `Course`, `Scoreboard`, `Countdown`, `Inventory`) must also run headless in `examples/harbor`.

### Phase 3: sessions, multiplayer and replay on the kernel (L)

- `Session.local(logic, { seats, seed, frozen })` and `Session.online(logic, { room, seats })` become values a local scene selects as children. The roster becomes per-tick input with fixed slots.
- Rewrite `multiplayer/timeline.ts` on the kernel's `tick`. The confirm path (`multiplayer/commit.ts`) runs policies on confirmed events and submits their results as D2 messages. Delete `Capture` and `layoutOf`.
- Rewrite `replay/playback.ts` as a loop over the kernel's `tick`, and drop its copy of `match.step`. Recordings move to replay format 9 with seed, root props, roster changes and post-routing frames. `replay/evidence.ts` reads format 5 checkpoints.
- Move the multiplayer wire to version 8, which carries the frame from phase 1. Bring `server`, `replication` and `worker` onto the new session.
- **Done when** the rollback checks at 1, 4 and 9 ticks of delay pass against the production kernel through the real timeline, and so do the join and leave checks. `examples/harbor` must also replay from a recording and from a checkpoint. The multiplayer, replay, server and rooms suites must pass for scenes written on the new API. Old scenes stay on the old path until phase 5.

### Phase 4: the local tier and hosts (L)

- `Scene.local` on the same kernel, with the local pass of routing before the frame and confirmed events delivered once in tick order (DESIGN.md section 8).
- `Input.Bindings` as a built-in local scene, with `Input.Listen` and `Input.layerBindings` over `KeyValueStore`.
- `Browser.scene(logic).make({ view })` with `h.children`, `h.place`, `h.get`, `h.all` and `h.seats`. A view's placed children are evaluated in the commit. `captures: "all"` makes views outside the captor inert.
- Rewrite `browser/drivers.ts` and `viewport.ts` around the sampler and the local pass. Delete focus by last active child, bubbling by tag and `instanceInputs`.
- Rewrite `ui/Presentation.ts` and `ui/Ui.ts` over the new tree. Snapshots carry paths and mount serials instead of `parentId`, `status` and `pending`. The inspector moves from `{ instance: n }` to paths.
- `Story.run(view)` evaluates views and places children without painting. `story.tap(seat, source)` drives physical buttons.
- **Done when** Harbor Rush runs in the browser with pause, settings and per-seat rebinding. Its `game/story.ts` must pass as a unit test, and a new `harbor.e2e.mjs` must drive it in Chromium. The existing browser, presentation and UI suites must still pass for old scenes.

### Phase 5: move every caller (L, can be split)

Migrate in this order. Each step is a PR that leaves CI green.

1. **Package modules:** `ecs/System.ts` (`inputOf` becomes per-player input on the node), `audio/Audio.ts`, `commands` (commands leave simulation logic; `$.run` exists only in local scenes), `client/ClientHost`, `inspector`.
2. **Small examples first:** `rink`, `landing`, the audio HUD and canvas, `quality`, `lighting`, `commands`, `plugins`, `timers`, `couriers`. Update the tests that import each one in the same PR.
3. **Large examples last:** `relay` (status, `onEmit`, relay messages), `rally` (`join`/`cancelJoin`), `input-canvas` (profiles, `h.local`), `players` (`RosterChanged`, `inputOf`), `rooms`, `multiplayer`, and the examples with subscriptions (`social`, `commands`, `abilities-canvas`, `profiling-view`).
4. **Tests that are about the old mechanics** (`tree.test.ts`, `composition.*`, `transitions.test.ts`, `bound.test.ts`, `input-profiles.test.ts`). Rewrite each as a test of the rule that replaces it, or delete it when a conformance check already covers that rule. Never skip a test to make CI pass.
5. **Docs and skill:** the guides, `packages/arcadekit/README.md` and `packages/arcadekit/skills/arcadekit/references`. Extend "Migrate the alpha API" in `guides/game.md` with a table from old to new, based on DESIGN.md section 10.

- **Done when** no file outside `packages/arcadekit/src` uses an API from DESIGN.md section 10, and `docs:build` builds every published example.

### Phase 6: delete the old runtime (M)

- Delete `Scene.define`, `Scene.Status`, `onEmit`, `Composition`, `Match`, `Ui.mount`, `Ui.overlay`, `Ui.custom`, `h.local`, the `extension` option, `Input.layout`, `profile`, `pair`, `profiles`, `triggers`, `onPress`, `Input.rebind`, `inputOf`, `RosterChanged`, simulation commands and subscriptions, `Session.start`, `join`, `cancelJoin`, `leave` and `Hosted`.
- Delete `internal/match.ts`, `tree.ts`, `nodes.ts`, `keyed.ts`, `inputs.ts`, `children.ts`, the old parts of `simulation.ts`, and the old checkpoint format.
- Keep `runtime.ts`, `observations.ts`, `confirmation.ts`, `drive.ts`, `protocol.ts`, `data.ts`, `errors.ts`, `world.ts`, `settings.ts`, `Tick.ts`, `Policy.ts`, the `Roster` schema and the player-versus-system check in `dispatch.ts`.
- Add one breaking changeset that lists the new formats (checkpoint 5, replay 9, wire 8) and points to the migration guide.
- **Done when** `pnpm test`, `test:browser`, `test:rooms`, `test:worker`, `test:profiling`, the validation suites and `docs:build` all pass. The bench suite shows no slowdown for a tick in which nothing is sent.

What came out differently:

- `runtime.ts` kept one function, and `observations.ts`, `confirmation.ts`, `settings.ts`, `dispatch.ts` and the `Roster` module went too. The kernel left them nothing to do.
- `Actions` was folded into `Input`, `Screen` became `Browser`, `Inspect` became `Inspector`, `Profile` became `Profiler` and `Colliders` became `Collisions`.
- [COVERAGE.md](COVERAGE.md) lists what every deleted test protected, where that rule is checked now and the rules the new runtime gives up.

## Order and parallel work

```text
0 ──> 1 ──> 2 ──> 3 ──> 4 ──> 5 ──> 6
            │                  ▲
            └── 5.1 (ecs, audio) can start after 2
```

Phase 1 can start while phase 0's decisions are reviewed. Phases 3 and 4 touch different modules and could run in parallel after phase 2, but phase 4's local pass needs phase 3's session values. Running them in order is simpler. Phase 5 splits well across people, one example family per PR.

## Risks

| Risk | Mitigation |
| --- | --- |
| The production kernel drifts from the model. | The same conformance suite runs on both drivers, and the sabotage list runs against the production kernel. |
| Inference breaks at real scale. The prototype typechecks Harbor Rush only. | Port the 41 negative cases in phase 2. Add a type-performance check (`tsc --extendedDiagnostics`) on `examples/harbor` with a budget. |
| Rounds cost too much per tick. | Add a `bench/` case with 64 boats and a scoreboard. A tick in which nothing is sent should cost what today's tick costs. |
| Two runtimes confuse users during phases 2 to 5. | Docs teach only the new API once phase 4 lands. The old API is marked `@deprecated` in phase 2. |
| Old saves and recordings stop loading. | That has been the convention for format bumps so far. The changeset says so. |

## Not in this plan

- C's `Logic.of` and `Contract.at` spelling, implicit own children in `uses`, and serializable-only `shares` (DESIGN.md section 15). Each can be decided after phase 2 without changing the runtime.
- The lint rule for discarded transitions. The repository has no linter today. Adding one is a separate decision.
