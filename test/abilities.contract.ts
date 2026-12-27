import { Effect, Schema } from "effect"
import { Input, Message, Node, Session } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Timeline } from "arcadekit/timeline"

const Pad = Input.actions("Pad", { Go: Input.button() })
export class Blocked extends Message.make("Blocked", { reason: Ability.Refusal }) {}
Schema.is(Ability.Refusal)({ _tag: "Busy", ability: "Glide", left: null })
const beat = Timeline.wait("1 second")

export const flight = Effect.gen(function*() {
  const kit = yield* Ability.make<{ Glide: void; Land: { readonly pad: number } }>()("Flight", {
    pools: { energy: { max: 8 } }, groups: { wing: "1 second" }
  }, kit => ({
    Glide: { cooldown: "8 seconds", charges: { max: 2 }, group: "wing", cost: { energy: 1 }, cast: Timeline.call(kit.pools.energy.add(1)) },
    Land: { cast: ({ pad }) => Timeline.call(Effect.sync(() => pad.toFixed())) }
  }))
  yield* Node.connect(Input.pressed(Pad.Go), () => Effect.ignore(kit.cast("Land", { pad: 2 })))
  yield* Node.connect(Input.pressed(Pad.Go), () => Effect.gen(function*() {
    const now = yield* kit.casting
    // The ability says what it was cast with.
    if (now?.ability === "Land") return now.data.pad
    const nothing: void | undefined = now?.data
    return nothing
  }))
  // @ts-expect-error a refusal has to be handled
  yield* Node.connect(Input.pressed(Pad.Go), () => kit.cast("Glide"))
  // @ts-expect-error landing needs its data
  void kit.cast("Land")
  // @ts-expect-error gliding takes none
  void kit.cast("Glide", { pad: 1 })
  // @ts-expect-error the data depends on the ability
  void kit.cast("Land", { pad: "north" })
  // @ts-expect-error there is no such ability
  void kit.cast("Swim")
  // @ts-expect-error there is no such ability
  void kit.refusal("Swim")
  // @ts-expect-error there is no such pool
  void kit.pools.speed
  // @ts-expect-error costs are paid from the pools
  yield* Ability.make<{ Dash: void }>()("Kit", { pools: { energy: { max: 8 } } }, () => ({ Dash: { cost: { mana: 1 }, cast: beat } }))
  // @ts-expect-error there are no pools
  yield* Ability.make<{ Dash: void }>()("Kit", {}, () => ({ Dash: { cost: { mana: 1 }, cast: beat } }))
  // @ts-expect-error every cost is paid from a pool
  yield* Ability.make<{ Dash: void }>()("Kit", { pools: { energy: { max: 8 } } }, () => ({ Dash: { cost: { energy: 1, mana: 1 }, cast: beat } }))
  // @ts-expect-error a rule has a name that is known
  yield* Ability.make<{ Dash: void }>()("Kit", {}, () => ({ Dash: { cooldwon: "1 second", cast: beat } }))
  // @ts-expect-error groups are declared
  yield* Ability.make<{ Dash: void }>()("Kit", { groups: { jump: "1 second" } }, () => ({ Dash: { group: "dash", cast: beat } }))
  // @ts-expect-error an ability is missing
  yield* Ability.make<{ Dash: void; Jump: void }>()("Kit", {}, () => ({ Dash: { cast: beat } }))
  // @ts-expect-error a cast has no values to move
  yield* Ability.make<{ Dash: void }>()("Kit", {}, () => ({ Dash: { cast: Timeline.to("x", 1, "1 second") } }))
})

class Referee extends Node.Service<Referee>()("Referee", { make: Effect.succeed({ score: Effect.void }) }) {}
// What a cast asks for is asked of the node that has the ability.
class Solo extends Node.Service<Solo>()("Solo", {
  make: Effect.asVoid(Ability.make<{ Dash: void }>()("Kit", {}, () => ({
    Dash: { cast: Timeline.call(Effect.flatMap(Referee, referee => referee.score)) }
  })))
}) {}
// @ts-expect-error nothing above the soloist is a referee
Session.run(Node.simulation(Solo))
