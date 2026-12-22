import { Effect } from "effect"
import { Session } from "arcadekit"
import { Outbox, IndexedDB } from "arcadekit/outbox"
import { Crossing, crossing, CrossingLogic, harbor, length } from "./outbox.ts"

const sail = document.querySelector<HTMLButtonElement>("#sail")!
const lose = document.querySelector<HTMLButtonElement>("#lose")!
const retry = document.querySelector<HTMLButtonElement>("#retry")!
const local = document.querySelector("#local")!
const award = document.querySelector("#award")!
const status = document.querySelector("div")!
const boat = document.querySelector("#boat")!
const water = document.querySelector("#water")!
for (let i = 0; i < 110; i++) {
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path")
  line.setAttribute("stroke", i % 3 ? "#9fdad86e" : "#78cdc8")
  line.setAttribute("stroke-width", "3")
  line.setAttribute("d", `M${(i * 397) % 820} ${185 + i * 39 % 125}h${10 + i % 24}`)
  water.append(line)
}
function position(tick: number) {
  boat.setAttribute("transform", `translate(${80 + tick * 5.85} ${223 + Math.sin(tick * .3) * 4})`)
}
position(0)
const program = Effect.scoped(Effect.gen(function*() {
  const store = yield* IndexedDB.make("arcadekit-parcel-pier").pipe(Effect.catch(() => {
    document.querySelector("p")!.textContent = "Browser storage is unavailable. You can try a lost reply and retry during this visit."
    document.querySelector("output")!.value = "Temporary memory"
    return Effect.succeed(Outbox.memory())
  }))
  const { queue, ledger, record } = harbor(store)
  if (!document.querySelector("output")!.value) document.querySelector("output")!.value = "IndexedDB"
  function inspect() {
    return Effect.gen(function*() {
      const row = yield* queue.read(crossing)
      const stamp = yield* ledger.read(crossing)
      local.textContent = row ? `${row.status} · ${row.attempts} ${row.attempts === 1 ? "attempt" : "attempts"}` : "Ready to sail"
      award.textContent = stamp ? "1 stamp" : "0 stamps"
      position(row ? 100 : 0)
      sail.disabled = false
      sail.textContent = row ? "Sail again" : "Sail"
      lose.disabled = !row || row.status !== "pending" || !!stamp
      retry.disabled = !row || row.status === "delivered"
      retry.textContent = row?.status === "dead" ? "Redrive" : "Deliver"
      return row
    })
  }
  const choose = Effect.callback<string>(resume => {
    for (const b of [sail, lose, retry]) b.onclick = () => {
      sail.disabled = lose.disabled = retry.disabled = true
      resume(Effect.succeed(b.id))
    }
    return Effect.sync(() => { for (const b of [sail, lose, retry]) b.onclick = null })
  })
  while (true) {
    const prior = yield* inspect()
    const message = yield* choose
    if (message === "sail") {
      status.textContent = "Crossing the harbor…"
      yield* Effect.scoped(Effect.gen(function*() {
        const race = Session.run(Session.local(CrossingLogic), { policies: [record] })
        for (let tick = 1; tick <= length; tick++) {
          yield* race.tick()
          position(race.model(Crossing)!.distance)
          yield* Effect.sleep(14)
        }
        yield* queue.awaitStored(crossing).pipe(Effect.timeout("3 seconds"))
      }))
      status.textContent = prior ? "This crossing already has a result." : "Crossing saved. The parcel is ready."
    } else {
      if (prior?.status === "dead") yield* queue.redrive(crossing)
      const outcome = yield* queue.deliver(entry => Effect.gen(function*() {
        yield* ledger.commit(entry)
        if (message === "lose") return yield* Effect.fail("Lost reply")
      }))
      status.textContent = outcome._tag === "Retry" ? "The stamp arrived, but the reply was lost."
        : outcome._tag === "Idle" ? "Retry in a moment." : "Delivery confirmed."
    }
  }
}))
const fiber = Effect.runFork(program.pipe(Effect.catch(error => Effect.sync(() => {
  status.textContent = "Unable to save this delivery."
  console.error(error)
}))))
window.addEventListener("pagehide", () => fiber.interruptUnsafe())
