/** The road and what stands on it: rails, pads, charging lanes, the ribs of a tunnel and the great halos. */
import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RepeatWrapping, RGBAFormat, Vector4 } from "three"
import type { Three } from "@arcadekit/three"
import { Vec3 } from "arcadekit/math"
import { strips } from "../../race/handling.ts"
import { fieldSize } from "../../race/race.ts"
import { sample, span, type Track } from "../../track/index.ts"
import { luminous, solid } from "./light.ts"
import { beam, extrude, onRoad, type Point, type Put, Sculpture, truss } from "./sculpt.ts"

/** Metres between two lamp posts, and between two ribs of a tunnel. */
const postSpacing = 75
const ribSpacing = 15

/** Where each craft is above the road: metres along and across, and how hard it burns. */
const craft = Array.from({ length: fieldSize }, () => new Vector4())

/** Let a craft throw its shadow and its light on the road. */
export function overRoad(index: number, along: number, across: number, burn: number) {
  craft[index]!.set(along, across, burn, 0)
}

/** The road's columns as a strip of texture: bend, half width and whether a tunnel is overhead. */
function columns(track: Track) {
  const data = new Uint16Array(track.frames.length * 4)
  track.bend.forEach((bend, i) => {
    data[i * 4] = DataUtils.toHalfFloat(bend)
    data[i * 4 + 1] = DataUtils.toHalfFloat(track.half[i]!)
  })
  for (const stretch of track.course.tunnels) {
    const { from, to } = span(track, stretch)
    for (let along = from; along < to; along += track.step) {
      data[Math.floor(along / track.step) % track.frames.length * 4 + 2] = DataUtils.toHalfFloat(1)
    }
  }
  const texture = new DataTexture(data, track.frames.length, 1, RGBAFormat, HalfFloatType)
  texture.wrapS = RepeatWrapping
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

const shared = /* glsl */ `
  attribute vec2 road;
  attribute float mark;
  varying vec2 vRoad;
  varying float vMark;
`
const vertex = "vRoad = road; vMark = mark;"

const asphalt = (track: Track) => solid({
  uniforms: { craft: { value: craft }, columns: { value: columns(track) }, lap: { value: track.length } },
  shared: /* glsl */ `
    ${shared}
    uniform vec4 craft[${fieldSize}];
    uniform sampler2D columns;
    uniform float lap;
  `,
  vertex,
  surface: /* glsl */ `
    float along = vRoad.x, across = vRoad.y;
    vec3 column = texture2D(columns, vec2(along / lap, .5)).rgb;
    float bend = column.r, edge = column.g - abs(across), roof = column.b;
    vec3 rail = across < 0. ? port : starboard;

    // Plates of dark composite, each polished a little differently.
    vec2 plate = vec2(along / 9., across / 7.5);
    plate.y += .5 * mod(floor(plate.x), 2.);
    float tone = hash(floor(plate));
    vec2 seam = (.5 - abs(fract(plate) - .5)) * vec2(9., 7.5);
    float joint = max(stroke(seam.x, .05), stroke(seam.y, .04));
    s.albedo = mix(vec3(.016, .018, .028), vec3(.034, .036, .052), tone) * (1. - joint * .8);
    // Rain has left the plates wet in places, and there they turn into mirrors.
    vec2 pool = texture2D(grain, vec2(along / 260., across / 70.)).rb;
    float wet = smoothstep(.42, .62, pool.x + pool.y * .22 - .06);
    s.gloss = mix(.5 + tone * .2, 1., wet) - joint * .4;
    s.normal = normalize(s.normal + (texture2D(grain, vec2(along, across) / 9.).rgb - .5) * mix(.09, .012, wet));
    s.albedo *= 1. - wet * .5;

    // Light in the surface: a line inside either rail, dashes down the middle and runners racing ahead of the field.
    s.glow += rail * stroke(edge - 1.4, .07) * .4;
    s.glow += vec3(.6, .75, 1.) * stroke(across, .07) * step(.5, fract(along / 18.)) * .5;
    s.glow += rail * stroke(edge - 1.4, .12) * pow(fract(along / 170. - time * 1.1), 14.) * 1.6;
    // The rails, the lamp posts and the ribs of a tunnel, mirrored in the polish.
    s.glow += rail * (exp(-edge * 1.1) * .02 + exp(-edge * .22) * mix(.003, .016, wet));
    float post = (fract(along / ${postSpacing}. + .5) - .5) * ${postSpacing}.;
    s.glow += rail * exp(-post * post * .02) * exp(-edge * .3) * .05;
    float bar = (fract(along / ${ribSpacing}. + .5) - .5) * ${ribSpacing}.;
    s.glow += lamp * roof * exp(-bar * bar * .35) * mix(.03, .12, wet) * smoothstep(0., 4., edge);
    s.open *= 1. - roof * .6;

    // Arrows along the outside of a corner.
    float outside = smoothstep(.0022, .005, abs(bend)) * step(0., -bend * across);
    float arrow = fract((along - abs(edge - 4.4) * 1.7) / 8.);
    s.glow += rail * outside * stroke(arrow - .3, .07) * smoothstep(1.9, 1.8, abs(edge - 4.4)) * .2;

    // The start and finish line.
    float home = mod(along + lap * .5, lap) - lap * .5;
    if (abs(home) < 3.) {
      vec2 square = floor(vec2(home, across) / 1.5);
      s.albedo = vec3(mod(square.x + square.y, 2.) * .8 + .02);
      s.glow += s.albedo * .7;
    }

    // Every craft keeps the sky off the road under it and lights the road behind it.
    for (int i = 0; i < ${fieldSize}; i++) {
      vec2 d = vec2(mod(along - craft[i].x + lap * .5, lap) - lap * .5, across - craft[i].y);
      vec2 near = d / vec2(4.2, 2.3);
      s.open *= 1. - .88 * exp(-dot(near, near));
      float behind = smoothstep(1., -5., d.x) * exp(-max(-d.x - 4., 0.) * .16) * exp(-d.y * d.y * .12);
      s.glow += vec3(1., .5, .2) * behind * (.04 + craft[i].z * .3);
    }
  `
})

/** Metal with lamps in it. A `mark` up to 1 takes the colour of its side of the road, and 2 takes the lamp colour. */
const metalwork = solid({
  shared,
  vertex: `${vertex}
    // A lamp never gets thinner than the screen can show.
    point += facing * mark * hairline(point);
  `,
  surface: /* glsl */ `
    vec3 rail = vRoad.y < 0. ? port : starboard;
    s.albedo = vec3(.13, .14, .19);
    s.metal = .75;
    s.gloss = .5;
    s.albedo *= 1. - .5 * stroke(fract(vRoad.x / 4.) - .5, .012);
    float wave = .75 + .25 * sin(vRoad.x * .05 - time * 7.);
    s.glow = vMark > 1.5 ? lamp * wave * 1.6 : rail * vMark * wave;
  `
})

const chevrons = luminous({
  shared,
  vertex,
  // `mark` is half the width, positive for a pad and negative for a lane.
  light: /* glsl */ `
    float across = vRoad.y, wide = abs(vMark);
    float arrow = fract((vRoad.x - abs(across) * 1.1) / 4. - time * 3.);
    float inside = smoothstep(wide, wide - .3, abs(across));
    c = vMark > 0.
      ? vec3(1., .55, .12) * (stroke(arrow - .5, .2) * 1.5 * (.4 + .6 * step(.5, fract(vRoad.x / 4. + time * 2.))) + stroke(abs(across) - wide + .3, .08) * 1.6 + .08) * inside
      : vec3(.25, 1., .75) * (stroke(abs(across) - wide + .4, .1) * 2. + pow(arrow, 5.) * .8 + .08) * inside;
  `,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
})

function structure(track: Track) {
  const target = new Sculpture()
  // A kerb inside, a slab underneath and a tube of light on either rail.
  extrude(target, track, [
    [1, 0, 0], [1, 0.5, 0.9], [1, 1.6, 0.9], [1, 2.8, -0.9], [1, -3.5, -3],
    [-1, -3.5, -3], [-1, 2.8, -0.9], [-1, 1.6, 0.9], [-1, 0.5, 0.9], [-1, 0, 0]
  ])
  extrude(target, track, [[-1, 1.2, 0.9], [-1, 1.1, 1.18], [-1, 0.8, 1.18], [-1, 0.7, 0.9]], { mark: 1 })
  extrude(target, track, [[1, 0.7, 0.9], [1, 0.8, 1.18], [1, 1.1, 1.18], [1, 1.2, 0.9]], { mark: 1 })
  extrude(target, track, [[1, -9.5, -3.02], [1, -10, -3.3], [-1, -10, -3.3], [-1, -9.5, -3.02]], { mark: 0.35 })

  for (const stretch of track.course.tunnels) {
    const { from, to } = span(track, stretch)
    // On whole multiples of the spacing, which is where the road expects to mirror them.
    for (let along = Math.ceil(from / ribSpacing) * ribSpacing; along <= to; along += ribSpacing) rib(target, track, along)
  }
  for (const at of track.course.halos) halo(target, track, track.distanceOf(at))
  for (let along = 0; along < track.length; along += postSpacing) posts(target, track, along)
  columnsBelow(target, track)
  return target.cast()
}

/** A bar bent over the road, with a line of light inside it. */
function rib(target: Sculpture, track: Track, along: number) {
  const put = onRoad(track, along), half = sample(track, track.half, along)
  const bent = (inset: number): readonly Point[] => {
    const wide = half + 3.4 - inset, tall = 13 - inset
    return [[-wide, -1.5], [-wide - 1.4, tall * 0.5], [-wide * 0.6, tall], [wide * 0.6, tall], [wide + 1.4, tall * 0.5], [wide, -1.5]]
  }
  truss(target, put, bent(0), { thick: 1.1, deep: 1.7, along })
  truss(target, put, bent(0.75), { thick: 0.3, deep: 0.7, mark: 2, along })
}

/** A lamp post on either rail. They mostly show how fast the road goes by. */
function posts(target: Sculpture, track: Track, along: number) {
  const put = onRoad(track, along), half = sample(track, track.half, along)
  for (const side of [-1, 1]) {
    const x = side * (half + 2.1)
    beam(target, put, [x, -0.5], [x + side * 0.5, 4.6], { thick: 0.5, deep: 0.7, along })
    beam(target, put, [x + side * 0.15, 1.4], [x + side * 0.42, 4.2], { thick: 0.62, deep: 0.3, mark: 1, along })
  }
}

/** A ring the whole road flies through. */
function halo(target: Sculpture, track: Track, along: number) {
  const put = onRoad(track, along), around = 72
  const ring = (radius: number): readonly Point[] => Array.from({ length: around + 1 }, (_, i) => {
    const angle = i / around * 2 * Math.PI
    return [Math.sin(angle) * radius, Math.cos(angle) * radius + 14]
  })
  truss(target, put, ring(64), { thick: 5, deep: 7, along })
  truss(target, put, ring(61), { thick: 0.8, deep: 2.4, mark: 2, along })
  truss(target, put, ring(70), { thick: 0.6, deep: 1, mark: 2, along })
}

/** Columns that carry the level parts of the road down into the clouds. */
function columnsBelow(target: Sculpture, track: Track) {
  for (let along = 60; along < track.length; along += 180) {
    const frame = track.frames[Math.round(along / track.step) % track.frames.length]!
    const clear = track.frames.every(({ position }) =>
      position.y > frame.position.y - 12 || Math.abs(position.x - frame.position.x) + Math.abs(position.z - frame.position.z) > 70)
    if (frame.up.y < 0.9 || !clear) continue
    const forward = Vec3.normalize(Vec3.make(frame.forward.x, 0, frame.forward.z))
    const right = Vec3.cross(forward, Vec3.unitY)
    const put: Put = (x, y, z) =>
      Vec3.add(frame.position, Vec3.add(Vec3.scale(right, x), Vec3.add(Vec3.scale(Vec3.unitY, y), Vec3.scale(forward, z))))
    const depth = -frame.position.y - 90
    for (const side of [-1, 1]) {
      beam(target, put, [side * 5, -3], [side * 9, depth], { thick: 4, deep: 5, along })
      beam(target, put, [side * 7.2, -6], [side * 11.2, depth], { thick: 0.4, deep: 0.8, mark: 1, along })
    }
    beam(target, put, [-8, -26], [8, -26], { thick: 3, deep: 3, along })
  }
}

function markings(track: Track) {
  const target = new Sculpture()
  const patch = (from: number, to: number, offset: number, width: number, kind: 1 | -1) =>
    extrude(target, track, [[0, offset - width / 2, 0.07], [0, offset + width / 2, 0.07]], {
      from, to, middle: offset, mark: kind * width / 2
    })
  for (const { knot, offset } of track.course.pads) {
    const at = track.distanceOf(knot)
    patch(at - 7, at + 7, offset, strips.pad, 1)
  }
  for (const { along, offset } of track.course.chargers) {
    const { from, to } = span(track, along)
    patch(from, to, offset, strips.charger, -1)
  }
  return target.cast()
}

/** Build the road once and draw it with every frame. */
export function road(track: Track) {
  const surface = new Sculpture()
  extrude(surface, track, [[-1, 0, 0], [0, 0, 0], [1, 0, 0]])
  const parts = { road: [surface.cast(), asphalt(track)], structure: [structure(track), metalwork], markings: [markings(track), chevrons] } as const
  return (h: Three.Draw): readonly Three.Node[] =>
    Object.entries(parts).map(([key, [geometry, material]]) => h.mesh(key, geometry, material))
}
