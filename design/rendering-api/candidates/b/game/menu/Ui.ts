import { Bind, Controls } from "../../api/index.ts"

export class Ui extends Controls.Service<Ui>()("Ui", {
  up: Controls.trigger(),
  down: Controls.trigger(),
  confirm: Controls.trigger(),
  back: Controls.trigger()
}) {}

/** An open inventory leaves boost and throttle to the boat, so no source here is also bound to Helm. */
const pad = { up: Bind.pad("Up"), down: Bind.pad("Down"), confirm: Bind.pad("South"), back: Bind.pad("East") }

export const UiBindings = Ui.layer([
  {
    up: Bind.any(Bind.key("KeyR"), pad.up),
    down: Bind.any(Bind.key("KeyF"), pad.down),
    confirm: Bind.any(Bind.key("KeyG"), pad.confirm),
    back: Bind.any(Bind.key("KeyQ"), pad.back)
  },
  { up: Bind.key("KeyI"), down: Bind.key("KeyK"), confirm: Bind.key("KeyL"), back: Bind.key("KeyJ") },
  pad,
  pad
])
