import { Schema } from "effect"
import { Plugin } from "arcadekit/plugins"
import { Resource, System, World } from "arcadekit"
import { Context, Effect, Layer } from "effect"
import { Story } from "arcadekit/testing"
import { KiteLogic } from "./fixtures/plugins/plugins.ts"

const Height = Resource.make("Height", Schema.Finite, () => 140)
const Rise = System.make("Rise", { write: { height: Height }, step: $ => { $.height++ } })
const world = World.make(Plugin.assemble([{ id: "kite", version: 1, systems: [Rise] }]).world)
const initial: number = world.initial().resource(Height)
void initial
// @ts-expect-error not registered by these plugins
world.initial().resource(Resource.make("Cloud", Schema.String, () => "white"))
// @ts-expect-error invalid capability
Plugin.define({ id: "bad", version: 1, capabilities: ["magic"] })
// @ts-expect-error deterministic configuration must be JSON
Plugin.define({ id: "bad", version: 1, config: { host: () => 0 } })
class Host extends Context.Service<Host, string>()("Host") {}
class Hud extends Context.Service<Hud, string>()("Hud") {}
const layer = Plugin.assemble([{ id: "hud", version: 1, layer: Layer.effect(Hud, Host) }]).layer
// @ts-expect-error external service still required
Effect.runPromise(Hud.pipe(Effect.provide(layer)))
// @ts-expect-error the kite needs weather in scope, which no tree gives it here
Story.simulate(KiteLogic)
