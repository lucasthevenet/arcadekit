/** Names of lands. Node and every browser have to find the same ones, or two machines could not tell that theirs is the same. */
import { Effect } from "effect"
import { Asset } from "arcadekit/assets"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"

/** A grey PNG with 16 bits a pixel, 3 by 2, as Pillow 13 writes it: 0, 13107, 26214 and 39321, 52428, 65535. */
export const drawn = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAMAAAACEAAAAADoj+WFAAAAFklEQVR4nGNkYDA2NjZmmDnzzJn//wEW0gWWM1Vt+wAAAABJRU5ErkJggg=="), text => text.charCodeAt(0))
export const load = (ref: Asset.Ref<Land.Land>, bytes: Uint8Array) => Asset.acquire(ref).pipe(
  Effect.provide(Asset.layer({ fetch: async () => new Response(Uint8Array.from(bytes)) })), Effect.scoped, Effect.runPromise
)

const rolling: Noise.Pattern = { size: 30, octaves: 4 }
export const expected = { hills: "oa4-6i5VeZynXbeZ5F8UYw", dug: "p34kD6hzviOZyW0sRooVzw", image: "ThNU93l3s-qNCW8a2Lm60Q" }
export async function found() {
  const hills = Land.make({
    width: 70, depth: 40.6, at: { x: 1000, z: -3 }, cell: 0.7, height: (x, z) => x < 990 && z > 4 ? undefined : 14 * Noise.simplex(7, rolling, x, z)
  })
  const dug = Land.edit(hills, { x: 1004, z: -3.3, radius: 6 }, (now, { distance }) => now === undefined ? 0.1 : now - 2 + distance / 3)
  const image = await load(Land.image("/hills.png", { heights: [-20, 140], cell: 2 }), drawn)
  return { hills: hills.name, dug: Effect.runSync(Land.decode(Land.encode(dug))).name, image: image.name }
}
