import { Outbox } from "arcadekit/outbox"
import { harbor, parcel } from "../examples/outbox/outbox.ts"
const { queue } = harbor(Outbox.memory())
queue.commit(parcel("one", 100))
// @ts-expect-error schema requires a numeric time
queue.commit({ key: "run", result: { ticks: "bad" }, message: { stamp: "ok" } })
// @ts-expect-error delivery receives an Effect
queue.deliver(() => true)
