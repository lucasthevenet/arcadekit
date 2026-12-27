/**
 * Skybloom: three saplings, three spells and one pool of light.
 *
 * The game owns the keeper's spells and the trees. Which island the keeper is aiming at is this machine's, so it is not in
 * here: a cast names its island.
 */
import { Effect, Schema } from "effect"
import { Input, Message, Node, Player } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Timeline } from "arcadekit/timeline"

export const islands = [0, 1, 2] as const
export type Island = typeof islands[number]
const target = Schema.Literals(islands)

export interface Tree {
  readonly wateredAt: number | null
  readonly growth: 0 | 1 | 2 | 3
  readonly grewAt: number | null
}

export class Grown extends Message.make("Grown", { target, growth: Schema.Int }) {}
class Watered extends Message.make("Watered", { target }) {}
class Interrupted extends Message.make("Interrupted") {}
export class Blocked extends Message.make("Blocked", { reason: Ability.Refusal }) {}
class InvalidTarget extends Message.make("InvalidTarget") {}

/**
 * What the keeper does in the garden. Aiming belongs to this machine, so a recorded cast names its island. What is
 * pressed in one tick is heard in that order, so a cast right after a cancel finds the old spell gone.
 */
export const Keeper = Input.actions("Keeper", {
  Cancel: Input.button(), Bloom: Input.button()
})
export const KeeperKeys = Input.bind(Keeper, { Cancel: [], Bloom: [] })
export class Rain extends Message.player("Keeper.Rain", { target }) {}
export class Sunbeam extends Message.player("Keeper.Sunbeam", { target }) {}

const thirsty = (tree: Tree) => tree.wateredAt === null
const growing = (tree: Tree) => tree.wateredAt !== null && tree.growth < 3
/** Whether a spell does something at an island. */
export const useful = ({ trees, bloomedAt }: Pick<Garden, "trees" | "bloomedAt">, spell: Spell, at: Island) =>
  bloomedAt === null && (spell === "Bloom" || (spell === "Rain" ? thirsty : growing)(trees[at]!))

class Sapling extends Node.Service<Sapling>()("Sapling", {
  make: Effect.fnUntraced(function*() {
    const tree = yield* Node.state<Tree>({ wateredAt: null, growth: 0, grewAt: null })
    const update = (change: (now: Tree, tick: number) => Tree) =>
      Effect.flatMap(Node.tick, tick => tree.update(now => change(now, tick)))
    return {
      tree: tree.get,
      water: update((now, tick) => ({ ...now, wateredAt: tick })),
      grow: update((now, tick) => ({ ...now, growth: ([1, 2, 3, 3] as const)[now.growth], grewAt: tick }))
    }
  })
}) {}

/** The garden and its keeper. A restarted beam only earns light for new growth, because a grown tree takes no more. */
export class Skybloom extends Node.Service<Skybloom>()("Skybloom", {
  make: Effect.fnUntraced(function*() {
    const saplings = yield* Effect.forEach(islands, at => Sapling.add(`Sapling ${at + 1}`))
    const bloomedAt = yield* Node.state<number | null>(null)
    const spells = yield* Ability.make<{ Rain: Island; Sunbeam: Island; Bloom: void }>()("Spells", {
      pools: { light: { max: 9, start: 0 } }, groups: { weather: "600 millis" }
    }, spells => ({
      Rain: {
        group: "weather", cooldown: "300 millis", charges: { max: 2, every: "2.6 seconds" },
        cast: at => Timeline.call(Effect.andThen(saplings[at]!.water, Node.announce(new Watered({ target: at }))))
      },
      Sunbeam: {
        group: "weather",
        cast: at => {
          const pulse = Timeline.call(Effect.gen(function*() {
            const sapling = saplings[at]!
            if (!growing(yield* sapling.tree)) return
            yield* sapling.grow
            yield* spells.pools.light.add(1)
            yield* Node.announce(new Grown({ target: at, growth: (yield* sapling.tree).growth }))
          }))
          return Timeline.sequence(
            Timeline.wait("500 millis"), pulse, Timeline.wait("450 millis"), pulse, Timeline.wait("450 millis"), pulse,
            Timeline.wait("130 millis")
          )
        }
      },
      Bloom: {
        cost: { light: 9 }, interruptible: false,
        cast: Timeline.sequence(Timeline.wait("1.2 seconds"), Timeline.call(Effect.flatMap(Node.tick, bloomedAt.set)))
      }
    }))
    /** All there is to see of the garden. */
    const garden = Effect.all({
      /** How long the garden has been there, in ticks. */
      clock: Node.tick,
      trees: Effect.forEach(saplings, ({ tree }) => tree), bloomedAt: bloomedAt.get,
      light: spells.pools.light.get, casting: spells.casting, rain: spells.charges("Rain"),
      refusals: Effect.all({ Rain: spells.refusal("Rain"), Sunbeam: spells.refusal("Sunbeam"), Bloom: spells.refusal("Bloom") })
    })
    /** A spell that is not ready says so before one that would do nothing there. */
    const cast = Effect.fnUntraced(function*(spell: Spell, at: Island, cast: Effect.Effect<void, Ability.Refusal>) {
      const now = yield* garden, reason = now.refusals[spell]
      if (reason) yield* Node.announce(new Blocked({ reason }))
      else if (!useful(now, spell, at)) yield* Node.announce(new InvalidTarget())
      else yield* Effect.orDie(cast)
    })
    yield* Node.connect(Player.anyone.pressed(Keeper.Cancel), () =>
      Effect.flatMap(spells.cancel, done => done ? Node.announce(new Interrupted()) : Effect.void))
    yield* Node.connect(Player.anyone.told(Rain), ({ data }) => cast("Rain", data.target, spells.cast("Rain", data.target)))
    yield* Node.connect(Player.anyone.told(Sunbeam), ({ data }) => cast("Sunbeam", data.target, spells.cast("Sunbeam", data.target)))
    yield* Node.connect(Player.anyone.pressed(Keeper.Bloom), () => cast("Bloom", 0, spells.cast("Bloom")))
    return { garden }
  })
}) {}
export type Garden = Effect.Success<(typeof Skybloom)["Service"]["garden"]>

export const SkybloomGame = Node.simulation(Skybloom, {
  input: [Keeper], accepts: [Rain, Sunbeam], emits: [Watered, Grown, Blocked, InvalidTarget, Interrupted]
})

export const spells = ["Rain", "Sunbeam", "Bloom"] as const
export type Spell = typeof spells[number]
/** A spell that is cast at one island. Bloom is for the whole garden, so a button is enough. */
export const aimed = (id: Exclude<Spell, "Bloom">, target: Island) => id === "Rain" ? new Rain({ target }) : new Sunbeam({ target })

/** What the keeper does on this machine. A spell is cast at the island the keeper aims at. */
export const Controls = Input.actions("Skybloom", {
  Left: Input.button(),
  Right: Input.button(),
  Rain: Input.button(),
  Sunbeam: Input.button(),
  Bloom: Input.button(),
  Stop: Input.button(),
  Restart: Input.button()
})
export const ControlsKeys = Input.bind(Controls, {
  Left: [Input.key("ArrowLeft")],
  Right: [Input.key("ArrowRight")],
  Rain: [Input.key("Digit1")],
  Sunbeam: [Input.key("Digit2")],
  Bloom: [Input.key("Digit3")],
  Stop: [Input.key("Escape")],
  Restart: [Input.key("KeyR")]
})
