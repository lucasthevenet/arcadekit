/** Rooms of games with `authority: "server"`, with real pages in them: each page has what its players may know, and nothing else. */
import { Effect, Exit, Latch, Layer, Option, Schema, Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Known, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Room } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { Cards, Hand, Pad, Peeked } from "./known-games.ts"

const keys = (draw: string, show: string) => ({ controls: [Input.bind(Pad, { Draw: [Input.key(draw)], Show: [Input.key(show)] })] as const })
const seats = (count: 1 | 2) => count === 1 ? Input.layerSeats([keys("KeyA", "KeyB")]) : Input.layerSeats([keys("KeyA", "KeyB"), keys("KeyC", "KeyD")])
/** What fails with `Unknown` is `"?"`. */
const orUnknown = <A, R>(value: Effect.Effect<A, Known.Unknown, R>): Effect.Effect<A | "?", never, R> =>
  Effect.catchTag(value, "Unknown", () => Effect.succeed("?" as const))
/** Let what waits for a packet run. */
const settle = Effect.gen(function*() { for (let i = 0; i < 12; i++) yield* Effect.yieldNow })

class HandView extends Node.Service<HandView>()("HandView", {
  make: Effect.fnUntraced(function*(hand: Node.Observed<typeof Hand>) {
    yield* Effect.void
    return { slot: hand.slot, cards: orUnknown(hand.cards), count: hand.count }
  })
}) {}

/** A hand as the seat sees it in whose branch this is. */
class SeatHand extends Node.Service<SeatHand>()("SeatHand", {
  make: Effect.fnUntraced(function*(hand: Node.Observed<typeof Hand>) {
    return { seat: (yield* Seat.Me).id, cards: orUnknown(hand.cards) }
  })
}) {}
/** The branch of one seat. */
class Side extends Node.Service<Side>()("Side", {
  make: Effect.fnUntraced(function*({ match, heard }: { readonly match: Session.MatchOf<typeof Cards>; readonly heard: string[] }) {
    const { id } = yield* Seat.Me
    yield* Node.connect(match.heard(Peeked), ({ card }) => Effect.sync(() => void heard.push(`seat ${id} drew ${card}`)))
    yield* Node.follow(Hand, SeatHand, { in: match })
    return { views: Effect.flatMap(Node.all(SeatHand), all => Effect.forEach(all.filter(({ seat }) => seat === id), ({ cards }) => cards)) }
  })
}) {}

type Playing = readonly number[]
interface Wishes { playing: Playing; frozen: boolean }
/** A page at the card table. It notes what it hears, and what each of its nodes shows. */
const seated = (wishes: Wishes, heard: string[], sides: string[]) => {
  class Screen extends Node.Service<Screen>()("Screen", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Cards", Cards, {
        at: Session.room("table"), playing: Effect.sync(() => wishes.playing.map(seat => Seat.Id.make(seat))),
        frozen: Effect.sync(() => wishes.frozen)
      })
      yield* Node.follow(Hand, HandView, { in: match })
      const all = yield* Seat.each("Sides", Side, { props: () => ({ match, heard: sides }) })
      yield* Node.connect(match.heard(Peeked), ({ card }) => Effect.sync(() => void heard.push(`drew ${card}`)))
      return {
        match, sides: Effect.flatMap(all.all, Effect.forEach(({ views }) => views)),
        hands: match.read(table => Effect.flatMap(table.hands, all => Effect.forEach(all, hand => orUnknown(hand.cards)))),
        deck: match.read(table => table.deck), left: match.read(table => table.left), over: match.read(table => table.over),
        views: Effect.flatMap(Node.all(HandView), all => Effect.forEach(all, ({ cards, count }) => Effect.all([cards, count])))
      }
    })
  }) {}
  return Browser.node(Screen, h => h.p("cards"))
}

interface Coming {
  readonly key?: string
  readonly seats?: 1 | 2
  readonly playing?: Playing
  readonly admission?: Room.Admission
  /** What a packet of the room waits for on its way. */
  readonly gate?: Effect.Effect<void>
  /** What becomes of a packet of the room on its way. */
  readonly spoil?: (packet: Transport.Packet, count: number) => Transport.Packet
}

type Served = Effect.Success<ReturnType<typeof serve>>
const serve = (options: Partial<Room.Options<never, never>> = {}) => Room.open(Cards, { name: "table", grace: 10, seed: 5, ...options })

type Page = Effect.Success<ReturnType<typeof enter>>
const enter = (room: Served, { key, seats: count = 1, playing = count === 1 ? [0] : [0, 1], admission, gate = Effect.void, spoil = packet => packet }: Coming) =>
  Effect.gen(function*() {
    const scope = yield* Effect.flatMap(Effect.scope, Scope.fork)
    const heard: string[] = [], sides: string[] = [], packets: Transport.Packet[] = []
    const wishes: Wishes = { playing, frozen: false }
    const transport = Layer.succeed(Session.Transport)(Session.Transport.of({
      connect: () => Effect.gen(function*() {
        const [here, there] = yield* Transport.pair({ capacity: 512 })
        const link: Transport.Connection = {
          ...there, send: packet => Effect.andThen(gate, Effect.suspend(() => there.send(spoil(packet, packets.push(packet)))))
        }
        yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(link), caller =>
          room.admit(caller, { ...(key !== undefined && { key }), ...admission }))))
        return here
      })
    }))
    const story = yield* Story.run(seated(wishes, heard, sides)).pipe(Effect.provide([seats(count), transport]), Scope.provide(scope))
    return {
      story, heard, sides, packets, wishes, leave: Scope.close(scope, Exit.void),
      hands: Effect.map(story.read(screen => screen.hands), Option.getOrUndefined),
      deck: Effect.map(story.read(screen => screen.deck), Option.getOrUndefined),
      left: Effect.map(story.read(screen => screen.left), Option.getOrUndefined),
      link: story.read(screen => screen.match.link)
    }
  })

/** A room, and the pages that come and go. */
const table = (options: Partial<Room.Options<never, never>> = {}) => Effect.gen(function*() {
  const room = yield* serve(options), pages: Page[] = []
  const come = (coming: Coming = {}) => Effect.tap(enter(room, coming), page => Effect.sync(() => void pages.push(page)))
  /** Beats of every page that is there, and of the room. */
  const play = (beats: number, those = pages) => Effect.gen(function*() {
    for (let i = 0; i < beats; i++) {
      for (const { story } of those) yield* story.tick()
      yield* settle
      yield* room.advance
      yield* settle
    }
  })
  const press = (page: Page, seat: number, action: typeof Pad.Draw | typeof Pad.Show) => Effect.gen(function*() {
    yield* page.story.hold(seat, action, true)
    yield* play(1)
    yield* page.story.hold(seat, action, false)
    yield* play(4)
  })
  return { room, pages, come, play, press }
})

describe("a room of a card game", () => {
  it.effect("shows each page the hand of its own player, and of the other one how many cards it has", () => Effect.gen(function*() {
    const { room, come, play, press } = yield* table()
    const one = yield* come(), two = yield* come()
    yield* play(4)
    yield* press(one, 0, Pad.Draw)
    yield* press(one, 0, Pad.Draw)
    yield* press(two, 0, Pad.Draw)
    const real = yield* room.read(game => Effect.flatMap(game.hands, all => Effect.forEach(all, hand => orUnknown(hand.cards))))
    expect(real.map(cards => cards.length)).toEqual([2, 1])
    expect(yield* one.hands).toEqual([real[0], "?"])
    expect(yield* two.hands).toEqual(["?", real[1]])
    expect(yield* one.story.read(screen => screen.views)).toEqual([[real[0], 2], ["?", 1]])
    // The deck is nobody's to read, and how much is left of it is everybody's.
    expect(yield* one.deck).toBeUndefined()
    expect(yield* one.left).toBe(2)
    expect([one.heard, two.heard]).toEqual([(real[0] as readonly number[]).map(card => `drew ${card}`), [`drew ${real[1]![0]}`]])
    // Only a part of it is here, so there is nothing to save.
    expect(yield* one.story.read(screen => screen.match.checkpoint)).toEqual(Option.none())
    const { predicted, confirmed } = Option.getOrThrow(yield* one.story.read(screen => screen.match.progress))
    expect(predicted).toBeGreaterThan(confirmed)
    expect((yield* one.story.read(screen => screen.match.players)).map(({ slot, here }) => [slot, here])).toEqual([[0, true], [1, true]])

    yield* press(two, 0, Pad.Show)
    expect(yield* one.hands).toEqual(real)
    expect(yield* two.hands).toEqual(["?", real[1]])
  }))

  it.effect("shows somebody who comes to watch halfway what everybody may know", () => Effect.gen(function*() {
    const { come, play, press } = yield* table()
    const one = yield* come()
    yield* play(4)
    yield* press(one, 0, Pad.Draw)
    const guest = yield* come({ playing: [], admission: { players: 1 } })
    yield* play(4)
    expect(yield* guest.hands).toEqual(["?"])
    expect(yield* guest.left).toBe(4)
    yield* press(one, 0, Pad.Show)
    expect(yield* guest.hands).toEqual([yield* one.hands].flat())
    // It takes a seat, and from then on it has a hand of its own.
    guest.wishes.playing = [0]
    yield* play(6)
    yield* press(guest, 0, Pad.Draw)
    expect((yield* guest.hands)![1]).toHaveLength(1)
    expect((yield* one.hands)![1]).toBe("?")
    // It gets up again, and what only its player knew is gone.
    guest.wishes.playing = []
    yield* play(12)
    const theirs = yield* one.hands
    expect(theirs).toHaveLength(1)
    expect(yield* guest.hands).toEqual(theirs)
  }))

  it.effect("gives somebody who comes back the hand they had", () => Effect.gen(function*() {
    const { room, come, play, press, pages } = yield* table()
    const one = yield* come({ key: "ann" }), two = yield* come({ key: "bob" })
    yield* play(4)
    yield* press(one, 0, Pad.Draw)
    const mine = (yield* one.hands)![0]
    yield* one.leave
    pages.splice(pages.indexOf(one), 1)
    yield* play(5)
    yield* press(two, 0, Pad.Draw)
    const back = yield* come({ key: "ann" })
    yield* play(5)
    expect(yield* back.hands).toEqual([mine, "?"])
    expect((yield* room.members).map(({ key }) => key)).toEqual(["ann", "bob"])
    // The match goes on for it.
    yield* press(back, 0, Pad.Draw)
    expect((yield* back.hands)![0]).toHaveLength(2)
  }))

  it.effect("goes on from what a room saved, with the same secrets", () => Effect.gen(function*() {
    const first = yield* table(), one = yield* first.come({ key: "ann" })
    yield* first.play(4)
    yield* first.press(one, 0, Pad.Draw)
    const saved = yield* first.room.save, mine = yield* one.hands
    const deck = yield* first.room.read(game => orUnknown(game.deck))
    const second = yield* table({ resume: saved }), again = yield* second.come({ key: "ann" })
    yield* second.play(4)
    expect(yield* again.hands).toEqual(mine)
    yield* second.press(again, 0, Pad.Draw)
    expect((yield* again.hands)![0]).toEqual([(mine![0] as readonly number[])[0], deck[0]])
  }))

  it.effect("gives a machine one player, and a second one only when the server says so", () => Effect.gen(function*() {
    const { room, come, play, press } = yield* table()
    const alone = yield* come({ seats: 2 }), couch = yield* come({ seats: 2, admission: { players: 2 } })
    yield* play(5)
    expect((yield* alone.story.read(screen => screen.match.mine)).map(({ seat }) => seat)).toEqual([0])
    expect((yield* couch.story.read(screen => screen.match.mine)).map(({ seat }) => seat)).toEqual([0, 1])
    yield* press(couch, 0, Pad.Draw)
    yield* press(couch, 1, Pad.Draw)
    const real = yield* room.read(game => Effect.flatMap(game.hands, all => Effect.forEach(all, hand => orUnknown(hand.cards))))
    expect(real.map(cards => cards.length)).toEqual([0, 1, 1])
    // What is drawn for both of them shows neither of their hands.
    expect(yield* couch.hands).toEqual(["?", "?", "?"])
    expect(couch.heard).toEqual([])
    // Each of them has their own hand in their branch, and hears what they drew.
    expect(yield* couch.story.read(screen => screen.sides)).toEqual([["?", real[1], "?"], ["?", "?", real[2]]])
    expect(couch.sides).toEqual([`seat 0 drew ${real[1]![0]}`, `seat 1 drew ${real[2]![0]}`])
    yield* press(couch, 1, Pad.Show)
    expect(yield* couch.hands).toEqual(["?", "?", real[2]])
  }))

  it.effect("ends a link whose packets are damaged, and nobody else's", () => Effect.gen(function*() {
    const { come, play, press } = yield* table()
    const one = yield* come(), two = yield* come({
      spoil: (packet, count) => count === 8 && typeof packet !== "string" ? packet.slice(0, packet.length - 1) : packet
    })
    yield* play(12)
    expect(yield* two.link).toMatchObject({ status: "lost", reason: expect.stringContaining("damaged") })
    expect(yield* two.hands).toBeUndefined()
    yield* press(one, 0, Pad.Draw)
    expect((yield* one.hands)![0]).toHaveLength(1)
  }))

  it.effect("tells a page that it has let go why, and plays on with the others", () => Effect.gen(function*() {
    const { room, come, play, press } = yield* table()
    const one = yield* come(), two = yield* come({ key: "two" })
    yield* play(4)
    yield* room.drop("two")
    yield* play(4)
    expect(yield* two.link).toMatchObject({ status: "refused", reason: "denied" })
    yield* press(one, 0, Pad.Draw)
    expect((yield* one.hands)![0]).toHaveLength(1)
  }))

  it.effect("is current again for a page whose clock stood still", () => Effect.gen(function*() {
    const { room, come, play, press } = yield* table()
    const one = yield* come(), two = yield* come()
    yield* play(4)
    // A page that is hidden runs no tick, and the room goes on.
    yield* play(300, [one])
    expect((yield* two.link).status).toBe("live")
    yield* press(one, 0, Pad.Draw)
    // The room waits for the frames of the one that has just come back.
    yield* play(8)
    expect(yield* two.link).toMatchObject({ status: "live" })
    const members = yield* room.members
    expect(members.map(({ here }) => here)).toEqual([true, true])
    expect(yield* two.left).toBe(4)
  }))

  it.effect("stands still while a page pauses it, and shows that tick to somebody who comes meanwhile", () => Effect.gen(function*() {
    const { room, come, play, press } = yield* table({ pause: { seconds: 60 } })
    const one = yield* come(), two = yield* come()
    yield* play(4)
    yield* press(one, 0, Pad.Draw)
    yield* press(two, 0, Pad.Draw)
    one.wishes.frozen = true
    yield* play(30)
    expect(yield* one.link).toMatchObject({ status: "live", paused: { by: "0" } })
    const tick = one.story.read(screen => screen.match.tick), at = yield* tick
    const guest = yield* come({ playing: [], admission: { players: 1 } })
    yield* play(5)
    expect(yield* tick).toBe(at)
    expect(yield* guest.left).toBe(3)
    guest.wishes.playing = [0]
    expect((yield* two.hands)![1]).toHaveLength(1)
    two.wishes.playing = []
    yield* play(5)
    // Who comes has a player in the next tick, and who gets up sees no more than everybody at once.
    expect((yield* room.members).length).toBe(2)
    expect(yield* guest.hands).toEqual(["?", "?"])
    expect(yield* two.hands).toEqual(["?", "?"])
    one.wishes.frozen = false
    yield* play(20)
    expect(yield* tick).toBeGreaterThan(at)
    expect(yield* guest.hands).toEqual(["?", []])
  }))

  it.effect("tells a link that was slow the newest tick and all that was said, and gives up one that takes nothing", () => Effect.gen(function*() {
    const { come, play, press } = yield* table()
    let gate = yield* Latch.make(true)
    const one = yield* come(), slow = yield* come({ gate: Effect.suspend(() => gate.await) })
    yield* play(4)
    yield* Latch.close(gate)
    // A page that hears nothing soon waits, and what its player does then is sent once it goes on.
    yield* press(slow, 0, Pad.Draw)
    yield* press(one, 0, Pad.Show)
    yield* press(slow, 0, Pad.Draw)
    yield* play(100)
    const before = slow.packets.length
    expect(slow.heard).toEqual([])
    yield* Latch.open(gate)
    yield* play(6)
    // It hears each card once, and gets no packet for the ticks that it missed.
    expect(slow.heard).toEqual((yield* slow.hands)![1] === "?" ? [] : ((yield* slow.hands)![1] as readonly number[]).map(card => `drew ${card}`))
    expect(slow.heard).toHaveLength(2)
    expect(slow.packets.length - before).toBeLessThan(9)

    gate = yield* Latch.make(false)
    yield* play(620)
    expect(yield* slow.link).toMatchObject({ status: "lost" })
    expect(yield* one.link).toMatchObject({ status: "live" })
  }))

  it.effect("plays on while a page asks for a pause and lets go of it in every tick", () => Effect.gen(function*() {
    const { come, play } = yield* table({ pause: { seconds: 60 } })
    const good = yield* come(), bad = yield* come()
    yield* play(6)
    const tick = good.story.read(screen => screen.match.tick), at = yield* tick
    for (let i = 0; i < 100; i++) {
      bad.wishes.frozen = i % 2 === 0
      yield* play(1)
    }
    // It costs the time that it stood still, and nobody misses what happens in the rest.
    expect(yield* tick).toBeGreaterThan(at + 20)
    expect(yield* good.link).toMatchObject({ status: "live" })
  }))
})

class Strike extends Message.player("Strike", { target: Schema.Struct({ node: Schema.Number }) }) {}
class Monster extends Node.Service<Monster>()("Monster", {
  make: Effect.fnUntraced(function*({ kind }: { readonly kind: string }) {
    const health = yield* Node.state(3), lair = yield* Node.state(false, { known: Known.nobody })
    yield* Known.only(Effect.map(lair.get as Effect.Effect<boolean>, hidden => hidden ? [] : "everybody" as const))
    return { kind, self: yield* Node.self, health: health.get, hurt: health.update(n => n - 1), hide: lair.set(true) }
  })
}) {}
class Zone extends Node.Service<Zone>()("Zone", {
  make: Effect.gen(function*() {
    const monsters = yield* Node.group("Monsters", Monster)
    yield* Node.connect(Player.joined, () => Effect.forEach(["bat", "rat"], kind => monsters.spawn({ kind }), { discard: true }))
    yield* Node.connect(Player.anyone.told(Strike), ({ data: { target } }) => Effect.flatMap(Node.part(target, Monster), Option.match({
      onNone: () => Effect.void, onSome: ({ hurt }) => hurt
    })))
    yield* Node.after("1 second", Effect.flatMap(monsters.known, Effect.forEach(({ kind, hide }) => kind === "bat" ? hide : Effect.void, { discard: true })))
    return { monsters: monsters.known }
  })
}) {}
const ZoneGame = Node.simulation(Zone, { accepts: [Strike], authority: "server" })
class Hunt extends Node.Service<Hunt>()("Hunt", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Zone", ZoneGame, { at: Session.room("zone") })
    const seen = match.read(zone => Effect.flatMap(zone.monsters, Effect.forEach(({ kind, self, health }) => Effect.map(health, health => ({ kind, self, health })))))
    return { seen: Effect.map(seen, Option.getOrElse(() => [])), link: match.link }
  })
}) {}
const HuntView = Browser.node(Hunt, h => h.p("hunt"))

describe("a message of a player that names a node", () => {
  it.effect("means the same node in the room, and nothing once that is out of sight", () => Effect.gen(function*() {
    const room = yield* Room.open(ZoneGame, { name: "zone" })
    const story = yield* Story.run(HuntView).pipe(Effect.provide([seats(1), Layer.succeed(Session.Transport)(Session.Transport.of({
      connect: () => Effect.gen(function*() {
        const [here, there] = yield* Transport.pair({ capacity: 512 })
        yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(there), caller => room.admit(caller))))
        return here
      })
    }))]))
    const play = (beats: number) => Effect.gen(function*() {
      for (let i = 0; i < beats; i++) {
        yield* story.tick()
        yield* settle
        yield* room.advance
        yield* settle
      }
    })
    const seen = story.read(hunt => hunt.seen), health = Effect.map(seen, all => Object.fromEntries(all.map(({ kind, health }) => [kind, health])))
    yield* play(8)
    const [bat, rat] = yield* seen
    yield* story.click(Hunt, new Strike({ target: rat!.self }))
    yield* play(12)
    expect(yield* health).toEqual({ bat: 3, rat: 2 })
    yield* play(60)
    expect(yield* health).toEqual({ rat: 2 })
    yield* story.click(Hunt, new Strike({ target: bat!.self }))
    yield* play(12)
    expect(yield* story.read(hunt => hunt.link)).toMatchObject({ status: "live" })
    expect(yield* health).toEqual({ rat: 2 })
  }))
})
