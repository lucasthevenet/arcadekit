import { growing } from "./growing.ts"
import type { Base, Layer } from "./layer.ts"
import { leafPipelines, skinPipelines, type Crowd, type Skin, type SolidPipelines, type StillPipelines } from "./solid.ts"
import { stack } from "./stack.ts"

/** Everything a theme lets stand on its land: trees and brush, and the stones between them. */
export async function plants(base: Base, crowds: readonly Crowd[], solid: SolidPipelines): Promise<Layer> {
  const leaves = await leafPipelines(base)
  const skins = [...new Set(crowds.flatMap(({ skin }) => skin ?? []))]
  const made = new Map(
    await Promise.all(skins.map(async (skin): Promise<[Skin, StillPipelines]> => [skin, await skinPipelines(base, skin)]))
  )
  return stack(
    crowds.map(crowd => {
      const { skin, leafy, shades = true } = crowd
      const layer = growing(base, (skin && made.get(skin)) ?? (leafy ? leaves : solid), crowd)
      return shades ? layer : { ...layer, cast: () => {} }
    })
  )
}
