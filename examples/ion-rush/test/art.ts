import { Three } from "@arcadekit/three"
import { Layer } from "effect"
import { BufferGeometry, CylinderGeometry, MeshBasicMaterial, PlaneGeometry, ShaderMaterial } from "three"
import { Art } from "../src/world/art.ts"
import { air, fragments, sparks } from "../src/world/effects.ts"
import { flyover } from "../src/world/flyover.ts"
import { Lens, optics } from "../src/world/optics.ts"
import { ship } from "../src/world/ship.ts"

// Only a browser can paint the textures, so what has one is blank here.
const blank = <G extends BufferGeometry>(geometry: G) => ({ geometry, material: new MeshBasicMaterial() })
export const graphics = Layer.mergeAll(
  Three.layer,
  Layer.succeed(Lens, optics(false)),
  Layer.succeed(Art, {
    rocks: blank(new BufferGeometry()),
    batches: [],
    track: [blank(new BufferGeometry())],
    sky: { geometry: new CylinderGeometry(), material: new ShaderMaterial(), dispose() {} },
    flyover: flyover(),
    environment: undefined,
    fragments: fragments(),
    shadow: blank(new PlaneGeometry()),
    sparks: sparks(),
    air: air(),
    ships: Array.from({ length: 6 }, (_, i) => ship(0xffffff, i === 0))
  })
)
