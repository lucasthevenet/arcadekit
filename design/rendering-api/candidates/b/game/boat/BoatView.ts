import { Browser } from "../../api/index.ts"
import { Boat } from "./Boat.ts"
import { BoatLive } from "./BoatLive.ts"
import { InventoryLive, PickSlot } from "./Inventory.ts"

const InventoryScreen = Browser.view(InventoryLive, (h, { slot }) =>
  h.menu.class("inventory").children(
    h.read(Boat).items.map((item, i) =>
      h.button.key(i + item).class(i === slot ? "selected" : "").on("click", new PickSlot({ slot: i })).children(item))
  ))

export const BoatScreen = Browser.view(BoatLive, (h, boat) =>
  h.div.class("boat").children(
    h.div.class("hull").style({ transform: `translate(${boat.x}px, ${boat.y}px) rotate(${boat.heading}rad)` }),
    h.place(InventoryScreen)
  ))
