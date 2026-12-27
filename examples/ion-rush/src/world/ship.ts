import { AdditiveBlending, Color, DoubleSide, MeshBasicMaterial, MeshStandardMaterial } from "three"
import { alloy, carbon, chamfer, Panels, surfaceMap, titanium, type Point, type Vertex } from "./ship-panels.ts"
import { halo, hornet, lancer, manta, marlin } from "./rival-ships.ts"
import { peregrine } from "./peregrine.ts"
import { sides, type Model, type Mount } from "./ship-parts.ts"

// Cross sections of a thrust reverser. A clipped rectangular bell surrounds
// the recessed plasma channels, with cooling ribs on the exposed casing.
function engine(body: Panels, lights: Panels, [x, w, h]: Mount) {
  const y = -0.123
  const rim = (z: number, r: number) => chamfer(z, x, y, w * r, h * r, 0.33)
  let last = rim(1.43, 0.88)
  body.face(carbon, ...last)
  for (const [z, r, paint] of [
    [1.85, 1, alloy],
    [2.1, 1, carbon],
    [2.14, 1.03, titanium],
    [2.2, 1.03, alloy],
    [2.23, 0.96, carbon],
    [2.51, 0.96, alloy],
    [2.61, 0.91, titanium],
    [2.69, 0.91, carbon],
    [2.69, 0.77, titanium],
    [2.59, 0.73, alloy],
    [2.535, 0.72, carbon]
  ] as const) {
    const ring = rim(z, r)
    ring.forEach((p, i) => {
      const next = (i + 1) % ring.length
      body.face(paint, last[i]!, p, ring[next]!, last[next]!)
    })
    last = ring
  }
  body.face(carbon, ...last)
  for (const s of sides) {
    const point = (u: number, v: number, z: number): Point => [x + u * w, y + s * v * h, z]
    lights.face(
      0x008eff,
      point(-0.6, 0.72, 2.6),
      point(0.6, 0.72, 2.6),
      point(0.6, 0.77, 2.694),
      point(-0.6, 0.77, 2.694)
    )
    for (let i = -3; i <= 3; i++) {
      const u = i * 0.217
      body.face(
        carbon,
        point(u - 0.067, 0.967, 2.24),
        point(u + 0.067, 0.967, 2.24),
        point(u + 0.058, 0.967, 2.5),
        point(u - 0.058, 0.967, 2.5)
      )
      body.face(
        titanium,
        point(u - 0.067, 0.97, 2.24),
        point(u - 0.036, 1.015, 2.24),
        point(u - 0.032, 1.015, 2.5),
        point(u - 0.058, 0.97, 2.5)
      )
    }
  }
  for (const v of [-0.39, 0, 0.39]) {
    const strip = (paint: number, a: number, b: number, z: number) =>
      lights.face(
        paint,
        [x - w * a, y + h * (v - b), z],
        [x + w * a, y + h * (v - b), z],
        [x + w * a, y + h * (v + b), z],
        [x - w * a, y + h * (v + b), z]
      )
    strip(0x008aff, 0.646, 0.156, 2.54)
    strip(0x42eeff, 0.59, 0.1, 2.545)
    strip(0xeaffff, 0.51, 0.048, 2.55)
  }
}

// Concentric ion cones stay luminous even from a low side view. The core,
// outer sheath and individual filaments share a single additive draw.
function plumes(player: boolean, mounts: readonly Mount[]) {
  const jets = new Panels("light", player)
  for (const [x, width, height] of mounts) {
    const point = (u: number, radius: number): Vertex => [
      x + 2 * width * radius * Math.cos(2 * Math.PI * u),
      radius * 2 * height * Math.sin(2 * Math.PI * u),
      0.32,
      0.26 * (1 - radius) ** 2
    ]
    jets.patch(0x008bff, 20, 5, point)
    function jet(color: number, offset: number, y: number, w: number, h: number, length: number, alpha: number) {
      jets.patch(color, 10, 5, (u, v) => {
        const a = Math.PI * 2 * u
        const taper = 1 - 0.59 * v
        return [
          x + width * (offset + taper * w * Math.cos(a)),
          height * (y + taper * h * Math.sin(a)),
          length * v,
          alpha * (1 - v) ** 1.3
        ]
      })
    }
    jet(0x006bff, 0, 0, 0.72, 0.44, 1.23, 0.16)
    jet(0x00cfff, 0, 0, 0.59, 0.28, 1.08, 0.32)
    jet(0x94ffff, 0, 0, 0.45, 0.15, 0.893, 0.51)
    for (let i = -4; i <= 4; i += player ? 1 : 2) {
      jet(
        i % 2 ? 0x14daff : 0xfaffff,
        0.128 * i,
        0.12 * Math.sin(5 * i),
        0.029,
        0.036,
        0.88 + 0.376 * Math.cos(4 * i),
        0.88
      )
    }
  }
  return jets.geometry()
}

function materials(player: boolean) {
  const finish = surfaceMap(player)
  const paint = new MeshStandardMaterial({
    vertexColors: true,
    side: DoubleSide,
    metalness: 1,
    roughness: 1,
    aoMap: finish,
    bumpMap: player ? finish : null,
    bumpScale: 0.18,
    metalnessMap: finish,
    roughnessMap: finish,
    envMapIntensity: 0.87
  })
  const neon = new MeshBasicMaterial({ color: new Color(1.85, 1.6, 2), vertexColors: true, side: DoubleSide })
  const plasma = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    depthWrite: false,
    color: new Color(1.38, 1.9, 2.3),
    opacity: 0.82
  })
  plasma.forceSinglePass = true
  return { paint, neon, plasma, player }
}

function ship(accent: number, model: Model, { paint, neon, plasma, player }: ReturnType<typeof materials>) {
  const body = new Panels("paint", player)
  const lights = new Panels("light", player)
  const mounts = model({ body, lights, accent })
  for (const mount of mounts) engine(body, lights, mount)

  const hull = body.geometry()
  const lamps = lights.geometry()
  const flame = plumes(player, mounts)

  return {
    hull: { geometry: hull, material: paint, castShadow: true, receiveShadow: true },
    lights: { geometry: lamps, material: neon },
    plumes: { geometry: flame, material: plasma }
  }
}

// Grid order is shared with the race. Only the pilot needs close-up detail.
export function fleet() {
  const rivals = materials(false)
  return [
    ship(0xd6ff12, peregrine, materials(true)),
    ship(0xf83612, manta, rivals),
    ship(0x09a6fc, marlin, rivals),
    ship(0xffad14, hornet, rivals),
    ship(0x9b57fa, halo, rivals),
    ship(0xff375a, lancer, rivals)
  ]
}
