/** A zone of a large world. A page has what is near its hero, and what a monster drops is decided by the room alone. */
import { Effect, Option, Random } from "effect"
import { Input, Known, Node, Node2D, Player } from "arcadekit"
import { Sight2D, Spatial2D } from "arcadekit/spatial"

export const Walk = Input.actions("Walk", { X: Input.axis({ steps: 100 }), Y: Input.axis({ steps: 100 }) })
export const Fight = Input.actions("Fight", { Strike: Input.button() })

type Vec = { readonly x: number; readonly y: number }
const apart = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
const towards = (from: Vec, to: Vec, step: number) => {
  const d = apart(from, to)
  return d <= step ? { x: to.x, y: to.y, angle: 0 } : { x: from.x + (to.x - from.x) / d * step, y: from.y + (to.y - from.y) / d * step, angle: 0 }
}

class World extends Node.Contract<World, {
  /** Whatever stands close to a blow is hurt. */
  readonly strike: (from: Vec) => Effect.Effect<void>
}>()("World") {}

class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.fnUntraced(function*({ gap }: { readonly gap: number }) {
    const { slot } = yield* Player.Me
    yield* Sight2D.eye({ range: 25 })
    yield* Known.only(Sight2D.near)
    yield* Spatial2D.member()
    const at = yield* Node2D.place({ x: (slot % 10 - 4.5) * gap, y: (Math.floor(slot / 10) - 4.5) * gap })
    const health = yield* Node.state(100), bag = yield* Node.state([] as readonly string[], { known: Known.owner })
    yield* Node.process(Effect.gen(function*() {
      const { X, Y } = yield* Input.read(Walk), dt = yield* Node.delta
      if (X !== 0 || Y !== 0) yield* at.update(p => ({ ...p, x: p.x + X * 6 * dt, y: p.y + Y * 6 * dt }))
    }))
    yield* Node.connect(Input.pressed(Fight.Strike), () => Effect.gen(function*() { yield* (yield* World).strike(yield* at.get) }))
    return {
      at: at.get, health: health.get, bag: bag.get, hurt: health.update(n => Math.max(0, n - 1)),
      take: (item: string) => bag.update(items => [...items, item])
    }
  })
}) {}

class Monster extends Node.Service<Monster>()("Monster", {
  make: Effect.fnUntraced(function*(home: Node2D.Pose) {
    yield* Known.only(Sight2D.near)
    const at = yield* Node2D.place(home), health = yield* Node.state(30), to = yield* Node.state<Vec>({ x: home.x, y: home.y })
    const bite = yield* Node.timer("1 second")
    yield* Node.every("3 seconds", Effect.gen(function*() {
      yield* to.set({ x: home.x + (yield* Random.nextBetween(-8, 8)), y: home.y + (yield* Random.nextBetween(-8, 8)) })
    }))
    yield* Node.process(Effect.gen(function*() {
      const here = yield* at.get, dt = yield* Node.delta, near = yield* Spatial2D.nearest(Hero, { within: 10 })
      if (Option.isSome(near) && near.value.distance < 1.5) {
        if ((yield* bite.left) > 0) return
        yield* bite.start()
        return yield* near.value.part.hurt
      }
      yield* at.set(towards(here, Option.isSome(near) ? near.value.pose : yield* to.get, 3 * dt))
    }))
    const hurt = yield* Node.signal<number>()
    yield* Node.connect(hurt, Effect.fnUntraced(function*(by) {
      yield* health.update(n => n - by)
      if ((yield* health.get) > 0) return
      yield* Known.server(Effect.gen(function*() {
        const here = yield* at.get, item = (yield* Random.next) < 0.5 ? "gem" : "hide"
        for (const hero of yield* Node.all(Hero)) if (apart(here, yield* hero.at) < 5) yield* hero.take(item)
      }))
      yield* health.set(30)
      yield* at.set(home)
    }))
    return { at: at.get, hurt: hurt.emit }
  })
}) {}

const Zone = Node.implement(World, {
  make: Effect.fnUntraced(function*({ monsters, gap }: { readonly monsters: number; readonly gap: number }) {
    const pack = yield* Node.group("Monsters", Monster), heroes = yield* Player.each("Heroes", Hero, { props: () => ({ gap }) })
    const side = Math.ceil(Math.sqrt(monsters)), spot = (n: number) => (n + 0.5) * 300 / side - 150
    for (let i = 0; i < monsters; i++) yield* pack.spawn({ x: spot(i % side), y: spot(Math.floor(i / side)), angle: 0 })
    return {
      heroes: heroes.known, monsters: pack.known,
      strike: Effect.fnUntraced(function*(from: Vec) {
        for (const monster of yield* pack.known) if (apart(from, yield* monster.at) < 3) yield* monster.hurt(10)
      })
    }
  })
})
export const ZoneGame = Node.simulation(Zone, { input: [Walk, Fight], players: 100, authority: "server", shares: [Walk] })
