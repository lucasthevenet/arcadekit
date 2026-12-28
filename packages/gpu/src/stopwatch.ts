import { usage } from "./memory.js"

interface Stamps {
  readonly begin: () => void
  /** Milliseconds since `begin`, or undefined when the card turns out to write no timestamps. */
  readonly end: () => Promise<number | undefined>
  readonly destroy: () => void
}

/** `GPUMapMode.READ`, which only a browser defines. */
const read = 1

function timestamps(device: GPUDevice): Stamps {
  const { queue } = device
  const querySet = device.createQuerySet({ type: "timestamp", count: 2 })
  const resolved = device.createBuffer({ size: 16, usage: usage.stamps })
  const result = device.createBuffer({ size: 16, usage: usage.read })
  const pixel = device.createTexture({ size: [1, 1], format: "rgba8unorm", usage: 0x10 }), view = pixel.createView()
  // Metal drops an empty pass and leaves its timestamp at zero, so this one clears a pixel.
  function mark(endOfPassWriteIndex: number) {
    const encoder = device.createCommandEncoder()
    encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }], timestampWrites: { querySet, endOfPassWriteIndex }
    }).end()
    return encoder
  }
  return {
    begin() { queue.submit([mark(0).finish()]) },
    async end() {
      const encoder = mark(1)
      encoder.resolveQuerySet(querySet, 0, 2, resolved, 0)
      encoder.copyBufferToBuffer(resolved, 0, result, 0, 16)
      queue.submit([encoder.finish()])
      await result.mapAsync(read)
      const [from = 0n, to = 0n] = new BigUint64Array(result.getMappedRange())
      result.unmap()
      return from === 0n || to === 0n ? undefined : Number(to - from) / 1e6
    },
    destroy() { for (const held of [querySet, resolved, result, pixel]) held.destroy() }
  }
}

// The browser hears late that the card is done, but about as late both times, so most of the delay cancels out.
function signals({ queue }: GPUDevice): Stamps {
  const done = () => queue.onSubmittedWorkDone().then(() => performance.now())
  let started: Promise<number>
  return {
    begin() { started = done() },
    async end() {
      const [from, to] = await Promise.all([started, done()])
      return to - from
    },
    destroy() {}
  }
}

/**
 * Whether a timestamp says when all work before it was done. An Apple card runs passes beside each other, so a mark after
 * one can come before it is over.
 */
const keepsOrder = ({ features, adapterInfo }: GPUDevice) =>
  features.has("timestamp-query") && adapterInfo?.vendor !== "apple"

/** Measures how long the card is busy with a picture. One at a time, and those in between go without. */
export function stopwatch(device: GPUDevice) {
  let stamps = keepsOrder(device) ? timestamps(device) : signals(device)
  let running = false, closed = false, cost: number | undefined
  async function measure() {
    try {
      const spent = await stamps.end()
      if (closed) return
      if (spent === undefined) {
        // Some cards offer timestamps and write only zeros: https://github.com/gfx-rs/wgpu/issues/9414
        stamps.destroy()
        stamps = signals(device)
      }
      // The card may reset its clock in between, which makes the time negative.
      else if (spent >= 0) cost = spent
    } catch {
      // The canvas was closed, or its device lost, while the card was still at work.
    } finally {
      running = false
    }
  }
  return {
    cost: () => cost,
    time(submit: () => void) {
      if (running) return submit()
      stamps.begin()
      running = true
      try { submit() } finally { void measure() }
    },
    destroy() {
      closed = true
      stamps.destroy()
    }
  }
}
