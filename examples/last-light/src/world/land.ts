import { constants } from "./gpu.ts"
import type { Base, Layer, Picture } from "./layer.ts"
import { layers, own } from "./materials.ts"
import landCode from "./shaders/land.wgsl?raw"
import roadCode from "./shaders/road.wgsl?raw"
import soilCode from "./shaders/soil.wgsl?raw"
import { country, layout, roadStrip, verge, type Block, type Shape } from "./terrain.ts"
import type { Site, Theme } from "./themes.ts"

interface Part {
  readonly pipeline: GPURenderPipeline
  readonly blocks: readonly Block[]
  readonly vertices: GPUBuffer
  readonly indices: GPUBuffer
}

/** The road, the land around it as far as one can see, and the `rocks` that are built out of the same soil. */
export async function land(base: Base, site: Site, theme: Theme, rocks: readonly Shape[]): Promise<Layer> {
  const { kit } = base
  const { course, ground } = site
  const buffers = [layout]
  // The shared layers have their names already, also where a theme paints them anew.
  const names = own(theme.paints)
    .filter(({ layer }) => layer >= layers.length)
    .map(({ name, layer }) => `const ${name.toUpperCase()} = ${layer};\n`)
  const soils = `${constants({ FINISH: course.finish, DUST: theme.dust })}${names.join("")}${soilCode}\n${theme.soil}`
  const roads = `${soils}\n${roadCode}`
  const lands = `${soils}\n${landCode}`
  const [asphalt, soil, shade] = await Promise.all([
    base.scene({ label: "road", code: roads, buffers }),
    base.scene({ label: "land", code: lands, buffers }),
    base.shade({ label: "land", code: lands, buffers })
  ])
  const part = (label: string, pipeline: GPURenderPipeline, shape: Shape): Part => ({
    pipeline,
    blocks: shape.blocks,
    vertices: kit.vertices(label, shape.vertices),
    indices: kit.indices(label, shape.indices)
  })
  const parts: readonly Part[] = [
    part("road", asphalt, roadStrip(course)),
    part("left verge", soil, verge(course, ground, -1)),
    part("right verge", soil, verge(course, ground, 1)),
    part("country", soil, country(course, ground, theme.country)),
    ...rocks.map((shape, i) => part(`rocks ${i}`, soil, shape))
  ]
  let picture: Picture | undefined

  function draw(pass: GPURenderPassEncoder, { blocks, vertices, indices }: Part, shown: (block: Block) => boolean) {
    pass.setVertexBuffer(0, vertices)
    pass.setIndexBuffer(indices, "uint32")
    // Neighbours in the list are neighbours on the ground, so most of what is seen goes out in a few long runs.
    let first = 0
    let count = 0
    for (const block of blocks) {
      if (!shown(block)) continue
      if (first + count !== block.first) {
        if (count) pass.drawIndexed(count, 1, first)
        first = block.first
        count = 0
      }
      count += block.count
    }
    if (count) pass.drawIndexed(count, 1, first)
  }
  return {
    prepare: next => {
      picture = next
    },
    cast(pass, map) {
      if (map === "body") return
      pass.setPipeline(shade)
      const shown = ({ middle, radius }: Block) => map === "still" || picture!.casts(map, ...middle, radius)
      for (const part of parts) draw(pass, part, shown)
    },
    solid(pass) {
      for (const part of parts) {
        pass.setPipeline(part.pipeline)
        draw(pass, part, ({ middle, radius }) => picture!.sees(...middle, radius))
      }
    }
  }
}
