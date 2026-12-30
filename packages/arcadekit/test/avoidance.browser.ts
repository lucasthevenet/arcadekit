/** A crowd that goes both ways between pillars, with a player in it. Every engine has to move it by the same bits. */
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Avoidance, Nav } from "arcadekit/navigation"
import { Snapshot } from "arcadekit/replay"

const map = Nav.grid(Array.from({ length: 13 }, (_, y) => Array.from({ length: 24 }, (_, x) => x % 4 === 2 && x > 4 && x < 20 && y % 3 === 1 ? 0 : 1)))

class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ start, goal, radius, speed }: {
    readonly start: Vec2.Vec2; readonly goal: Vec2.Vec2; readonly radius: number; readonly speed: number
  }) {
    const place = yield* Node2D.place(start), unit = yield* Avoidance.unit({ radius })
    const search = (from: Vec2.Vec2) => Nav.findPath(map, from, goal, { radius })
    const route = yield* Node.state(search(start)), arrived = yield* Node.state(false)
    yield* Node.process(Effect.gen(function*() {
      const found = yield* route.get, at = yield* place.get, delta = yield* Node.delta
      if (found._tag !== "Found") return
      const step = yield* unit.follow(found.path, { speed, map })
      if (step.lost) yield* route.set(search(at))
      yield* arrived.set(step.arrived)
      yield* place.set({ ...at, x: at.x + step.velocity.x * delta, y: at.y + step.velocity.y * delta })
    }))
    return { arrived: arrived.get }
  })
}) {}

class Player extends Node.Service<Player>()("Player", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 4, y: -3 })
    yield* Avoidance.unit({ radius: 0.4 })
    yield* Node.process(Effect.flatMap(Node.delta, delta => place.update(at => ({ ...at, x: at.x + 0.7 * delta, y: at.y + 1.1 * delta }))))
  })
}) {}

class Street extends Node.Service<Street>()("Street", {
  make: Effect.gen(function*() {
    const all: { readonly arrived: Effect.Effect<boolean> }[] = []
    yield* Player.add("player")
    for (let i = 0; i < 24; i++) {
      const left = i % 2 === 0, near = 1 + i % 4, far = 22 - i % 4, y = Math.floor(i / 4) * 2 + 1
      all.push(yield* Walker.add(`walker${i}`, {
        start: Vec2.make(left ? near : far, y), goal: Vec2.make(left ? far : near, 12 - y),
        radius: 0.25 + i % 5 * 0.04, speed: 1.5 + i % 7 * 0.2
      }))
    }
    return { arrived: Effect.map(Effect.all(all.map(({ arrived }) => arrived)), all => all.filter(Boolean).length) }
  })
}) {}

export const crowd = () => Effect.runSync(Effect.scoped(Effect.gen(function*() {
  const session = yield* Session.run(Node.simulation(Street)), hashes: string[] = []
  for (let i = 1; i <= 1500; i++) {
    yield* session.tick()
    if (i % 100 === 0) hashes.push(Snapshot.hash(session.checkpoint()))
  }
  return { arrived: session.read(street => street.arrived), hashes }
})))
