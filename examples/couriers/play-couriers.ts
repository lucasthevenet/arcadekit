import { Effect } from "effect"
import { Couriers, Dispatch, Packages } from "./couriers.ts"

let state = Couriers.initial({})
for (let tick = 1; tick <= 6; tick++) {
  const messages = tick === 1 ? [
    new Dispatch({ parcel: "blue", speed: 2 }),
    new Dispatch({ parcel: "gold", speed: 3 })
  ] : []
  const frame = Couriers.step(state, { messages })
  state = frame.state
  const positions = state.world.rows(Packages).map(row => `${row.cargo.parcel} at ${row.at.x}`)
  console.log(`Tick ${tick} · ${[...positions, `${state.model.delivered} delivered`].join(" · ")}`)
  if (tick === 3) {
    const save = Couriers.checkpoint(state)
    state = Effect.runSync(Couriers.restore(save))
    console.log("Restored the halfway checkpoint")
  }
}
