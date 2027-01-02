/**
 * One screen for a match at home and in a room. `at` says which, and nothing else on the page knows. `Replica.watch` does
 * the same for a match that the page sees only through a view of it.
 */
import { Effect, Layer, Option, Schema, type Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

const Pad = Input.actions("Cards", { Draw: Input.button(), Fold: Input.button() })
const PadKeys = Input.bind(Pad, { Draw: [Input.key("Space")], Fold: [Input.key("KeyF")] })

/** What everybody may know of a hand, and which cards are in it for its player alone. */
class Fan extends Node.Contract<Fan>()("Fan", { count: Schema.Int, cards: Replica.owner(Schema.Array(Schema.Int)) }) {}
const TableView = Replica.define({ name: "TableView", version: 1, input: Pad, nodes: [Fan] })

const Hand = Node.implement(Fan, {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me
    const cards = yield* Node.state<readonly number[]>([])
    yield* Node.connect(Input.pressed(Pad.Draw), () => cards.update(all => [...all, Number(id) * 100 + all.length]))
    return { id, count: Effect.map(cards.get, all => all.length), cards: cards.get }
  })
})
class Table extends Node.Service<Table>()("Table", {
  make: Effect.fn(function*({ stake }: { readonly stake: number }) {
    const hands = yield* Player.each("Hands", Hand)
    return {
      stake, players: Player.all,
      hands: Effect.flatMap(hands.all, Effect.forEach(({ id, cards }) => Effect.map(cards, cards => ({ id, cards }))))
    }
  })
}) {}
const TableGame = Node.simulation(Table, { input: [Pad], players: 4 })

/** What the person at one seat has in front of them. */
class Place extends Node.Service<Place>()("Place", {
  make: Effect.fn(function*({ cards }: { readonly cards: Effect.Effect<readonly number[], never, Player.Me> }) {
    const { id: seat } = yield* Seat.Me, me = yield* Player.Me
    return { seat, id: me.id, slot: me.slot, cards: Effect.provideService(cards, Player.Me, me) }
  })
}) {}

/** The whole page. It never asks where the match is. */
class Parlor extends Node.Service<Parlor>()("Parlor", {
  make: Effect.fn(function*({ at, playing }: { readonly at: Session.Place; readonly playing?: readonly Seat.Id[] | undefined }) {
    const seats = yield* Node.state<readonly Seat.Id[]>(playing ?? (yield* Seat.all)), frozen = yield* Node.state(false)
    const match = yield* Session.add("Match", TableGame, {
      props: { stake: 5 }, at, frozen: frozen.get, ...(playing && { playing: seats.get })
    })
    const places = yield* Seat.each("Places", Place, {
      in: match,
      props: () => ({
        cards: Effect.flatMap(Player.Me, ({ id }) => Effect.map(match.read(table => table.hands), hands =>
          Option.match(hands, { onNone: () => [], onSome: all => all.find(hand => hand.id === id)?.cards ?? [] })))
      })
    })
    return {
      match, sit: seats.set, freeze: frozen.set,
      places: Effect.flatMap(places.all, Effect.forEach(({ seat, id, slot, cards }) =>
        Effect.map(cards, cards => ({ seat, id, slot, cards }))))
    }
  })
}) {}

/** The hand of the player at one seat. */
class Held extends Node.Service<Held>()("Held", {
  make: Effect.fn(function*({ cards }: Node.Observed<typeof Fan>) {
    const { id: seat } = yield* Seat.Me, { id, slot } = yield* Player.Me
    return { place: Effect.map(cards, cards => ({ seat, id, slot, cards: Option.getOrNull(cards) })) }
  })
}) {}
/** A hand as the player at this seat sees it. */
class Glance extends Node.Service<Glance>()("Glance", { make: ({ cards }: Node.Observed<typeof Fan>) => Effect.succeed({ cards: Effect.map(cards, Option.getOrNull) }) }) {}
/** All that this player knows of everybody's. */
class Known extends Node.Service<Known>()("Known", {
  make: Effect.fn(function*({ match }: { readonly match: Replica.Watched<typeof TableView.nodes> }) {
    const known = yield* Node.state<readonly (readonly number[] | null)[]>([])
    yield* Node.follow(Fan, Glance, { in: match })
    yield* Node.process(Effect.flatMap(match.all(Fan), all => known.set(all.map(({ cards }) => Option.getOrNull(cards)))))
    return { cards: known.get }
  })
}) {}
/** Everybody's hand as the player at one seat sees it. */
class Peek extends Node.Service<Peek>()("Peek", {
  make: ({ match }: { readonly match: Node.Followable<typeof Fan> }) => Effect.as(Node.follow(Fan, Glance, { in: match }), {})
}) {}
/** What everybody at this machine can see of a hand. */
class Back extends Node.Service<Back>()("Back", { make: ({ count, cards }: Node.Observed<typeof Fan>) => Effect.succeed({ count, cards }) }) {}

/** The same for a match with secrets. */
class Secret extends Node.Service<Secret>()("Secret", {
  make: Effect.fn(function*({ at, playing }: { readonly at: Session.Place; readonly playing?: readonly Seat.Id[] | undefined }) {
    const seats = yield* Node.state<readonly Seat.Id[]>(playing ?? (yield* Seat.all))
    const match = yield* Replica.watch("Match", TableView, { game: TableGame, props: { stake: 5 }, at, playing: seats.get })
    yield* Seat.follow(Fan, Held, { in: match })
    yield* Node.follow(Fan, Back, { in: match })
    const known = yield* Seat.each("Known", Known, { in: match, props: () => ({ match }) })
    return {
      match, sit: seats.set,
      places: Effect.flatMap(Node.all(Held), Effect.forEach(({ place }) => place)),
      known: Effect.flatMap(known.all, Effect.forEach(({ cards }) => cards)),
      glances: Effect.flatMap(Node.all(Glance), Effect.forEach(({ cards }) => cards)),
      backs: Effect.flatMap(Node.all(Back), Effect.forEach(back => Effect.all(back)))
    }
  })
}) {}

/** The same followers for a page that runs the match, and so has all of it. They know no more for that. */
class Honest extends Node.Service<Honest>()("Honest", {
  make: Effect.fn(function*({ at, playing }: { readonly at: Session.Place; readonly playing?: readonly Seat.Id[] | undefined }) {
    const seats = yield* Node.state<readonly Seat.Id[]>(playing ?? (yield* Seat.all))
    const match = yield* Session.add("Match", TableGame, { props: { stake: 5 }, at, playing: seats.get })
    yield* Seat.follow(Fan, Held, { in: match })
    yield* Node.follow(Fan, Back, { in: match })
    yield* Seat.each("Peeks", Peek, { in: match, props: () => ({ match }) })
    return {
      match, sit: seats.set,
      places: Effect.flatMap(Node.all(Held), Effect.forEach(({ place }) => place)),
      glances: Effect.flatMap(Node.all(Glance), Effect.forEach(({ cards }) => cards)),
      backs: Effect.flatMap(Node.all(Back), Effect.forEach(back => Effect.all(back)))
    }
  })
}) {}

const seats = (...all: readonly number[]) => all.map(seat => Seat.Id.make(seat))

/** A room that hosts the table. The match runs one tick for each one of the page. */
const room = ({ watched = false }: { readonly watched?: boolean } = {}) => {
  const asked: Pick<Room.Caller, "room" | "game" | "props" | "pass" | "seats">[] = []
  let host: Room.Room | undefined
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: name => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair({ capacity: 512 })
      const parlor = host = yield* Effect.orDie(Room.open(TableGame, {
        name, props: { stake: 7 }, pause: { seconds: 30 }, ...(watched && { shows: TableView })
      }))
      yield* Effect.forkScoped(Effect.gen(function*() {
        const caller = yield* Room.greet(there), { room, game, props, pass, seats } = caller
        asked.push({ room, game, props, pass, seats })
        yield* parlor.admit(caller, { players: 4 })
      }))
      return here
    })
  }))
  return { layer, asked, get host() { return host } }
}

const run = <A>(
  test: Effect.Effect<A, unknown, Scope.Scope | Session.Transport>, layer: Layer.Layer<Session.Transport>
) => Effect.runPromise(Effect.scoped(test).pipe(Effect.provide(layer)))
/** At home nobody may ask for a room at all. */
const nowhere = Layer.succeed(Session.Transport)(Session.Transport.of({ connect: () => Effect.die("no room was asked for") }))

const parlor = Browser.node(Parlor, h => h.main()), secret = Browser.node(Secret, h => h.main())
const fair = Browser.node(Honest, h => h.main())
const devices = Effect.provide(Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }]))
type Props = Parameters<typeof Parlor["make"]>[0]

/** Beat the page and its room together. */
const beating = (tick: Effect.Effect<void, unknown, Scope.Scope>, there: ReturnType<typeof room> | undefined) =>
  Effect.fnUntraced(function*(times = 1) {
    for (let i = 0; i < times; i++) {
      yield* Effect.orDie(tick)
      for (let i = 0; i < 5; i++) yield* Effect.yieldNow
      if (there?.host) yield* Effect.orDie(there.host.advance)
      for (let i = 0; i < 5; i++) yield* Effect.yieldNow
    }
  })
const open = (props: Props, there?: ReturnType<typeof room>) => Effect.gen(function*() {
  const story = yield* Story.run(parlor, { props }).pipe(devices), beat = beating(story.tick(), there)
  yield* beat(there ? 12 : 2)
  return { story, beat }
})
const watch = (props: Props, there?: ReturnType<typeof room>) => Effect.gen(function*() {
  const story = yield* Story.run(secret, { props }).pipe(devices), beat = beating(story.tick(), there)
  yield* beat(there ? 12 : 2)
  return { story, beat }
})
const honest = (props: Props, there?: ReturnType<typeof room>) => Effect.gen(function*() {
  const story = yield* Story.run(fair, { props }).pipe(devices), beat = beating(story.tick(), there)
  yield* beat(there ? 12 : 2)
  return { story, beat }
})

for (const online of [false, true]) {
  const at = online ? Session.room("parlor", { pass: { token: "t" } }) : Session.here({ seed: 3 })
  const using = (options?: Parameters<typeof room>[0]) => online ? room(options) : undefined

  describe(online ? "a match in a room" : "a match at home", () => {
    it("has a branch for each seat with the player it plays, and hears the keys of that seat", () => {
      const there = using()
      return run(Effect.gen(function*() {
        const { story, beat } = yield* open({ at }, there)
        expect(yield* story.read(page => page.places)).toEqual([
          { seat: 0, id: "0", slot: 0, cards: [] }, { seat: 1, id: "1", slot: 1, cards: [] }
        ])
        yield* story.press(1, Pad.Draw)
        yield* beat(12)
        expect(yield* story.read(page => page.places)).toMatchObject([{ cards: [] }, { cards: [100] }])
        expect(yield* story.read(page => page.match.link)).toMatchObject({ status: "live", member: "0" })
        expect(yield* story.read(page => page.match.read(table => table.stake)))
          .toEqual(Option.some(online ? 7 : 5))
      }), there?.layer ?? nowhere)
    })

    it("lets a seat sit out and sit down again as another player", () => {
      const there = using()
      return run(Effect.gen(function*() {
        const { story, beat } = yield* open({ at, playing: seats(1) }, there)
        const mine = () => story.read(page => page.match.mine)
        // A match at home starts with the seats that play, so the first player is that of seat 1.
        expect(yield* mine()).toEqual([{ seat: 1, player: { id: "0", slot: 0 } }])
        yield* story.click(Parlor, page => page.sit(seats(0, 1)))
        yield* beat(12)
        expect(yield* mine()).toEqual([
          { seat: 0, player: { id: "1", slot: 1 } }, { seat: 1, player: { id: "0", slot: 0 } }
        ])
        yield* story.click(Parlor, page => page.sit(seats(0)))
        yield* beat(12)
        yield* story.click(Parlor, page => page.sit(seats(0, 1)))
        yield* beat(12)
        const again = yield* mine()
        expect(again).toMatchObject([{ seat: 0, player: { id: "1" } }, { seat: 1, player: { id: "2" } }])
        expect(yield* story.read(page => page.match.players)).toEqual([
          { id: "2", slot: 0, here: true }, { id: "1", slot: 1, here: true }
        ])
        yield* story.click(Parlor, page => page.sit([]))
        yield* beat(12)
        expect(yield* mine()).toEqual([])
        expect(yield* story.read(page => page.places)).toEqual([])
      }), there?.layer ?? nowhere)
    })

    it("stands still while it is frozen", () => {
      const there = using()
      return run(Effect.gen(function*() {
        const { story, beat } = yield* open({ at }, there)
        const tick = () => story.read(page => page.match.tick)
        yield* story.click(Parlor, page => page.freeze(true))
        yield* beat(30)
        const still = yield* tick()
        yield* beat(10)
        expect(yield* tick()).toBe(still)
        yield* story.click(Parlor, page => page.freeze(false))
        yield* beat(10)
        expect(yield* tick()).toBeGreaterThan(still)
      }), there?.layer ?? nowhere)
    })

    it("tells the nodes of a page that runs the match no secret of another player", () => {
      const there = using()
      return run(Effect.gen(function*() {
        const { story, beat } = yield* honest({ at }, there)
        yield* story.press(0, Pad.Draw)
        yield* story.press(1, Pad.Draw)
        yield* beat(12)
        expect(yield* story.read(page => page.places)).toEqual([
          { seat: 0, id: "0", slot: 0, cards: [0] }, { seat: 1, id: "1", slot: 1, cards: [100] }
        ])
        expect(yield* story.read(page => page.glances)).toEqual([[0], null, null, [100]])
        expect(yield* story.read(page => page.backs)).toEqual([{ count: 1, cards: Option.some([0]) }, { count: 1, cards: Option.none() }])
        // Whoever only looks on is no player, so nothing is theirs.
        yield* story.click(Honest, page => page.sit([]))
        yield* beat(12)
        expect((yield* story.read(page => page.backs)).every(({ cards }) => Option.isNone(cards))).toBe(true)
      }), there?.layer ?? nowhere)
    })

    it("shows each player their own secrets when the page only watches it", () => {
      const there = using({ watched: true })
      return run(Effect.gen(function*() {
        const { story, beat } = yield* watch({ at }, there)
        yield* story.press(0, Pad.Draw)
        yield* story.press(1, Pad.Draw)
        yield* beat(12)
        expect(yield* story.read(page => page.places)).toEqual([
          { seat: 0, id: "0", slot: 0, cards: [0] }, { seat: 1, id: "1", slot: 1, cards: [100] }
        ])
        // The two share a machine, and in the branch of each seat there is only what the player there knows.
        expect(yield* story.read(page => page.known)).toEqual([[[0], null], [null, [100]]])
        expect(yield* story.read(page => page.glances)).toEqual([[0], null, null, [100]])
        // Everywhere else it is what the first of them knows.
        const first = [{ count: 1, cards: Option.some([0]) }, { count: 1, cards: Option.none() }]
        expect(yield* story.read(page => page.backs)).toEqual(first)
        expect(yield* story.read(page => page.match.all(Fan))).toEqual(first)
        expect(yield* story.read(page => "read" in page.match)).toBe(false)
        yield* story.click(Secret, page => page.sit([]))
        yield* beat(12)
        expect(yield* story.read(page => page.places)).toEqual([])
        expect((yield* story.read(page => page.match.all(Fan))).every(({ cards }) => Option.isNone(cards))).toBe(true)
        // Whoever sits down again is another player, with a hand of their own.
        yield* story.click(Secret, page => page.sit(seats(1)))
        yield* beat(12)
        yield* story.press(1, Pad.Draw)
        yield* beat(12)
        const [again, ...rest] = yield* story.read(page => page.places)
        expect(rest).toEqual([])
        expect(again).toMatchObject({ seat: 1, id: "2", cards: [200] })
      }), there?.layer ?? nowhere)
    })
  })
}

describe("what a room is told", () => {
  it("has how many play, the pass, the name of the game and the props that were wished for", () => {
    const there = room()
    return run(Effect.gen(function*() {
      yield* open({ at: Session.room("parlor", { pass: { token: "t" } }), playing: seats(1) }, there)
      expect(there.asked).toEqual([{ room: "parlor", seats: 1, game: "Table", props: { stake: 5 }, pass: { token: "t" } }])
    }), there.layer)
  })

  it("answers with the reason when it does not want this machine", () =>
    run(Effect.gen(function*() {
      const { story } = yield* open({ at: Session.room("parlor") })
      yield* Effect.sleep("5 millis")
      yield* story.tick()
      expect(yield* story.read(page => page.match.link))
        .toEqual({ room: "parlor", member: null, status: "refused", reason: "full", detail: "No place is left" })
    }), Layer.succeed(Session.Transport)(Session.Transport.of({
      connect: () => Effect.fail(new Session.Refused({ reason: "full", detail: "No place is left" }))
    }))))
})

describe("a place", () => {
  it("is plain JSON, so it is a prop or a state like any other", () => {
    const places: readonly Session.Place[] = [
      Session.here(), Session.here({ seed: 1, fill: 2, resume: "{}" }), Session.room("a"), Session.room("a", { pass: ["b"] })
    ]
    expect(JSON.parse(JSON.stringify(places))).toEqual(places)
    expect(places.map(({ _tag }) => _tag)).toEqual(["Here", "Here", "Room", "Room"])
  })
})

describe("a match at home", () => {
  /** A game with a node that only the second player has. */
  const Bell = Input.actions("Bells", { Ring: Input.button() })
  const BellKeys = Input.bind(Bell, { Ring: [Input.key("KeyR")] })
  class Clapper extends Node.Service<Clapper>()("Clapper", {
    make: Effect.gen(function*() {
      const rung = yield* Node.state(0)
      yield* Node.connect(Input.pressed(Bell.Ring), () => rung.update(n => n + 1))
      return { rung: rung.get }
    })
  }) {}
  class Tower extends Node.Service<Tower>()("Tower", {
    make: Effect.gen(function*() {
      const { id, slot } = yield* Player.Me, here = yield* Node.state(false), age = yield* Node.state(0)
      const clappers = yield* Node.group("Clappers", Clapper)
      if (slot === 1) yield* clappers.spawn()
      yield* Node.process(Effect.andThen(Effect.flatMap(Player.here, here.set), age.update(n => n + 1)))
      return {
        state: Effect.all({ id: Effect.succeed(id), here: here.get, age: age.get }),
        rung: Effect.flatMap(clappers.all, Effect.forEach(({ rung }) => rung))
      }
    })
  }) {}
  class Town extends Node.Service<Town>()("Town", {
    make: Effect.gen(function*() {
      const towers = yield* Player.each("Towers", Tower)
      return {
        towers: Effect.flatMap(towers.all, Effect.forEach(({ state }) => state)),
        rung: Effect.map(Effect.flatMap(towers.all, Effect.forEach(({ rung }) => rung)), all => all.flat())
      }
    })
  }) {}
  const TownGame = Node.simulation(Town, { input: [Bell] }), Small = Node.simulation(Town, { input: [Bell], players: 1 })
  class Square extends Node.Service<Square>()("Square", {
    make: Effect.fn(function*({ at, playing, small = false }: {
      readonly at: Session.Place; readonly playing: readonly Seat.Id[]; readonly small?: boolean
    }) {
      const seats = yield* Node.state<readonly Seat.Id[]>(playing)
      return { match: yield* Session.add("Match", small ? Small : TownGame, { at, playing: seats.get }), sit: seats.set }
    })
  }) {}
  const square = Browser.node(Square, h => h.main())
  const town = (props: Parameters<typeof Square["make"]>[0]) => Story.run(square, { props }).pipe(Effect.provide(Input.layerSeats([{ controls: [BellKeys] }, { controls: [BellKeys] }])))
  const towers = (story: Effect.Success<ReturnType<typeof town>>) =>
    Effect.map(story.read(({ match }) => match.read(town => town.towers)), Option.getOrThrow)

  const at = (name: string, test: Effect.Effect<void, unknown, Scope.Scope | Session.Transport>) =>
    it.effect(name, () => Effect.provide(test, nowhere))

  at("gives a seat the player whom nobody controls, as they stand, and takes them back", Effect.gen(function*() {
    const story = yield* town({ at: Session.here({ fill: 3 }), playing: seats(0) })
    yield* story.tick(5)
    expect(yield* towers(story)).toEqual([
      { id: "0", here: true, age: 4 }, { id: "1", here: false, age: 4 }, { id: "2", here: false, age: 4 }
    ])
    yield* story.click(Square, page => page.sit(seats(0, 1)))
    yield* story.tick(5)
    expect(yield* towers(story)).toEqual([
      { id: "0", here: true, age: 9 }, { id: "1", here: true, age: 9 }, { id: "2", here: false, age: 9 }
    ])
    yield* story.click(Square, page => page.sit([]))
    yield* story.tick(5)
    expect((yield* towers(story)).map(({ id, here, age }) => [id, here, age])).toEqual([["0", false, 14], ["1", false, 14], ["2", false, 14]])
  }))

  at("goes on from a checkpoint, with its players at the seats that play", Effect.gen(function*() {
    const first = yield* town({ at: Session.here({ seed: 9 }), playing: seats(0, 1) })
    yield* first.tick(5)
    const resume = Option.getOrThrow(yield* first.read(({ match }) => match.checkpoint))
    const story = yield* town({ at: Session.here({ resume }), playing: seats(1) })
    yield* story.tick()
    expect(yield* story.read(({ match }) => match.mine)).toEqual([{ seat: 1, player: { id: "0", slot: 0 } }])
    expect(yield* story.read(({ match }) => match.tick)).toBe(6)
    yield* story.click(Square, page => page.sit(seats(0, 1)))
    yield* story.tick(2)
    // The second player was not there any more, so this is somebody new.
    expect(yield* towers(story)).toEqual([{ id: "0", here: true, age: 7 }, { id: "2", here: true, age: 1 }])
  }))

  at("takes a click in the branch of a player for theirs, and any other for the first who plays", Effect.gen(function*() {
    const story = yield* town({ at: Session.here(), playing: seats(0, 1) })
    yield* story.tick(2)
    const rung = () => Effect.map(story.read(({ match }) => match.read(town => town.rung)), Option.getOrThrow)
    // Nobody but the second player has one, and only their press reaches it.
    yield* story.click(Clapper, Bell.Ring)
    yield* story.tick()
    expect(yield* rung()).toEqual([1])
    yield* story.click(Town, Bell.Ring)
    yield* story.tick()
    expect(yield* rung()).toEqual([1])
  }))

  at("has room for a page with more seats than the game has players, once `playing` picks some", Effect.gen(function*() {
    const story = yield* town({ at: Session.here(), playing: seats(1), small: true })
    yield* story.tick(2)
    expect(yield* towers(story)).toEqual([{ id: "0", here: true, age: 1 }])
    yield* story.click(Square, page => page.sit(seats(0, 1)))
    expect((yield* Effect.exit(story.tick()))._tag).toBe("Failure")
  }))

  at("says so when a seat plays that the machine does not have", Effect.gen(function*() {
    const story = yield* town({ at: Session.here(), playing: seats(0) })
    yield* story.tick()
    yield* story.click(Square, page => page.sit(seats(5)))
    const exit = yield* Effect.exit(story.tick())
    expect(String(exit)).toMatch(/seat/)
  }))

  at("runs headless with some people and some bots", Effect.gen(function*() {
    const match = yield* Session.run(TownGame, { people: 1, fill: 2, seed: 4, record: true })
    yield* match.tick({ "0": Input.neutral })
    expect(match.confirmed.players).toEqual([{ id: "0", slot: 0, here: true }, { id: "1", slot: 1, here: false }])
    expect(match.confirmed.seed).toBe(4)
    expect(match.recording()).toBeDefined()
    const slow = yield* Session.run(TownGame, { record: true, checkpointInterval: 2, dt: 1 / 20 })
    for (let tick = 0; tick < 5; tick++) yield* slow.tick()
    expect(JSON.parse(slow.checkpoint())).toMatchObject({ tree: { dt: 1 / 20 } })
    expect(slow.recording()!.ticks.map(tick => "checkpoint" in tick)).toEqual([false, true, false, true, false])
    const again = yield* Session.run(TownGame, { people: 2, resume: match.checkpoint() })
    expect(again.confirmed.tick).toBe(1)
    expect(yield* Effect.flip(Session.run(TownGame, { resume: "{}" }))).toMatchObject({ _tag: "InvalidCheckpoint" })
  }))
})
