import { Browser, Canvas } from "../../api/index.ts"
import { BoatLogic } from "./logic.ts"
import { InventoryView } from "./inventory.ts"

export const BoatView = Canvas.scene(BoatLogic).make({
  view: h => h.circle("hull", { x: h.lerp(m => m.x), y: h.lerp(m => m.y), radius: 14, fill: "#7cedcf" })
})

/** A second screen of the same boat. Placing a scene twice never doubles its input. */
export const BoatPanel = Browser.scene(BoatLogic).make({
  view: h => h.el("aside", h.place(InventoryView))
})
