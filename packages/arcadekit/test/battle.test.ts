/** PROTOTYPE: a page that follows the nodes of a game and is told only of those that its players see. */
import { Effect, Layer } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Node2D, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { Battle, Hand, Score, Soldier, WalkKeys } from "./fixtures/battle/battle-nodes.ts"
import { battle, BattleGame, looked } from "./fixtures/battle/battle-rules.ts"

// ---- The page. It knows the contracts, and not whether the match is here or in a room.
class Fighter extends Node.Service<Fighter>()("Fighter", {
  make: Effect.fnUntraced(function*(soldier: Node.Observed<typeof Soldier>) {
    const age = yield* Node.state(0), at = yield* Node.state(NaN)
    yield* Node.process(age.update(n => n + 1))
    yield* Node.process(Effect.flatMap(Node2D.pose, ({ x }) => at.set(x)))
    return { health: soldier.health, cooldown: soldier.cooldown, at: at.get, age: age.get }
  })
}) {}
class Cards extends Node.Service<Cards>()("Cards", {
  make: (hand: Node.Observed<typeof Hand>) => Effect.succeed({ cards: hand.cards })
}) {}
class Board extends Node.Service<Board>()("Board", {
  make: (score: Node.Observed<typeof Score>) => Effect.succeed({ round: score.round })
}) {}
class Screen extends Node.Service<Screen>()("Screen", {
  make: Effect.fnUntraced(function*({ at, view, props, playing }: {
    readonly at: Session.Place; readonly view: typeof battle; readonly props: Setup; readonly playing?: readonly Seat.Id[]
  }) {
    const match = yield* Replica.add("Match", view, { at, props, ...(playing && { playing: Effect.succeed(playing) }) })
    yield* Node.follow(Score, Board, { in: match })
    yield* Node.follow(Soldier, Fighter, { in: match })
    yield* Seat.follow(Hand, Cards, { in: match })
    const all = <A extends object>(nodes: Effect.Effect<readonly A[], never, Node.Current>, pick: (one: A) => Effect.Effect<unknown>) => Effect.flatMap(nodes, Effect.forEach(pick))
    return {
      fighters: all(Node.all(Fighter), ({ health, cooldown, at, age }) => Effect.all([at, health, cooldown, age])),
      hands: all(Node.all(Cards), ({ cards }) => cards), rounds: all(Node.all(Board), ({ round }) => round)
    }
  })
}) {}
class Open extends Node.Service<Open>()("Open", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", BattleGame, { props: still })
    yield* Node.follow(Soldier, Fighter, { in: match })
    return { seen: Effect.flatMap(Node.all(Fighter), Effect.forEach(({ at, cooldown }) => Effect.all([at, cooldown]))) }
  })
}) {}
const OpenView = Browser.node(Open, h => h.main())
const ScreenView = Browser.node(Screen, h => h.main())

interface Setup { readonly xs: readonly number[]; readonly steps: readonly number[]; readonly cooldowns: readonly number[]; readonly mines: number }
const still: Setup = { xs: [0, 500, 10, 900], steps: [0, 0, 0, 0], cooldowns: [3, 4, 5, 6], mines: 0 }
const alone = Layer.succeed(Session.Transport)(Session.Transport.of({ connect: () => Effect.die("no room") }))
const settle = Effect.gen(function*() { for (let i = 0; i < 12; i++) yield* Effect.yieldNow })
type Cell = readonly [x: number, health: number, cooldown: number | undefined, age: number]

/** A room with these pages, which each have one player, two or only watch. What goes down each link is written down. */
const night = (props: Setup, beats: number, pages: readonly (0 | 1 | 2)[] = [1, 1, 1, 1]) => Effect.gen(function*() {
  const room = yield* Effect.orDie(Room.open(BattleGame, { name: "field", seed: props.mines + 1, props, shows: battle })), scope = yield* Effect.scope
  const all: { readonly page: Story.Local<any>; readonly sent: string[] }[] = []
  const beat = Effect.gen(function*() {
    for (const { page } of all) yield* Effect.orDie(page.tick() as Effect.Effect<void>)
    yield* settle
    yield* Effect.orDie(room.advance)
    yield* settle
  })
  for (const seats of pages) {
    const sent: string[] = []
    const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
      connect: () => Effect.gen(function*() {
        const [here, there] = yield* Transport.pair({ capacity: 512 })
        const tapped: Transport.Connection = { ...there, send: packet => Effect.suspend(() => {
          sent.push(String(packet).replace(/"stream":"[^"]+"/, ""))
          return there.send(packet)
        }) }
        yield* Effect.forkIn(Effect.ignore(Effect.flatMap(Room.greet(tapped), caller => room.admit(caller, { players: Math.max(1, seats) }))), scope)
        return here
      })
    }))
    const page = yield* Story.run(ScreenView, {
      props: { at: Session.room("field"), view: battle, props, ...(seats === 0 && { playing: [] }) }
    }).pipe(Effect.provide([seats === 2 ? Input.layerSeats([{ controls: [WalkKeys], pad: 0 }, { controls: [WalkKeys], pad: 1 }]) : Input.layer(WalkKeys), layer]))
    all.push({ page: page as never, sent })
    for (let i = 0; i < 3; i++) yield* beat
  }
  for (const { sent } of all) sent.length = 0
  const history: (readonly (readonly Cell[])[])[] = []
  for (let i = 0; i < beats; i++) {
    yield* beat
    history.push(yield* Effect.forEach(all, ({ page }) => page.read((screen: any) => screen.fighters)) as Effect.Effect<never>)
  }
  const last = (at: number, what: "fighters" | "hands" | "rounds") => all[at]!.page.read((screen: any) => screen[what]) as Effect.Effect<readonly any[]>
  return { all, history, last }
})

describe("nodes that a page is told of", () => {
  it.effect("are followed as those of a game, with what its player may know", () => Effect.gen(function*() {
    const { last } = yield* night(still, 20)
    const ada = (yield* last(0, "fighters")) as readonly Cell[]
    expect(ada.map(([x, health, cooldown]) => [x, health, cooldown])).toEqual([[0, 100, 3], [10, 100, 5]])
    expect(yield* last(0, "rounds")).toEqual([1])
    const hands = yield* Effect.forEach([0, 1, 2, 3], at => last(at, "hands"))
    expect(hands.map(hand => hand.length)).toEqual([1, 1, 1, 1])
    expect(new Set(hands.map(([cards]) => cards[0])).size).toBe(4)
  }).pipe(Effect.scoped))

  it.effect("come when they are seen, without what is held back, and go when they are not", () => Effect.gen(function*() {
    const { history } = yield* night({ ...still, xs: [0, 120, 10, 900], steps: [0, -3, 0, 0] }, 60)
    const seen = history.map(row => row[0]!)
    const enemy = seen.map(all => all.find(([, , cooldown]) => cooldown === undefined))
    expect(enemy[0]).toBeUndefined()
    expect(enemy.at(-1)).toBeUndefined()
    const there = enemy.flatMap(one => one ? [one] : [])
    expect(there.length).toBeGreaterThan(20)
    // It is one node of the page for all that time, and it moves.
    expect(there.map(([, , , age]) => age)).toEqual(there.map((_, i) => there[0]![3] + i))
    expect(there[1]![0]).toBeGreaterThan(there.at(-1)![0])
  }).pipe(Effect.scoped))

  it.effect("say nothing of what is hidden, not even that there is something", () => Effect.gen(function*() {
    // Another deck, other hands, other enemies far away, another cooldown of the one in sight, and more nodes in the game.
    const a = yield* night({ xs: [0, 30, 10, 900], steps: [0, 1, 0, 0], cooldowns: [3, 4, 5, 6], mines: 0 }, 60)
    const b = yield* night({ xs: [0, 30, 10, 400], steps: [0, 1, 0, 2], cooldowns: [3, 9, 5, 1], mines: 7 }, 60)
    const noHands = (sent: readonly string[]) => sent.map(packet => packet.replace(/\{"node":"Hand"[^}]*\}\}/g, "HAND").replace(/"match":"[^"]*"/, ""))
    for (const at of [0, 2]) {
      expect(noHands(a.all[at]!.sent).length).toBeGreaterThan(50)
      expect(noHands(a.all[at]!.sent)).toEqual(noHands(b.all[at]!.sent))
      expect(a.all[at]!.sent.join("")).not.toMatch(/secret|Deck|Mine|Barracks/)
    }
    expect(noHands(a.all[1]!.sent)).not.toEqual(noHands(b.all[1]!.sent))
  }).pipe(Effect.scoped))

  it.effect("are fewer for who watches, and those of both players where two share a screen", () => Effect.gen(function*() {
    const { last } = yield* night(still, 20, [2, 0])
    expect(((yield* last(0, "fighters")) as readonly Cell[]).map(([x, , cooldown]) => [x, cooldown])).toEqual([[0, 3], [500, 4]])
    expect(yield* last(0, "hands")).toHaveLength(2)
    expect(yield* last(1, "fighters")).toEqual([])
    expect(yield* last(1, "hands")).toEqual([])
    expect(yield* last(1, "rounds")).toEqual([1])
  }).pipe(Effect.scoped))

  it.effect("are the same on a page that runs the game itself", () => Effect.gen(function*() {
    const page = yield* Story.run(ScreenView, { props: { at: Session.here(), view: battle, props: { ...still, xs: [0, 30, 10, 900] } } }).pipe(
      Effect.provide([Input.layer(WalkKeys), alone]))
    for (let i = 0; i < 20; i++) yield* Effect.orDie(page.tick())
    const all = (yield* page.read(screen => screen.fighters)) as readonly Cell[]
    expect(all.map(([x, , cooldown]) => [x, cooldown])).toEqual([[0, 3]])
    expect(yield* page.read(screen => screen.hands)).toHaveLength(1)
  }).pipe(Effect.scoped))

  it.effect("are followed by the very same page nodes in a match that hides nothing", () => Effect.gen(function*() {
    const page = yield* Story.run(OpenView).pipe(Effect.provide([Input.layer(WalkKeys), alone]))
    for (let i = 0; i < 5; i++) yield* Effect.orDie(page.tick())
    expect(yield* page.read(screen => screen.seen)).toEqual([[0, 3]])
  }).pipe(Effect.scoped))

  // The enemy walks by one soldier of the team and later by another.
  it.effect("are another one when they come back, as far as a page can tell", () => Effect.gen(function*() {
    const session = yield* Session.run(BattleGame, { people: 4, seed: 1, props: { ...still, xs: [0, -100, 200, 900], steps: [0, 8, 0, 0] } })
    yield* session.tick()
    const player = session.confirmed.players[0]!.id
    const eye = battle.open("m", player), decoder = Replica.receiver(Battle, { player, match: "m" }), ids: (string | undefined)[] = []
    for (let i = 0; i < 40; i++) {
      eye.control(decoder.receive(eye.snapshot(session.confirmed)!).reply)
      ids.push(decoder.latest!.entities.find(({ value }) => value.node === "Soldier" && !("cooldown" in value.fields))?.id)
      yield* session.tick()
    }
    expect(new Set(ids.filter(id => id !== undefined)).size).toBe(2)
    expect(ids).toContain(undefined)
  }).pipe(Effect.scoped))

  it.effect("are looked for once in a tick, however many watch", () => Effect.gen(function*() {
    looked.times = 0
    yield* night(still, 30)
    // Two teams, four machines and 42 ticks.
    expect(looked.times).toBeLessThanOrEqual(43)
  }).pipe(Effect.scoped))
})
