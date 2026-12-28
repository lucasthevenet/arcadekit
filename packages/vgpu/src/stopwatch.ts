import * as V from "vgpu"

interface Stamps {
  readonly begin: () => void
  /** Milliseconds since `begin`, or undefined when the card turns out to write no timestamps. */
  readonly end: () => Promise<number | undefined>
  readonly destroy: () => void
}

/** `GPUMapMode.READ`, which only a browser defines. */
const read = 1

function timestamps(gpu: V.Gpu): Stamps {
  const { gpu: device } = gpu
  const querySet = device.createQuerySet({ type: "timestamp", count: 2 })
  const resolved = gpu.device.createBuffer({ size: 16, usage: ["query_resolve", "copy_src"] })
  const result = gpu.device.createBuffer({ size: 16, usage: ["copy_dst", "map_read"] })
  const pixel = V.texture(gpu, { kind: "2d", size: [1, 1], format: "rgba8unorm", usage: ["render_attachment"] })
  // Metal drops an empty pass and leaves its timestamp at zero, so this one clears a pixel.
  function mark(endOfPassWriteIndex: number) {
    const encoder = device.createCommandEncoder()
    encoder.beginRenderPass({
      colorAttachments: [{ view: pixel.view, loadOp: "clear", storeOp: "store" }],
      timestampWrites: { querySet, endOfPassWriteIndex }
    }).end()
    return encoder
  }
  return {
    begin() { device.queue.submit([mark(0).finish()]) },
    async end() {
      const encoder = mark(1)
      encoder.resolveQuerySet(querySet, 0, 2, resolved.gpu, 0)
      encoder.copyBufferToBuffer(resolved.gpu, 0, result.gpu, 0, 16)
      device.queue.submit([encoder.finish()])
      await result.gpu.mapAsync(read)
      const [from = 0n, to = 0n] = new BigUint64Array(result.gpu.getMappedRange())
      result.gpu.unmap()
      return from === 0n || to === 0n ? undefined : Number(to - from) / 1e6
    },
    destroy() {
      querySet.destroy()
      resolved.destroy()
      result.destroy()
      pixel.destroy()
    }
  }
}

// The browser hears late that the card is done, but about as late both times, so most of the delay cancels out.
function signals({ gpu: { queue } }: V.Gpu): Stamps {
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

export function stopwatch(gpu: V.Gpu) {
  let stamps = keepsOrder(gpu.gpu) ? timestamps(gpu) : signals(gpu)
  let running = false
  let cost: number | undefined
  async function measure() {
    try {
      const spent = await stamps.end()
      if (spent === undefined) {
        // Some cards offer timestamps and write only zeros: https://github.com/gfx-rs/wgpu/issues/9414
        stamps.destroy()
        stamps = signals(gpu)
      }
      // The card may reset its clock in between, which makes the time negative.
      else if (spent >= 0) cost = spent
    } catch {
      // The surface was closed, or its device lost, while the card was still at work.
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
    destroy() { stamps.destroy() }
  }
}
