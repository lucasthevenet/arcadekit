/** `Story.twins`: does a game that hides something give it away? */
import { type Context, Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Known, Message, Node, Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { Cards, Drive, Pad, Shooter } from "./known-games.ts"

const id = (slot: number) => Player.Id.make(String(slot))
const [me, them] = [id(0), id(1)], roster = [me, them], idle = () => {}
/** They draw in the third tick of the second match, and I in both. */
const draws = {
  roster, blind: me, ticks: 8,
  one: (hands: Story.Hands<any>, tick: number) => { if (tick === 5) hands.raise(me, Pad.Draw) },
  other: (hands: Story.Hands<any>, tick: number) => {
    if (tick === 5) hands.raise(me, Pad.Draw)
    if (tick === 3) hands.raise(them, Pad.Draw)
  }
}

describe("two matches that differ in what one player may not know", () => {
  /** A game in which each press of `Draw` adds to a secret of that player, and does this with it. */
  const vault = (leak: (n: number, side: {
    readonly open: Node.State<unknown>; readonly rang: Node.Signal<unknown>; readonly spawn: Effect.Effect<Node.Ref>
  }) => Effect.Effect<unknown, never, any>) => {
    class Coin extends Node.Service<Coin>()("Coin", { make: ({ n = 0 }: { readonly n?: number }) => Effect.map(Node.self, self => ({ n, self })) }) {}
    class Secret extends Node.Service<Secret>()("Secret", {
      make: Effect.andThen(Known.only(Known.owner), Effect.map(Node.self, self => ({ self })))
    }) {}
    class Vault extends Node.Service<Vault>()("Vault", {
      make: Effect.gen(function*() {
        const n = yield* Node.state(0, { known: Known.owner }), open = yield* Node.state<unknown>(0), rang = yield* Node.signal<unknown>()
        const coins = yield* Node.group("Coins", Coin), secrets = yield* Node.group("Secrets", Secret)
        yield* Node.connect(Input.pressed(Pad.Draw), () => Known.wait(Effect.gen(function*() {
          yield* n.update(n => n + 1)
          yield* leak(yield* n.get, {
            open, rang, spawn: Effect.map(secrets.spawn(), ({ self }) => self)
          }).pipe(Effect.provideService(Coins, { spawn: n => Effect.asVoid(coins.spawn(n)) }))
        })))
        return { open: open.get, rang, n: n.get }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", { make: Effect.asVoid(Player.each("Vaults", Vault)) }) {}
    return Node.simulation(Root, { input: [Pad], emits: [Said], authority: "server" }) as unknown as typeof Cards
  }
  class Said extends Message.make("Said", { n: Schema.Int }) {}
  class Coins extends Node.Contract<Coins, { readonly spawn: (props: { readonly n?: number }) => Effect.Effect<void> }>()("Coins") {}

  it.effect("are the same to a player who may not know it", () => Effect.gen(function*() {
    expect(yield* Story.twins(vault(() => Effect.void), draws)).toBeUndefined()
    // A hidden node comes in the second match, and what refers to it does not say which one it is.
    expect(yield* Story.twins(vault((_, { spawn }) => spawn), draws)).toBeUndefined()
    // Neither is what touches a node: the player hears nothing.
    expect(yield* Story.twins(vault((_, { rang, spawn }) => Effect.flatMap(spawn, rang.emit)), draws)).toBeUndefined()
    expect(yield* Story.twins(vault(n => Node.announce(new Said({ n }), { known: Known.owner })), draws)).toBeUndefined()
  }))

  it.effect("name the first thing that gives it away, and when", () => Effect.gen(function*() {
    const find = (leak: Parameters<typeof vault>[0]) => Story.twins(vault(leak), draws)
    expect(yield* find((n, { open }) => open.set(n))).toEqual({ tick: 3, what: "open of a Vault of player 1", one: 0, other: 1 })
    expect(yield* find((n, { rang }) => rang.emit(n))).toEqual({ tick: 3, what: "signal 0", one: undefined, other: 1 })
    expect(yield* find(n => Node.announce(new Said({ n })))).toEqual({ tick: 3, what: "the message Said", one: undefined, other: new Said({ n: 1 }) })
    expect(yield* find(() => Effect.flatMap(Coins, coins => coins.spawn({}))))
      .toEqual({ tick: 3, what: "a Coin of player 1", one: undefined, other: "a Coin of player 1" })
    // That somebody refers to something is no secret, and here it comes from one.
    expect(yield* find((_, { open, spawn }) => Effect.flatMap(spawn, open.set)))
      .toEqual({ tick: 3, what: "open of a Vault of player 1", one: 0, other: { node: 0 } })
  }))

  it.effect("find what a node was made with", () => Effect.gen(function*() {
    const both = (tick: number) => ({
      ...draws, one: (hands: Story.Hands<any>, now: number) => { if (now === 5) hands.raise(them, Pad.Draw) },
      other: (hands: Story.Hands<any>, now: number) => { if (now === tick || now === 5) hands.raise(them, Pad.Draw) }
    })
    const late = (does: (n: number, coins: Context.Service.Shape<typeof Coins>) => Effect.Effect<void>) =>
      vault(n => Effect.flatMap(Node.tick, tick => tick < 5 ? Effect.void : Effect.flatMap(Coins, coins => does(n, coins))))
    expect(yield* Story.twins(late((n, coins) => coins.spawn({ n })), both(3)))
      .toEqual({ tick: 5, what: "props of a Coin of player 1", one: { n: 1 }, other: { n: 2 } })
  }))

  it.effect("find that two nodes came in another order", () => Effect.gen(function*() {
    const game = vault(n => Effect.flatMap(Node.tick, tick => tick < 5 ? Effect.void : Effect.flatMap(Coins, coins =>
      Effect.forEach(n === 1 ? [1, 2] : [2, 1], n => coins.spawn({ n }), { discard: true }))))
    expect(yield* Story.twins(game, {
      ...draws, one: (hands, tick) => { if (tick === 5) hands.raise(them, Pad.Draw) },
      other: (hands, tick) => { if (tick === 3 || tick === 5) hands.raise(them, Pad.Draw) }
    })).toMatchObject({ tick: 5, what: "props of a Coin of player 1" })
  }))

  it.effect("show what everybody may know, such as how many cards somebody has", () => Effect.gen(function*() {
    expect(yield* Story.twins(Cards, draws)).toMatchObject({ tick: 3 })
    // I drew after them, so I would have another card, and I can tell that from my own hand.
    expect(yield* Story.twins(Cards, { ...draws, blind: them, one: idle, other: hands => hands.raise(me, Pad.Show) })).toMatchObject({ tick: 1 })
  }))

  it.effect("say nothing of the buttons that a bot holds, and find what these do", () => Effect.gen(function*() {
    const game = (tells: boolean) => {
      class Bot extends Node.Service<Bot>()("Bot", {
        make: Effect.gen(function*() {
          const plan = yield* Node.state(false, { known: Known.nobody }), shows = yield* Node.state(false)
          yield* Node.connect(Player.anyone.pressed(Pad.Draw), ({ by }) => by === them ? plan.set(true) : Effect.void)
          // It takes the controls from its player, so only one of them has a bot.
          const { slot } = yield* Player.Me, now = Effect.catchTag(plan.get, "Unknown", () => Effect.succeed(false))
          if (slot === 0) yield* Input.drive(Pad, Effect.map(now, Show => ({ Show })))
          yield* Node.connect(Input.pressed(Pad.Show), () => tells ? shows.set(true) : Effect.void)
          return { shows: shows.get }
        })
      }) {}
      class Bots extends Node.Service<Bots>()("Bots", { make: Effect.asVoid(Player.each("Bots", Bot)) }) {}
      return Node.simulation(Bots, { input: [Pad], authority: "server" }) as unknown as typeof Cards
    }
    expect(yield* Story.twins(game(false), draws)).toBeUndefined()
    expect(yield* Story.twins(game(true), draws)).toMatchObject({ what: "shows of a Bot of player 0", one: false, other: true })
  }))

  it.effect("find how somebody steers, where a game shares that with those who see them", () => Effect.gen(function*() {
    const turn = { roster: [me, them], ticks: 4, blind: me, one: idle, other: (hands: Story.Hands<any>, tick: number) => { if (tick === 3) hands.hold(them, Drive.Steer, 1) } }
    class Rock extends Node.Service<Rock>()("Rock", { make: Node.process(Effect.asVoid(Input.read(Drive))) }) {}
    class Rocks extends Node.Service<Rocks>()("Rocks", { make: Effect.asVoid(Player.each("Rocks", Rock)) }) {}
    const rocks = (shared: boolean) => Node.simulation(Rocks, { input: [Drive], authority: "server", ...(shared && { shares: [Drive] }) })
    expect(yield* Story.twins(rocks(false), turn)).toBeUndefined()
    expect(yield* Story.twins(rocks(true), turn)).toMatchObject({ tick: 3, what: "how player 1 steers" })
    // What is pressed is told to nobody.
    const press = { ...turn, other: (hands: Story.Hands<any>, tick: number) => { if (tick === 3) hands.raise(them, Drive.Fire) } }
    expect(yield* Story.twins(rocks(true), press)).toBeUndefined()
  }))

  it.effect("say nothing of tanks that drive and shoot out of sight", () => Effect.gen(function*() {
    const fight = {
      props: { squad: 1 }, roster: Array.from({ length: 8 }, (_, slot) => id(slot)), ticks: 180, blind: me,
      one: (hands: Story.Hands<any>, tick: number) => {
        hands.hold(me, Drive.Gas, 1)
        hands.hold(id(1), Drive.Steer, Math.sin(tick / 20))
      },
      other(hands: Story.Hands<any>, tick: number) {
        this.one(hands, tick)
        hands.hold(id(7), Drive.Gas, 1)
        hands.hold(id(6), Drive.Steer, 1)
        if (tick % 20 === 0) for (const far of [6, 7]) hands.raise(id(far), Drive.Fire)
      }
    }
    expect(yield* Story.twins(Shooter, { ...fight, other: fight.other.bind(fight) })).toBeUndefined()
    // The neighbour of the same row notices it.
    expect(yield* Story.twins(Shooter, { ...fight, other: fight.other.bind(fight), blind: id(7) })).toBeDefined()
  }).pipe(Effect.provide(Jolt2D.layer)))

  it.effect("are for a game with server authority, and run each tick themselves", () => Effect.gen(function*() {
    class Open extends Node.Service<Open>()("Open", { make: Effect.void }) {}
    const why = (effect: Effect.Effect<unknown>) => Effect.map(Effect.exit(effect), String)
    expect(yield* why(Story.twins(Node.simulation(Open), { blind: me, ticks: 1, one: idle, other: idle })))
      .toContain("Open keeps nothing from anybody. Say `authority: \"server\"` in its Node.simulation")
    expect(yield* why(Story.twins(Cards, { ...draws, ticks: 0 }))).toContain("Expected a positive number of ticks")
    expect(yield* why(Story.twins(Cards, { ...draws, one: hands => (hands as Story.Story).tick() }))).toContain("Twins run each tick themselves")
  }))
})
