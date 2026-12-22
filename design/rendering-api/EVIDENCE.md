# Evidence: where the current API forces workarounds

Collected from examples, tests, guides and the agent skill at commit 0693e9b. Paths are relative to the repository root. Line numbers were spot-checked.

## 1. Scene composition

- The push/pop stack was removed (`test/composition.contract.ts:36-39`, `.changeset/declarative-children.md`). Menu stacks are now hand-written tagged unions in the parent model.
- Overlays are hand-coded in the parent model with flags duplicated across variants. `examples/relay/relay.ts:18-50` has `paused` on every variant, five messages that only drive child selection, and empty `logic({})` scenes (`Lobby`, `Pause`) that exist only as view placement markers. The same shape is copied in `skills/arcadekit/references/runtime.md:75-103` and `guides/composition.md:66-100`.
- Children can only be declared in logic. A view places only what logic selected (`test/composition.contract.ts:132`).
- Variable-count children (`Scene.childMany`) were added, then removed (`test/player-logic.contract.ts:106-107`, commit 0693e9b).
- Restarting a child means changing its key, which needs a counter in the model (`examples/audio/cues.ts:39`).

## 2. Cross-scene dependencies

- Parent logic cannot read child state (`test/player-definition.test.ts:68-69`; `Scene.Read` has no `children`). Child to parent is `onEmit` mapped to a parent message only.
- Children cannot observe the parent or siblings. Props are fixed at creation. Sibling A reaches sibling B by emitting, the parent relaying into its model, B getting new props, and B's key changing so it restarts. Each relayed fact becomes a parent message (`relay.ts:9,27`, `examples/landing/landing-canvas.ts:10,19`).
- `onEmit` returns only ordinary parent messages (`test/composition.contract.ts:93-97`).
- Instances of the same scene are addressed by a runtime numeric id (`match.send(scene, msg, { instance: id })`, `guides/composition.md:148`). The public input map is keyed by scene name (`Composition.ts:45-47`); per-instance routing exists only behind a hidden symbol (`src/internal/inputs.ts:1-3`).

## 3. Controls and bindings

- A placement profile replaces the child's profile entirely, so parents re-declare child bindings (`src/browser/layout.ts:40-41`; `examples/audio/feedback-canvas.ts:10` vs `:23`; `relay-canvas.ts:13` vs `:42`).
- Global shortcuts are attached per child placement, so the root view owns every child's keys (`examples/relay/relay-canvas.ts:41-47`).
- Rebinding is view-local state with manual canvas focus plumbing (`examples/input/input-canvas.ts:78-112`), endorsed by `guides/input.mdx:85`.
- Network clients bypass profiles and read raw DOM events (`examples/rollback/rollback.ts:33-72`, `examples/server/server-view.ts:36-65`).
- Per-player state is reconciled by hand on `RosterChanged` in one scene (`examples/players/arena.ts:20-27`).
- Per-seat profile and shortcut handling churned across commits 30cf765, 926c44d, c4e493b, 3e6d216, e64fd4f.

## 4. Focus and input propagation

- Focus is "last active child at each level" (`src/internal/nodes.ts:209-214`). Declaration order decides which scene is modal. Only the focused scene's layout is sampled; a parent's continuous controls are not sampled while a child has focus (`src/browser/drivers.ts:82-91,115`).
- Unhandled messages bubble by tag name only and throw if nobody declares the tag (`drivers.ts:104-110`).
- Gameplay input is suppressed by hand: parents flip `status: "paused"` (`relay.ts:34`), or swap profiles on `model.paused` (`guides/input.mdx:85`).
- HTML buttons steal keyboard focus, so examples re-focus the canvas in click handlers (`examples/dominoes/dominoes-view.ts:24,38,42`).
- Pause is implemented outside the engine with closure flags (`examples/timers/timers-view.ts:7-40`, `examples/particles/particles-view.ts:20,62`).

## 5. State ownership

- Views keep closure-mutable state written from `onEmit`: `examples/lighting/lighting-view.ts:13-36`, `examples/level/level-canvas.ts:27,34,87`, `examples/quality/quality-view.ts:18-21,99-102`, `examples/abilities/abilities-canvas.ts:146-159` (gameplay-relevant selection), `examples/navigation/navigation-canvas.ts:34-145` (remount by bumping a `revision` key).
- Screen-local `update` cannot emit or send game messages (`src/ui/Presentation.ts:51`, `test/presentation.contract.ts:40`).
- HUDs are a separate DOM mount bound to a scene type. `Ui.mount` picks the first active instance (`src/ui/Ui.ts:98`); pausing the scene unmounts the HUD (`guides/ui.md:24`). `examples/audio/feedback-canvas.ts:33-34` races two `awaitExit`s.
- Lobby and matchmaking status live in services that push to a side panel (`examples/rally/rally-view.ts:101-125`).

## 6. Scalability

- Descendant policies and resources must be installed at the root (`examples/audio/cues.ts:41-45`; `test/composition.contract.ts:105-108,170-173`).
- A root module imports every screen, owns the union of all modes, relays every child fact, and its view places every child with all shortcuts (`runtime.md:60-65`, `relay-canvas.ts:89-101`).
- Async loading is driven from outside the scene: `host.changes` → load → `host.send(new Ready(...))` (`examples/level/level-canvas.ts:97-105`).

## History

The child-to-parent channel changed three times (d98c9d4 `logic.onChild`, dca567b `onEmit`, 1ade3ed), then 0693e9b removed child groups and per-child input routing. 35ac1e2 removed manual composition in favour of one model-driven tree. The design has oscillated because each fix addressed one symptom of a shared premise: a scene tree whose only edges are props down and mapped events up.
