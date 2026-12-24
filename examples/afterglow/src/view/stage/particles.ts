/**
 * Small bright things: sparks where a craft touches a rail, and the dust or rain everyone flies through.
 *
 * None of them is simulated. Each is four fixed random numbers, and the vertex shader works out from the clock where
 * it is by now. Thousands cost one draw call, and a paused race freezes them in the air.
 */
import { InstancedBufferAttribute, InstancedBufferGeometry, PlaneGeometry, Vector3, Vector4 } from "three"
import type { Three } from "@arcadekit/three"
import type { Vec3 } from "arcadekit/math"
import { fieldSize } from "../../race/race.ts"
import { everywhere, luminous } from "./light.ts"

/** Copies of one quad, each with its number and four random ones. */
function swarm(count: number) {
  const quad = new PlaneGeometry(2, 1)
  const geometry = new InstancedBufferGeometry()
  geometry.setIndex(quad.index)
  for (const name of ["position", "normal"]) geometry.setAttribute(name, quad.getAttribute(name))
  const chance = Float32Array.from({ length: count * 4 }, (_, i) => Math.abs(Math.sin(i * 127.1 + 11.7) * 43758.5453) % 1)
  geometry.setAttribute("chance", new InstancedBufferAttribute(chance, 4))
  geometry.setAttribute("number", new InstancedBufferAttribute(Float32Array.from({ length: count }, (_, i) => i), 1))
  geometry.instanceCount = count
  return everywhere(geometry)
}

/** Where each craft scrapes, how fast it goes and which way the rail throws the sparks. */
const contacts = Array.from({ length: fieldSize }, () => ({ at: new Vector4(), speed: new Vector3(), away: new Vector3() }))

const sparks = swarm(fieldSize * 70)
const sparkling = luminous({
  uniforms: {
    at: { value: contacts.map(({ at }) => at) },
    speed: { value: contacts.map(({ speed }) => speed) },
    away: { value: contacts.map(({ away }) => away) }
  },
  shared: /* glsl */ `
    attribute vec4 chance;
    attribute float number;
    uniform vec4 at[${fieldSize}];
    uniform vec3 speed[${fieldSize}], away[${fieldSize}];
    varying float vAge, vPower;
  `,
  vertex: /* glsl */ `
    int craft = int(mod(number, ${fieldSize}.));
    float life = .22 + chance.y * .4;
    vAge = fract(chance.x + time / life);
    vPower = at[craft].w;
    float t = vAge * life;
    // A spark keeps some of the craft's speed and leaves the rail in a fan.
    vec3 own = speed[craft] * (.2 + chance.w * .55) + away[craft] * (3. + chance.z * 16.)
      + vec3(chance.w - .5, .2 + chance.y, chance.z - .5) * 11.;
    vec3 middle = at[craft].xyz + (own - speed[craft]) * t + vec3(0., -14. * t * t, 0.);
    vec3 path = (own + vec3(0., -28. * t, 0.)) * .014;
    point = middle + (path * position.y + broadside(path, middle) * position.x * (.015 + hairline(middle))) * step(.05, vPower);
  `,
  light: "c = mix(vec3(1., .9, .6), vec3(1., .3, .05), vAge) * (1. - vAge) * 9. * vPower;"
})

/** Tell the sparks about one craft. `power` runs from 0, where it touches nothing, to 1. */
export function scraping(craft: number, power: number, at: Vec3.Vec3, speed: Vec3.Vec3, away: Vec3.Vec3) {
  const contact = contacts[craft]!
  contact.at.set(at.x, at.y, at.z, power)
  contact.speed.set(speed.x, speed.y, speed.z)
  contact.away.set(away.x, away.y, away.z)
}

const flight = { value: new Vector3() }

const motes = swarm(900)
const drifting = luminous({
  uniforms: { flight },
  shared: /* glsl */ `
    attribute vec4 chance;
    uniform vec3 flight;
    varying float vShow;
  `,
  vertex: /* glsl */ `
    // One box of motes repeats through all of space, and only the copy around the eye is ever drawn.
    const float size = 110.;
    vec3 fixed_ = chance.xyz * size + vec3(sin(time * .4 + chance.w * 6.), -rain * time, cos(time * .3 + chance.w * 9.));
    vec3 middle = cameraPosition + mod(fixed_ - cameraPosition, size) - size * .5;
    vec3 path = (flight + vec3(0., rain, 0.)) * .011 + vec3(0., .02, 0.);
    float far = distance(cameraPosition, middle);
    vShow = smoothstep(size * .5, size * .2, far) * smoothstep(3., 9., far) * (.35 + .65 * chance.w);
    point = middle + path * position.y + broadside(path, middle) * position.x * (.008 + hairline(middle) * .7);
  `,
  light: "c = mix(skyAt(vec3(0., .2, 0.)), vec3(1.), .35) * vShow * .55;"
})

/** Set the air in motion. `velocity` is the eye's own. */
export function stir(velocity: Vec3.Vec3) {
  flight.value.set(velocity.x, velocity.y, velocity.z)
}

export const particles = (h: Three.Draw): readonly Three.Node[] => [
  h.mesh("motes", motes, drifting, { renderOrder: 16 }),
  h.mesh("sparks", sparks, sparkling, { renderOrder: 17 })
]
