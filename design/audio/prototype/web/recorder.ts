/** Records what a context plays, on its way to the speakers. As in `packages/arcadekit/test/fixtures/audio/recorded.ts`. */
const recorder = `registerProcessor("recorder", class extends AudioWorkletProcessor {
  process([input]) {
    if (input.length) this.port.postMessage(input.map(channel => channel.slice()))
    return true
  }
})`

export async function recorded() {
  const context = new AudioContext({ sampleRate: 48_000 }), left: number[] = [], right: number[] = []
  const url = URL.createObjectURL(new Blob([recorder], { type: "text/javascript" }))
  await context.audioWorklet.addModule(url)
  const node = new AudioWorkletNode(context, "recorder", { channelCount: 2, channelCountMode: "explicit" })
  node.port.onmessage = ({ data }: MessageEvent<[Float32Array, Float32Array]>) => {
    left.push(...data[0])
    right.push(...data[1])
  }
  node.connect(context.destination)
  Object.defineProperty(context, "destination", { value: node })
  return { context, left, right }
}
export type Recorded = Awaited<ReturnType<typeof recorded>>
