/** What fades a value of Web Audio and what joins a sound while it plays, without a click. */

/** Fades one parameter, each time from where it is at that moment. A fade can begin later, as the sound does that it is of. */
export function fader(ctx: AudioContext, param: AudioParam, curve: "linear" | "exponential" = "linear") {
  // Remember the last fade, because `param.value` lags behind changes the device has not rendered yet.
  let from = param.value
  let to = from
  let start = 0
  let end = 0
  const ramp = (value: number, at: number) => curve === "linear"
    ? param.linearRampToValueAtTime(value, at)
    : param.exponentialRampToValueAtTime(value, at)
  return (value: number, ms: number, at?: number) => {
    const now = at ?? ctx.currentTime
    if (now < start) {
      // Nothing of the last fade was heard, so this one takes its place.
      param.cancelScheduledValues(0)
      param.setValueAtTime(from, now)
    } else if (now < end) {
      const done = (now - start) / (end - start)
      from = curve === "linear" ? from + (to - from) * done : from * (to / from) ** done
      // End the running fade here with a ramp. After a set, Chromium can play the fade's first value for one sample.
      ramp(from, now)
      param.cancelScheduledValues(end)
    } else {
      from = to
      // A ramp counts from the event before it. Without one at this moment that is the last change, and the ramp jumps.
      // A step needs none, and Chromium would play this value for one sample.
      if (ms > 0) param.setValueAtTime(from, now)
    }
    to = value
    start = now
    end = now + ms / 1000
    if (ms === 0) param.setValueAtTime(value, now)
    else ramp(value, end)
  }
}

export interface Faded<T extends AudioNode> {
  readonly node: T
  readonly fade: ReturnType<typeof fader>
}

/**
 * Puts a node between two others while they play. The old path goes last, because a source that leads nowhere stands
 * still, and a loop would stay behind the others from then on.
 */
export function insert(from: AudioNode, node: AudioNode, to: AudioNode) {
  node.connect(to)
  from.connect(node)
  from.disconnect(to)
}

/** Open, unless it is told otherwise. At half the sample rate it changes nothing, so it can join a sound that is playing. */
export function lowpass(ctx: AudioContext, first = Infinity) {
  const node = ctx.createBiquadFilter()
  const highest = ctx.sampleRate / 2
  node.type = "lowpass"
  node.frequency.value = Math.min(first, highest)
  // The ear hears pitch by ratio. A linear ramp would do all of the muffling in its last moments.
  const fade = fader(ctx, node.frequency, "exponential")
  return { node, fade: (frequency: number, ms: number, at?: number) => fade(Math.min(frequency, highest), ms, at) }
}

