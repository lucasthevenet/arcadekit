import { Three } from "@arcadekit/three"
import { Layer } from "effect"
import { BufferGeometry, CylinderGeometry, MeshBasicMaterial, PlaneGeometry } from "three"
import { Art } from "../src/world/art.ts"
import { air, sparks } from "../src/world/effects.ts"
import { ship } from "../src/world/ship.ts"

// Only a browser can paint the textures, so what has one is blank here.
const blank = <G extends BufferGeometry>(geometry: G) => ({ geometry, material: new MeshBasicMaterial() })
export const graphics = Layer.merge(
  Three.layer,
  Layer.succeed(Art, {
    rocks: blank(new BufferGeometry()),
    batches: [],
    track: [blank(new BufferGeometry())],
    sky: blank(new CylinderGeometry()),
    shadow: blank(new PlaneGeometry()),
    sparks: sparks(),
    air: air(),
    ships: Array.from({ length: 6 }, (_, i) => ship(0xffffff, i === 0))
  })
)
