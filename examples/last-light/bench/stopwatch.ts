interface Taken {
  readonly labels: string[]
  readonly set: GPUQuerySet
}
interface Reading {
  readonly labels: readonly string[]
  readonly buffer: GPUBuffer
}

const most = 128

/**
 * Time the passes of every encoder called `watched`. Call it before a device is made. It replaces the browser's own
 * methods, so the engine needs no code for it.
 */
export function stopwatch(watched: string) {
  const { requestDevice } = GPUAdapter.prototype
  GPUAdapter.prototype.requestDevice = function (options = {}) {
    if (!this.features.has("timestamp-query")) throw new Error("This adapter cannot time its passes")
    return requestDevice.call(this, {
      ...options,
      requiredFeatures: [...(options.requiredFeatures ?? []), "timestamp-query"]
    })
  }

  const taking = new WeakMap<GPUCommandEncoder, Taken & { readonly device: GPUDevice }>()
  const { createCommandEncoder } = GPUDevice.prototype
  GPUDevice.prototype.createCommandEncoder = function (options) {
    const encoder = createCommandEncoder.call(this, options)
    if (options?.label === watched) {
      taking.set(encoder, { device: this, labels: [], set: this.createQuerySet({ type: "timestamp", count: most }) })
    }
    return encoder
  }

  const stamp = (encoder: GPUCommandEncoder, label = "unnamed") => {
    const taken = taking.get(encoder)
    if (!taken) return undefined
    const first = taken.labels.push(label) * 2 - 2
    if (first >= most) throw new Error("More passes than the stopwatch has hands")
    return { querySet: taken.set, beginningOfPassWriteIndex: first, endOfPassWriteIndex: first + 1 }
  }
  const { beginRenderPass, beginComputePass, finish } = GPUCommandEncoder.prototype
  GPUCommandEncoder.prototype.beginRenderPass = function (options) {
    const timestampWrites = stamp(this, options.label)
    return beginRenderPass.call(this, timestampWrites ? { ...options, timestampWrites } : options)
  }
  GPUCommandEncoder.prototype.beginComputePass = function (options = {}) {
    const timestampWrites = stamp(this, options.label)
    return beginComputePass.call(this, timestampWrites ? { ...options, timestampWrites } : options)
  }

  const readings: Reading[] = []
  GPUCommandEncoder.prototype.finish = function (options) {
    const taken = taking.get(this)
    if (taken) {
      const { device, labels, set } = taken
      const size = most * 8
      const resolved = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC })
      const buffer = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
      this.resolveQuerySet(set, 0, labels.length * 2, resolved, 0)
      this.copyBufferToBuffer(resolved, 0, buffer, 0, size)
      readings.push({ labels, buffer })
    }
    return finish.call(this, options)
  }

  /** Milliseconds per pass since the last call, one record for each picture. `whole` is from the first pass to the last. */
  return async () => {
    const pictures: Record<string, number>[] = []
    for (const { labels, buffer } of readings.splice(0)) {
      await buffer.mapAsync(GPUMapMode.READ)
      const at = [...new BigUint64Array(buffer.getMappedRange())].slice(0, labels.length * 2).map(Number)
      const picture: Record<string, number> = {}
      labels.forEach((label, i) => {
        picture[label] = (picture[label] ?? 0) + (at[i * 2 + 1]! - at[i * 2]!) / 1e6
      })
      picture.whole = (Math.max(...at) - Math.min(...at)) / 1e6
      pictures.push(picture)
      buffer.destroy()
    }
    return pictures
  }
}
