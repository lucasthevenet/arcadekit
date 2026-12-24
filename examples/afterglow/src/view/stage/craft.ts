/** The craft: one hull for everybody, painted in eight liveries, and the fire behind it. */
import { Color, CylinderGeometry, DoubleSide } from "three"
import type { Three } from "@arcadekit/three"
import { Vec3 } from "arcadekit/math"
import { fieldSize } from "../../race/race.ts"
import { liveries, type Livery } from "../liveries.ts"
import { luminous, solid } from "./light.ts"
import { beam, type Corner, loft, plate, type Put, Sculpture } from "./sculpt.ts"

/** Model space looks down -z, like a camera. */
const model: Put = (right, up, forward) => Vec3.make(right, up, -forward)
const mirrored = (side: number): Put => (right, up, forward) => model(right * side, up, forward)

/** What a face is made of, kept in its `mark`. */
const part = { paint: 0, accent: 1, dark: 2, glass: 3, fire: 4, lamp: 5 } as const

/** The two big engines and the small one between them. */
const nozzles = [
  { right: 1.7, up: 0, size: 0.44 }, { right: -1.7, up: 0, size: 0.44 }, { right: 0, up: 0.2, size: 0.25 }
] as const
const stern = -3.55

/** The needle down the middle, with the cockpit let into it. */
function fuselage(target: Sculpture) {
  loft(target, model, [
    { forward: 5.4, up: -0.16, wide: 0.02, tall: 0.02 },
    { forward: 5, up: -0.15, wide: 0.12, tall: 0.05 },
    { forward: 3.8, up: -0.1, wide: 0.3, tall: 0.13 },
    { forward: 2.4, up: -0.02, wide: 0.46, tall: 0.24 },
    { forward: 1, up: 0.08, wide: 0.6, tall: 0.36 },
    { forward: -0.6, up: 0.16, wide: 0.64, tall: 0.43 },
    { forward: -2.2, up: 0.2, wide: 0.5, tall: 0.38 },
    { forward: -3.3, up: 0.2, wide: 0.34, tall: 0.3 }
  ], { sides: 28 })
  loft(target, model, [
    { forward: 2.7, up: 0.2, wide: 0.04, tall: 0.02 },
    { forward: 2, up: 0.27, wide: 0.22, tall: 0.12 },
    { forward: 1, up: 0.4, wide: 0.32, tall: 0.21 },
    { forward: 0, up: 0.5, wide: 0.3, tall: 0.2 },
    { forward: -1.3, up: 0.55, wide: 0.08, tall: 0.07 }
  ], { sides: 18, square: 2, mark: part.glass })
}

/** One flat body that runs from engine to engine, so the craft reads as a single thing from behind. */
function wing(target: Sculpture) {
  loft(target, model, [
    { forward: 3, up: -0.1, wide: 0.3, tall: 0.06 },
    { forward: 1.8, up: -0.1, wide: 0.95, tall: 0.13 },
    { forward: 0.6, up: -0.08, wide: 1.6, tall: 0.17 },
    { forward: -1, up: -0.05, wide: 1.8, tall: 0.21 },
    { forward: -3.1, up: -0.02, wide: 1.8, tall: 0.2 }
  ], { sides: 32, square: 5, mark: part.dark })
  // The tail light, which tells a rival's colours from far behind.
  const tail: Put = (right, up, forward) => model(right, up, forward - 3.12)
  for (const side of [-1, 1]) {
    beam(target, tail, [side * 0.42, 0.02], [side * 1.2, -0.01], { thick: 0.07, deep: 0.1, mark: part.lamp })
  }
}

function engine(target: Sculpture, side: -1 | 1) {
  const put = mirrored(side), right = side * 1.7
  loft(target, model, [
    { forward: 2.5, right, up: -0.08, wide: 0.3, tall: 0.24 },
    { forward: 2.3, right, up: -0.08, wide: 0.37, tall: 0.31 },
    { forward: 0.6, right, up: -0.02, wide: 0.45, tall: 0.41 },
    { forward: -1.6, right, up: 0, wide: 0.52, tall: 0.48 },
    { forward: -2.7, right, up: 0, wide: 0.5, tall: 0.47 }
  ], { sides: 26, square: 3.2 })
  // The intake in front, a dark cone sunk into the engine.
  loft(target, model, [
    { forward: 2.51, right, up: -0.08, wide: 0.29, tall: 0.23 }, { forward: 2, right, up: -0.08, wide: 0.02, tall: 0.02 }
  ], { sides: 26, square: 3.2, mark: part.dark })

  // The mirror turns faces inside out, so an outline runs the other way on the left.
  const cut = (outline: readonly (readonly [number, number])[]) => side < 0 ? [...outline].reverse() : outline
  // A blade droops from the engine to the tip, where a keel stands on it.
  const blade: Put = (x, up, forward) => put(x, up - 0.08 - (x - 2) * 0.3, forward)
  plate(target, blade, cut([[2, 1.4], [2, -2.7], [3, -3.4], [3, -1.6]]), 0.08)
  const keel: Put = (up, x, forward) => put(3 + up * 0.12 - x, -0.4 + up, forward)
  plate(target, keel, cut([[0.62, -2.5], [0.62, -3.7], [-0.12, -3.5], [-0.12, -1.2]]), 0.07, part.accent)
  // The fin leans out over the engine and is swept back past the stern.
  const fin: Put = (up, x, forward) => put(1.72 + up * 0.42 - x, 0.4 + up, forward)
  plate(target, fin, cut([[1.12, -3.1], [1.12, -4], [0, -2.7], [0, -0.7]]), 0.08, part.accent)
}

/** A dark throat with the fire deep inside. */
function nozzle(target: Sculpture, { right, up, size }: (typeof nozzles)[number]) {
  const ring = (reach: number, forward: number) => Array.from({ length: 24 }, (_, i): Corner => {
    const angle = i / 24 * 2 * Math.PI
    return { at: model(right + Math.cos(angle) * size * reach, up + Math.sin(angle) * size * reach, forward), road: [reach, angle] }
  })
  const bands = [
    { from: ring(1.12, stern + 1), to: ring(1, stern), mark: part.dark },
    { from: ring(1, stern), to: ring(0.84, stern), mark: part.dark },
    { from: ring(0.84, stern), to: ring(0.7, stern + 0.5), mark: part.fire },
    { from: ring(0.7, stern + 0.5), to: ring(0.02, stern + 0.55), mark: part.fire }
  ]
  for (const { from, to, mark } of bands) {
    from.forEach((corner, i) => {
      const next = (i + 1) % from.length
      target.face([corner, to[i]!, to[next]!, from[next]!].reverse(), mark)
    })
  }
}

function hull() {
  const target = new Sculpture()
  fuselage(target)
  wing(target)
  engine(target, -1)
  engine(target, 1)
  for (const each of nozzles) nozzle(target, each)
  return target.cast()
}

const uniform = (value: Color) => ({ value })

const skin = ({ paint, accent }: Livery, burn: { value: number }) => solid({
  smear: 0,
  side: DoubleSide,
  uniforms: { paint: uniform(new Color(paint)), accent: uniform(new Color(accent)), burn },
  shared: /* glsl */ `
    attribute vec2 road;
    attribute float mark;
    varying vec2 vRoad;
    varying float vPart, vSide;
    uniform vec3 paint, accent;
    uniform float burn;
  `,
  vertex: "vRoad = road; vPart = mark; vSide = dot(facing, normalize(modelMatrix[0].xyz));",
  surface: /* glsl */ `
    float forward = vRoad.x, around = vRoad.y;
    if (vPart < .5) {
      // Lacquer over dark composite: the accent sweeps back from the nose and the belly stays bare.
      float side = abs(sin(around));
      float band = max(step(3.3 - side * .9, forward), stroke(forward + 1.6 + side * .7, .1));
      s.albedo = mix(paint, accent, band);
      s.albedo = mix(s.albedo, vec3(.03), smoothstep(-.3, -.42, sin(around)));
      float seams = max(stroke(fract(forward / 1.1) * 1.1 - .55, .01), stroke(sin(around) - .55, .01));
      s.albedo *= 1. - seams * .8;
      s.gloss = .6;
    } else if (vPart < 1.5) {
      // Fins and keels glow along their trailing edge.
      s.albedo = accent * .8;
      s.metal = .5;
      s.gloss = .6;
      s.glow = accent * smoothstep(-3.05, -3.6, forward) * .8;
    } else if (vPart < 2.5) {
      s.albedo = vec3(.09, .095, .11);
      s.metal = .8;
      s.gloss = .5;
      s.albedo *= 1. - .6 * stroke(fract(forward / .55) * .55 - .27, .012);
    } else if (vPart < 3.5) {
      s.albedo = vec3(.01, .012, .02);
      s.gloss = 1.;
      s.glow = accent * .05;
    } else if (vPart < 4.5) {
      // Down the throat it is hottest in the middle.
      float reach = vRoad.x;
      vec3 hot = mix(accent, vec3(1., .95, .9), smoothstep(.75, .1, reach) * .8 + burn * .2);
      s.albedo = vec3(.02);
      s.glow = hot * (smoothstep(.95, .2, reach) * 2.4 + .2) * (.7 + burn * 2.2);
    } else {
      s.albedo = vec3(0.);
      s.glow = accent * (1.6 + burn);
    }
    // Neon from the rails on either flank.
    s.glow += (s.albedo * .5 + .02) * (port * pow(max(-vSide, 0.), 2.) + starboard * pow(max(vSide, 0.), 2.)) * .5;
  `
})

/** A cone of fire, open at both ends and brightest where the eye looks through most of it. */
const flame = new CylinderGeometry(1, 0.08, 1, 20, 6, true).rotateX(-Math.PI / 2).translate(0, 0, 0.5)

const fire = ({ accent }: Livery, burn: { value: number }) => luminous({
  uniforms: { accent: uniform(new Color(accent)), burn },
  shared: "varying float vAlong; uniform float burn; uniform vec3 accent;",
  vertex: "vAlong = position.z;",
  light: /* glsl */ `
    float through = abs(dot(normalize(vNormal), normalize(cameraPosition - vPoint)));
    float flicker = .85 + .15 * sin(time * 90. + vAlong * 22.);
    float diamonds = 1. + burn * 1.2 * pow(.5 + .5 * sin(vAlong * 30. - time * 40.), 4.);
    vec3 hot = mix(accent, vec3(1., .96, .92), .35 * (1. - vAlong) + burn * .25);
    c = hot * pow(through, 1.8) * pow(max(1. - vAlong, 0.), 1.8) * flicker * diamonds * (.9 + burn * 3.);
  `
})

const geometry = hull()
const fleet = Array.from({ length: fieldSize }, (_, i) => {
  const burn = { value: 0 }
  return { burn, skin: skin(liveries[i]!, burn), fire: fire(liveries[i]!, burn) }
})

/** Set how hard a craft burns, from 0 to 1. */
export function ignite(index: number, burn: number) {
  fleet[index]!.burn.value = burn
}

/** Draw one craft. `push` says how hard the engines work, with or without the burn. */
export function craft(h: Three.Draw, index: number, place: Three.Transform, { burn, push }: { readonly burn: number; readonly push: number }) {
  const own = fleet[index]!
  return h.group(`craft-${index}`, place,
    h.mesh("hull", geometry, own.skin),
    ...nozzles.map(({ right, up, size }, i) => h.mesh(`fire-${i}`, flame, own.fire, {
      position: [right, up, 0.1 - stern], scale: [size * 0.8, size * 0.8, 0.4 + push * 1.6 + burn * 4], renderOrder: 20
    }))
  )
}
