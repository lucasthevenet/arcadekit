import {
  decibels,
  filter,
  limit,
  loudness,
  noise,
  rate,
  samples,
  scale,
  shape,
  silence,
  Stereo,
  sweep
} from "./dsp.mjs"
import { bubble } from "./water.mjs"

/**
 * Lightning heats a crooked channel kilometres long all at once, and every piece of it sends out one N-shaped wave.
 * The near end arrives first as a crack, the far end seconds later as a rumble, and air swallows the highs on the way.
 * So the whole sound follows from the shape of the channel and how far `away` in metres it struck.
 */
export function thunder(random, { away, seconds, width = 1 }) {
  const out = new Stereo(samples(seconds))
  // The waves are grouped by how far they travelled, because distance decides how dull they are.
  const layers = Array.from({ length: 7 }, () => new Stereo(out.length))
  const speed = 340
  let [x, y, z] = [away, 0, 0]
  let [dx, dy, dz] = [0, 1, 0]
  const step = 5
  for (let i = 0; i < 1500; i++) {
    if (i % 9 === 0) {
      dx = random.gauss() * 0.9 + 0.22
      dy = random.range(0.15, 1.1)
      dz = random.gauss() * 0.9
      const size = Math.hypot(dx, dy, dz)
      ;[dx, dy, dz] = [dx / size, dy / size, dz / size]
    }
    x += dx * step
    y += dy * step
    z += dz * step
    const path = Math.hypot(x, y, z)
    const at = (path - away) / speed
    if (at > seconds) continue
    // A piece seen from its side is much louder than one that points at the listener.
    const facing = 1 - 0.85 * Math.abs((x * dx + y * dy + z * dz) / path)
    const length = Math.max(8, samples(random.range(0.0025, 0.007) * (1 + path / 2500)))
    const wave = new Float32Array(length)
    for (let n = 0; n < length; n++) wave[n] = 1 - (2 * n) / (length - 1)
    const layer = Math.min(6, Math.floor(Math.log2(1 + path / 110)))
    layers[layer].add(
      wave,
      at,
      (facing * (away + 60)) / (path + 60),
      Math.max(-0.9, Math.min(0.9, ((width * z) / path) * 1.6))
    )
  }
  layers.forEach((layer, i) => {
    const hz = Math.max(130, 9000 / (1 + (110 * (2 ** i - 1)) / 45))
    out.layer(layer.each(side => filter(filter(filter(side, "low", hz), "low", hz * 1.6), "high", 26)))
  })
  return out.each(side => shape(side, t => Math.min(1, (seconds - t) / (seconds * 0.35))))
}

/** Filter noise as if it had always been running, so that its end meets its start. */
export function circular(random, seconds, process) {
  const once = noise(seconds, random)
  const twice = new Float32Array(once.length * 2)
  twice.set(once)
  twice.set(once, once.length)
  return process(twice).slice(once.length)
}
/** A slow movement that repeats after `seconds`: a few waves with whole numbers of turns. */
export function weave(random, seconds, turns) {
  const waves = turns.map(n => [(2 * Math.PI * n) / seconds, random.range(0, 2 * Math.PI), 1 / Math.sqrt(n)])
  const top = waves.reduce((sum, [, , size]) => sum + size, 0)
  return t => waves.reduce((sum, [w, phase, size]) => sum + size * Math.sin(w * t + phase), 0) / top
}

export function wind(random, seconds, { low = 170, high = 620, howl = 0.25 }) {
  const out = new Stereo(samples(seconds), true)
  for (const pan of [-0.75, 0.75]) {
    const gust = weave(random, seconds, [1, 2, 3, 5])
    const force = t => 0.5 + 0.5 * gust(t)
    const air = circular(random, seconds, x =>
      sweep(filter(x, "low", 2400), "band", t => low + (high - low) * force(t), 0.55)
    )
    out.add(
      shape(air, t => 0.25 + 0.75 * force(t) ** 1.6),
      0,
      1,
      pan
    )
    // The gate hums when the wind crosses it.
    const reed = circular(random, seconds, x => sweep(x, "band", t => 380 + 260 * force(t), 26))
    out.add(
      shape(reed, t => force(t) ** 3),
      0,
      howl,
      pan * 0.6
    )
    const breath = circular(random, seconds, x => filter(filter(x, "high", 1800), "low", 5000))
    out.add(
      shape(breath, t => force(t) ** 2.4),
      0,
      0.06,
      pan
    )
  }
  return out
}

/** Ripples that slap the posts now and then. */
export function shore(out, random, seconds, { perSecond, gain }) {
  for (let t = random.wait(perSecond); t < seconds; t += random.wait(perSecond)) {
    const pan = random.range(-0.8, 0.8)
    const size = random.range(0.3, 1)
    for (let i = 0; i < 6; i++)
      out.add(
        bubble(random, random.octaves(0.0025, 0.009), 1.2),
        t + random.next() ** 0.7 * 0.35,
        gain * size * random.range(0.2, 0.7),
        pan
      )
  }
  return out
}

/** Rain on open water: a hiss of fine drops far off, thousands of single drops near by, and a few fat ones. */
export function rain(random, seconds, { perSecond = 620 }) {
  const out = new Stereo(samples(seconds), true)
  for (const pan of [-0.9, -0.3, 0.3, 0.9]) {
    const far = circular(random, seconds, x => filter(filter(x, "high", 900), "low", 6800))
    const heavier = weave(random, seconds, [1, 2, 3])
    out.add(
      shape(far, t => 0.8 + 0.2 * heavier(t)),
      0,
      0.085,
      pan
    )
    out.add(
      circular(random, seconds, x => filter(filter(x, "band", 340, 0.5), "low", 900)),
      0,
      0.05,
      pan
    )
  }
  for (let i = 0; i < perSecond * seconds; i++) {
    const near = random.next() ** 5
    const radius = random.octaves(0.0006, 0.0011 + 0.0028 * near)
    out.add(
      bubble(random, radius),
      random.next() * seconds,
      (0.03 + 0.3 * near) * random.range(0.3, 1),
      random.range(-1, 1)
    )
    if (near < 0.25) continue
    const tick = shape(noise(0.012, random), t => Math.min(1, t / 0.0002) * Math.exp(-t / 0.0016))
    out.add(filter(tick, "high", 2600), random.next() * seconds, 0.1 * near, random.range(-1, 1))
  }
  return out
}

/**
 * Autumn insects. Each rubs its wings `strokes` times a second and shapes them into a call. The bell cricket swells
 * and fades, the tree cricket trills without end, the hammer cricket only taps.
 */
export function insects(out, random, seconds) {
  const call = ({ hz, strokes, length, size, swell, bend = 0 }) => {
    const x = silence(length)
    let phase = 0
    for (let i = 0; i < x.length; i++) {
      const t = i / rate
      const along = t / length
      const stroke = (t * strokes) % 1
      phase += (hz * (1 + bend * along) * (1 + 0.006 * Math.sin(2 * Math.PI * stroke))) / rate
      const pulse = stroke < 0.72 ? Math.sin((Math.PI * stroke) / 0.72) ** 1.5 : 0
      x[i] = size * pulse * swell(along) * (Math.sin(2 * Math.PI * phase) + 0.09 * Math.sin(4 * Math.PI * phase))
    }
    return x
  }
  const slow = a => Math.sin(Math.PI * a) ** 0.8 * (0.35 + 0.65 * a)
  // Bell crickets: two close, one across the water. Whole numbers of calls fit the loop.
  for (const [hz, count, pan, size] of [
    [4180, 7, -0.55, 0.5],
    [4020, 6, 0.6, 0.34],
    [4330, 5, 0.15, 0.14]
  ]) {
    const gap = seconds / count
    for (let n = 0; n < count; n++) {
      out.add(
        call({ hz: hz * random.range(0.995, 1.005), strokes: 27, length: gap * 0.62, size, swell: slow }),
        n * gap + random.range(0, gap * 0.12),
        1,
        pan
      )
    }
  }
  for (const [hz, pan, size] of [
    [5350, 0.85, 0.05],
    [5820, -0.9, 0.04]
  ]) {
    const pieces = 8
    for (let n = 0; n < pieces; n++) {
      out.add(
        call({ hz, strokes: 46, length: (seconds / pieces) * 1.25, size, swell: a => Math.sin(Math.PI * a) }),
        (n * seconds) / pieces,
        1,
        pan
      )
    }
  }
  const taps = 11
  for (let n = 0; n < taps; n++) {
    if (n % 11 > 7) continue
    out.add(call({ hz: 4900, strokes: 30, length: 0.045, size: 0.2, swell: () => 1 }), 2 + n * 0.62, 1, -0.2)
  }
  return out
}

/** Set the average loudness of a bed that plays under everything else. */
export function bed(sound, db) {
  const gain = decibels(db - loudness(sound).mean)
  return limit(
    sound.each(x => scale(x, gain)),
    0.8
  )
}
