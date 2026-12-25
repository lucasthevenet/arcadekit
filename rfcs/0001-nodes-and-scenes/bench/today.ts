/**
 * The baseline of RFC 0001: what N keyed child scenes cost per tick in the kernel as it is today.
 *
 * Run `pnpm run build:core`, then `node rfcs/0001-nodes-and-scenes/bench/today.ts 1000 emit`. The first argument is
 * the number of child scenes. The second is `step` (every child moves) or `emit` (every child also tells its parent
 * something on every fourth tick). Stage 0 of the migration is done when `1000 emit` takes under 3 ms.
 */
import { Effect, Schema } from "effect"
import { Message, Scene, Session } from "arcadekit"

class Ping extends Message.make("Ping", { n: Schema.Int }) {}

const Unit = Scene.simulation({
  name: "Unit",
  key: Schema.String,
  model: Schema.Struct({ x: Schema.Finite, v: Schema.Finite, hits: Schema.Int }),
  emits: [Ping],
  shares: ({ model }) => model
})

const mode = process.argv[3] ?? "step"
const UnitLogic = Unit.logic({
  init: () => ({ x: 0, v: 1, hits: 0 }),
  step: $ => mode === "emit" && $.tick % 4 === 0
    ? $.evolve({ x: x => x + $.model.v * $.dt }).emit(new Ping({ n: $.tick }))
    : $.evolve({ x: x => x + $.model.v * $.dt })
})

const Field = Scene.simulation({ name: "Field", props: Schema.Struct({ count: Schema.Int }), model: Schema.Struct({ heard: Schema.Int }) })
const FieldLogic = Field.logic({
  uses: [Unit],
  init: () => ({ heard: 0 }),
  children: ({ props }) => ({ units: Array.from({ length: props.count }, (_, i) => Scene.child(UnitLogic, { key: "u" + i })) }),
  on: { Unit: { Ping: $ => $.evolve({ heard: n => n + 1 }) } }
})

const count = Number(process.argv[2] ?? 100)
const run = Effect.gen(function*() {
  const session = yield* Session.run(Session.local(FieldLogic, { props: { count } }))
  for (let i = 0; i < 30; i++) yield* session.tick()
  const ticks = count >= 2000 ? 20 : 120
  const start = performance.now()
  for (let i = 0; i < ticks; i++) yield* session.tick()
  const ms = (performance.now() - start) / ticks
  console.log(JSON.stringify({ mode, nodes: count, msPerTick: +ms.toFixed(3), usPerNode: +(ms * 1000 / count).toFixed(2) }))
})
Effect.runPromise(Effect.scoped(run)).catch(e => { console.error(e); process.exit(1) })
