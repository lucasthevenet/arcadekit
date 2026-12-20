import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Select, Ui } from "arcadekit/ui"
import { Boost, Race } from "../race/race.ts"

const Click = UiSchema.TaggedEnum({ Boost: {} })
const Requests = UiSchema.TaggedEnum({ RequestedBoost: {} })

export const RaceHud = Html.component({
  name: "RaceHud",
  props: Schema.Struct({ charges: Schema.Int, finished: Schema.Boolean }),
  model: Schema.Struct({}),
  message: Click,
  events: Requests
}).make({
  init: () => ({}),
  update: { Boost: $ => $.emit(Requests.RequestedBoost()) },
  view: h => h.div.style({
    display: "flex", alignItems: "center", justifyContent: "space-between", boxSizing: "border-box",
    width: "100%", maxWidth: "480px", padding: "12px 24px", background: "#163955",
    font: "16px system-ui", color: "#fff"
  }).children(
    h.span.attr("role", "status").children(h.props.finished ? "Finished!" :
      h.props.charges === 1 ? "1 boost left" : `${h.props.charges} boosts left`),
    h.button.attr("type", "button").disabled(h.props.finished || h.props.charges === 0)
      .style({ background: "#7cedcf", color: "#102a43", border: "0", borderRadius: "8px",
        padding: "12px 24px", font: "bold 16px system-ui", opacity: h.props.finished || !h.props.charges ? "0.55" : "1" })
      .on("click", Click.Boost()).children("Boost")
  )
})

export const Hud = Ui.overlay(Race, RaceHud, {
  props: Select.struct({ charges: m => m.charges, finished: m => m.finished }),
  messages: { RequestedBoost: () => new Boost() }
})
