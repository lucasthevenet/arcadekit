---
title: "Multiplayer prediction and rollback"
topics: [core, server]
---

A multiplayer game is a `Scene.simulation` that several machines run at the same time. One machine is the authority. It decides which input belongs to each tick and confirms the tick. The other machines predict ahead of it, so a player sees their own input at once, and they correct the past when a confirmed tick disagrees. The scenes are the same ones you play on one machine. Only the way you place them changes.

Give each player a car keyed by `Player.Id`. Each car reads only its owner's controls through `$.input`, so nobody can dash for another player.

```ts
import { Effect, Layer, Schema } from "effect"
import { Input, Player, Scene, Session } from "arcadekit"

const Pad = Input.actions("Race", {
  Move: Input.axis([Input.keys("KeyA", "KeyD")]),
  Dash: Input.button([Input.key("Space")])
})
const Car = Scene.simulation({
  name: "Car", key: Player.Id, input: Pad,
  model: Schema.Struct({ x: Schema.Finite })
})
const CarLogic = Car.logic({
  init: () => ({ x: 0 }),
  on: { Dash: $ => $.evolve({ x: x => x + 6 }) },
  step: $ => $.evolve({ x: x => x + $.input.Move })
})
const Track = Scene.simulation({ name: "Track" })
const TrackLogic = Track.logic({
  children: ({ players }) => ({
    cars: players.map(key => Scene.child(CarLogic, { key }))
  })
})
```

Connect two clients to the same host with in-memory links. Press Dash on the first client and read its car from the confirmed state.

```ts
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"

const wire = { match: "practice", signature: "race/1" }
const forward = { actions: { [Pad.Move.id]: 1 }, groups: [], messages: [] }

const run = Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(TrackLogic, { room: wire.match, seats: 2 }), wire)
  const enter = Effect.gen(function*() {
    const seat = yield* host.admit()
    const [mine, theirs] = yield* Transport.pair()
    yield* seat.serve(theirs)
    return yield* SessionHost.join(TrackLogic, mine, { ...wire, player: seat.player })
  })
  const coral = yield* enter
  const mint = yield* enter
  const me = Player.Id.make(coral.player!)
  coral.session.press(me, Pad.Dash)
  yield* coral.advance(forward)
  yield* mint.advance()
  while (host.peers.some(peer => peer.received < 1)) yield* Effect.yieldNow
  yield* host.advance()
  return Session.at(host.session.confirmed).model(Car, me)?.x // 7
}))
```

A page writes none of this. Its tree selects the session and a layer supplies the link.

## Join from a scene tree

`Session.online` places a simulation under a local scene. Menus, settings and the end screen stay in local scenes around it and never reach the network. Selecting the child joins the room, and deselecting it leaves the room. A child that names another `room` leaves the old one and joins the new one. A child with a new `key` joins the same room again.

```ts
const Door = Input.actions("Door", { Enter: Input.button([Input.key("Enter")]) })
const Lobby = Scene.local({
  name: "Lobby", model: Schema.Struct({ playing: Schema.Boolean }), input: Door
})
const LobbyLogic = Lobby.logic({
  init: () => ({ playing: false }),
  on: { Enter: $ => $.evolve({ playing: true }) },
  children: ({ model }) => ({ race: model.playing && Session.online(TrackLogic, { room: "practice", seats: 2 }) })
})

const Room = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: room => Effect.map(Transport.connect("wss://example.com/" + room), connection => ({
    connection, member: "0", signature: "race/1"
  }))
}))
```

The room answers with the connection and the member this machine plays. It decides the member after it has authenticated the caller. A `member` of `null` watches the match.

The room answers between ticks. Until then the simulation is not mounted, `$.get(Track)` is `undefined`, and `h.links.race.status` is `"connecting"` in a view. The status becomes `"live"` when the match runs. It becomes `"lost"` when the link ends and `"desynced"` when this machine disagrees with the authority about a confirmed tick. `reason` says why. Nothing retries by itself. Give the child another `key`, or deselect it and select it again, to join afresh.

## Open a match for its first player

A server can open a match when the first player arrives. It then has to know which match to open. `join` is also told the `scene` the child selects and the `props` it gives that scene. `scene` is a name. `props` is JSON, encoded with the schema of the scene. Send both over the new link, and let the server answer with the member:

```ts
const Course = Schema.Struct({ map: Schema.Literals(["harbor", "reef"]) })
const Rally = Scene.simulation({
  name: "Rally", props: Course, model: Schema.Struct({ map: Schema.String })
})
const RallyLogic = Rally.logic({ init: ({ props }) => ({ map: props.map }) })

const RallyRoom = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: (room, { scene, props }) => Effect.gen(function*() {
    const connection = yield* Transport.connect("wss://example.com/" + room)
    yield* connection.send(JSON.stringify({ scene, props }))
    return { connection, member: yield* connection.receive, signature: "rally/1" }
  })
}))
```

Both come from a client, and a client can send anything. The server must validate them before it uses them. Decode them with a schema that names only the scenes and the props this server allows:

```ts
import { Scope, Semaphore } from "effect"

/** What a page may ask for. Nothing else decodes. */
const Wanted = Schema.fromJsonString(Schema.toCodecJson(
  Schema.Struct({ scene: Schema.Literal("Rally"), props: Course })
))

const rallies = Effect.gen(function*() {
  const server = yield* Effect.scope
  // One page at a time, so two pages that arrive together share a match.
  const turn = yield* Semaphore.make(1)
  const matches = new Map<string, SessionHost.Host>()

  const open = (room: string, props: typeof Course.Type) => Effect.gen(function*() {
    const running = matches.get(room)
    if (running) return running
    const host = yield* SessionHost.host(
      Session.online(RallyLogic, { room, seats: 2, props }), { match: room, signature: "rally/1" }
    )
    matches.set(room, host)
    yield* Effect.forkScoped(SessionHost.pace(host))
    return host
  }).pipe(Scope.provide(server), turn.withPermit)

  /** Run this for each authenticated socket, in a scope that lives as long as the socket. */
  const enter = (room: string, connection: Transport.Connection) => Effect.gen(function*() {
    const wanted = yield* Schema.decodeUnknownEffect(Wanted)(yield* connection.receive)
    const host = yield* open(room, wanted.props)
    const seat = yield* host.admit()
    yield* connection.send(seat.player)
    yield* seat.serve(connection)
  }).pipe(Effect.onError(() => connection.close))

  return { enter }
})
```

- **The host's props win.** Every machine plays a match with the props its host opened it with. A player who asks for `reef` and arrives in a match on `harbor` plays on `harbor`. Show the map from the model of the match, not from what the page asked for.
- **A schema checks the form only.** Check the rest yourself, such as whether this player owns the map.
- **A refused page** sees its link become `lost`.
- **A replica** asks with the name of its view and `{}`, because a view has no props.
- **A match stays open** in this example until the server stops. A real server also closes the ones that everybody has left.

A transport for matches that are already open ignores both fields, as `Room` does above.

## Show what is confirmed or predicted

A page in a match knows two states of it. The **confirmed** state is what every machine agrees on, and nothing takes it back. The **predicted** state is a few ticks ahead and is what the player sees. A correction can change it.

| Who reads | `get` and `all` | The other state |
| --- | --- | --- |
| A local scene and its view, such as the page or a HUD | Confirmed | `$.predicted.get(Flag)`, `h.predicted.get(Flag)` |
| The view of a scene in the match | Predicted, like the `model` it draws | `h.confirmed.get(Flag)`, `h.confirmed.model` |

```ts
import { Browser } from "arcadekit/browser"

const Flag = Scene.simulation({
  name: "Flag",
  input: { Dash: Pad.Dash },
  model: Schema.Struct({ taken: Schema.NullOr(Player.Id) }),
  shares: ({ model }) => ({ taken: model.taken })
})
const FlagLogic = Flag.logic({
  init: () => ({ taken: null }),
  on: {
    Dash: $ => $.model.taken === null ? $.evolve({ taken: $.player }) : $
  }
})

// The flag leaves its pole at once. The winner gets a name when the match
// has agreed on who came first.
const FlagView = Browser.scene(FlagLogic).make({
  view: (h, { taken }) => h.div(
    h.img.attrs({ src: taken ? "/pole.png" : "/flag.png", alt: "" }),
    h.p.attr("role", "status").children(
      h.confirmed.model?.taken ?? "Nobody has it"
    )
  )
})

const Yard = Scene.local({ name: "Yard" })
const YardLogic = Yard.logic({
  uses: [Scene.optional(Flag)],
  children: () => ({
    flag: Session.online(FlagLogic, { room: "practice", seats: 2 })
  })
})
// The hint goes with the flag. The result waits until it cannot change.
const YardView = Browser.scene(YardLogic).make({
  view: h => h.main(
    h.children.flag(FlagView),
    h.predicted.get(Flag)?.taken === null && h.p("Press Space to grab it"),
    h.get(Flag)?.taken && h.p("The round is over")
  )
})
```

- **Confirmed** is for what must not be taken back, such as a score, a winner, a result you save or a menu that opens at the end. It comes one trip to the authority and back after the prediction, plus the ticks the authority waits for late frames.
- **Predicted** is for what has to keep up with the picture, such as a camera that follows a car, a name above it, or a rule of a local scene that decides what a press means.
- What a local scene does with a prediction stays done when the prediction was wrong. Start sounds, saves and scenes from the confirmed state.
- A local scene that a view in the match adds with `h.place` starts and stops with the confirmed state, and its props come from there too. Draw what must react at once in the view itself.
- A scene can be in one state and not yet in the other, so a read of the other state may be `undefined`.

`Session.local` predicts nothing. Both states are the same there, so one set of scenes and views plays offline and online.

## Move smoothly between two ticks

A display often draws more frames than the match runs ticks. In a view that a renderer draws, every read has a `lerp` beside it, which gives one number between the last tick and this one. Name the scene the way `get` does. Without a scene it reads the model of the view's own scene.

| Who draws | What it sees by itself | The other state |
| --- | --- | --- |
| The view of a local scene | `h.lerp(Sprint, s => s.x)` | `h.predicted.lerp(Sprint, s => s.x)` |
| The view of a scene in the match | `h.lerp(m => m.x)`, `h.lerp(Other, o => o.x)` | `h.confirmed.lerp(m => m.x)`, `h.confirmed.lerp(Other, o => o.x)` |

One member of a collection takes its key: `h.lerp(Boat, player, b => b.x)`. The result is `undefined` wherever `get` is.

```ts
import { Canvas } from "arcadekit/browser"

const Sprint = Scene.simulation({
  name: "Sprint",
  input: { Dash: Pad.Dash },
  model: Schema.Struct({ x: Schema.Finite }),
  shares: ({ model }) => ({ x: model.x })
})
const SprintLogic = Sprint.logic({
  init: () => ({ x: 0 }),
  on: { Dash: $ => $.evolve({ x: x => x + 6 }) }
})
const SprintView = Canvas.scene(SprintLogic).make({
  view: h => h.circle("runner", {
    x: h.lerp(m => m.x), y: 90, radius: 8, fill: "#137c72"
  })
})

const Stand = Scene.local({ name: "Stand" })
const StandLogic = Stand.logic({
  uses: [Scene.optional(Sprint)],
  children: () => ({
    sprint: Session.online(SprintLogic, { room: "practice", seats: 2 })
  })
})
// The label belongs to the page and stays above the runner.
const StandView = Canvas.scene(StandLogic).make({
  size: [320, 180],
  view: h => {
    const x = h.predicted.lerp(Sprint, s => s.x)
    return [
      h.children.sprint(SprintView),
      x === undefined ? null : h.text("name", {
        x, y: 70, font: "14px sans-serif", value: "Team A", fill: "#137c72"
      })
    ]
  }
})
```

A blend starts from what the last tick **showed**, not from what a rollback later made of that tick:

- **After a correction** the picture glides once, over one tick, from where the player saw a thing to where it really is. It does not jump back first.
- **When the match skips a tick**, because it waits for the room, is paused or is `frozen`, it shows the same state twice and stands still.
- **A scene that has just appeared** is drawn where it is. That is also true of a new match in the place of an old one.

A teleport is blended like any other movement. Read `get` instead of `lerp` for a tick in which a thing should jump.

### Blend an angle, a rotation or a list

`lerp` blends one number. `between` blends anything else. It reads a scene the way `lerp` does, and takes one more function at the end. That function gets the value the last tick showed, the value now, and how far the display is between the two, from 0 to 1. What it returns is what `between` returns.

```ts
import { Scalar } from "arcadekit/math"

const Crate = Schema.Struct({ id: Schema.Int, x: Schema.Finite })
const Belt = Scene.simulation({
  name: "Belt",
  model: Schema.Struct({ heading: Schema.Finite, crates: Schema.Array(Crate) })
})
const BeltLogic = Belt.logic({ init: () => ({ heading: 0, crates: [] }) })
const BeltView = Canvas.scene(BeltLogic).make({
  size: [320, 180],
  view: h => {
    const heading = h.between(m => m.heading, Scalar.lerpAngle)
    const crates = h.between(m => m.crates, (before, now, alpha) => {
      const last = new Map(before.map(({ id, x }) => [id, x]))
      return now.map(({ id, x }) => ({ id, x: Scalar.lerp(last.get(id) ?? x, x, alpha) }))
    })
    return [
      h.circle("compass", {
        x: 160 + 20 * Math.sin(heading), y: 40 - 20 * Math.cos(heading), radius: 4, fill: "#137c72"
      }),
      ...crates.map(({ id, x }) =>
        h.rect(`crate-${id}`, { x, y: 90, width: 16, height: 16, fill: "#137c72" }))
    ]
  }
})
```

`Scalar.lerpAngle`, `Vec2.lerp`, `Vec3.lerp` and `Quat.slerp` from [`arcadekit/math`](/guides/math/) fit as they are. An angle and a rotation then turn the short way round.

A list has to match its things by their id, because one may come or go between two ticks. Above, a crate that has just come is drawn where it is. The function sees both values, so it can also spot a teleport and return the value now. Read the whole model with `h.between(m => m, …)` to blend many fields in one go, or to compare a tick counter and not blend across a restart.

`h.predicted.between` and `h.confirmed.between` blend the other state. Keep the function pure, because a view can run more than once for a frame.

## Resolve every player in one scene

Some rules need the controls of all players at the same moment. In a fighting game, two punches in one tick must both land. Leave out the key, so that all members share one scene, and read `$.seats` in `step`.

```ts
const Fists = Input.actions("Fists", {
  Punch: Input.button([Input.key("KeyF")]),
  Guard: Input.button([Input.key("KeyG")])
})
const Duel = Scene.simulation({
  name: "Duel", input: Fists,
  model: Schema.Struct({
    fighters: Schema.Array(Schema.Struct({ health: Schema.Int, punching: Schema.Boolean }))
  })
})
const DuelLogic = Duel.logic({
  init: () => ({ fighters: [0, 1].map(() => ({ health: 10, punching: false })) }),
  step: $ => $.evolve({
    fighters: before => before.map(({ health }, slot) => {
      const mine = $.seats[slot]?.input, theirs = $.seats[1 - slot]?.input
      // A held punch lands once, in the tick it starts.
      const hit = theirs?.Punch && !before[1 - slot]?.punching && !mine?.Guard
      return { health: hit ? health - 1 : health, punching: mine?.Punch ?? false }
    })
  })
})
const duel = Session.online(DuelLogic, { room: "practice", seats: 2 })
```

`$.seats` has one entry for each member, in slot order: `{ slot, player, input }`. `input` has the same names as `$.input`, with the values of that member alone. In this scene `$.input` holds the strongest value that any member gave, so it cannot tell who punched.

- **A member who sends nothing** has an entry with neutral values: 0 for an axis and `false` for a button. So does an opening member who dropped out, and a control reads neutral while another scene captures it from that member.
- **A member who left the roster** has no entry, and the members after them move up one slot. In an online match only a member [admitted later](#membership-changes) can leave. When members can leave, keep state by `player` and not by `slot`.
- **A choice** is not in `input`. Handle it in `on`, where `$.player` is the member who made it.

Keep one scene per `Player.Id` when each player has rules and state of their own, such as a car in a race. A scene of its own appears when its player joins and goes when they leave, and it cannot read another player's controls by mistake.

## Define the rules

- `seats` is the number of members the match starts with. `maxPlayers` lets the room admit more. See [membership](#membership-changes).
- Key a scene by `Player.Id` to give each member a scene of their own. `$.input` then holds that member's controls, and `on` gets nobody else's presses and choices.
- Declare what a member can do as [input](/guides/messages/#input-is-what-a-player-does), with an `Input.choice` for what carries data. Messages go from scene to scene, and no client can submit one.
- `signature` names your rules and content. The start packet also carries the scene name, the tick rate and the prediction window. A peer that disagrees on any of them is refused before its first tick.
- Only the authority runs [policies](/guides/server/). Their answers travel in its frames as `Message.authority`, so every machine and every replay sees the same answer.
- Every peer of a rollback session can run the whole simulation, so it holds the whole state. Use [replication](/guides/replication/) when a player must not know something.

## How input travels

Every tick of every member has one frame. A frame holds the buttons that are down, the value of each axis, the buttons pressed since the last tick, and the choices made since then with their data.

A key, a stick or a pointer says where an axis is. A mouse wheel says how far it turned, and that counts once, like a press. So the frame names the axis in `turned` too, with where it stands without the wheel. `Input.sampler` fills this in. Do the same in a frame you build by hand, as in `{ actions: { [Lens.Zoom.id]: 1 }, turned: { [Lens.Zoom.id]: 0 }, groups: [], messages: [] }`.

The host waits for the frames of all members and then confirms the tick. After `confirmationDelay` ticks it stops waiting and confirms with a prediction. The prediction repeats what the member held. It never repeats a press, a choice or a turn of the wheel. The delay is half the prediction window unless you set it. A member with no live link gets a neutral frame at once, so nobody sails on after dropping out.

A frame that arrives before its tick is confirmed corrects the prediction. Every machine rolls back to that tick and runs forward again.

A frame that arrives after its tick was confirmed cannot change the past. The newest late frame still says what the player holds now, so the host uses it from the next open tick on. A stick let go on a slow link comes to rest late instead of never. Its presses and choices happen in the next open tick, one late frame per tick, so a jump that was late is a late jump and not a lost one. Late turns of a wheel add up in that tick. An axis moves one step a tick at most, so the ticks after it take the rest. A repeated packet does nothing twice.

What leaves this machine is the sampled frame, unless the tree changes it first. A game with a turning camera [turns the stick](/guides/input/#turn-a-stick-by-the-camera) that way, so no other machine has to know where the camera points.

There is no receipt for a choice. A scene shows the outcome through its model or a confirmed message. Give a choice data that lets the scene reject it when it no longer applies. A `round` number does that for a card played as a round ends.

## Drive the two clocks

The browser host and [`SessionHost.pace`](/guides/server/) do this for you. Do it by hand for a shared clock or a test.

1. Call `host.advance(frames)` once per tick. `frames` holds the frames of the members this process plays itself, if any. The call runs one tick, confirms what it can and queues each confirmed tick for every peer.
2. Call `client.advance(frame)` once per tick with the frame sampled from the device. It applies what the host confirmed. Then it predicts zero, one or two ticks to hold the measured lead. The frame of a skipped tick is folded into the next one, so no press and no turn of the wheel is lost. A doubled tick repeats what is held and neither of those.
3. Draw `client.session.model(Scene)`. It reads the prediction. `Session.at(client.session.confirmed)` reads the commit every machine agrees on, for the score and the result.

`client.tick(frame)` always runs one tick and leaves the pace to you. `client.settle` only applies what has arrived.

`session.progress()` reports how the prediction is doing:

- `confirmed` and `predicted` are the newest tick of each state.
- `rollbacks` counts the corrections since the session started, and `mispredicted` the confirmed ticks that a correction changed.
- `corrected` is the latest correction. `tick` is the first tick it ran again. `depth` is how many ticks it ran again, up to the newest predicted one. A frame for tick 5 that contradicts the prediction when tick 12 is the newest gives `{ tick: 5, depth: 8 }`. It is `undefined` until the first correction.
- `missing` lists the members whose frame for the newest tick has not arrived.

A player feels a deep correction more than several shallow ones, so show `corrected.depth` in a network display. The totals hide it. It stays until the next correction, so compare `rollbacks` with the last value you read to see whether there was a new one.

## Hold a measured lead

A frame arrives in time only if the client predicts its tick before the host confirms it. The client therefore runs ahead of the confirmed tick by about one round trip, counted in ticks. `client.lead()` returns that distance.

Each confirmed tick reports the newest tick the host has heard from each member. The client remembers what was confirmed when it predicted each tick. The difference between the two is one sample of the round trip.

The lead is `min(maxPrediction, worst + 2)`. `worst` is the longest round trip sampled in the last two seconds of play. The two extra ticks are margin.

- **At the start** there is no sample, so the lead is two. The first frames can be late. Their presses and choices still happen, a few ticks later.
- **During a stall** the client sends nothing and takes no sample, so the lead keeps its last value. An old sample expires only when a newer one arrives.
- **When the link improves**, the long round trips leave the window and the lead falls.
- **In a hidden page** the browser stops the clock. After half a second the client follows the match by itself with nothing held down, so the match is current when the player returns.

## When the connection exceeds the prediction window

The lead never exceeds `maxPrediction`, 12 ticks by default. When a round trip takes longer than that, the player's frames arrive late.

- The host predicts the player from the newest frame it had, late or not, and the client's own movement snaps to that prediction.
- Presses, choices and turns of the wheel still happen, later than the player made them.
- When confirmations stop arriving, the client predicts to the end of its window and waits there.

Raise `maxPrediction` on the host and on every client to give the player more room. A larger window also lets one correction re-run more ticks. In a scene tree the room tells the client, next to the signature:

```ts
/** What both ends must agree on. */
const far = { signature: "race/1", maxPrediction: 24 }

// On the server
const open = (room: string) =>
  SessionHost.host(Session.online(TrackLogic, { room, seats: 2 }), { match: room, ...far })

// In the page
const FarRoom = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: room => Effect.map(Transport.connect("wss://example.com/" + room), connection => ({
    connection, member: "0", ...far
  }))
}))
```

`SessionHost.join` takes the same option. The values must be equal. A client with another one is refused, and its link is `lost` with a reason such as `Expected maxPrediction 12, not 24`: its own value, then the one of the host.

## Pause a match together

`frozen` on `Session.online` asks the room to pause the match for everybody. It is live, like `frozen` on `Session.local`, so one flag in the tree can pause a game offline and online. The host decides, and it allows no pause unless you give it one:

```ts
/** On the server. Each member may use 30 seconds over the whole match. */
const pausable = SessionHost.host(Session.online(TrackLogic, { room: "practice", seats: 2 }), {
  match: "practice", signature: "race/1", pause: { seconds: 30 }
})

// In the page
const Menu = Input.actions("Menu", { Pause: Input.button([Input.key("Escape")]) })
const Table = Scene.local({
  name: "Table", model: Schema.Struct({ open: Schema.Boolean }), input: Menu
})
const TableLogic = Table.logic({
  init: () => ({ open: false }),
  on: { Pause: $ => $.evolve({ open: open => !open }) },
  children: ({ model }) => ({
    race: Session.online(TrackLogic, { room: "practice", seats: 2, frozen: model.open })
  })
})
const TableView = Browser.scene(TableLogic).make({
  view: (h, { open }) => {
    const paused = h.links.race?.paused
    return h.main(
      h.p.attr("role", "status").children(
        paused ? `Player ${paused.by} paused the match` : open ? "The match goes on" : ""
      ),
      paused && h.p(`${paused.left} seconds left`)
    )
  }
})
```

`h.links.race.paused` is set on every machine while the match is paused, and `status` stays `"live"`. `by` is the member the match waits for. `left` is the number of whole seconds until the match goes on without them. A player whose request had no effect sees their own menu and no `paused`, so tell them that the match goes on.

- **Every machine stops at the same tick.** The host names a tick one prediction window ahead, and everybody plays on to it. With the default window at 60 ticks a second, the match stops about 0.2 seconds after the request reaches the host. No rollback is needed to stop or to go on, and every client keeps its lead.
- **The simulation does not notice.** Timers, `$.tick`, systems and physics stand still. A recording holds no trace of the pause.
- **What a player does during the pause is dropped.** It does not happen when the match goes on.
- **The allowance belongs to the member.** It runs from the moment the host announces the pause, so a player who pauses again and again uses it up as well. A new connection does not refill it. When it is used up, the match goes on and further requests have no effect.
- **A player who leaves pauses nothing.** When the link of the player who paused closes, the match goes on.
- **Two players can ask at once.** When the first one lets go, the match stays paused for the other and uses the other's allowance.
- **A lost request is repeated.** A client asks again until the host's answer matches what the player wants. A spectator cannot ask. Nor can a member the server plays itself through `advance(frames)`, because only a link carries a request.

A client you drive by hand calls `client.freeze(true)` and `client.freeze(false)`, and reads `client.paused`. The request leaves with the next `client.advance`. `host.paused` says the same on the server.

Write the pause into the rules instead when the rules decide about it, such as a timeout that a team may call twice. The match then ticks on, so every `step`, timer, cooldown and system has to check for the pause itself.

## Transport and recovery

- Authenticate the caller before you call `host.admit`. The host drops a frame that names another member. It ignores every message in a client's frame, and a choice that no scene of that member lists or whose data does not fit.
- Commits from host to client need an ordered, reliable transport. Frames from client to host may arrive out of order or more than once. A frame that never arrives is gone, with the presses in it. A WebSocket satisfies both directions. So does a [direct link between two browsers](#connect-two-browsers-without-a-server), which has a channel for each.
- A frame can take 65,536 characters. A host gives up a peer that sends too many packets between two ticks or whose link falls too far behind. The [limits](/guides/server/#bound-network-work) are listed with the server.
- The host fingerprints the state every `checkpointInterval` ticks, 60 by default, and the client compares. A difference stops the client, and its link reports `desynced`. Join again to recover. A fingerprint detects drift. It does not authenticate anybody.
- To reconnect, open a new connection and serve it on the same [seat](/guides/server/). The start packet carries the current checkpoint.

Run `pnpm run test:multiplayer` for a Node host and two Chromium clients exchanging delayed, duplicated and reordered frames over HTTP. It also plays a match between two Chromium pages over WebRTC, without a server.

### Share an ordered connection

Use dedicated connections by default. If both protocols use one server, call `Transport.multiplex` on both ends before handing either endpoint to a host.

```ts
const socket = yield* Transport.connect(url)
const { game, social } = yield* Transport.multiplex(socket, ["game", "social"])
```

Pass `game` to `SessionHost` and `social` to the application. The ordered names must match. The version 1 handshake allows 4 KiB and five seconds. A successful send accepts a packet into the local queue. The writer takes one packet per active route in rotation. Each route has a reserved close signal. The physical connection still shares one ordered byte stream.

Each direction allows 1 MiB of UTF-8 per framed packet, 64 pending packets or 2 MiB per route, and 256 packets or 8 MiB total. The underlying connection can impose tighter limits. Route overflow closes that route with `backpressure`. A malformed frame or physical failure ends the split. Closing a route is permanent. Use a fresh connection for a later match. Releasing the parent scope closes every endpoint.

### Keep private notices outside gameplay

For chat, use the `social` route for posts and incoming messages. Derive the author from the authenticated connection and check membership before delivery. Keep the panel in a separate, unrecorded local session. Every rollback peer receives the gameplay state, and recording a local panel can capture its model, commands and messages.

## Connect two browsers without a server

Two players can play over a direct WebRTC link. One of the two pages hosts the match and plays in it. That page opens the link with `Transport.invite`. The other page joins with `Transport.accept`.

### Carry two strings between the pages

Two pages cannot find each other by themselves. The hosting page makes an invite, and the joining page answers with a reply. Each is one line of text. Your game carries both, through its own server, in a chat message, or by copy and paste. Arcadekit contacts no service for this.

In this example, `post` is the part your game supplies:

```ts
/** Carries text to the other page and back. */
interface Post {
  readonly send: (text: string) => Effect.Effect<void>
  readonly receive: Effect.Effect<string>
}
declare const post: Post

const duel = { signature: "race/1" }
const link = { iceServers: [{ urls: "stun:stun.example.com:3478" }] }

/** For the page that hosts. It plays member "0". */
const HostRoom = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: room => Effect.gen(function*() {
    const host = yield* SessionHost.host(
      Session.online(TrackLogic, { room, seats: 2 }), { match: room, ...duel }
    )
    const [here, there] = yield* Transport.pair()
    yield* host.serve("0", there)
    const guest = yield* Transport.invite(
      invite => Effect.andThen(post.send(invite), post.receive), link
    )
    yield* host.serve("1", guest)
    yield* Effect.forkScoped(SessionHost.pace(host))
    return { connection: here, member: "0", ...duel }
  })
}))

/** For the page that joins. It plays member "1". */
const GuestRoom = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: () => Effect.gen(function*() {
    const invite = yield* post.receive
    const connection = yield* Transport.accept(invite, post.send, link)
    return { connection, member: "1", ...duel }
  })
}))
```

Give each page its layer. Both pages select the same `Session.online` child with the same `room`, so the rest of the game does not know which page hosts.

- **Waiting for the reply** has no time limit. The link of the hosting page stays `connecting` until the reply arrives.
- **After the reply is sent**, the joining page waits `openTimeoutMs`, 10 seconds by default. When a person has to paste the reply, pass a longer time, such as `300_000`.
- **One invite connects one page.** Call `Transport.invite` again for another guest, or for a guest who comes back.
- **Whoever answers the invite joins the match.** Send it only to the player it is for.
- **Each player can learn the other's IP address.** A direct link cannot hide it.

### Give the pages a way through their routers

Without `iceServers`, the pages usually find each other only on the same network. Between two homes, each page needs a STUN server to learn its public address. Arcadekit has no default, so name one you run or may use.

Some networks allow no direct link at all. A TURN server relays the packets there. Arcadekit does not provide one. If you have one, add it to `iceServers` with its `username` and `credential`. If the pages find no way through, the link is `lost`.

### What a hosting player could cheat with

The authority runs in the browser of one of the players, and that player can change the code in it. The guest cannot check what the host does. A hosting player could:

- **Change, delay or drop the guest's input.** The host decides which input belongs to each tick. The guest sees a correction, the same as on a slow link.
- **Wait for the guest's input** for a tick before choosing their own.
- **Choose the start.** The host sends the seed and the first state of the match.
- **Invent the answers of policies.** Every `Message.authority` comes from the host, such as a reward or a card that a service dealt.
- **Report any result** to your server.
- **Pause for as long as they like.** If you allow [pauses](#pause-a-match-together), the host counts the seconds each player has left.
- **End the match** when they are about to lose.

A host also has an advantage without cheating. Their own input takes no trip over the network, so it is confirmed sooner.

The guest's page still applies the rules itself to the input the host confirms. A host whose state no longer follows from that input makes the link `desynced`, unless their changed code hides it.

Every player of a rollback match can read its whole state, whoever hosts. [Replication](/guides/replication/) hides state from the guest, but never from the host.

Use a direct link for matches between friends. Run the host on [your own server](/guides/server/) for rankings, prizes and matches between strangers.

### When a page leaves or is hidden

- **The host leaves.** The match ends, and the guest's link becomes `lost`. If the host leaves the match or closes the page, that happens at once. If their browser crashes or their network fails, it takes longer, about 17 seconds in Chromium.
- **The guest leaves.** The match goes on, and the guest's member plays neutral.
- **The host hides the page.** Browsers slow the timers of a hidden page. In Chromium a match at 60 ticks a second falls to about 5, for both players. Ask the hosting player to keep the page in front.

A packet can take 256 KiB. The first one holds the whole state of the match, so a very large world cannot start over a direct link.

## Membership changes

`host.admit` hands out the members of a match. The members it was opened with stay in the roster whoever holds them. A member admitted beyond them joins the roster at the next tick and leaves it when the seat closes. The `children` function in `TrackLogic` above adds a car when a player joins and removes it when they leave.

State that belongs to a member lives in that scene and goes with it. Keep in the parent whatever must outlive a member. A player who drops and reconnects to the same seat finds their scene as it was. When an admitted member's seat closes and somebody else takes the same ID, the member is out of the roster for one tick, so the newcomer starts with a fresh scene. The opening members never leave, so whoever takes one of those plays on with its scene.

`Player.Id` is a branded string schema. The members a match opens with are the slot numbers as strings. Use `Player.Id.make(value)` for an ID of your own.

For a match with a minimum player count, start a countdown when the roster reaches the threshold and cancel it if the count drops below it. Send a `RoundStarted` message to the current entrants when the countdown ends. Later arrivals will have fresh scenes that never received the message, so they can wait for the next round. A scene sees a roster change on the following commit.
