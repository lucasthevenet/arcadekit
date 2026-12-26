---
title: "Multiplayer prediction and rollback"
topics: [core, server]
---

A multiplayer game is an ordinary game that several machines run at the same time. One machine is the authority. It decides which input belongs to each tick and confirms the tick. The other machines predict ahead of it, so a player sees their own input at once, and they correct the past when a confirmed tick disagrees. The nodes are the same ones you play on one machine. Only the way the page opens the match changes.

`Player.each` gives each player a car of their own. `Input` in a car means the controls of its player, so nobody can dash for somebody else.

```ts
import { Effect, Layer, Option, Schema } from "effect"
import { Input, Node, Player, Seat, Session } from "arcadekit"

const Pad = Input.actions("Race", {
  Move: Input.axis([Input.keys("KeyA", "KeyD")]),
  Dash: Input.button([Input.key("Space")])
})

class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0)
    yield* Node.connect(Input.pressed(Pad.Dash), () => x.update(x => x + 6))
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Input.read(Pad)
      yield* x.update(x => x + Move)
    }))
    return { x: x.get }
  })
}) {}

class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    const cars = yield* Player.each("Cars", Car)
    return { car: cars.of }
  })
}) {}
const TrackGame = Node.simulation(Track, { input: [Pad] })
```

Connect two clients to the same host with links in memory. Press Dash on the first client and read its car from the confirmed state.

```ts
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"

const wire = { match: "practice", signature: "race/1" }
const forward = { actions: { [Pad.Move.id]: 1 }, groups: [] }

const run = Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(TrackGame, { room: wire.match, seats: 2 }), wire)
  const enter = Effect.gen(function*() {
    const seat = yield* host.admit()
    const [mine, theirs] = yield* Transport.pair()
    yield* seat.serve(theirs)
    return yield* SessionHost.join(TrackGame, mine, { ...wire, player: seat.player })
  })
  const coral = yield* enter
  const mint = yield* enter
  const me = Player.Id.make(coral.player!)
  coral.session.press(me, Pad.Dash)
  yield* coral.advance(forward)
  yield* mint.advance()
  while (host.peers.some(peer => peer.received < 1)) yield* Effect.yieldNow
  yield* host.advance()
  return host.session.confirmed.game.read(track =>
    Effect.flatMap(track.car(me), Option.match({ onNone: () => Effect.succeed(0), onSome: car => car.x })))
}))
Effect.runPromise(run).then(console.log) // 7
```

A page writes none of this. A node of it opens the match, and a layer supplies the link.

## Join from a page

`at` of `Session.add` says where a match runs. `Session.here()` is this machine, which is also what you get without `at`. `Session.room("practice")` is a room that other machines are in. Menus, settings and the end screen are nodes around the match and never reach the network. Adding the node joins the room, and freeing it leaves.

```ts
const Door = Input.actions("Door", { Enter: Input.button([Input.key("Enter")]) })

class Online extends Node.Service<Online>()("Online", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    return { match: yield* Session.add("Match", TrackGame, { at }) }
  })
}) {}

class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.gen(function*() {
    const matches = yield* Node.group("Matches", Online)
    const join = Effect.andThen(matches.free(), matches.spawn({ at: Session.room("practice") }))
    yield* Node.connect(Seat.anyone.pressed(Door.Enter), () => join)
    return { matches: matches.all }
  })
}) {}

const Room = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: room => Effect.map(Transport.connect("wss://example.com/" + room), connection => ({
    connection, member: "0", signature: "race/1"
  }))
}))
```

A place is plain JSON, so it is a prop like any other. The same `Online` with `at: Session.here({ fill: 2 })` is practice against a bot, and nothing else in it changes.

Provide `Room` around `Browser.run`. The room answers with the connection and the member this machine plays. It decides the member after it has authenticated the caller. A `member` of `null` watches the match. Leave `member` out when [several people play at one machine](#play-with-several-people-at-one-machine).

`Session.room("practice", { pass: { token } })` also takes what tells the server who this is. `join` gets it as `pass`. Send it over the new connection, and let the server check it.

The room answers between ticks. Until then there is no game: `match.read` gives nothing, `h.session` shows nothing, and the `status` of `match.link` is `"connecting"`. It becomes `"live"` when the match runs, `"lost"` when the link ends and `"desynced"` when this machine disagrees with the authority about a confirmed tick. `reason` says why. Nothing retries by itself. Free the node and spawn another to join afresh, as `join` does above.

The status is `"refused"` when the room does not want this machine, or this build cannot play there. Its `reason` is a word that your menu can act on, and `detail` is a sentence for a log:

| `reason` | Why |
| --- | --- |
| `full` | There is no place left |
| `denied` | This person may not come in |
| `closed` | The room takes nobody any more |
| `game`, `version` | The host runs another game, or another version, `signature` or rate of it |
| `checkpoint` | `resume` of `Session.here` does not belong to this game |

The library says the last three. The others are yours. Fail in `join` with `new Session.Refused({ reason: "full" })`, and the page has it on its link.

## Play with several people at one machine

Two people on a couch can join a room together. The page says which of its [seats](/guides/page/#give-each-person-a-part-of-the-page) play, and the host has a player for each of them.

```ts
/** On the server, for each authenticated socket. This machine may have up to two players. */
const couch = (host: SessionHost.Host, connection: Transport.Connection) => host.link(connection, { players: 2 })

// In the page. Nobody is named here, because the host says whom each seat plays.
const CouchRoom = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: room => Effect.map(Transport.connect("wss://example.com/" + room), connection => ({
    connection, signature: "race/1"
  }))
}))

const Chair = Input.actions("Chair", { Swap: Input.button([Input.key("KeyP"), Input.pad("Start")]) })

class Couch extends Node.Service<Couch>()("Couch", {
  make: Effect.gen(function*() {
    const playing = yield* Node.state<readonly Seat.Id[]>([Seat.first])
    yield* Node.connect(Seat.anyone.pressed(Chair.Swap), ({ by }) => playing.update(seats =>
      seats.includes(by) ? seats.filter(seat => seat !== by) : [...seats, by]))
    const match = yield* Session.add("Match", TrackGame, { at: Session.room("practice"), playing: playing.get })
    return { match }
  })
}) {}
```

`playing` is read before every tick, at home and in a room. Every seat of the page plays when you leave it out, and `[]` watches.

- **A seat that is added** gets a player who is new to the match. In a room that takes one trip to the host and back. The match does not wait meanwhile.
- **A seat that is taken out** gives its player back, who leaves the match. Coming back makes somebody new.
- **`match.mine`** lists the seats that play and the `id` and `slot` of each one's player. `Seat.each` with `in: match` keeps a branch for each of them.
- **A full match** gives the seat nobody. It gets a player when somebody leaves, and `match.mine` lacks it until then.
- **`players` of `host.link`** is the most that one machine can have, whatever it asks for. All of them leave when the link closes.

## Open a match for its first player

A server can open a match when the first player arrives. It then has to know which match to open. `join` is also told the name of the `game` and the `props` the page gives it, as JSON that is encoded with the schema of the props. Send both over the new link, and let the server answer with the member:

```ts
const Course = Schema.Struct({ map: Schema.Literals(["harbor", "reef"]) })
class Rally extends Node.Service<Rally>()("Rally", {
  props: Course,
  make: ({ map }: typeof Course.Type) => Effect.succeed({ map })
}) {}
const RallyGame = Node.simulation(Rally)

const RallyRoom = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: (room, { game, props }) => Effect.gen(function*() {
    const connection = yield* Transport.connect("wss://example.com/" + room)
    yield* connection.send(JSON.stringify({ game, props }))
    return { connection, member: yield* connection.receive, signature: "rally/1" }
  })
}))
```

Both come from a client, and a client can send anything. The server must validate them before it uses them. Decode them with a schema that names only the games and the props this server allows:

```ts
import { Scope, Semaphore } from "effect"

/** What a page may ask for. Nothing else decodes. */
const Wanted = Schema.fromJsonString(Schema.toCodecJson(
  Schema.Struct({ game: Schema.Literal("Rally"), props: Course })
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
      Session.online(RallyGame, { room, seats: 2, props }), { match: room, signature: "rally/1" }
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

- **The host's props win.** Every machine plays a match with the props its host opened it with. A player who asks for `reef` and arrives in a match on `harbor` plays on `harbor`. Show the map that `match.read(rally => rally.map)` gives, not the one the page asked for.
- **A schema checks the form only.** Check the rest yourself, such as whether this player owns the map.
- **A refused page** sees its link become `lost`. Let the server answer with the reason, and fail in `join` with `Session.Refused`, to tell the player more.
- **A replica** asks with the name of its view and `{}`, because a view has no props.
- **A match stays open** in this example until the server stops. A real server also closes the ones that everybody has left.

A transport for matches that are already open ignores both fields, as `Room` does above.

## Show what is confirmed or predicted

A page in a match knows two states of it. The **confirmed** state is what every machine agrees on, and nothing takes it back. The **predicted** state is a few ticks ahead and is what the player sees. A correction can change it.

| Who reads | Confirmed | Predicted |
| --- | --- | --- |
| A node of the page, such as a HUD | `match.read(flag => …)`, `match.model`, `match.heard(Message)` | `match.predicted(flag => …)` |
| A node that [follows](/api/core/node/#follow) one in the match | `Node.confirmed(flag.owner)` | `flag.owner` |
| The HTML view of a node in the match | `h.confirmed(flag => …)` | The node it is given |

```ts
import { Browser } from "arcadekit/browser"

class Flag extends Node.Service<Flag>()("Flag", {
  make: Effect.gen(function*() {
    const owner = yield* Node.state<Player.Id | null>(null)
    yield* Node.connect(Player.anyone.pressed(Pad.Dash), ({ by }) => owner.update(owner => owner ?? by))
    return { owner: owner.get }
  })
}) {}
const FlagGame = Node.simulation(Flag, { input: [Pad] })

// The flag leaves its pole at once. The winner gets a name when the match has agreed on who came first.
const FlagView = Browser.node(Flag, Effect.fn(function*(h, flag) {
  const taken = (yield* flag.owner) !== null
  return h.div(
    h.img.attrs({ src: taken ? "/pole.png" : "/flag.png", alt: "" }),
    h.p.attr("role", "status").children(h.confirmed(flag => flag.owner) ?? "Nobody has it")
  )
}))

class Yard extends Node.Service<Yard>()("Yard", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", FlagGame, { at: Session.room("practice") })
    const free = match.predicted(flag => Effect.map(flag.owner, owner => owner === null))
    const winner = Effect.map(match.read(flag => flag.owner), Option.getOrNull)
    return { match, winner, free: Effect.map(free, Option.getOrElse(() => false)) }
  })
}) {}

// The hint goes with the flag. The result waits until it cannot change.
export const YardView = Browser.node(Yard, Effect.fn(function*(h, yard) {
  return h.main(
    h.session(yard.match, FlagView),
    (yield* yard.free) && h.p("Press Space to grab it"),
    (yield* yard.winner) !== null && h.p("The round is over")
  )
}))
```

- **Confirmed** is for what must not be taken back, such as a score, a winner, a result you save or a menu that opens at the end. It comes one trip to the authority and back after the prediction, plus the ticks the authority waits for late frames.
- **Predicted** is for what has to keep up with the picture, such as a camera that follows a car or a name above it.
- What a node of the page does with a prediction stays done when the prediction was wrong. Start sounds, saves and screens from the confirmed state.
- A node can be in one state and not yet in the other. `Node.confirmed` and `h.confirmed` then give `undefined`.

A match on this machine predicts nothing. Both states are the same there, so one set of nodes and views plays offline and online.

## Move smoothly between two ticks

A display often draws more frames than the match runs ticks. `Node.between` gives a number between the last tick and this one. It blends what is predicted, which is what the player sees.

| Who draws | What it writes |
| --- | --- |
| A node that [follows](/api/core/node/#follow) one in the match | `Node.between(sprint.x)` |
| A node of the page | `Node.between(Effect.map(match.predicted(sprint => sprint.x), Option.getOrElse(() => 0)))` |

The second also says what to draw while there is no match. It asks `match.predicted`, because `match.read` and `match.model` can move by several ticks at once.

A node with a [place](/guides/nodes/#draw-it) needs neither. What follows it is drawn between the two ticks by itself, and `Node2D.pose` and `Node2D.poseOf(ref)` give the same place.

```ts
import { Canvas, Draw2D } from "arcadekit/browser"

class Sprint extends Node.Service<Sprint>()("Sprint", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0)
    yield* Node.connect(Player.anyone.pressed(Pad.Dash), () => x.update(x => x + 6))
    return { x: x.get }
  })
}) {}
const SprintGame = Node.simulation(Sprint, { input: [Pad] })

class SprintView extends Node.Service<SprintView>()("SprintView", {
  make: ({ x }: Node.Observed<typeof Sprint>) =>
    Draw2D.Circle.add("Runner", { x: Node.between(x), y: 90, radius: 8, fill: "#137c72" })
}) {}

class Stand extends Node.Service<Stand>()("Stand", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", SprintGame, { at: Session.room("practice") })
    yield* Node.follow(Sprint, SprintView, { in: match })
    // The label belongs to the page and stays above the runner.
    const x = match.predicted(sprint => sprint.x)
    yield* Draw2D.Text.add("Name", {
      x: Node.between(Effect.map(x, Option.getOrElse(() => 0))), visible: Effect.map(x, Option.isSome),
      y: 70, value: "Team A", font: "14px sans-serif", fill: "#137c72"
    })
  })
}) {}
export const StandView = Browser.surface(Stand, { size: [320, 180] })
```

A blend starts from what the last tick **showed**, not from what a rollback later made of that tick:

- **After a correction** the picture glides once, over one tick, from where the player saw a thing to where it really is. It does not jump back first.
- **When the match skips a tick**, because it waits for the room, is paused or is `frozen`, it shows the same state twice and stands still.
- **A node that has just appeared** is drawn where it is. That is also true of a new match in the place of an old one.

A teleport is blended like any other movement. Read the value without `Node.between` for a tick in which a thing should jump.

### Blend an angle, a rotation or a list

Give `Node.between` a function to blend anything but a number. It gets the value the last tick showed, the value now, and how far the display is between the two, from 0 to 1.

```ts
import { Scalar } from "arcadekit/math"

interface Crate {
  readonly id: number
  readonly x: number
}
class Belt extends Node.Service<Belt>()("Belt", {
  make: Effect.gen(function*() {
    const heading = yield* Node.state(0), crates = yield* Node.state<readonly Crate[]>([])
    return { heading: heading.get, crates: crates.get }
  })
}) {}

export class BeltView extends Node.Service<BeltView>()("BeltView", {
  make: (belt: Node.Observed<typeof Belt>) => Canvas.paint(Effect.fn(function*(h) {
    const heading = yield* Node.between(belt.heading, Scalar.lerpAngle)
    const crates = yield* Node.between(belt.crates, (before, now, t) => {
      const last = new Map(before.map(({ id, x }) => [id, x]))
      return now.map(({ id, x }) => ({ id, x: Scalar.lerp(last.get(id) ?? x, x, t) }))
    })
    return [
      h.circle("compass", {
        x: 160 + 20 * Math.sin(heading), y: 40 - 20 * Math.cos(heading), radius: 4, fill: "#137c72"
      }),
      ...crates.map(({ id, x }) => h.rect(`crate-${id}`, { x, y: 90, width: 16, height: 16, fill: "#137c72" }))
    ]
  }))
}) {}
```

`Scalar.lerpAngle`, `Vec2.lerp`, `Vec3.lerp` and `Quat.slerp` from [`arcadekit/math`](/guides/math/) fit as they are. An angle and a rotation then turn the short way round.

A list has to match its things by their id, because one may come or go between two ticks. Above, a crate that has just come is drawn where it is. A crate that is a node of its own needs none of this. The function sees both values, so it can also spot a teleport and return the value now. Keep it pure, because it can run more than once for a frame.

## Resolve every player in one node

Some rules need all players at the same moment. In a fighting game, two punches in one tick must both land, and a guard only counts if it is up in that tick. Write such a rule in one node that all players share.

```ts
const Fists = Input.actions("Fists", {
  Punch: Input.button([Input.key("KeyF")]),
  Guard: Input.button([Input.key("KeyG")])
})

class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.gen(function*() {
    const health = yield* Node.state<Readonly<Record<string, number>>>({}), over = yield* Node.state(false)
    yield* Node.connect(Player.joined, ({ id }) => health.update(all => ({ ...all, [id]: 10 })))

    yield* Node.connect(Player.anyone.pressed(Fists.Punch), Effect.fn(function*({ by }) {
      for (const { id } of yield* Player.all) {
        if (id === by || (yield* Player.of(id).read(Fists)).Guard) continue
        yield* health.update(all => ({ ...all, [id]: (all[id] ?? 0) - 1 }))
      }
    }))
    // Every punch of this tick has landed by the time this runs, so nobody wins by being asked first.
    yield* Node.process(Effect.gen(function*() {
      if (Object.values(yield* health.get).some(left => left <= 0)) yield* over.set(true)
    }))
    return { health: health.get, over: over.get }
  })
}) {}
const DuelGame = Node.simulation(Duel, { input: [Fists] })
```

- **`Player.all`** lists the players of the match in slot order.
- **`Player.of(id).read(Fists)`** gives what one player holds in this tick. It is 0 for an axis and `false` for a button when that player sends nothing, has dropped out, or has the control [captured](/guides/input/#decide-who-receives-input) by another node.
- **`Player.anyone.pressed(Fists.Punch)`** runs for the press of each player, and says who it was in `by`. It runs for a choice in the same way, with its data in `data`.
- **Presses run one player after the other.** So let a press change something, and decide who has won in `Node.process`, which runs after all of them.

Keep [a branch for each player](/guides/nodes/#give-each-player-a-branch) when each has rules and state of their own, such as a car in a race. It comes and goes with its player, and it cannot read the controls of another player by mistake.

## Know who is in the match

`Player.all` lists everybody in the match. A node in the branch of a player finds the `id` and `slot` of that player in `Player.Me`, and asks `Player.here` whether they are there.

```ts
import { Player } from "arcadekit"

const lanes = ["coral", "mint"] as const
const lane = Effect.map(Player.Me, ({ slot }) => lanes[slot])
const waiting = Effect.map(Player.all, all => all.filter(({ here }) => !here).length)
```

- **`id`** is who somebody is in this match. A room never gives the id of a player who left to somebody else.
- **`slot`** is the lowest place that was free when they joined, from 0. Use it for a lane, a side or a colour. It stays when somebody else leaves, and the next player to join takes the free one. The place in the list does change, so do not count with it.
- **`here`** is `false` while nobody is at the controls of a player: their link is down, or nobody has come yet. Use it to wait for them, to let [a bot](#play-for-whoever-is-missing) steer, or to show it. It changes in a tick, so every machine and every replay sees it at the same moment. In a session on this machine alone it is `false` only for the players that [`fill`](/guides/input/#let-a-bot-play) adds.

## Play for whoever is missing

A host opened with `seats: 4` has four players from its first tick. Put [a bot](/guides/input/#let-a-bot-play) in the branch of each, and it plays until somebody takes the place and again when their link is down.

```ts
class Autopilot extends Node.Service<Autopilot>()("Autopilot", {
  make: Input.drive(Pad, Effect.gen(function*() {
    if (yield* Player.here) return undefined
    return { Move: 1, Dash: (yield* Node.tick) % 90 === 0 }
  }))
}) {}
```

Add it to the car with `yield* Autopilot.add("Autopilot")`. The bot is part of the game, so every machine runs it and predicts it. It needs no link, no seat and no process of its own on the server.

A bot decides from what the game holds, and every machine holds all of it. So it can see what a person could not, such as an opponent behind a wall. Leave out in the bot what it should not know.

## Define the rules

- `players`, `rate` and `version` of `Node.simulation` say how many can play, how many ticks a second has and which rules these are. Every session of the game keeps to them. A peer with another `rate` or `version` is `refused`, and `detail` of its link says which.

- `seats` is the number of players the match starts with. `maxPlayers` lets the room admit more. See [membership](#membership-changes).
- Declare what a player can do as [input](/guides/input/), with an `Input.choice` for what carries data. That is all a client can send. It cannot call a method, emit a signal or send a message.
- `signature` names a build, for what the `version` of the game does not tell apart. Both ends name the same one or none. The start packet also carries the name of the game, the tick rate and the prediction window. A peer that disagrees on any of them is refused before its first tick.
- Only the authority runs [policies](/guides/messages/#ask-a-service). Their answers are a `Message.authority` in the next tick and belong to no player, so every machine and every replay sees the same answer.
- Every peer of a rollback match can run the whole game, so it holds the whole state. Use [replication](/guides/replication/) when a player must not know something.

## How input travels

Every tick of every member has one frame. A frame holds the buttons that are down, the value of each axis, the buttons pressed since the last tick, and the choices made since then with their data.

A key, a stick or a pointer says where an axis is. A mouse wheel says how far it turned, and that counts once, like a press. So the frame names the axis in `turned` too, with where it stands without the wheel. `Input.sampler` fills this in. Do the same in a frame you build by hand, as in `{ actions: { [Lens.Zoom.id]: 1 }, turned: { [Lens.Zoom.id]: 0 }, groups: [] }`.

The host waits for the frames of all members and then confirms the tick. After `confirmationDelay` ticks it stops waiting and confirms with a prediction. The prediction repeats what the member held. It never repeats a press, a choice or a turn of the wheel. The delay is half the prediction window unless you set it. A member with no live link gets a neutral frame at once, so nobody sails on after dropping out.

A frame that arrives before its tick is confirmed corrects the prediction. Every machine rolls back to that tick and runs forward again.

A frame that arrives after its tick was confirmed cannot change the past. The newest late frame still says what the player holds now, so the host uses it from the next open tick on. A stick let go on a slow link comes to rest late instead of never. Its presses and choices happen in the next open tick, one late frame per tick, so a jump that was late is a late jump and not a lost one. Late turns of a wheel add up in that tick. An axis moves one step a tick at most, so the ticks after it take the rest. A repeated packet does nothing twice.

What leaves this machine is the sampled frame, unless the page changes it first. A game with a turning camera [turns the stick](/guides/input/#turn-a-stick-by-the-camera) that way, so no other machine has to know where the camera points.

There is no receipt for a choice. The game shows the outcome in its state, or announces it. Give a choice data that lets the rules reject it when it no longer applies. A `round` number does that for a card played as a round ends.

## Drive the two clocks

The browser host and [`SessionHost.pace`](/guides/server/) do this for you. Do it by hand for a shared clock or a test.

1. Call `host.advance(frames)` once per tick. `frames` holds the frames of the members this process plays itself, if any. The call runs one tick, confirms what it can and queues each confirmed tick for every peer.
2. Call `client.advance(frame)` once per tick with the frame sampled from the device. It applies what the host confirmed. Then it predicts zero, one or two ticks to hold the measured lead. The frame of a skipped tick is folded into the next one, so no press and no turn of the wheel is lost. A doubled tick repeats what is held and neither of those.
3. Draw what `client.session.read(track => …)` gives. It reads the prediction. `client.session.confirmed.game.read(track => …)` reads the tick every machine agrees on, for the score and the result.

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

Raise `maxPrediction` on the host and on every client to give the player more room. A larger window also lets one correction re-run more ticks. The room tells the page, next to the signature:

```ts
/** What both ends must agree on. */
const far = { signature: "race/1", maxPrediction: 24 }

// On the server
const open = (room: string) =>
  SessionHost.host(Session.online(TrackGame, { room, seats: 2 }), { match: room, ...far })

// In the page
const FarRoom = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: room => Effect.map(Transport.connect("wss://example.com/" + room), connection => ({
    connection, member: "0", ...far
  }))
}))
```

`SessionHost.join` takes the same option. The values must be equal. A client with another one is `refused`, with the reason `version` and a detail such as `Expected maxPrediction 12, not 24`: its own value, then the one of the host.

## Pause a match together

`frozen` asks the room of an online match to pause it for everybody. It is read before every tick, as for a local match, so one menu can pause a game offline and online. The host decides, and it allows no pause unless you give it one:

```ts
/** On the server. Each player may use 30 seconds over the whole match. */
const pausable = SessionHost.host(Session.online(TrackGame, { room: "practice", seats: 2 }), {
  match: "practice", signature: "race/1", pause: { seconds: 30 }
})

// In the page
const Menu = Input.actions("Menu", { Pause: Input.button([Input.key("Escape")]) })

class Table extends Node.Service<Table>()("Table", {
  make: Effect.gen(function*() {
    const open = yield* Node.state(false)
    yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => open.update(open => !open))
    const match = yield* Session.add("Match", TrackGame, { at: Session.room("practice"), frozen: open.get })
    return { match, open: open.get }
  })
}) {}

export const TableView = Browser.node(Table, Effect.fn(function*(h, table) {
  const { paused } = yield* table.match.link
  return h.main(
    h.p.attr("role", "status").children(
      paused ? `Player ${paused.by} paused the match` : (yield* table.open) ? "The match goes on" : ""
    ),
    paused && h.p(`${paused.left} seconds left`)
  )
}))
```

`paused` of `match.link` is set on every machine while the match is paused, and `status` stays `"live"`. `by` is the player the match waits for. `left` is the number of whole seconds until the match goes on without them. A player whose request had no effect sees their own menu and no `paused`, so tell them that the match goes on.

- **Every machine stops at the same tick.** The host names a tick one prediction window ahead, and everybody plays on to it. With the default window at 60 ticks a second, the match stops about 0.2 seconds after the request reaches the host. No rollback is needed to stop or to go on, and every client keeps its lead.
- **The game does not notice.** Timers, `Node.process`, systems and physics stand still. A recording holds no trace of the pause.
- **What a player does during the pause is dropped.** It does not happen when the match goes on.
- **The allowance belongs to the player.** It runs from the moment the host announces the pause, so a player who pauses again and again uses it up as well. A new connection does not refill it. Several players at one machine use up theirs together. When it is used up, the match goes on and further requests have no effect.
- **A player who leaves pauses nothing.** When the link of the player who paused closes, the match goes on.
- **Two players can ask at once.** When the first one lets go, the match stays paused for the other and uses the other's allowance.
- **A lost request is repeated.** A client asks again until the host says that it has heard it. A spectator cannot ask. Nor can a member the server plays itself through `advance(frames)`, because only a link carries a request.

A client you drive by hand calls `client.freeze(true)` and `client.freeze(false)`, and reads `client.paused`. The request leaves with the next `client.advance`. `host.paused` says the same on the server.

Write the pause into the rules instead when the rules decide about it, such as a timeout that a team may call twice. The match then ticks on, so everything that moves or counts has to check for the pause itself.

## Transport and recovery

- Authenticate the caller before you call `host.admit`. The host drops a frame that names another member. It ignores every message in a client's frame, and a choice that the game does not list or whose data does not fit.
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

For chat, use the `social` route for posts and incoming messages. Derive the author from the authenticated connection and check membership before delivery. Keep the panel in a node of the page. Every peer of a rollback match receives the state of the game, and a recording of the match holds it too.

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
      Session.online(TrackGame, { room, seats: 2 }), { match: room, ...duel }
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

Give each page its layer. Both pages open the same game with the same `Session.room`, so the rest of the game does not know which page hosts.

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

`host.admit` hands out the members of a match. The members it was opened with stay in the match whoever holds them. A member admitted beyond them joins at the next tick and leaves when the seat closes. `Player.each` follows them, so `Track` above has a car for a player who joins and ends it when they leave. A node that has to do more connects to `Player.joined` and `Player.left`. The branches of a player are there when either is told, so a handler of `Player.left` can still read what the player had.

State that belongs to a player lives in that player's branch and goes with it. Keep in the node above whatever must outlive a player. Somebody who drops and comes back to the same seat finds their car as it was. When an admitted member's seat closes and somebody else takes the same ID, that member is out of the match for one tick, so the newcomer starts with a fresh car. The opening members never leave, so whoever takes one of those plays on with its car.

`Player.Id` is a branded string schema. The members a match opens with are the slot numbers as strings. Use `Player.Id.make(value)` for an ID of your own.

For a match with a minimum number of players, start a `Node.timer` when enough have joined and stop it when too many leave. Let the node above remember who was there when the round began. Whoever joins later gets a car that is not in that list, and can wait for the next round.
