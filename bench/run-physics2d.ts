import { Effect } from "effect"
import { benchmark } from "./physics2d.ts"

const { checkpoint, ...stats } = await Effect.runPromise(benchmark)
console.table({ ...stats, checkpointBytes: Buffer.byteLength(checkpoint) })
