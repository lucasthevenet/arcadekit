import { Vector3 } from "three"
import { alloy, carbon, glass, Panels, titanium, type Point } from "./ship-panels.ts"

// Ship coordinates are in metres. Forward is -Z. Each exhaust also anchors
// its plume, so a change in the powertrain cannot leave the trails behind.
export type Mount = readonly [x: number, halfWidth: number, halfHeight: number]
export interface Frame {
  body: Panels
  lights: Panels
  accent: number
}
export type Model = (frame: Frame) => readonly Mount[]
export const sides = [-1, 1] as const

// Sweep a hexagonal tube along the centreline. Project the previous radial
// axis into each new cross-section so the faces stay aligned through bends.
export function pipe(body: Panels, paint: number, radius: number, ...path: Point[]) {
  const centres = path.map(p => new Vector3(...p))
  let radial = new Vector3(0, 1, 0)
  let last: Point[] = []
  for (const [i, centre] of centres.entries()) {
    const axis = new Vector3().subVectors(centres[i + 1] ?? centre, centres[i - 1] ?? centre).normalize()
    if (Math.abs(radial.dot(axis)) > 0.99)
      radial = Math.abs(axis.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1)
    radial.addScaledVector(axis, -radial.dot(axis)).normalize()
    const cross = new Vector3().crossVectors(axis, radial)
    const ring = Array.from({ length: 6 }, (_, k) => {
      const a = (k * Math.PI) / 3
      return centre
        .clone()
        .addScaledVector(radial, radius * Math.cos(a))
        .addScaledVector(cross, radius * Math.sin(a))
        .toArray()
    })
    if (!i) body.face(paint, ...ring)
    else
      ring.forEach((p, k) => {
        const next = (k + 1) % ring.length
        body.face(paint, last[k]!, p, ring[next]!, last[next]!)
      })
    last = ring
  }
  body.face(paint, ...last)
}

// A boxed radiator with a recess behind its upright cooling fins.
export function intake({ body }: Frame, x: number, y: number, z: number, w: number, h: number) {
  body.shell(titanium, [z - 0.045, x, y, w, h], [z + 0.01, x, y, w, h])
  body.shell(carbon, [z - 0.047, x, y, w * 0.91, h * 0.84], [z - 0.044, x, y, w * 0.91, h * 0.84])
  const count = Math.max(3, Math.round(15 * w))
  for (let i = 0; i < count; i++) {
    const at = x + ((2 * i - count + 1) * w * 0.79) / count
    body.face(
      titanium,
      [at - 0.012, y - h * 0.74, z - 0.048],
      [at + 0.012, y - h * 0.74, z - 0.06],
      [at + 0.012, y + h * 0.74, z - 0.06],
      [at - 0.012, y + h * 0.74, z - 0.048]
    )
  }
}

// A low raked windscreen, flat roof and rear window sit inside a welded cage.
export function cockpit({ body, accent }: Frame, x: number, y: number, z: number, w: number, l: number) {
  const h = w * 0.8
  const point = (u: number, v: number, t: number): Point => [x + w * u, y + h * v, z + l * t]
  const front = (s: number) => point(s, 0, -1)
  const header = (s: number) => point(s * 0.76, 0.89, -0.34)
  const roof = (s: number) => point(s * 0.71, 1, 0.39)
  const rear = (s: number) => point(s * 0.87, 0.06, 1)
  body.shell(carbon, [z - l, x, y - 0.042, w + 0.04, 0.065], [z + l, x, y, w * 0.93, 0.074])
  body.face(glass, front(-1), header(-1), header(1), front(1))
  body.face(glass, header(-1), roof(-1), roof(1), header(1))
  body.face(glass, roof(-1), rear(-1), rear(1), roof(1))
  for (const side of sides) {
    body.face(glass, front(side), header(side), roof(side), rear(side))
    pipe(body, alloy, 0.029, front(side), header(side), roof(side), rear(side))

    pipe(body, accent, 0.023, front(side), point(side * 0.87, 0.06, 1))
  }
  pipe(body, titanium, 0.026, point(-1, 0.03, 0.31), roof(-1), roof(1), point(1, 0.03, 0.31))
  pipe(body, carbon, 0.026, header(-1), header(1))
  pipe(body, titanium, 0.022, front(-1), front(1))
  body.face(
    carbon,
    point(-0.11, 0.93, -0.34),
    point(-0.11, 1.04, 0.39),
    point(0.11, 1.04, 0.39),
    point(0.11, 0.93, -0.34)
  )
}
