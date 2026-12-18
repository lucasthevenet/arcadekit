# ArcadeKit scene plan | Bound children and host views

Implementation plan for [#775](https://github.com/lucasthevenet/arcadekit/issues/775), building on [#792](https://github.com/lucasthevenet/arcadekit/pull/792). Each stage is independently testable. Code below illustrates the target API across separate entry points.

## Contract, logic and presentation

A single abstraction, Scene, covers both the application root and its playable descendants. Contracts describe the simulation. The compiled logic runs on its own. Each host supplies one view that can place the world and ordinary Effect UI components. Use Effect's built-in `effect/ui` and HTML host. This stack ships the browser host and supports headless play. Other platforms are design references only. Keep platform imports outside simulation modules. A root carries its own logic. A host should never require a separate list of views.

```ts
export class Boost extends Action.player("Boost") {}
export const Arena = Scene.define({
  name: "Arena", clock: Tick.fixed(30),
  props: Schema.Struct({ map: Schema.Literals(["training", "circuit"]) }),
  model: Schema.Struct({ distance: Schema.Int, speed: Schema.Int, boosts: Schema.Int }),
  actions: [Boost]
})

export const ArenaLogic = Arena.logic({
  init: () => ({ distance: 0, speed: 0, boosts: 0 }),
  update: {
    Boost: $ => $.evolve({ speed: v => Math.min(v + 2, 8), boosts: n => n + 1 })
  },
  step: $ => $.evolve({ distance: d => d + 1 + $.model.speed })
})

const arena = Scene.child(ArenaLogic, { props: { map: "training" } })
export const Rally = Scene.define({
  name: "Rally", clock: Tick.fixed(30),
  actions: [Play, CancelSearch, Leave],
  children: () => ({ arena })
})

export const RallyLogic = Rally.logic({
  update: {
    Play: ($, { playlist }) => $.run(arena.join(matchmake(playlist))),
    CancelSearch: $ => $.run(arena.cancelJoin()),
    Leave: $ => $.run(arena.leave())
  }
})

const Track = Canvas.scene(ArenaLogic).make({
  size: [800, 360],
  onPress: { Space: new Boost() },
  view: (h, model) => h.paint("track", ctx => draw(ctx, model, h))
})

export const WebArena = Browser.scene(ArenaLogic).make({
  view: (h, model) => h.section(
    h.viewport(Track),
    h.button.on("click", new Boost()).children(`Boost · ${model.boosts}`)
  )
})

export const WebRally = Browser.scene(RallyLogic).make({
  view: h => {
    const { arena } = h.children
    return h.main(
      arena(WebArena),
      arena.pending
        ? h.button.on("click", new CancelSearch()).children("Cancel search")
        : arena.hosted
        ? h.button.on("click", new Leave()).children("Leave match")
        : h.button.on("click", new Play({ playlist: "race" })).children("Find match")
    )
  }
})

// Separate entry points
Session.open(RallyLogic, {})
BrowserHost.run(WebRally, {}, element)
```

For direct placement of a renderer beside a bound child's HUD, see the [viewport composition plan](VIEWPORT-PLAN.md) and [Rally](examples/rally-track.ts).

The child descriptor is immutable. Commands describe work performed in the owning parent's scope. A playlist is input to Play. Avoid a parent model used only to mirror session state, a children table on logic, a user-written recovery callback or redundant action to event mappings. Retain independent service inference. The view gets typed child placements, activity status, pending and hosted flags, scene props, actions and model. Buttons, text and layout are ordinary Effect UI elements. A viewport draws a committed frame. Use `BrowserHost.attach(WebRally, session, element)` in a shorter scope to detach the presentation without stopping the game. The convenience runner owns both lifetimes.

A conditional binding can return false, null or undefined. A stable name and key retain an instance while a new key starts another one. For example a race can live while a model contains its run ID. Only a child whose lifetime matters outside the display needs a scene binding. UI-only panels can be ordinary Effect UI components.

## Stack and verification

| Step | Branch under codex/ | Change | Evidence required |
| --- | --- | --- | --- |
| 1 | bound-01-logic | Replace Scene.define(...).make with .logic, expose the resolved spec and migrate authors | Build, typecheck and unit suite |
| 2 | bound-02-sessions | Bind a persistent child on the definition. Add scoped join, cancelJoin and leave and recover the declared local session | Cancel before and after acquisition, failure, retry, restore during search, hosted handoff, stale input, disconnect, replay |
| 3 | bound-03-children | Reconcile conditional and keyed children. Persist ownership and keys | Sibling isolation, retained progress, removal, restore and replay |
| 4 | bound-04-presentation | Common Effect UI projection and typed placements | Wrong platform, action and child rejected. Snapshots route actions to live instance IDs |
| 5 | bound-05-browser | Browser.scene and scoped browser attach and run, viewport drawing | Chromium, detach and reattach without restarting the simulation |
| 6 | bound-06-examples | Migrate Rally and Pong. Remove inline scene views. Update docs and release notes | Full unit, typecheck, browser and e2e checks |

## Acceptance cases

Practice A remains playable during matchmaking. Cancellation, failure and stale results retain A. A successful first validated snapshot commits B at a tick boundary. Only the hosted driver advances B. A's old inputs cannot reach B. Leaving or disconnecting starts fresh practice C. Closing Rally releases everything. A save during search retains A and abandons the pending request. A hosted save must recover locally. Replay cannot reconnect. Two independent parent instances using the same binding must remain isolated.

## Working examples

- [Rally logic](https://github.com/lucasthevenet/arcadekit/blob/codex/bound-06-examples/examples/rally.ts) contains the full model, matchmaking services and client join.
- [Rally presentation](https://github.com/lucasthevenet/arcadekit/blob/codex/bound-06-examples/examples/rally-track.ts) places the arena and controls. [The entry point](https://github.com/lucasthevenet/arcadekit/blob/codex/bound-06-examples/examples/rally-view.ts) supplies a local server and service layer.
- Run `pnpm run example:rally` and `pnpm run example:pong` to build the two standalone games.

## References

- [Effect UI bound children](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/ai-docs/src/90_ui/02_composition/50_bound-children.ts)
- [Effect UI commands](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/ui/Command.ts)
