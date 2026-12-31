/** Games with `authority: "server"`, for the tests of what a player may know: a card table, and tanks in fog. */
import { Effect, Option, Random, Schema } from "effect"
import { Input, Known, Message, Node, type Node2D, Player } from "arcadekit"
import { Body, Body2D, Groups, Shape } from "arcadekit/physics/2d"
import { Sight2D } from "arcadekit/spatial"

export const Pad = Input.actions("Pad", { Draw: Input.button(), Show: Input.button() })
export class Peeked extends Message.make("Peeked", { card: Schema.Int }) {}

export class Table extends Node.Contract<Table, { readonly take: Effect.Effect<number | undefined, Known.Unknown> }>()("Table") {}
export class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me, open = yield* Node.state(false)
    const cards = yield* Node.state([] as readonly number[], {
      known: Effect.flatMap(open.get, open => open ? Known.everybody : Known.owner)
    })
    const count = yield* Known.reveal(Effect.map(cards.get, cards => cards.length))
    yield* Node.connect(Input.pressed(Pad.Draw), () => Known.wait(Effect.gen(function*() {
      const card = yield* (yield* Table).take
      if (card === undefined) return
      yield* cards.update(cards => [...cards, card])
      yield* Node.announce(new Peeked({ card }), { known: Known.owner })
    })))
    yield* Node.connect(Input.pressed(Pad.Show), () => open.set(true))
    return { slot, cards: cards.get, count }
  })
}) {}
const CardTable = Node.implement(Table, {
  make: Effect.gen(function*() {
    const deck = yield* Node.state<readonly number[]>(yield* Random.shuffle([1, 2, 3, 4, 5]), { known: Known.nobody })
    const left = yield* Known.reveal(Effect.map(deck.get, deck => deck.length))
    const over = yield* Node.state(false), fuse = yield* Node.timer("100 millis", over.set(true), { known: Known.nobody })
    yield* Node.connect(Player.joined, () => fuse.start())
    const hands = yield* Player.each("Hands", Hand)
    return {
      take: Effect.gen(function*() {
        const [top, ...rest] = yield* deck.get
        yield* deck.set(rest)
        return top
      }),
      deck: deck.get, left, over: over.get, hands: hands.all, fuse: fuse.left
    }
  })
})
export const Cards = Node.simulation(CardTable, { input: [Pad], emits: [Peeked], authority: "server" })

/** A page has its own team, and those enemies that somebody on the team can see. */
export const Drive = Input.actions("Drive", {
  Steer: Input.axis({ steps: 100 }), Gas: Input.axis({ steps: 100 }), Fire: Input.button()
})
export class Wrecked extends Message.make("Wrecked", { player: Schema.String }) {}

const Walls = 1, Movers = 2
const wall = (width: number, height: number) => Body.fixed({ shape: Shape.box(width, height), groups: Groups.make(Walls) })
const hull = Body.dynamic({
  shape: Shape.box(1.6, 1), linearDamping: 2, angularDamping: 4, restitution: 0.2, groups: Groups.make(Movers)
})
const round = Body.dynamic({ shape: Shape.circle(0.15), ccd: true, density: 0.2, groups: Groups.make(Movers) })
const inSight = Sight2D.seen({ past: Groups.make(Movers, Walls) })

class Match extends Node.Contract<Match, {
  readonly shoot: (from: Node2D.Pose, by: Node.Ref) => Effect.Effect<void>
}>()("Match") {}

export class Tank extends Node.Service<Tank>()("Tank", {
  make: Effect.fnUntraced(function*({ squad }: { readonly squad: number }) {
    const { id, slot } = yield* Player.Me, team = Math.floor(slot / squad)
    const mates = Known.those(player => Math.floor(player.slot / squad) === team)
    yield* Sight2D.eye({ range: 22, for: mates })                 // what this tank sees, its team knows
    yield* Known.only(inSight)                                    // the tank is on a page only if that player sees it
    const start = home(slot), body = yield* Body2D.make(hull, start)
    const health = yield* Node.state(3)
    const shells = yield* Node.state(20, { known: mates })        // an enemy who sees the tank does not see this
    const loading = yield* Node.timer("250 millis")

    yield* Node.process(Effect.gen(function*() {
      const { Steer, Gas } = yield* Input.read(Drive), { angle } = yield* body.pose.get
      yield* body.push({ x: Math.cos(angle) * Gas * 0.5, y: Math.sin(angle) * Gas * 0.5, angular: Steer * 0.06 })
    }))
    yield* Node.connect(Input.pressed(Drive.Fire), () => Known.wait(Effect.gen(function*() {
      if ((yield* shells.get) === 0 || (yield* loading.left) > 0) return
      yield* shells.update(n => n - 1)
      yield* loading.start()
      yield* (yield* Match).shoot(yield* body.pose.get, yield* Node.self)
    })))
    yield* Node.every("2 seconds", Known.wait(shells.update(n => Math.min(20, n + 1))))
    const hit = yield* Node.signal()
    yield* Node.connect(hit, Effect.fnUntraced(function*() {
      yield* health.update(n => n - 1)
      if ((yield* health.get) > 0) return
      yield* Node.announce(new Wrecked({ player: id }))
      yield* health.set(3)
      yield* body.pose.set(start)
    }))
    return { id, team, pose: body.pose.get, health: health.get, shells: shells.get, hit: hit.emit() }
  })
}) {}

export class Shell extends Node.Service<Shell>()("Shell", {
  make: Effect.fnUntraced(function*({ by }: { readonly by: Node.Ref }) {     // props are known to whoever sees the shell
    yield* Known.only(inSight)
    const body = yield* Body2D.make(round, { x: 0, y: 0 })
    yield* Node.connect(body.entered, Effect.fnUntraced(function*(other) {
      if (other.node === by.node) return
      const tank = yield* Node.part(other, Tank)
      if (Option.isSome(tank)) yield* tank.value.hit
      yield* Node.free
    }))
    const spent = yield* Node.timer("1.5 seconds", Node.free, { known: Known.nobody })   // its age would tell where it came from
    return {
      pose: body.pose.get,
      launch: Effect.fnUntraced(function*(from: Node2D.Pose) {
        yield* body.pose.set(from)
        yield* body.velocity.set({ x: Math.cos(from.angle) * 30, y: Math.sin(from.angle) * 30, angular: 0 })
        yield* spent.start()
      })
    }
  })
}) {}

class Wall extends Node.Service<Wall>()("Wall", {
  make: ({ x, y, width, height }: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }) =>
    Body2D.make(wall(width, height), { x, y })
}) {}

const Arena = Node.implement(Match, {
  make: Effect.fnUntraced(function*({ squad }: { readonly squad: number }) {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    const shells = yield* Node.group("Shells", Shell), walls = yield* Node.group("Walls", Wall)
    for (const at of plan) yield* walls.spawn(at)
    const tanks = yield* Player.each("Tanks", Tank, { props: () => ({ squad }) })
    return { shoot: (from, by) => Effect.flatMap(shells.spawn({ by }), shell => shell.launch(from)), tanks: tanks.known, shells: shells.known }
  })
})
export const Shooter = Node.simulation(Arena, { input: [Drive], emits: [Wrecked], players: 64, authority: "server", shares: [Drive] })
/** The same, where nobody is told how the others steer. */
export const Alone = Node.simulation(Arena, { input: [Drive], emits: [Wrecked], players: 64, authority: "server" })

/** Tanks start on a grid of 8 by 8, and walls stand between them. */
const Size = 160, cell = Size / 8
const home = (slot: number) => ({ x: (slot % 8 + 0.5) * cell - Size / 2, y: (Math.floor(slot / 8) + 0.5) * cell - Size / 2, angle: slot * 2.4 })
const plan = [
  ...[-1, 1].flatMap(side => [
    { x: side * Size / 2, y: 0, width: 2, height: Size }, { x: 0, y: side * Size / 2, width: Size, height: 2 }
  ]),
  ...Array.from({ length: 49 }, (_, i) => ({
    x: (i % 7 + 1) * cell - Size / 2, y: (Math.floor(i / 7) + 1) * cell - Size / 2, width: i % 2 ? 12 : 1.5, height: i % 2 ? 1.5 : 12
  }))
]
