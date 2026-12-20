import { Message, Player } from "arcadekit"
import { Schema } from "effect"
import type { TypeLambda } from "effect/HKT"
import { Html } from "effect/ui/html"
import { Presentation } from "arcadekit/ui"
import { ArenaLogic as Arena, Boost, Play, RallyLogic as Rally } from "../examples/rally/rally.ts"

interface NoWorld extends TypeLambda { readonly type: never }
const screen = Presentation.host<NoWorld>()("screen", Html.component, () => undefined)
const other = Presentation.host<NoWorld>()("other", Html.component, () => undefined)
const web = screen(Arena).make({
  view: (h, model) => h.button.on("click", new Boost()).children(h.props.map, String(model.boosts))
})
const foreign = other(Arena).make({ view: h => h.div() })
const parent = screen(Rally).make({ view: h => h.main(h.children.arena(web)) })
screen(Rally).make({
  view: h => {
    // @ts-expect-error A parent cannot forge a child's player input.
    h.button.on("click", new Boost())
    // @ts-expect-error Mixing two hosts is invalid even if their vocabularies match.
    h.children.arena(foreign)
    // @ts-expect-error The same host still needs the right scene.
    h.children.arena(parent)
    // @ts-expect-error Unknown child name.
    h.children.other(web)
    return h.main(h.children.arena(web), h.button.on("click", new Play({ playlist: "race" })).children("Play"))
  }
})

class Turn extends Message.make("Turn", { input: { by: Schema.Int } }) {}
class LocalBoost extends Message.make("Boost") {}
class Reserved extends Message.make("@arcadekit/dispatch") {}
const model = Schema.Struct({ angle: Schema.Int })
const local = screen(Arena, { model, messages: [Turn] })
const init = () => ({ angle: 0 })
local.make({
  init, update: { Turn: ($, { by }) => $.evolve({ angle: n => n + by }) },
  view: (h, state) => h.button.on("click", new Turn({ by: 1 })).children(String(h.local.angle) + String(state))
})
// @ts-expect-error screen messages cannot cross the gameplay bridge
Arena.local(new Turn({ by: 1 }))
// @ts-expect-error a screen message cannot shadow game messages
screen(Arena, { model, messages: [LocalBoost] })
// @ts-expect-error the dispatch envelope belongs to the host
screen(Arena, { model, messages: [Reserved] })
// @ts-expect-error player declarations are gameplay only
screen(Arena, { model, messages: [Boost] })
// @ts-expect-error engine declarations are gameplay only
screen(Arena, { model, messages: [Player.RosterChanged] })
// @ts-expect-error missing handler
local.make({ init, update: {}, view: h => h.div() })
// @ts-expect-error extra handler
local.make({ init, update: { Turn: init, Extra: init }, view: h => h.div() })
