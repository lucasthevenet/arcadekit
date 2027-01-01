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
  Move: Input.axis(),
  Dash: Input.button()
})

class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0)
    yield* Node.connect(Input.pressed(Pad.Dash), () => x.update(x => x + 6))
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Input.read(Pad), dt = yield* Node.delta
      yield* x.update(x => x + 60 * Move * dt)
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

The page opens the match in a room, and a layer supplies the link to the server. The server opens the [room](/guides/server/) and runs its clock.

## Join from a page

`at` of `Session.add` says where a match runs. `Session.here()` is this machine, which is also what you get without `at`. `Session.room("practice")` is a room that other machines are in. Menus, settings and the end screen are nodes around the match and never reach the network. Adding the node joins the room, and freeing it leaves.

```ts
import { Transport } from "arcadekit/transport"

const Door = Input.actions("Door", { Enter: Input.button() })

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

/** The way to the server. */
const Wire = Layer.succeed(Session.Transport, {
  connect: room => Transport.connect("wss://example.com/" + room)
})
```

A place is plain JSON, so it is a prop like any other. The same `Online` with `at: Session.here({ fill: 2 })` is practice against a bot, and nothing else in it changes.

Provide `Wire` around `Browser.run`. `connect` gives the link and nothing else. The library greets the [room](/guides/server/) on it, with the game, its props and how many people want to play. The room answers with the match and with whom each of them plays.

`Session.room("practice", { pass: { token } })` also takes what tells the server who this is. The library sends it along, and the server checks it before it lets the page in.

The room answers between ticks. Until then there is no game: `match.read` gives nothing, `h.session` shows nothing, and the `status` of `match.link` is `"connecting"`. It becomes `"live"` when the match runs, `"lost"` when the link ends and `"desynced"` when this machine disagrees with the authority about a confirmed tick. `reason` says why. Nothing retries by itself. Free the node and spawn another to join afresh, as `join` does above.

The status is `"refused"` when the room does not want this machine, or this build cannot play there. Its `reason` is a word that your menu can act on, and `detail` is a sentence for a log:

| `reason` | Why |
| --- | --- |
| `full` | There is no place left |
| `denied` | This person may not come in |
| `closed` | The match is over, this is not the room you asked for, or the same person has joined from somewhere else |
| `game`, `version` | The room runs another game, or another version or rate of it. Reload the page to get the new build. |
| `checkpoint` | `resume` of `Session.here` does not belong to this game |
| `geometry` | This machine did not get all the geometry of the match. `detail` says what is missing, or how much of it arrived before ten seconds passed without anything. |

A [room](/guides/server/#let-a-machine-in) says all but the last two, and your server decides who is `denied`. `connect` can say so too when your server answers before there is a link: fail in it with `new Session.Refused({ reason: "denied" })`.

### Show how much has loaded

A mesh that a handler made is not in the game that a player has, and neither is a crater in a [land](/guides/land/#dig-during-a-match). The room sends both before the match starts there. The link stays `"connecting"` for that long, and `loading` says how many bytes have come:

```ts
const progressOf = (link: Session.Link) =>
  link.status === "connecting" && link.loading
    ? `Loading ${Math.floor(100 * link.loading.got / link.loading.of)}%`
    : link.status
```

The match goes on without this player, who has a place in it from the first moment and joins once everything is there. `of` can grow while the match makes more. The geometry around the players of the page comes first. A page that comes back into the same match gets only what is new since. A match whose geometry comes from `make`, and whose land nobody has changed, has no `loading`. See [meshes](/guides/physics3d/#use-the-triangles-of-a-level).

A game with [`authority: "server"`](/guides/hidden-information/) waits only for the meshes of the nodes that are always there, and the link is `"live"` from then on. All else comes during the match: the craters in its land, and the mesh of a node that joins a group. `loading` of the live link says how much of that is still on its way, so show it there only if you want to. See [what a page does meanwhile](/guides/hidden-information/#while-geometry-is-on-its-way).

## Play with several people at one machine

Two people on a couch can join a room together. The page says which of its [seats](/guides/page/#give-each-person-a-part-of-the-page) play, and the room has a player for each of them.

```ts
const Chair = Input.actions("Chair", { Swap: Input.button() })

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

- **A seat that is added** gets a player who is new to the match. In a room that takes one trip to the server and back. The match does not wait meanwhile.
- **A seat that is taken out** gives its player back, who leaves the match. Coming back makes somebody new.
- **`match.mine`** lists the seats that play and the `id` and `slot` of each one's player. `Seat.each` with `in: match` keeps a branch for each of them.
- **A full match** gives the seat nobody. It gets a player when somebody leaves, and `match.mine` lacks it until then.
- **[`players` of `room.admit`](/guides/server/#let-a-machine-in)** is the most that one machine can have, whatever it asks for.

## Open a match for its first player

A server can open a match when the first player arrives. It then has to know which match to open. `Room.greet` tells it the `room`, the `game` and the `props` that the page would open the match with, as JSON.

These come from a client, and a client can send anything. The server must validate them before it uses them. Decode them with a schema that names only the games and the props this server allows:

```ts
import { Scope, Semaphore } from "effect"
import { Room } from "arcadekit/server"

const Course = Schema.Struct({ map: Schema.Literals(["harbor", "reef"]) })
class Rally extends Node.Service<Rally>()("Rally", {
  props: Course,
  make: ({ map }: typeof Course.Type) => Effect.succeed({ map })
}) {}
const RallyGame = Node.simulation(Rally, { players: 2 })

/** What a page may ask for. Nothing else decodes. */
const Wanted = Schema.toCodecJson(Schema.Struct({ game: Schema.Literal("Rally"), props: Course }))

const rallies = Effect.gen(function*() {
  const server = yield* Effect.scope
  // One page at a time, so two pages that arrive together share a match.
  const turn = yield* Semaphore.make(1)
  const rooms = new Map<string, Room.Room>()

  const open = (name: string, props: typeof Course.Type) => Effect.gen(function*() {
    const running = rooms.get(name)
    if (running) return running
    const room = yield* Room.open(RallyGame, { name, props })
    rooms.set(name, room)
    yield* Effect.forkScoped(Room.pace(room))
    return room
  }).pipe(Scope.provide(server), turn.withPermit)

  /** Run this for each link, in a scope that lives as long as the link. */
  const enter = Effect.fn(function*(link: Transport.Connection) {
    const caller = yield* Room.greet(link)
    const wanted = yield* Effect.option(Schema.decodeUnknownEffect(Wanted)(caller))
    if (Option.isNone(wanted)) return yield* caller.refuse("game")
    const room = yield* open(caller.room, wanted.value.props)
    yield* room.admit(caller)
  })

  return { enter }
})
```

- **The props of the room win.** Every machine plays a match with the props its room was opened with. A player who asks for `reef` and arrives in a match on `harbor` plays on `harbor`. Show the map that `match.read(rally => rally.map)` gives, not the one the page asked for.
- **A schema checks the form only.** Check the rest yourself, such as whether this player owns the map.
- **A page that only sees a view** asks with the name of its view and `{}`, because a view has no props.
- **A match stays open** in this example until the server stops. A real server also closes the ones that everybody has left.

## Show what is confirmed or predicted

A page in a match knows two states of it. The **confirmed** state is what every machine agrees on, and nothing takes it back. The **predicted** state is a few ticks ahead and is what the player sees. A correction can change it. In a [game with `authority: "server"`](/guides/hidden-information/#what-a-page-does-ahead-of-the-room) the confirmed state is what the room told this page.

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
- A node can be in one state and not yet in the other. `Node.confirmed` and `h.confirmed` then give `undefined`. With `authority: "server"` they also do that while a mesh or a crater that they ask for [is on its way](/guides/hidden-information/#while-geometry-is-on-its-way).
- State of the page that was set because of a prediction has no confirmed value. `Node.confirmed(alarm.get)` fails and names the node when a handler of `flag.taken`, or a process that reads `flag.owner`, has set `alarm`. Set it from `flag.taken.confirmed` or `Node.confirmed(flag.owner)`. A process that also reads something predicted counts as a prediction, so write two. The page does not notice a prediction that a variable or `Node.fork` carries on.

A match on this machine predicts nothing. Both states are the same there, so one set of nodes and views plays offline and online.

## Move smoothly between two ticks

A display often draws more frames than the match runs ticks. `Node.between` gives a number between the last tick and this one. It blends what is predicted, which is what the player sees.

| Who draws | What it writes |
| --- | --- |
| A node that [follows](/api/core/node/#follow) one in the match | `Node.between(sprint.x)` |
| A node of the page | `Node.between(Effect.map(match.predicted(sprint => sprint.x), Option.getOrElse(() => 0)))` |
| A node of the page that shows its own state | `Node.between(offset.get)` |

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
- **State of the page that is set between two ticks**, as by a click or in `Node.frame`, is drawn at once.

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
  Punch: Input.button(),
  Guard: Input.button()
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
- **`Player.anyone.pressed(Fists.Punch)`** runs for the press of each player, and says who it was in `by`. `Player.anyone.told` does the same for [a message](/guides/input/#send-what-carries-data), and brings it in `data`.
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

A room opened with `fill: 4` has four players from its first tick. Put [a bot](/guides/input/#let-a-bot-play) in the branch of each, and it plays until somebody takes the place and again when their link is down.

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

- Declare what a player can do as [input](/guides/input/), and [what carries data](/guides/input/#send-what-carries-data) as a `Message.player`. That is all a client can send. It cannot call a method, emit a signal or speak for the authority.
- Raise the `version` whenever the rules change, also when only a table of numbers did. Two builds that disagree about the rules would drift apart otherwise.
- Only the authority runs [policies](/guides/messages/#ask-a-service). Their answers are a `Message.authority` in the next tick and belong to no player, so every machine and every replay sees the same answer.
- Every peer of a rollback match can run the whole game, so it holds the whole state. Choose [`authority: "server"`](/guides/hidden-information/) for many players. The server then runs the whole game, and each page only its part. That also lets you hide what a player must not know.

## How input travels

Every player has one frame for each tick. A frame holds the buttons that are down, the value of each axis, the buttons pressed since the last tick, and the messages sent since then with their data.

A key, a stick or a pointer says where an axis is. A mouse wheel says how far it turned, and that counts once, like a press. So the frame names the axis in `turned` too, with where it stands without the wheel. `Input.sampler` fills this in. Do the same in a frame you build by hand, as in `{ actions: { [Lens.Zoom.id]: 1 }, turned: { [Lens.Zoom.id]: 0 }, groups: [] }`.

The room waits for the frames of all players and then confirms the tick. After `confirmationDelay` ticks it stops waiting and confirms with a prediction. The prediction repeats what the player held. It never repeats a press, a message or a turn of the wheel. The delay is half the prediction window unless you set it, and one tick in a [game with `authority: "server"`](/guides/hidden-information/#when-many-play). A player with no live link gets a neutral frame at once, so nobody sails on after dropping out.

A frame that arrives before its tick is confirmed corrects the prediction. Every machine rolls back to that tick and runs forward again.

A frame that arrives after its tick was confirmed cannot change the past. The newest late frame still says what the player holds now, so the room uses it from the next open tick on. A stick let go on a slow link comes to rest late instead of never. Its presses and messages happen in the next open tick, so a jump that was late is a late jump and not a lost one. Its [`ago`](/guides/input/#judge-when-a-button-was-pressed) says how long before that tick it was. Late turns of a wheel add up in that tick. An axis moves one step a tick at most, so the ticks after it take the rest. A repeated packet does nothing twice.

What one player presses and says reaches the game in the order in which they did it. So when a frame was late, the presses and messages of the frames behind it wait for their turn, even if those frames came in time. Each waits for a tick of its own, so a late press that opens a menu is over before the press in that menu. Only messages of one kind that were sent in ticks in a row can share a tick.

What leaves this machine is the sampled frame, unless the page changes it first. A game with a turning camera [turns the stick](/guides/input/#turn-a-stick-by-the-camera) that way, so no other machine has to know where the camera points.

There is no receipt for a message. The game shows the outcome in its state, or announces it. Give it data that lets the rules reject it when it no longer applies. A `round` number does that for a card played as a round ends.

## Try a match over a slow link

A test can hold a room and its pages in one program. [`Story.run`](/guides/testing/) opens a page without a browser, and `TestNetwork.pair` is a link that is as slow as you say. Nothing runs by itself, so the test decides when the pages, the links and the room take their next tick.

```ts
import { Room } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"

class Race extends Node.Service<Race>()("Race", {
  make: Effect.gen(function*() {
    return { match: yield* Session.add("Match", TrackGame, { at: Session.room("practice") }) }
  })
}) {}
const RaceView = Browser.node(Race, h => h.main())

const PadKeys = Input.bind(Pad, { Move: [Input.keys("KeyA", "KeyD")], Dash: [Input.key("Space")] })

const practice = Effect.scoped(Effect.gen(function*() {
  const room = yield* Room.open(TrackGame, { name: "practice" })
  const links: TestNetwork.Link[] = []
  const connect = () => Effect.gen(function*() {
    // Three ticks there, and three back.
    const link = yield* TestNetwork.pair({ latency: 3 })
    links.push(link)
    yield* Effect.forkScoped(Effect.flatMap(Room.greet(link.server), caller => room.admit(caller)))
    return link.client
  })
  const open = Story.run(RaceView).pipe(Effect.provide(Input.layer(PadKeys)), Effect.provideService(Session.Transport, { connect }))
  const coral = yield* open
  const mint = yield* open

  const run = Effect.fn(function*(ticks: number) {
    for (let tick = 0; tick < ticks; tick++) {
      yield* coral.tick()
      yield* mint.tick()
      for (const link of links) link.advance()
      yield* Effect.yieldNow // The room takes in what has arrived.
      yield* room.advance
      yield* Effect.yieldNow
    }
  })
  yield* run(30)
  yield* coral.press(0, Pad.Dash)
  yield* run(20)

  // The first car, as the page of the second player sees it.
  return yield* mint.read(race => race.match.read(track => Effect.flatMap(track.car(Player.Id.make("0")),
    Option.match({ onNone: () => Effect.succeed(0), onSome: car => car.x }))))
}))
Effect.runPromise(practice).then(console.log) // Option.some(6)
```

`loss`, `duplicate`, `jitter` and `reorder` make the link worse. See [simulate a connection](/guides/advanced/#simulate-a-connection).

## Show how the network is doing

`match.progress` says how the prediction of a page is doing. It gives nothing while there is no match.

- `confirmed` and `predicted` are the newest tick of each state.
- `rollbacks` counts the corrections since this machine joined, and `mispredicted` the confirmed ticks that a correction changed.
- `corrected` is the latest correction. `tick` is the first tick it ran again. `depth` is how many ticks it ran again, up to the newest predicted one. A frame for tick 5 that contradicts the prediction when tick 12 is the newest gives `{ tick: 5, depth: 8 }`. It is `undefined` until the first correction.
- `missing` lists the players whose frame for the newest tick has not arrived.

A player feels a deep correction more than several shallow ones, so show `corrected.depth` in a network display. The totals hide it. It stays until the next correction, so compare `rollbacks` with the last value you read to see whether there was a new one.

## Hold a measured lead

A frame arrives in time only if the page predicts its tick before the room confirms it. The page therefore runs ahead of the confirmed tick by about one round trip, counted in ticks. Each tick of the page runs zero, one or two ticks of the match to hold that lead. What a player does in a skipped tick is kept for the next one, so no press and no turn of the wheel is lost. A doubled tick repeats what is held and neither of those.

Each confirmed tick reports the newest tick the room has heard from each player. The page remembers what was confirmed when it predicted each tick. The difference between the two is one sample of the round trip.

The lead is `min(maxPrediction, worst + 2)`. `worst` is the longest round trip sampled in the last two seconds of play. The two extra ticks are margin.

- **At the start** there is no sample, so the lead is two. The first frames can be late. Their presses and messages still happen, a few ticks later.
- **During a stall** the page sends nothing and takes no sample, so the lead keeps its last value. An old sample expires only when a newer one arrives.
- **After a stall** each tap of a button gets a tick of its own, so two taps stay two taps. Eight of them happen at most, one tick after the other, and all later ones count as the eighth. The [`ago`](/guides/input/#judge-when-a-button-was-pressed) of each says when it was.
- **When the link improves**, the long round trips leave the window and the lead falls.
- **In a hidden page** the clock stops after two last ticks. After half a second the page follows the match by itself with nothing held down, so the match is current when the player returns.

## When the connection exceeds the prediction window

The lead never exceeds `maxPrediction`, 12 ticks by default. When a round trip takes longer than that, the player's frames arrive late.

- The room predicts the player from the newest frame it had, late or not, and what the page shows snaps to that prediction.
- Presses, messages and turns of the wheel still happen, later than the player made them.
- When confirmations stop arriving, the page predicts to the end of its window and waits there.

Raise `maxPrediction` of the room to give the player more time. A larger window also lets one correction re-run more ticks. The room tells the pages, so there is nothing to set in them:

```ts
const far = Room.open(TrackGame, { name: "far-away", maxPrediction: 24 })
```

## Pause a match together

`frozen` asks the room of an online match to pause it for everybody. It is read before every tick, as for a local match, so one menu can pause a game offline and online. The room decides, and it allows no pause unless you give it one:

```ts
/** On the server. Each player may use 30 seconds over the whole match. */
const pausable = Room.open(TrackGame, { name: "practice", pause: { seconds: 30 } })

// In the page
const Menu = Input.actions("Menu", { Pause: Input.button() })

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

- **Every machine stops at the same tick.** The room names a tick one prediction window ahead, and everybody plays on to it. With the default window at 60 ticks a second, the match stops about 0.2 seconds after the request reaches the room. No rollback is needed to stop or to go on, and every page keeps its lead.
- **The game does not notice.** Timers, `Node.process`, systems and physics stand still. A recording holds no trace of the pause.
- **What a player does during the pause is dropped.** It does not happen when the match goes on.
- **The allowance belongs to the player.** It runs from the moment the room announces the pause, so a player who pauses again and again uses it up as well. Coming back with the same `key` does not refill it. Several players at one machine use up theirs together. When it is used up, the match goes on and further requests have no effect.
- **A player who leaves pauses nothing.** When the link of the player who paused closes, the match goes on.
- **Two players can ask at once.** When the first one lets go, the match stays paused for the other and uses the other's allowance.
- **A player who opens another tab** can pause the match as well. Open the menu with [`Browser.away`](/guides/page/#pause-when-the-player-leaves), or pass `frozen: Effect.map(Browser.visible, visible => !visible)`. Each glance uses up some of their allowance, and `Browser.visible` does not count another window in front.
- **A lost request is repeated.** A page asks again until the room says that it has heard it. A spectator cannot ask.

Write the pause into the rules instead when the rules decide about it, such as a timeout that a team may call twice. The match then ticks on, so everything that moves or counts has to check for the pause itself.

## Transport and recovery

- Authenticate the caller before you call `room.admit`. The room drops a frame that names somebody else. It ignores a message that the game does not accept or whose data does not fit.
- Commits from room to page need an ordered, reliable transport. Frames from page to room may arrive out of order or more than once. A frame that never arrives is gone, with the presses in it. A WebSocket satisfies both directions. So does a [direct link between two browsers](#connect-two-browsers-without-a-server), which has a channel for each.
- A frame can take 65,536 characters. A room gives up a peer that sends too many packets between two ticks or whose link falls too far behind. The [limits](/guides/server/#bound-network-work) are listed with the server.
- The room fingerprints the state every `checkpointInterval` ticks, 60 by default, and the page compares. A difference stops the page, and its link reports `desynced`. Join again to recover. A fingerprint detects drift. It does not authenticate anybody.
- To reconnect, free the node of the match and spawn it again. The server finds [the same players](/guides/server/#keep-the-place-of-somebody-who-drops) by the `key` it gives to `room.admit`.

Run `pnpm run test:multiplayer` for a Node host and two Chromium clients exchanging delayed, duplicated and reordered frames over HTTP. It also plays a match between two Chromium pages over WebRTC, without a server.

### Share an ordered connection

Use dedicated connections by default. If both protocols use one server, call `Transport.multiplex` on both ends before handing either endpoint to a host.

```ts
const socket = yield* Transport.connect(url)
const { game, social } = yield* Transport.multiplex(socket, ["game", "social"])
```

Give `game` to `Room.greet` or to `connect` of the page, and `social` to the application. The ordered names must match. The version 1 handshake allows 4 KiB and five seconds. A successful send accepts a packet into the local queue. The writer takes one packet per active route in rotation. Each route has a reserved close signal. The physical connection still shares one ordered byte stream.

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

const link = { iceServers: [{ urls: "stun:stun.example.com:3478" }] }

/** For the page that hosts. The room is in this page, and its own link to it is one in memory. */
const HostRoom = Layer.succeed(Session.Transport, {
  connect: name => Effect.gen(function*() {
    const guest = yield* Transport.invite(
      invite => Effect.andThen(post.send(invite), post.receive), link
    )
    const [here, there] = yield* Transport.pair()
    // The hosting player has slot 0 and the guest slot 1, whoever greets the room first.
    const room = yield* Effect.orDie(Room.open(TrackGame, { name, reserve: ["host", "guest"], grace: 30 }))
    const enter = (link: Transport.Connection, key: string) =>
      Effect.forkScoped(Effect.flatMap(Room.greet(link), caller => room.admit(caller, { key, players: 1 })))
    yield* enter(there, "host")
    yield* enter(guest, "guest")
    yield* Effect.forkScoped(Room.pace(room))
    return here
  })
})

/** For the page that joins. */
const GuestRoom = Layer.succeed(Session.Transport, {
  connect: () => Effect.flatMap(post.receive, invite => Transport.accept(invite, post.send, link))
})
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

Every player of a rollback match can read its whole state, whoever hosts. A game with `authority: "server"` can [hide state](/guides/hidden-information/) from the guest, but never from the host.

Use a direct link for matches between friends. Run the host on [your own server](/guides/server/) for rankings, prizes and matches between strangers.

### When a page leaves or is hidden

- **The host leaves.** The match ends, and the guest's link becomes `refused` with the reason `closed`, or `lost`. If the host leaves the match or closes the page, that happens at once. If their browser crashes or their network fails, it takes longer, about 17 seconds in Chromium.
- **The guest leaves.** The match goes on. The guest's player stands still for the `grace` and then leaves.
- **The host hides the page.** Browsers slow the timers of a hidden page. In Chromium a match at 60 ticks a second falls to about 5, for both players. Ask the hosting player to keep the page in front.

A packet can take 256 KiB. The start of a match is one packet with the whole state, so a world with a very large state cannot start over a direct link. Meshes and craters do not count, because they come in [packets of their own](#show-how-much-has-loaded).

## Membership changes

A player joins at the next tick after `room.admit`, or once their machine has [the geometry it lacks](#show-how-much-has-loaded), and leaves when their link ends and the `grace` is over. `Player.each` follows them, so `Track` above has a car for a player who joins and ends it when they leave. A node that has to do more connects to `Player.joined` and `Player.left`. The branches of a player are there when either is told, so a handler of `Player.left` can still read what the player had.

State that belongs to a player lives in that player's branch and goes with it. Keep in the node above whatever must outlive a player. Somebody who drops and comes back within the `grace` finds their car as it was. Whoever takes over a player of [`fill`](/guides/server/#fill-the-match) plays on with that car.

`Player.Id` is a branded string schema. A room never gives the same ID to two people in one match. A slot is free again for the next one.

For a match with a minimum number of players, start a `Node.timer` when enough have joined and stop it when too many leave. Let the node above remember who was there when the round began. Whoever joins later gets a car that is not in that list, and can wait for the next round.
