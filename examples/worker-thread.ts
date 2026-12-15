import { WorkerHost } from "arcadekit/worker"
import { Current, draw, project } from "./worker.ts"

// This entry runs in a DedicatedWorkerGlobalScope. The example project also includes DOM pages.
declare const self: WorkerHost.Port
let projection: ArrayBuffer
WorkerHost.serve(Current, self, {
  project(state, reuse) { return projection = project(state, reuse) },
  draw(canvas) { draw(canvas.getContext("2d")!, projection) }
})
