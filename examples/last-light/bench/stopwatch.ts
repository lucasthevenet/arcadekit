interface Taken {
  readonly labels: string[]
  readonly set: GPUQuerySet
}
interface Reading {
  readonly labels: readonly string[]
  readonly buffer: GPUBuffer
  readonly used: readonly { readonly destroy: () => void }[]
}

/** Times in one set, as many as WebGPU allows. The first picture of a course has hundreds of passes. */
const most = 4096

/**
 * Time the passes of every encoder, but those that time themselves and those of a device that has no clock, like the one
 * that paints surfaces while a road loads. Call it before a device is made. It replaces the browser's own methods, so
 * the engine needs no code for it.
 */
export function stopwatch() {
  const makers = new WeakMap<GPUCommandEncoder, GPUDevice>()
  const taking = new WeakMap<GPUCommandEncoder, Taken>()
  const { createCommandEncoder } = GPUDevice.prototype
  GPUDevice.prototype.createCommandEncoder = function (options) {
    const encoder = createCommandEncoder.call(this, options)
    if (this.features.has("timestamp-query")) makers.set(encoder, this)
    return encoder
  }

  const stamp = (encoder: GPUCommandEncoder, label = "unnamed") => {
    const device = makers.get(encoder)
    if (!device) return undefined
    const taken = taking.get(encoder) ?? { labels: [], set: device.createQuerySet({ type: "timestamp", count: most }) }
    taking.set(encoder, taken)
    const first = taken.labels.push(label) * 2 - 2
    if (first >= most) throw new Error("More passes than the stopwatch has hands")
    return { querySet: taken.set, beginningOfPassWriteIndex: first, endOfPassWriteIndex: first + 1 }
  }
  const { beginRenderPass, beginComputePass, finish } = GPUCommandEncoder.prototype
  GPUCommandEncoder.prototype.beginRenderPass = function (options) {
    const timestampWrites = options.timestampWrites ?? stamp(this, options.label)
    return beginRenderPass.call(this, { ...options, ...(timestampWrites && { timestampWrites }) })
  }
  GPUCommandEncoder.prototype.beginComputePass = function (options = {}) {
    const timestampWrites = options.timestampWrites ?? stamp(this, options.label)
    return beginComputePass.call(this, { ...options, ...(timestampWrites && { timestampWrites }) })
  }

  const readings: Reading[] = []
  GPUCommandEncoder.prototype.finish = function (options) {
    const taken = taking.get(this)
    if (taken) {
      const { labels, set } = taken
      const device = makers.get(this)!
      const size = labels.length * 16
      const resolved = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC })
      const buffer = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
      this.resolveQuerySet(set, 0, labels.length * 2, resolved, 0)
      this.copyBufferToBuffer(resolved, 0, buffer, 0, size)
      readings.push({ labels, buffer, used: [buffer, resolved, set] })
    }
    return finish.call(this, options)
  }

  /** Milliseconds per pass since the last call, one record for each picture. `whole` is from the first pass to the last. */
  return async () => {
    const pictures: Record<string, number>[] = []
    for (const { labels, buffer, used } of readings.splice(0)) {
      await buffer.mapAsync(GPUMapMode.READ)
      const at = Array.from(new BigUint64Array(buffer.getMappedRange()), Number)
      const picture: Record<string, number> = {}
      labels.forEach((label, i) => {
        picture[label] = (picture[label] ?? 0) + (at[i * 2 + 1]! - at[i * 2]!) / 1e6
      })
      picture.whole = (Math.max(...at) - Math.min(...at)) / 1e6
      pictures.push(picture)
      for (const one of used) one.destroy()
    }
    return pictures
  }
}
