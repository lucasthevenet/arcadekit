import { AdditiveBlending, Color, DoubleSide, MeshBasicMaterial, MeshStandardMaterial } from "three"
import { alloy, carbon, Panels, surfaceMap, titanium, type Point, type Vertex } from "./ship-panels.ts"
import { halo, hornet, lancer, manta, marlin, peregrine, type Model, type Mount } from "./ship-models.ts"

// Each turbine has a turned housing, heat shielding, an illuminated
// annular throat and a small central plug. Only the profile changes.
function engine(body: Panels, lights: Panels, [x, width, height, section]: Mount) {
  const rim = (u: number, z: number, r: number): Point => {
    const c = Math.cos(2 * Math.PI * u),
      s = Math.sin(2 * Math.PI * u)
    const radius = section === "square" ? r * (c ** 4 + s ** 4) ** -0.25 : r
    return [x + width * c * radius, -0.123 + height * s * radius, z]
  }
  let start: [number, number] = [1.43, 0.91]
  for (const [surface, paint, z, radius] of [
    [body, carbon, 1.89, 1],
    [body, titanium, 1.94, 1.01],
    [body, carbon, 1.98, 0.96],
    [body, carbon, 2.22, 0.94],
    [body, titanium, 2.25, 0.976],
    [body, alloy, 2.29, 0.94],
    [lights, 0x007bff, 2.34, 0.94],
    [body, carbon, 2.38, 0.97],
    [body, alloy, 2.57, 0.93],
    [body, titanium, 2.65, 0.91],
    [body, carbon, 2.69, 0.88],
    [body, carbon, 2.69, 0.78],
    [lights, 0x028cff, 2.67, 0.74],
    [body, alloy, 2.59, 0.68],
    [lights, 0x0077ff, 2.55, 0.64],
    [lights, 0x00dfff, 2.515, 0.53],
    [lights, 0x8bffff, 2.5, 0.41],
    [lights, 0xffffff, 2.51, 0.278],
    [body, titanium, 2.57, 0.249],
    [body, carbon, 2.67, 0.148]
  ] as const) {
    surface.patch(paint, 32, 1, (u, v) => (v ? rim(u, z, radius) : rim(u, ...start)))
    start = [z, radius]
  }
  lights.face(0x00deff, ...Array.from({ length: 16 }, (_, i) => rim(i / 16, ...start)))
  for (let i = 0; i < 20; i++) {
    body.patch(i % 3 ? alloy : titanium, 2, 1, (u, v) =>
      rim((i + 0.8 * u) / 20, 1.985 + 0.213 * v, 0.997 - 0.016 * v)
    )
    body.patch(i % 2 ? carbon : alloy, 2, 1, (u, v) => rim((i + 0.84 * u) / 20, 2.39 + 0.19 * v, 0.984 - 0.025 * v))
    lights.patch(0x00baff, 1, 1, (u, v) => rim((i + 0.135 * u) / 20, 2.591 + 0.084 * v, 0.697 + 0.055 * v))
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
    jet(0x006bff, 0, 0, 0.59, 0.59, 1.23, 0.16)
    jet(0x00cfff, 0, 0, 0.37, 0.37, 1.08, 0.32)
    jet(0x94ffff, 0, 0, 0.22, 0.22, 0.893, 0.51)
    for (let i = -4; i <= 4; i += player ? 1 : 2) {
      jet(
        i % 2 ? 0x14daff : 0xfaffff,
        0.091 * i,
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

function ship(accent: number, player: boolean, model: Model) {
  const body = new Panels("paint", player)
  const lights = new Panels("light", player)
  const mounts = model({ body, lights, accent })
  for (const mount of mounts) engine(body, lights, mount)

  const hull = body.geometry()
  const lamps = lights.geometry()
  const flame = plumes(player, mounts)
  const finish = surfaceMap(player)
  const paint = new MeshStandardMaterial({
    vertexColors: true,
    side: DoubleSide,
    metalness: 1,
    roughness: 1,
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

  return {
    hull: { geometry: hull, material: paint, castShadow: true, receiveShadow: true },
    lights: { geometry: lamps, material: neon },
    plumes: { geometry: flame, material: plasma }
  }
}

// Grid order is shared with the race. Only the pilot needs close-up detail.
export function fleet() {
  return [
    ship(0xd6ff12, true, peregrine),
    ship(0xf83612, false, manta),
    ship(0x09a6fc, false, marlin),
    ship(0xffad14, false, hornet),
    ship(0x9b57fa, false, halo),
    ship(0xff375a, false, lancer)
  ]
}
