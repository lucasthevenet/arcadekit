import { Scene } from "../../api/index.ts"
import { Course } from "../course/Course.ts"
import { Boat, LapCompleted } from "./Boat.ts"
import { Helm } from "./Helm.ts"
import { InventoryLive } from "./Inventory.ts"

export const BoatLive = Boat.compose({
  uses: [Course, Helm],
  children: ({ model }) => ({
    inventory: model.inventoryOpen && Scene.child(InventoryLive)
  })
}).logic({
  init: $ => ({
    x: 40, y: 40 + $.props.lane * 24, heading: 0, speed: 0, fuel: 3,
    lap: 0, buoy: 0, items: ["Fuel", "Anchor"], inventoryOpen: false
  }),
  on: {
    Helm: {
      boost: $ => $.model.fuel >= 1 ? $.evolve({ fuel: n => n - 1, speed: n => n + 90 }) : $.model,
      inventory: $ => $.evolve({ inventoryOpen: open => !open })
    },
    Inventory: {
      Dismissed: $ => $.evolve({ inventoryOpen: false })
    }
  },
  update: {
    UseItem: ($, { slot }) => {
      const item = $.model.items[slot]
      if (item === undefined) return $.model
      const items = $.model.items.filter((_, i) => i !== slot)
      return $.evolve(item === "Fuel" ? { items, fuel: n => n + 2 } : { items, speed: 0 })
    }
  },
  step: $ => {
    const { steer, throttle } = $.read(Helm)
    const { buoys } = $.read(Course)
    const { model, dt } = $
    const heading = model.heading + steer * 2.4 * dt
    const speed = Math.max(0, model.speed * (1 - 0.6 * dt) + throttle * 160 * dt)
    const x = model.x + Math.cos(heading) * speed * dt
    const y = model.y + Math.sin(heading) * speed * dt
    const target = buoys[model.buoy]
    const moved = $.evolve({ x, y, heading, speed })
    if (!target || Math.hypot(target.x - x, target.y - y) > 48) return moved
    if (model.buoy + 1 < buoys.length) return moved.evolve({ buoy: model.buoy + 1 })
    const lap = model.lap + 1
    return moved.evolve({ buoy: 0, lap }).emit(new LapCompleted({ lap }))
  }
})
