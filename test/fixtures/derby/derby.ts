/** The match: it owns the world, the walls and the rules between karts. How a kart drives is not here. */
import { Schema } from "effect"
import { Player, Scene } from "arcadekit"
import { Body, Shape } from "arcadekit/physics/2d"
import { Crate, CrateLogic } from "./crate.ts"
import { Kart, KartLogic } from "./kart.ts"
import { ShellLogic } from "./shell.ts"
import { space } from "./space.ts"

const wall = Body.fixed({ shape: Shape.box(1, 24) })

export const Derby = Scene.simulation({
  name: "Derby",
  model: Schema.Struct({ broken: Schema.Int, wrecked: Schema.Array(Player.Id) }),
  world: space,
  shares: ({ model }) => model
})

export const DerbyLogic = Derby.logic({
  uses: [Kart, Crate],
  init($) {
    for (const x of [-16, 16]) $.world.spawn(Body.prefab, Body.at(wall, { x, y: 0 }))
    return { broken: 0, wrecked: [] }
  },
  children: ({ players }) => ({
    karts: players.map((key, slot) => Scene.child(KartLogic, {
      key, props: slot % 2 === 0 ? { x: -10, y: slot, angle: 0 } : { x: 10, y: slot - 1, angle: Math.PI }
    })),
    crates: Scene.many(CrateLogic, { start: [{ x: 0, y: 0 }, { x: 0, y: 6 }] }),
    shells: Scene.many(ShellLogic)
  }),
  on: {
    Kart: { Wrecked: $ => $.evolve({ wrecked: all => [...all, $.from] }) },
    Crate: { Broken: $ => $.evolve({ broken: n => n + 1 }) }
  }
})
