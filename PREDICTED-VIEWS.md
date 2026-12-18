# Predicted views and per-tick input for hosted children

Design for [#777](https://github.com/lucasthevenet/arcadekit/issues/777), starting from `d370fe9`. A hosted child has one clock, one input owner and two states. The tree keeps reading the confirmed state. A player view draws the latest prediction and supplies the controls that the client asks for.

## Contract

Build a renderer from the scene to present committed state, as today. Build a renderer from the multiplayer definition to present one player of a hosted match. That renderer is a player view. It binds one player's layout, draws that player's prediction and needs no option at the placement.

```ts
// rules: one player's layout on the wire is a world-space vector
export const Online = Multiplayer.define(ArenaLogic, {
  maxPlayers: 4, input: { moveX: Input.axis(), moveZ: Input.axis() },
  controls: ({ seats }) => pack(seats)
})

// view: a screen-space device layout, turned by the camera before submission
const camera = { yaw: 0 }
const Board = Three.scene(Online).make({
  size: [960, 540],
  layout: { right: Input.axis(), forward: Input.axis(), turn: Input.axis() },
  bindings: {
    right: Input.strongest(Input.keys("KeyA", "KeyD"), Input.gamepadAxis("LeftX")),
    forward: Input.strongest(Input.keys("KeyS", "KeyW"), Input.gamepadAxis("LeftY")),
    turn: Input.delta("x")
  },
  onPress: { Space: new Jump() },
  sample(held) {
    camera.yaw -= held.turn * 0.05
    const stick = Vec2.make(held.right, held.forward)
    const move = Vec2.rotate(Vec2.scale(stick, 1 / Math.max(1, Vec2.length(stick))), camera.yaw)
    return { moveX: move.x, moveZ: move.y }
  },
  view: (h, predicted) => [
    h.camera("eye", orbit(camera, h.lerp(m => m.hero.x), h.lerp(m => m.hero.z))),
    hero(predicted.hero), rivals(h.confirmed.model.rivals)
  ]
})

const WebRally = Browser.scene(RallyLogic).make({
  view: h => {
    const { arena } = h.children
    return h.div(arena(arena.hosted ? Board : Practice), arena(Hud))
  }
})
```

- **`view(h, predicted)`.** The model argument, `h.tick` and `h.lerp` describe the latest prediction. `h.confirmed` is the confirmed state. `Hud` is an ordinary `Browser.scene(ArenaLogic)` and stays confirmed, because HTML hosts accept only a scene.
- **`layout` and `sample`.** `layout` names the controls on the device and defaults to the definition's `input`. `sample(held, predicted)` returns one player's controls for the new tick. It is required when the two layouts differ. It is the only impure hook, so it may read a camera that the view owns.
- **`onPress` and `triggers`.** A player view binds player intents only. Each press goes through `player.send` in the same prediction that samples it.
- **Placement.** Choose the player view with `arena.hosted`. A player view on a child that is not hosted fails with a `ViewportError`. `{ input: false }` keeps the prediction and gives up the controls, for a second camera.

The session offers the controls as a port. A lobby can connect before any viewport exists, and a caller without ArcadeKit devices can own the port itself.

```ts
// lobby: connect first and keep the handle
const client = yield* ClientHost.open(Online, player, connection)   // or ClientHost.join for a timer

// rules: Play: $ => $.run(arena.join(Effect.map(Lobby, lobby => lobby.client)))

// page: mount, detach and mount again on the same connection
yield* BrowserHost.attach(WebRally, session, target)                // Board claims the port while mounted

// or own the port without a viewport
yield* client.input.control(Effect.sync(readTouchPad))
```

## Types

```ts
// arcadekit: Input.ts
export interface Port<L extends Layout> {
  readonly layout: L
  /** Own the controls until the scope closes. Sampled once per new tick. Neutral without an owner. */
  readonly control: (sample: Effect.Effect<Partial<State<L>>>) => Effect.Effect<void, never, Scope.Scope>
}

// arcadekit: Scene.ts. `player`, `read`, `events` and `awaitExit` stay as they are.
export interface Hosted<D extends Spec> {
  readonly prediction?: {
    readonly read: <A>(select: (state: { readonly predicted: State<D> }) => A) => Effect.Effect<A, Closed>
  }
  readonly input?: Input.Port<Input.Layout>
}

// arcadekit/client: the existing `prediction` already matches `Hosted`
export interface Handle<D extends Scene.Spec, P extends string, F = never, L extends Input.Layout = Input.Layout> {
  readonly input: Input.Port<L>
}

// arcadekit/browser: every adapter's builder gains one overload
scene<D extends Scene.Spec, L extends Input.Layout>(definition: { readonly scene: Scene.Scene<D>; readonly input: L }): {
  make<const V extends Input.Layout = L>(panel: PlayerPanel<D, L, V, H, N>): Part<D, H, N, never, never>
}
```

`ClientHost.Options.input` stays. It owns the port for the whole session, so a viewport cannot claim that player.

## Runtime guarantees

- **One state for logic.** `match.step` still copies the confirmed state into the slot. Parent handlers, `events`, checkpoints, traces and replays never see a prediction.
- **Paint reads the client.** A player view reads `prediction.read` on every paint. A rollback that arrives between two parent ticks is on screen at the next paint. `h.lerp` eases from the prediction painted last to the latest one.
- **The client keeps its driver.** `advance` still decides on zero, one or two predictions and asks the port once for each. The timer of `ClientHost.join` and the caller of `ClientHost.open` are untouched. A rollback replays the submitted controls and never samples again.
- **One owner.** A second `control` on an owned port is a defect with the existing "Only one viewport can own input" wording. The browser host stops sampling a claimed instance on parent ticks, so each press is consumed once.
- **Neutral when nobody answers.** A detached viewport releases the port, its listeners and its device with its scope. A paused child, a hidden document, a blurred window or an inspector hold answers neutral and clears held edges.
- **No new routing.** The match exposes its hosted handles to presentation through an internal symbol, as `Trace` does. `Snapshot`, `Instance` and the wire format do not change.

## Alternatives

| Shape | Caller writes | Why not |
| --- | --- | --- |
| Player view from the definition | `Three.scene(Online).make({ bindings, sample, view })` | Chosen. One declaration types the bindings, picks the state and finds the owner. |
| Flags on a scene renderer | `make({ predicted: true, player: controls(Online, {...}) })` | Two switches with two half-valid combinations. A helper is still needed to type the bindings. |
| Options at the placement | `arena(Board, { predicted: true, player })` | HTML and graphical placements take different second arguments, so the option lands twice. |
| Sampler at the join | `ClientHost.join(def, a, { input })` and a hand-drawn canvas | Rally Bay does this today. The lobby must know the canvas before the canvas exists, and the view cannot use `h.children`. |

## Evidence

A throwaway spike ran the port through today's `input` option against the real `ClientHost`, `ServerHost` and `TestNetwork`. A separate declaration file compiled the signatures above against the package.

- A manual client made 0, 1 and 2 predictions in 23, 212 and 35 advances. The owner answered 282 times for 282 predictions, at 122 distinct yaws.
- A tap that waited through six advances with no prediction produced one confirmed jump and one receipt on the server.
- With no advance, a confirmation raised the rollback count from 41 to 42 and replaced the predicted state. The owner was not sampled.
- After detach, 20 predictions moved nothing and never called the old sampler. After remount, 30 predictions called the new sampler 30 times.
- With `ClientHost.join`, the timer sampled a late claim 22 times in 22 ticks. A release returned the player to neutral.
- The compiler rejects a binding outside the device layout, a non-player action, a `sample` result outside the wire layout and a differing layout without `sample`.

## Review sequence

1. **Port.** Add `Input.Port`, `Handle.input` and the optional `Hosted` members. Cover zero, one and two predictions per advance, several advances before a paint, a yaw change between samples, one press for one confirmed jump, release and reclaim, on manual and automatic clients.
2. **Player view in HTML.** Add the `scene(definition)` overload, the internal handle lookup and the claim in `viewport.ts`. Reproduce the Chromium case from the issue. Assert a rollback on the next paint, a confirmed HUD, a remount on the same connection and released listeners.
3. **Graphical stages.** Claim the port for the focused child in `drivers.ts` and `layout.ts`.
4. **Examples and guides.** Move Rally Bay to a player view and delete its hand-written controls and paint loop. Update the multiplayer and browser guides, the skill references and the changeset.

## Open decisions

- **Easing.** The plan eases `h.lerp` by the time since the newest prediction was first painted. Painting the latest prediction unblended is simpler. Decide in step 2 with Rally at 30 Hz on a 60 Hz display.
- **Local play with the same view.** A player view could also drive a local child through `definition.controls`. Left out until a game needs one renderer for both.
