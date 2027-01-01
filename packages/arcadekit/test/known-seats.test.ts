/** What a page shows of a game with `authority: "server"`: each seat has what its player may know, on one machine. */
import { Context, Effect, Option, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Known, Message, Node, Node2D, Player, Seat, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Body, Body2D, Groups, Shape } from "arcadekit/physics/2d"
import { Sight2D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { program } from "../dist/internal/kernel/program.js"
import { present } from "../dist/internal/kernel/players.js"
import { unseen } from "../dist/internal/node/known.js"
import { Part } from "../dist/internal/node/part.js"
import { Current, type Live, type View } from "../dist/internal/node/tree.js"
import { Cards, Drive, Hand, Pad, Peeked, Shooter } from "./known-games.ts"

const keys = (draw: string, show: string) => ({ controls: [Input.bind(Pad, { Draw: [Input.key(draw)], Show: [Input.key(show)] })] as const })
const seats = (count: 1 | 2) => count === 1 ? Input.layerSeats([keys("KeyA", "KeyB")]) : Input.layerSeats([keys("KeyA", "KeyB"), keys("KeyC", "KeyD")])
const page = <Self extends Node.Class<any, any, any, any, any, any>>(type: Self) => Browser.node(type, h => h.p("page"))
/** Let a node ask, whoever reads what it offers. */
const asks = Effect.map(Current, node => <A, E, R>(what: Effect.Effect<A, E, R>) => Effect.provideService(what, Current, node)) as
  unknown as Effect.Effect<<A, E, R>(what: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>, never, Node.Current>
/** What fails with `Unknown` is `"?"`. */
const orUnknown = <A, R>(value: Effect.Effect<A, Known.Unknown, R>): Effect.Effect<A | "?", never, R> =>
  Effect.catchTag(value, "Unknown", () => Effect.succeed("?" as const))

describe("a page of a card game", () => {
  let heard: string[] = []
  /** The hands as one seat sees them, and what it hears. */
  class Side extends Node.Service<Side>()("Side", {
    make: Effect.fnUntraced(function*({ read }: { readonly read: Session.MatchOf<typeof Cards> }) {
      const { id } = yield* Seat.Me, me = yield* asks
      yield* Node.connect(read.heard(Peeked), ({ card }) => Effect.sync(() => void heard.push(`seat ${id}: ${card}`)))
      return {
        id, hands: me(read.predicted(table => Effect.flatMap(table.hands, hands => Effect.forEach(hands, hand => orUnknown(hand.cards))))),
        counts: me(read.read(table => Effect.flatMap(table.hands, hands => Effect.forEach(hands, hand => hand.count)))),
        deck: me(read.read(table => table.deck)), fuse: me(read.read(table => table.fuse)), left: me(read.read(table => table.left))
      }
    })
  }) {}
  class HandView extends Node.Service<HandView>()("HandView", {
    make: Effect.fnUntraced(function*(hand: Node.Observed<typeof Hand>) {
      yield* Effect.void
      return { slot: hand.slot, cards: orUnknown(hand.cards), sure: orUnknown(Node.confirmed(hand.cards)), count: hand.count }
    })
  }) {}
  /** It is followed outside of the branches, and each one is in that of the seat whose hand it is. */
  class Mine extends Node.Service<Mine>()("Mine", {
    make: (hand: Node.Observed<typeof Hand>) => Effect.succeed({ cards: orUnknown(hand.cards) })
  }) {}
  class Couch extends Node.Service<Couch>()("Couch", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Cards", Cards)
      const sides = yield* Seat.each("Sides", Side, { in: match, props: () => ({ read: match }) })
      yield* Node.follow(Hand, HandView, { in: match })
      yield* Seat.follow(Hand, Mine, { in: match })
      yield* Node.connect(match.heard(Peeked), ({ card }) => Effect.sync(() => void heard.push(`all: ${card}`)))
      return {
        sides: sides.all, views: Node.all(HandView), mine: Node.all(Mine),
        together: match.read(table => Effect.flatMap(table.hands, hands => Effect.forEach(hands, hand => orUnknown(hand.cards)))),
        plain: match.read(table => Effect.flatMap(table.hands, hands => Effect.forEach(hands, hand => hand.cards)))
      }
    })
  }) {}
  const open = Effect.fnUntraced(function*(count: 1 | 2) {
    heard = []
    const story = yield* Story.run(page(Couch)).pipe(Effect.provide(seats(count)))
    yield* story.tick(3)
    for (let seat = 0; seat < count; seat++) yield* story.press(seat, Pad.Draw)
    yield* story.press(0, Pad.Draw)
    yield* story.tick(2)
    return story
  })
  const some = Option.some

  it.effect("shows each seat its own hand, and of the other how many cards it has", () => Effect.gen(function*() {
    const story = yield* open(2), sides = yield* story.read(couch => couch.sides)
    const hands = yield* Effect.forEach(sides, side => story.read(() => side.hands))
    const mine = Option.getOrThrow(hands[0]!), yours = Option.getOrThrow(hands[1]!)
    expect([mine[0]!.length, mine[1], yours[0], yours[1]!.length]).toEqual([2, "?", "?", 1])
    expect(yield* story.read(couch => Effect.flatMap(couch.mine, all => Effect.forEach(all, one => one.cards)))).toEqual([mine[0], yours[1]])
    for (const side of sides) {
      expect(yield* story.read(() => side.counts)).toEqual(some([2, 1]))
      // Nobody knows the deck or when the fuse ends, and everybody how many cards are left.
      expect(yield* story.read(() => Effect.all([side.deck, side.fuse, side.left]))).toEqual([Option.none(), Option.none(), some(2)])
    }
  }))

  it.effect("shows outside of the branches what everybody at the screen may know", () => Effect.gen(function*() {
    const story = yield* open(2)
    expect(yield* story.read(couch => couch.together)).toEqual(some(["?", "?"]))
    expect(yield* story.read(couch => couch.plain)).toEqual(Option.none())
    const views = () => story.read(couch => Effect.flatMap(couch.views, views => Effect.forEach(views, view => Effect.all([view.cards, view.sure, view.count]))))
    expect(yield* views()).toEqual([["?", "?", 2], ["?", "?", 1]])
    yield* story.press(1, Pad.Show)
    yield* story.tick(2)
    const [mine, yours] = yield* views()
    expect(mine).toEqual(["?", "?", 2])
    expect(yours![0]).toHaveLength(1)
    expect(yours![1]).toEqual(yours![0])
  }))

  it.effect("shows somebody who sits here alone their own hand everywhere", () => Effect.gen(function*() {
    const story = yield* open(1)
    expect(Option.getOrThrow(yield* story.read(couch => couch.together))[0]).toHaveLength(2)
    expect(Option.getOrThrow(yield* story.read(couch => couch.plain))[0]).toHaveLength(2)
    expect(yield* story.look(Hand, hand => hand.cards)).toHaveLength(2)
  }))

  it.effect("blends a value from the tick in which it comes to be known", () => Effect.gen(function*() {
    const seen: string[] = []
    class Shared extends Node.Service<Shared>()("Shared", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Cards", Cards)
        const cards = Effect.map(match.predicted(table =>
          Effect.flatMap(table.hands, ([hand]) => hand ? hand.cards : Effect.succeed([]))), Option.map(cards => cards.length))
        class First extends Node.Service<First>()("First", {
          make: (hand: Node.Observed<typeof Hand>) => Canvas.paint(() => orUnknown(Effect.zipWith(
            hand.cards, Node.between(hand.cards, (from, to) => [from.length, to.length]), (now, blend) => [now.length, ...blend]
          )).pipe(Effect.map(all => (seen.push(String(all)), null))))
        }) {}
        yield* Node.follow(Hand, First, { in: match })
        return { cards }
      })
    }) {}
    const view = Browser.surface(Shared, { size: [10, 10] })
    const story = yield* Story.run(view).pipe(Effect.provide([seats(2), Canvas.layer]))
    yield* story.tick(3)
    yield* story.press(0, Pad.Draw)
    yield* story.tick(2)
    story.paint(view, { alpha: 0.5 })
    yield* story.hold(0, Pad.Show, true)
    for (let i = 0; i < 2; i++) {
      yield* story.tick()
      story.paint(view, { alpha: 0.5 })
    }
    // Both hands are drawn each time, and the second one stays closed. The first was unknown at the tick before.
    const first = seen.filter((_, i) => i % 2 === 0)
    expect(seen.filter((_, i) => i % 2 === 1)).toEqual(["?", "?", "?"])
    expect(first).toEqual(["?", "1,1,1", "1,1,1"])
  }))

  it.effect("tells a message only to those who may hear it", () => Effect.gen(function*() {
    yield* open(2)
    expect(heard.map(it => it.slice(0, 6))).toEqual(["seat 0", "seat 1", "seat 0"])
    yield* open(1)
    expect(heard.map(it => it.slice(0, 4)).toSorted()).toEqual(["all:", "all:", "seat", "seat"])
  }))
})

/** Two scouts, and before each of them two posts, which a scout sees when it is near. */
class Rang extends Message.make("Rang", { post: Schema.Int }) {}
const Walk = Input.actions("Walk", { X: Input.axis(), Ring: Input.button(), Fell: Input.button() })
/** What a scout touches. */
class Reach extends Node.Service<Reach>()("Reach", {
  make: Effect.map(Body2D.area({ shape: Shape.circle(4), groups: Groups.make(2, 1) }), ({ touching }) => ({ touching }))
}) {}
/** It stands on the way of the first scout, and nobody knows of it. */
class Ghost extends Node.Service<Ghost>()("Ghost", {
  make: Effect.andThen(Known.only(Known.nobody), Body2D.make(Body.dynamic({ shape: Shape.box(1, 1), groups: Groups.make(1) }), { x: 2, y: 0 }))
}) {}
class Scout extends Node.Service<Scout>()("Scout", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
    yield* Sight2D.eye({ range: 5 })
    const body = yield* Body2D.make(Body.kinematic({ shape: Shape.circle(0.5), groups: Groups.make(2) }), { x: slot * 100, y: 0 })
    const target = yield* Node.state<Node.Ref | null>(null), aims = yield* Node.signal<Node.Ref | null>()
    const tells = yield* Node.signal<{ readonly aim: Node.Ref | null }>(), reach = yield* Reach.add("Reach")
    yield* Node.process(Effect.flatMap(Input.read(Walk), ({ X }) => body.pose.update(at => ({ ...at, x: at.x + X }))))
    yield* Node.connect(Player.anyone.pressed(Walk.Ring), () => Effect.flatMap(target.get, aim => Effect.andThen(aims.emit(aim), tells.emit({ aim }))))
    return { slot, at: body.pose.get, target, aims, tells, touches: reach.touching }
  })
}) {}
class Bell extends Node.Service<Bell>()("Bell", { make: Effect.map(Node.self, self => ({ self })) }) {}
class Post extends Node.Service<Post>()("Post", {
  make: Effect.fnUntraced(function*({ x, next }: { readonly x: number; readonly next: Node.Ref | null }) {
    yield* Known.only(Sight2D.near)
    yield* Body2D.make(Body.fixed({ shape: Shape.box(1, 1), groups: Groups.make(1) }), { x, y: 0 })
    const rang = yield* Node.signal<number>(), self = yield* Node.self, bell = yield* Bell.add("Bell")
    yield* Node.connect(Player.anyone.pressed(Walk.Ring), () => Effect.andThen(rang.emit(x), Node.announce(new Rang({ post: x }))))
    yield* Node.connect(Player.anyone.pressed(Walk.Fell), () => Effect.andThen(rang.emit(-x), Node.free))
    return { x, next, rang, self, bell: bell.self }
  })
}) {}
const Ghosts = Effect.flatMap(Node.group("Ghosts", Ghost), ghosts => Node.connect(Player.joined, ({ slot }) => slot === 0 ? ghosts.spawn() : Effect.void))
class Field extends Node.Service<Field>()("Field", {
  make: Effect.gen(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    const posts = yield* Node.group("Posts", Post), scouts = yield* Player.each("Scouts", Scout)
    yield* Ghosts
    yield* Node.connect(Player.joined, ({ slot }) => Effect.gen(function*() {
      const { self: next } = yield* posts.spawn({ x: slot * 100 + 12, next: null })
      const { bell } = yield* posts.spawn({ x: slot * 100 + 8, next })
      yield* Effect.flatMap(scouts.all, all => Effect.forEach(all, scout => scout.target.set(bell)))
    }))
    return {
      known: posts.known, all: posts.all, find: posts.find(post => post.x === 8), every: Node.all(Post),
      targets: Effect.flatMap(scouts.all, all => Effect.forEach(all, scout => scout.target.get)),
      touches: Effect.flatMap(scouts.all, all => Effect.forEach(all, scout => scout.touches)),
      ahead: (x: number) => Body2D.raycast({ x, y: 0 }, { x: 1, y: 0 }, 50, { groups: Groups.make(2, 1) })
    }
  })
}) {}
const Scouts = Node.simulation(Field, {
  input: [Walk], emits: [Rang], authority: "server",
  shows: { model: Schema.Array(Schema.Int), read: field => Effect.map(field.known, posts => posts.map(({ x }) => x)) }
})

describe("a page of a game that hides nodes", () => {
  let log: string[] = [], aims: string[] = []
  const note = (line: string) => Effect.sync(() => void log.push(line))
  class PostView extends Node.Service<PostView>()("PostView", {
    make: Effect.fnUntraced(function*(post: Node.Observed<typeof Post>) {
      const { id } = yield* Seat.Me
      yield* note(`${id} sees ${post.x}`)
      yield* Node.connect(post.rang, x => note(`${id} hears ${x}`))
      return { sees: `${id}: ${post.x}` }
    })
  }) {}
  class ScoutView extends Node.Service<ScoutView>()("ScoutView", {
    make: Effect.fnUntraced(function*(scout: Node.Observed<typeof Scout>) {
      const { id } = yield* Seat.Me
      yield* Node.connect(scout.aims, () => Effect.sync(() => void aims.push(`${id} of ${scout.slot}`)))
      yield* Node.connect(scout.tells, ({ aim }) => Effect.sync(() => void aims.push(`${id} of ${scout.slot} ${aim?.node ? "knows" : "wonders"}`)))
    })
  }) {}
  class Eyes extends Node.Service<Eyes>()("Eyes", {
    make: Effect.fnUntraced(function*({ match }: { readonly match: Session.MatchOf<typeof Scouts> }) {
      const { id } = yield* Seat.Me, me = yield* asks
      yield* Node.follow(Post, PostView, { in: match })
      yield* Node.follow(Scout, ScoutView, { in: match })
      yield* Node.connect(match.heard(Rang), ({ post }) => note(`${id} is told ${post}`))
      const read = <A>(what: (field: Context.Service.Shape<typeof Field>) => A | Effect.Effect<A, Known.Unknown, any>) => me(match.predicted(what))
      return {
        known: read(field => Effect.map(field.known, posts => posts.map(({ x }) => x))), all: read(field => field.all),
        nexts: read(field => Effect.map(field.known, posts => posts.map(({ next }) => next?.node === 0))),
        find: read(field => field.find), every: read(field => field.every), model: me(match.model),
        targets: read(field => field.targets), touches: read(field => field.touches), ahead: read(field => field.ahead(id * 100))
      }
    })
  }) {}
  class Screen extends Node.Service<Screen>()("Screen", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Scouts", Scouts)
      const eyes = yield* Seat.each("Eyes", Eyes, { in: match, props: () => ({ match }) })
      return { eyes: eyes.all, model: match.model, views: Effect.map(Node.all(PostView), views => views.map(({ sees }) => sees)) }
    })
  }) {}
  const walks = (left: string, right: string, ring: string) =>
    ({ controls: [Input.bind(Walk, { X: [Input.keys(left, right)], Ring: [Input.key(ring)], Fell: [] })] as const })
  const open = Effect.suspend(() => {
    log = []
    aims = []
    return Story.run(page(Screen))
  }).pipe(Effect.provide(Input.layerSeats([walks("KeyA", "KeyD", "KeyR"), walks("KeyJ", "KeyL", "KeyP")])))
  const walk = Effect.fnUntraced(function*(story: Effect.Success<typeof open>, seat: number, x: number, ticks: number) {
    yield* story.hold(seat, Walk.X, x)
    yield* story.tick(ticks)
    yield* story.hold(seat, Walk.X, 0)
    yield* story.tick(3)
  })

  it.effect("follows a node for each seat that sees it, while it does", () => Effect.gen(function*() {
    const story = yield* open
    yield* story.tick(4)
    expect(log).toEqual([])
    yield* walk(story, 0, 1, 4)
    expect(log).toEqual(["0 sees 8"])
    yield* walk(story, 1, 1, 4)
    expect(log).toEqual(["0 sees 8", "1 sees 108"])
    expect(yield* story.read(screen => screen.views)).toEqual(["0: 8", "1: 108"])
    yield* walk(story, 0, -1, 4)
    expect(yield* story.read(screen => screen.views)).toEqual(["1: 108"])
    yield* walk(story, 0, 1, 4)
    expect(log.slice(2)).toEqual(["0 sees 8"])
  }).pipe(Effect.provide(Jolt2D.layer)))

  it.effect("hears only what it sees", () => Effect.gen(function*() {
    const story = yield* open
    yield* story.tick(4)
    yield* story.press(0, Walk.Ring)
    yield* story.tick(3)
    expect(log).toEqual([])
    yield* walk(story, 1, 1, 4)
    yield* story.press(0, Walk.Ring)
    yield* story.tick(3)
    expect(log.toSorted()).toEqual(["1 hears 108", "1 is told 108", "1 sees 108"])
    // Both scouts are in sight. What they aim at is the bell of a post that only the second one sees.
    expect(aims.filter(it => !it.includes("wonders")).toSorted()).toEqual(["1 of 0", "1 of 0 knows", "1 of 1", "1 of 1 knows"])
    // The first one hears that they aim, both times, and not at what.
    expect(aims.filter(it => it.startsWith("0")).toSorted()).toEqual(Array.from(["0 of 0 wonders", "0 of 1 wonders"], it => [it, it]).flat())
  }).pipe(Effect.provide(Jolt2D.layer)))

  it.effect("hears a node as it ends, and none that has just gone out of sight", () => Effect.gen(function*() {
    const story = yield* open
    yield* story.tick(4)
    yield* walk(story, 1, 1, 4)
    yield* walk(story, 0, 1, 4)
    log = []
    // After two steps back the post is too far away, and it rings in that very tick.
    yield* story.hold(0, Walk.X, -1)
    yield* story.tick()
    yield* story.press(0, Walk.Ring)
    yield* story.hold(0, Walk.X, 0)
    yield* story.press(1, Walk.Fell)
    yield* story.tick(3)
    expect(log.filter(it => it.includes("hears"))).toEqual(["1 hears 108", "1 hears -108"])
  }).pipe(Effect.provide(Jolt2D.layer)))

  it.effect("gives those it knows, and says that all of them are unknown", () => Effect.gen(function*() {
    const story = yield* open
    yield* story.tick(4)
    yield* walk(story, 0, 1, 4)
    const [mine, yours] = yield* story.read(screen => screen.eyes)
    const ask = (side: typeof mine) => story.read(() => Effect.all([side!.known, side!.model, side!.all, side!.every]))
    expect(yield* ask(mine)).toEqual([Option.some([8]), Option.some([8]), Option.none(), Option.none()])
    // This one has never seen a post, so there are none for it.
    expect(yield* ask(yours)).toEqual([Option.some([]), Option.some([]), Option.some([]), Option.some([])])
    expect(yield* story.read(() => mine!.nexts)).toEqual(Option.some([true]))
    yield* walk(story, 0, 1, 4)
    expect(yield* ask(mine)).toEqual([Option.some([12, 8]), Option.some([12, 8]), Option.none(), Option.none()])
    expect(yield* story.read(() => mine!.nexts)).toEqual(Option.some([false, false]))
    // The first post refers to the second one. It is no other post now that this one is in sight.
    expect(log).toEqual(["0 sees 8", "0 sees 12"])
    // One that is found is the one, and only when none is found may there still be another.
    expect(Option.isSome(Option.flatten(yield* story.read(() => mine!.find)))).toBe(true)
    expect(yield* story.read(() => yours!.find)).toEqual(Option.some(Option.none()))
    // The screen belongs to both, and there is no post that both see.
    expect(yield* story.read(screen => screen.model)).toEqual(Option.some([]))
  }).pipe(Effect.provide(Jolt2D.layer)))

  it.effect("has no way to a node that it does not know, by a reference or by a ray", () => Effect.gen(function*() {
    const story = yield* open
    yield* story.tick(4)
    yield* walk(story, 0, 1, 4)
    const [mine, yours] = yield* story.read(screen => screen.eyes)
    const targets = (side: typeof mine) => Effect.map(story.read(() => side!.targets), Option.getOrThrow)
    // All scouts look for the bell of the last post, which is the one at 108.
    expect(yield* targets(mine)).toEqual([{ node: 0 }, { node: 0 }])
    // The first one touches a ghost and a post, and the ray meets the ghost before the post.
    const touched = Option.getOrThrow(yield* story.read(() => mine!.touches))
    expect(touched.map(those => those.length)).toEqual([1, 0])
    expect(Option.flatten(yield* story.read(() => mine!.ahead)).pipe(Option.map(({ node }) => node))).toEqual(Option.some(touched[0]![0]))
    const hit = (side: typeof mine) => Effect.map(story.read(() => side!.ahead), found => Option.isSome(Option.flatten(found)))
    expect(yield* hit(mine)).toBe(true)
    expect(yield* hit(yours)).toBe(false)
    yield* walk(story, 1, 1, 4)
    expect((yield* targets(yours)).every(it => it!.node > 0)).toBe(true)
    expect(yield* hit(yours)).toBe(true)
  }).pipe(Effect.provide(Jolt2D.layer)))
})

describe("the part of a commit", () => {
  it.effect("keeps the secret of a node that has ended, and needs no physics for bodies it does not have", () => Effect.gen(function*() {
    class Fuse extends Node.Service<Fuse>()("Fuse", {
      make: Effect.gen(function*() {
        yield* Node.state("live", { known: Known.nobody })
        yield* Node.after("1 millis", Node.free)
      })
    }) {}
    class Mole extends Node.Service<Mole>()("Mole", {
      make: Effect.andThen(Known.only(Known.nobody), Body2D.make(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 }))
    }) {}
    class Den extends Node.Service<Den>()("Den", {
      make: Effect.gen(function*() {
        yield* Fuse.add("Fuse")
        const moles = yield* Node.group("Moles", Mole)
        yield* Node.connect(Player.joined, () => moles.spawn())
        return { deep: true }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Den, { authority: "server" }))
    story.tick(3)
    const part = new Part(() => ["0"]).of(story.state.game as unknown as View<unknown>), fuse = part.image.root.children[0]!
    expect([fuse.type, fuse.freed, fuse.cells[0]]).toEqual(["Fuse", true, unseen])
    expect(part.read(den => den as object)).toEqual({ deep: true })
    expect(nodesOf(part).some(({ kind }) => kind.key === "Mole")).toBe(false)
  }).pipe(Effect.provide(Jolt2D.layer)))

  const roster = Array.from({ length: 8 }, (_, slot) => Player.Id.make(String(slot)))
  /** Drive a few seconds of tanks, and look at every tick. */
  const play = (ticks: number, look: (game: View<unknown>, tick: number) => void, after = () => {}) => Effect.gen(function*() {
    const running = program(Shooter as never, { services: yield* Effect.context<never>(), props: { squad: 2 } })
    let state = running.start(present(roster), 7)
    for (let tick = 1; tick <= ticks; tick++) {
      state = running.tick(state, {
        players: present(roster),
        frames: Object.fromEntries(roster.map((id, slot) => [id, {
          groups: [], actions: {
            [Drive.Gas.id]: 1, [Drive.Steer.id]: Math.sin(tick / 40 + slot), [Drive.Fire.id]: { held: true, pressed: tick % 20 === slot }
          }
        }]))
      })
      look(state.game as View<unknown>, tick)
    }
    after()
  }).pipe(Effect.provide(Jolt2D.layer)) as Effect.Effect<void>
  const nodesOf = (view: View<unknown>) => view.tree.lease(view).nodes()
  const team = (slot: number) => Math.floor(slot / 2)

  it.effect("has every value that a player may know as it is, and no other one", () => {
    const parts = roster.map(id => new Part(() => [id])), met = { hidden: 0, unseen: 0, shells: 0, enemies: 0 }
    return play(150, game => {
      const all = new Map(nodesOf(game).map(node => [node.id, { node, cells: [...node.cells], children: node.children.length }]))
      const eyes = [...all.values()].filter(({ node }) => node.kind.key === "Tank").map(({ node }) => ({ slot: node.owner!.slot, at: node.place!.own() as Node2D.Pose }))
      roster.forEach((_, slot) => {
        const known = new Map(nodesOf(parts[slot]!.of(game)).map(node => [node.id, node]))
        const reaches = (node: Live) => {
          const at = node.place!.own() as Node2D.Pose
          return eyes.some(eye => team(eye.slot) === team(slot) && Math.hypot(eye.at.x - at.x, eye.at.y - at.y) <= 22)
        }
        for (const [id, { node, cells }] of all) {
          const there = known.get(id), kind = node.kind.key
          if (!there) {
            met.hidden++
            // Whoever is on the team is known, and what no wall hides has to be too far away.
            expect(kind === "Shell" || kind === "Tank" && team(node.owner!.slot) !== team(slot)).toBe(true)
            continue
          }
          if (kind === "Shell" || kind === "Tank") expect(reaches(node)).toBe(true)
          if (kind === "Shell") met.shells++
          const enemy = kind === "Tank" && team(node.owner!.slot) !== team(slot)
          if (enemy) met.enemies++
          const secret = there.cells.flatMap((cell, at) => cell === unseen ? [at] : [])
          met.unseen += secret.length
          // The ammunition of an enemy, and how long a shell still flies.
          expect(secret).toHaveLength(enemy || kind === "Shell" ? 1 : 0)
          there.cells.forEach((cell, at) => { if (cell !== unseen && cell !== cells[at]) expect(cell).toEqual(cells[at]) })
        }
        expect([...known.keys()].filter(id => !all.has(id))).toEqual([])
      })
    }, () => { for (const [what, count] of Object.entries(met)) expect(count, what).toBeGreaterThan(0) })
  })

  it.effect("is the same whichever commit is asked first", () => {
    const views: View<unknown>[] = [], player = [roster[0]!]
    const told = (view: View<unknown>) => JSON.stringify(nodesOf(view).map(({ id, cells, props }) => ({ id, cells, props })))
    return play(60, game => { views.push(game) }, () => {
      const forth = new Part(() => player), back = new Part(() => player)
      const answers = views.map(view => told(forth.of(view)))
      expect(views.toReversed().map(view => told(back.of(view))).toReversed()).toEqual(answers)
      expect(views.map(view => told(forth.of(view)))).toEqual(answers)
      expect(new Set(answers).size).toBeGreaterThan(30)
    })
  })

  it.effect("goes with whoever is asked for", () => {
    let players = [roster[0]!]
    const part = new Part(() => players), tanks = (view: View<unknown>) => nodesOf(part.of(view)).filter(({ kind }) => kind.key === "Tank").length
    return play(2, (game, tick) => {
      if (tick < 2) return
      const alone = tanks(game)
      players = [roster[0]!, roster[7]!]
      const both = tanks(game)
      // Nobody is there for whom nothing but what all may know is left.
      players = []
      expect([alone > both, both, tanks(game)]).toEqual([true, 0, 0])
      players = [roster[0]!]
      expect(tanks(game)).toBe(alone)
    })
  })
})

it.effect("shows a view that there are none yet of a class that hides nothing", () => Effect.gen(function*() {
  class Shell extends Node.Service<Shell>()("Shell", { make: Effect.void }) {}
  class Tank extends Node.Service<Tank>()("Tank", {
    make: Effect.gen(function*() {
      const shells = yield* Node.group("Shells", Shell)
      yield* Node.after("100 millis", shells.spawn())
      return { flying: Effect.map(shells.all, all => all.length) }
    })
  }) {}
  class Range extends Node.Service<Range>()("Range", { make: Effect.asVoid(Player.each("Tanks", Tank)) }) {}
  const shown: number[] = []
  class TankView extends Node.Service<TankView>()("TankView", {
    make: (tank: Node.Observed<typeof Tank>) => Node.process(Effect.map(tank.flying, flying => { shown.push(flying) }))
  }) {}
  class Screen extends Node.Service<Screen>()("Screen", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Match", Node.simulation(Range, { authority: "server" }))
      yield* Node.follow(Tank, TankView, { in: match })
    })
  }) {}
  const story = yield* Story.run(page(Screen))
  yield* story.tick(12)
  expect([shown[0], shown.at(-1)]).toEqual([0, 1])
}).pipe(Effect.scoped, Effect.provide(Input.layerSeats([keys("KeyA", "KeyB")]))))
