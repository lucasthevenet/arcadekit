/** A city that stands in the clouds: towers of lit windows, and traffic that threads between them. */
import { BoxGeometry, InstancedBufferAttribute, InstancedBufferGeometry } from "three"
import type { Three } from "@arcadekit/three"
import type { Track } from "../../track/index.ts"
import { cloudTop, everywhere, luminous, solid } from "./light.ts"

/** A small repeatable generator, so a city looks the same in every run. */
function dice(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

/** A coarse map of the ground the road covers, to keep towers out of it. */
function reserve(track: Track, size: number) {
  const taken = new Map<string, number>()
  track.frames.forEach(({ position }) => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const key = `${Math.floor(position.x / size) + dx},${Math.floor(position.z / size) + dz}`
        taken.set(key, Math.min(taken.get(key) ?? Infinity, position.y))
      }
    }
  })
  /** The height a tower may reach at a spot. Under a high road there is room for a low roof. */
  return (x: number, z: number) => {
    const lowest = taken.get(`${Math.floor(x / size)},${Math.floor(z / size)}`)
    return lowest === undefined ? Infinity : lowest - 22
  }
}

const windows = solid({
  shared: /* glsl */ `
    attribute vec3 base, extent;
    attribute float seed;
    varying vec3 vOwn, vFace;
    varying float vSeed, vTall;
  `,
  vertex: /* glsl */ `
    // Each tower steps in once on its way up.
    float up = position.y + .5;
    float ledge = .45 + fract(seed * 7.) * .35;
    float shrink = 1. - step(ledge, up - .001) * (.12 + .3 * fract(seed * 13.));
    vOwn = vec3(position.x * extent.x * shrink, up * extent.y, position.z * extent.z * shrink);
    point = base + vOwn;
    vFace = normal;
    vSeed = seed;
    vTall = extent.y;
  `,
  surface: /* glsl */ `
    float wall = 1. - abs(vFace.y);
    vec2 cell = vec2(abs(vFace.x) > .5 ? vOwn.z : vOwn.x, vOwn.y) / vec2(4.2, 5.6);
    vec2 id = floor(cell) + vSeed * 311.;
    vec2 pane = fract(cell);
    // Far away the windows melt into the average they would have anyway.
    float detail = 1. - smoothstep(.25, .9, max(fwidth(cell.x), fwidth(cell.y)));
    float busy = .16 + .3 * fract(vSeed * 5.) + .25 * step(.86, hash(vec2(floor(cell.y / 3.), vSeed)));
    float lit_ = step(1. - busy, hash(id)) * (.35 + .65 * hash(id + 5.));
    float shape = smoothstep(.06, .12, pane.x) * smoothstep(.94, .88, pane.x) * smoothstep(.2, .26, pane.y) * smoothstep(.86, .8, pane.y);
    float shine = mix(busy * .34, lit_ * shape, detail) * wall;
    vec3 tint = mix(lamp, mix(port, starboard, step(.5, fract(vSeed * 3.))) * .5, step(.8, hash(id.yy + 2.)) * .8);
    s.albedo = mix(vec3(.05, .055, .08), vec3(.1, .1, .14), fract(vSeed * 17.));
    s.metal = .55;
    s.gloss = mix(.35, .85, shape * detail * wall);
    s.glow = tint * shine * .42;
    // A crown of light and a beacon on the tallest.
    float crown = stroke(vOwn.y - vTall + 2.5, .7) * step(.55, fract(vSeed * 23.)) * wall;
    s.glow += mix(port, starboard, step(.5, fract(vSeed * 3.))) * crown * .7;
    s.glow += vec3(1., .1, .05) * step(.5, vFace.y) * step(260., vTall) * step(.6, sin(time * 2.4 + vSeed * 40.)) * 3.;
  `
})

const streaks = luminous({
  shared: /* glsl */ `
    attribute vec3 from, toward;
    attribute vec4 trip;
    varying float vAlong, vLane, vShow;
  `,
  vertex: /* glsl */ `
    float at = fract(trip.x + time * trip.y);
    vec3 centre = from + toward * (at - .5);
    vec3 forward = normalize(toward);
    vAlong = position.z + .5;
    vLane = trip.w;
    vShow = smoothstep(0., .06, at) * smoothstep(1., .94, at);
    point = centre + forward * position.z * 17. * trip.z + broadside(forward, centre) * position.x * (2. + hairline(centre) * 2.);
  `,
  // Tail lights one way and head lamps the other.
  light: "c = mix(vec3(1., .16, .1), vec3(1., .93, .8), vLane) * vAlong * vAlong * vShow * 1.6;"
})

function instanced(count: number, attributes: Readonly<Record<string, readonly [size: number, values: number[]]>>) {
  const box = new BoxGeometry(1, 1, 1, 1, 6, 1)
  const geometry = new InstancedBufferGeometry()
  geometry.setIndex(box.index)
  for (const name of ["position", "normal"]) geometry.setAttribute(name, box.getAttribute(name))
  for (const [name, [size, values]] of Object.entries(attributes)) {
    geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(values), size))
  }
  geometry.instanceCount = count
  return everywhere(geometry)
}

export function city(track: Track) {
  const roll = dice(track.course.name.length * 7919)
  const roof = reserve(track, 44)
  const xs = track.frames.map(({ position }) => position.x), zs = track.frames.map(({ position }) => position.z)
  const middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2] as const

  const base: number[] = [], extent: number[] = [], seed: number[] = []
  // Districts first, then towers around each, so there are streets of open cloud between them.
  for (let district = 0; district < 46; district++) {
    const angle = roll() * 2 * Math.PI, away = 200 + roll() ** 0.7 * 3400
    const x = middle[0] + Math.cos(angle) * away, z = middle[1] + Math.sin(angle) * away
    const density = 10 + roll() * 34, height = 90 + roll() ** 2 * 420
    for (let i = 0; i < density; i++) {
      const px = x + (roll() + roll() - 1) * 330, pz = z + (roll() + roll() - 1) * 330
      const room = roof(px, pz)
      const wide = 18 + roll() * 34, deep = 18 + roll() * 34
      const tall = Math.min(room, height * (0.25 + roll() * 0.95))
      if (tall < cloudTop + 26 || (room < Infinity && roll() < 0.5)) continue
      base.push(px, -110, pz)
      extent.push(wide, tall + 110, deep)
      seed.push(roll())
    }
  }

  const from: number[] = [], toward: number[] = [], trip: number[] = []
  for (let lane = 0; lane < 26; lane++) {
    const angle = roll() * 2 * Math.PI, height = 50 + roll() * 230
    const x = middle[0] + (roll() - 0.5) * 3600, z = middle[1] + (roll() - 0.5) * 3600
    for (let i = 0; i < 34; i++) {
      const back = i % 2 ? -1 : 1
      from.push(x + Math.sin(angle) * back * 5, height + back * 3, z - Math.cos(angle) * back * 5)
      toward.push(Math.cos(angle) * 4200 * back, 0, Math.sin(angle) * 4200 * back)
      trip.push(roll(), 0.012 + roll() * 0.008, 0.6 + roll() * 0.8, i % 2)
    }
  }

  const towers = instanced(seed.length, { base: [3, base], extent: [3, extent], seed: [1, seed] })
  const traffic = instanced(trip.length / 4, { from: [3, from], toward: [3, toward], trip: [4, trip] })
  return (h: Three.Draw): readonly Three.Node[] => [
    h.mesh("towers", towers, windows), h.mesh("traffic", traffic, streaks, { renderOrder: 15 })
  ]
}
