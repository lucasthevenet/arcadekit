import { WorkerHost } from "arcadekit/worker"
import { Current, Turn } from "../examples/worker/worker.ts"
import { Boost } from "../examples/race/race.ts"
declare const worker: Worker
declare const handle: WorkerHost.Handle<typeof Current.spec>
WorkerHost.open(Current, worker, { props: {} })
handle.step({ input: { dive: 1 }, messages: [new Turn()] })
// @ts-expect-error wrong message protocol
handle.step({ messages: [new Boost()] })
// @ts-expect-error axes require numeric input
handle.step({ input: { dive: false } })
// @ts-expect-error projection must transfer an ArrayBuffer
WorkerHost.serve(Current, worker, { project: () => [42] })
