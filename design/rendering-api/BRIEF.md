# Brief: scene and rendering API redesign

This brief is the contract every design candidate works from. It states the problem, the constraints, a reference game each candidate must express, and the rubric the designs are judged on.

## Goal

Design an ergonomic, composable public API for ArcadeKit scenes that solves the six problems below while keeping the contract/logic/view split, idiomatic Effect 4 patterns with strong inference, and deterministic ticks, headless execution, replay, rollback and multiplayer. Breaking changes are allowed. Nothing has been decided: no primitive is required or forbidden.

## Problems

1. **Scene composition.** Modular, nested, reusable scenes with independent lifecycles and conditional rendering. Children can be declared in logic and directly in views.
2. **Cross-scene dependencies.** A scene observes another scene's state, consumes its events and submits typed messages to it, including siblings and one of several instances of the same scene.
3. **Controls and bindings.** A first-class abstraction for global controls, device bindings, shortcuts, triggers (press edges), continuous inputs, rebinding and multiplayer seats.
4. **Focus and input propagation.** Input is routed by the active scene hierarchy: overlays, modal dialogs, and unhandled interactions that propagate to an ancestor.
5. **State ownership.** Views stay declarative. State belongs to scenes, including presentation concerns such as HUDs and menus.
6. **Scalability.** Large games with independently developed features and complex logic. No central application orchestration, no excessive dependency wiring.

## Where the current API stands (read before designing)

- `packages/arcadekit/src/Scene.ts`: `Scene.define({ name, clock, props, model, messages, events, input, children })` then `.logic({ init, update, step, subscriptions, invariants })`. Children are declared only on `define` as a function of `{ model, props }` returning named `Scene.child(scene, { key, props, status, onEmit })` bindings. `onEmit` maps child events to parent messages. There is no way for a child to read a sibling, or for a parent to read or message a child except via `onEmit` and props.
- `packages/arcadekit/src/Session.ts`, `Composition.ts`: a scene with children becomes a "Match"; external callers address instances by `(scene, { instance: number })`.
- `packages/arcadekit/src/ui/Presentation.ts`, `src/browser/Browser.ts`: `Browser.scene(logic, extension?).make({ view })` builds an Effect UI component per scene. `h.children.<name>(childScreen)` places a declared child. An optional `extension` gives a screen its own local model and messages (state outside the simulation). `src/ui/Ui.ts` mounts HUD overlays that observe a session.
- `packages/arcadekit/src/input/*`: `Input.layout({ steer: Input.axis(), boost: Input.button() })` per scene; `Input.profile(layout, { name, bindings, triggers, onPress })`, `Input.pair`, `Input.rebind`. Controls are sampled per tick per player slot; `$.input`, `$.inputOf(playerId)`. Message kinds: `Message.make` (system), `Message.player` (player-authorized, carries `$.player`).
- `Scene.Status = "active" | "paused" | "sleeping"` is the only input gating.
- Effect UI (`node_modules/effect/dist/ui/*.d.ts`, Effect 4.2.1) is the stated inspiration. It ships precedents worth reading: `Component.define(...).make(...)`, `Component.sharedKey` (typed cross-component reads and `$.send(Key, msg)`, with the requirement `Shared<Name>` removed from `R` when a provider is an ancestor), `Feature.Service` (a component addressed by service and swapped by `Layer`), `Subscription`, `RouterStack`, `Headless`.
- `EVIDENCE.md` next to this file lists concrete workarounds found in examples, tests and guides.

## Reference game: Harbor Rush

Every candidate writes this game against its proposed API. It is small on purpose but touches every problem.

- **Root `Game`.** Routes between `Title` and `Race`. Title has a menu (New race, Settings, Quit) navigated with `ui.up/down/confirm/back`.
- **`Race`** with 1–4 local players in split screen, or online with rollback. Each player owns one `Boat` instance (same scene, N instances keyed by player). One shared `Course` scene holds buoys and laps.
- **`Boat`** reads continuous `steer` (axis) and `throttle` (axis), and a `boost` trigger (fires once per press). It emits `LapCompleted`. It reads `Course` state (next buoy position) without `Course` being passed as props by hand.
- **`Scoreboard`** (sibling of the boats) consumes `LapCompleted` from every `Boat` instance and shows standings. It also sends `Course` a typed `Finish` message when a boat completes the last lap.
- **`Countdown`** exists only during the start phase (conditional child declared in logic) and blocks boat input until it ends.
- **`Hud`**, one per player, shows that player's boat speed and lap. Its state (e.g. a flashing "lap!" banner timer) lives in a scene, not in the view. The HUD is declared directly in the view of `Race`, not in Race's logic.
- **`Inventory`**, nested inside `Boat`, opens with `inventory` button. While open it captures that player's `ui.*` and `steer`, but not other players' input. `pause` still propagates past it.
- **`Pause`** is a modal overlay opened by the global `pause` control from any player. It blocks gameplay input for everyone locally. Online, it pauses nothing in the shared simulation; it is local presentation only. Inside it, `Settings` is another modal stacked on top with a rebinding screen: pick a control, press a key, persist the new binding for that seat.
- **`screenshot`** is a global shortcut handled at the root no matter which scene has focus.
- A headless `Story`-style test drives a race with two players, opens pause, checks boats stop receiving input, closes it, and checks a replay of the recorded inputs reproduces the same final state.

## What each candidate produces

In its own folder `design/rendering-api/candidates/<letter>/`:

1. `DESIGN.md` (at most ~600 lines): the model in one paragraph, the primitives with signatures, how each of the six problems is solved (point to reference-game code), tick and routing semantics precisely (ordering of cross-scene messages within a tick, when reads observe which state, how input is resolved through focus, what is in the deterministic checkpoint versus local only), how rollback/replay/headless/multiplayer are preserved, what existing API it deletes, alternatives considered and rejected.
2. `api/*.ts`: the public API as TypeScript declarations (`declare function`, interfaces, types). Types only; no runtime needed. Real Effect types from `effect` (Effect 4.2.1, installed at the repo root) are encouraged.
3. `game/*.ts`: Harbor Rush written against `api/`, split into feature modules as a large team would (no file that lists every scene and wires them together, unless the design argues one is necessary).
4. `game/negative.ts`: at least 8 `// @ts-expect-error` cases proving illegal states are rejected (for example: sending a message a scene doesn't accept, reading a scene that is not provided above, placing the wrong child view, binding a button to an axis, a view mutating state, consuming an event a scene never emits).
5. `tsconfig.json` such that `pnpm exec tsc -p design/rendering-api/candidates/<letter>/tsconfig.json` passes with `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`. Run it and paste the result in `DESIGN.md`.
6. Optional but valued: `model/*.ts`, a tiny runnable pure model (run with `node --experimental-strip-types`) of the hardest semantics (input routing through focus, or cross-scene message ordering under rollback) that prints deterministic output.

## Rubric (used by the judge)

1. **Coverage.** All six problems solved in the reference game, each traceable to code, with no hand-rolled workaround.
2. **Determinism.** Tick ordering, focus resolution and cross-scene reads are defined and deterministic; the checkpoint boundary (simulation vs local presentation) is explicit; rollback and replay still work by construction.
3. **Type safety and inference.** Prototype typechecks; negative cases fail for the right reason; little or no explicit type annotation in game code.
4. **Ergonomics and reader load.** Few primitives, few concepts per feature, game code that a newcomer or coding agent reads top to bottom; no central orchestration.
5. **Idiomatic Effect.** Builds on Effect 4 and Effect UI patterns (Schema, Context/Layer, shared keys, features) rather than a bespoke DI or event bus.
6. **Subtraction.** Deletes or unifies existing concepts (`Scene.child`/`onEmit`/Match addressing/screen `extension`/`Ui.overlay`/`Status`) instead of adding beside them.
