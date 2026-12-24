import { add, clamp, filter, noise, rate, samples, shape, silence, Stereo, sweep } from "./dsp.mjs"

/**
 * The sound of water is the sound of the bubbles it traps. A bubble of radius r rings at 3/r hertz, small ones die
 * faster, and one that rises to the surface bends upwards.
 */
export function bubble(random, radius, rise = random.next() < 0.4 ? random.range(0.5, 3) : 0) {
  const hz = 3 / radius
  const damping = 0.13 / radius + 0.0072 * radius ** -1.5
  const out = silence(Math.min(0.35, 5.5 / damping))
  let phase = 0
  for (let i = 0; i < out.length; i++) {
    const t = i / rate
    phase += (hz * (1 + rise * damping * 0.1 * t)) / rate
    out[i] = Math.min(1, t * hz * 0.7) * Math.exp(-damping * t) * Math.sin(2 * Math.PI * phase)
  }
  return out
}

/** Drops falling back, each a bubble or a tiny tick, thinning out over time. */
export function drips(
  sound,
  random,
  { from, seconds, count, small = 0.0008, large = 0.0045, gain = 1, width = 0.8, early = 2 }
) {
  for (let i = 0; i < count; i++) {
    const t = random.next() ** early
    const radius = random.octaves(small, large)
    const size = gain * random.next() ** 1.6 * (radius / large) ** 0.45 * (1 - 0.65 * t)
    sound.add(bubble(random, radius), from + seconds * t, size, random.range(-width, width))
  }
  return sound
}

/**
 * Something hits shallow water: a slap, a cavity that closes with a gulp, a sheet of spray, then the rain of drops.
 * `size` 0 is a toe, 1 a whole body.
 */
export function splash(random, size, { slap = 1, spray = 1 } = {}) {
  const seconds = 0.35 + size * 1.5
  const out = new Stereo(samples(seconds + 0.4))
  const length = 0.02 + size * 0.03
  const hit = shape(noise(0.25, random), t => Math.min(1, t / 0.0015) * Math.exp(-t / length))
  out.add(filter(filter(hit, "band", 900 - 520 * size, 0.55), "low", 3800), 0, slap * (0.8 + size))
  for (let i = 0; i < 3 + size * 5; i++) {
    const radius = random.octaves(0.004 + size * 0.003, 0.008 + size * 0.016)
    out.add(
      bubble(random, radius, random.range(0.5, 2)),
      0.012 + random.next() * (0.03 + size * 0.09),
      random.range(0.25, 0.6) * (0.6 + size),
      random.range(-0.4, 0.4)
    )
  }
  for (const pan of [-0.8, 0.8]) {
    const sheet = noise(seconds, random)
    const grain = noise(seconds, random)
    // Spray is not steady hiss. Slow noise breaks it into sheets and gouts.
    filter(grain, "low", 90)
    const lift = 0.02 + size * 0.05
    shape(
      sheet,
      t =>
        (0.35 + 9 * Math.abs(grain[Math.min(grain.length - 1, Math.floor(t * rate))])) *
        Math.min(1, t / lift) *
        Math.exp(-t / (0.05 + size * 0.3))
    )
    const dark = sweep(sheet, "band", t => 1000 + 2300 * Math.exp(-t / (0.08 + size * 0.25)), 0.6)
    out.add(filter(filter(dark, "high", 450), "low", 7000, 0.5), 0.004, spray * (0.4 + size * 0.75), pan)
  }
  return drips(out, random, {
    from: 0.05 + size * 0.1,
    seconds: seconds - 0.1,
    count: Math.round(18 + size * 190),
    gain: 0.16 + size * 0.1,
    large: 0.003 + size * 0.004
  })
}

/** Water dragged along by a foot or a hem, for dashes and slides. */
export function wash(random, seconds, { low = 500, high = 2600, density = 220 } = {}) {
  const out = new Stereo(samples(seconds + 0.2))
  for (const pan of [-0.7, 0.7]) {
    const x = noise(seconds, random)
    const swirl = filter(noise(seconds, random), "low", 24)
    shape(
      x,
      t =>
        (0.4 + 14 * Math.abs(swirl[Math.min(swirl.length - 1, Math.floor(t * rate))])) *
        Math.sin(Math.PI * clamp(t / seconds, 0, 1) ** 0.55) ** 1.5
    )
    out.add(
      filter(
        sweep(x, "band", t => low + (high - low) * Math.sin(Math.PI * clamp(t / seconds, 0, 1) ** 0.7), 0.7),
        "low",
        6000,
        0.5
      ),
      0,
      0.5,
      pan
    )
  }
  return drips(out, random, {
    from: 0.02,
    seconds,
    count: Math.round(density * seconds),
    gain: 0.42,
    early: 1.2,
    large: 0.004
  })
}

/** Still water lapping at something. */
export function lap(random, seconds) {
  const x = silence(seconds)
  for (let i = 0; i < 9; i++)
    add(x, bubble(random, random.octaves(0.004, 0.011), 1), random.next() * seconds * 0.6, random.range(0.1, 0.5))
  return x
}
