/** The menus of a music game in HTML: a title that remembers its item, options, a table of keys, and a list of songs. */
import { Context, Effect } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { UI } from "arcadekit/ui"

export const Frets = Input.actions("Frets", {
  Green: Input.button(), Red: Input.button(), Blue: Input.button(), Orange: Input.button()
})
export const FretKeys = Input.bind(Frets, {
  Green: [Input.key("Digit1")], Red: [Input.key("Digit2")], Blue: [Input.key("Digit3")], Orange: [Input.key("Digit4")]
})

type Place = "songs" | "options" | "keys"
export class App extends Node.Contract<App, {
  readonly go: (to: Place | "title") => Effect.Effect<void>
  readonly place: Node.State<Place>
  readonly say: (what: string) => Effect.Effect<void>
}>()("App") {}
const app = <A>(what: (app: Context.Service.Shape<typeof App>) => Effect.Effect<A>) => Effect.flatMap(App, what)
const back = Node.connect(Seat.anyone.pressed(UI.Keys.Cancel), () => app(app => app.go("title")))

export class Title extends Node.Service<Title>()("Title", {
  make: Effect.fnUntraced(function*({ start }: { readonly start: Place }) {
    const menu = yield* UI.cursor(["songs", "options", "keys"], { start })
    yield* Node.connect(menu.moved, id => app(app => Effect.andThen(app.say(`tick ${id}`), app.place.set(id))))
    yield* Node.connect(menu.chosen, ({ id }) => app(app => app.go(id)))
    return { menu }
  })
}) {}
export const TitleView = Browser.node(Title, (h, { menu }) => h.nav.id("title").children(
  h.button.attrs({ id: "songs", ...h.item(menu, "songs") }).children("Songs"),
  h.button.attrs({ id: "options", ...h.item(menu, "options") }).children("Options"),
  h.button.attrs({ id: "keys", ...h.item(menu, "keys") }).children("Keys")
))

const rows = ["volume", "calm", "share", "back"] as const
export class Options extends Node.Service<Options>()("Options", {
  make: Effect.gen(function*() {
    const volume = yield* Node.state(5), calm = yield* Node.state(false), online = yield* Node.state(true)
    const menu = yield* UI.cursor(Effect.map(online.get, on => rows.filter(id => on || id !== "share")))
    yield* Node.connect(menu.turned, ({ id, way }) => id === "volume" ? volume.update(n => Math.max(0, Math.min(10, n + way)))
      : id === "calm" ? calm.update(on => !on) : Effect.void)
    yield* Node.connect(menu.chosen, ({ id }) => id === "calm" ? calm.update(on => !on)
      : id === "back" ? app(app => app.go("title")) : Effect.void)
    yield* back
    return { menu, volume: volume.get, calm: calm.get, online }
  })
}) {}
export const OptionsView = Browser.node(Options, Effect.fnUntraced(function*(h, { menu, ...now }) {
  const volume = yield* now.volume
  return h.div.id("menu").children(
    h.div.attrs({ id: "volume", role: "slider", "aria-label": "Volume", "aria-valuenow": String(volume), "aria-valuemin": "0", "aria-valuemax": "10", ...h.item(menu, "volume") }).children(
      h.button.attrs({ id: "less", tabindex: "-1" }).on("click", menu.turn("volume", -1)).children("−"), String(volume),
      h.button.attrs({ id: "more", tabindex: "-1" }).on("click", menu.turn("volume", 1)).children("+")),
    h.button.attrs({ id: "calm", "aria-pressed": (yield* now.calm) ? "true" : "false", ...h.item(menu, "calm") }).children("Calm"),
    h.button.attrs({ id: "share", ...h.item(menu, "share") }).children("Share"),
    h.button.attrs({ id: "back", ...h.item(menu, "back") }).children("Back"),
    h.input.attrs({ id: "name" })
  )
}))

const frets = ["Green", "Red", "Blue", "Orange"] as const
export class KeyTable extends Node.Service<KeyTable>()("KeyTable", {
  make: Effect.gen(function*() {
    const bindings = yield* Seat.of(Seat.first).bindings
    const menu = yield* UI.cursor([frets, ["reset", "done"]])
    yield* Node.connect(menu.chosen, ({ id }) => id === "done" ? app(app => app.go("title"))
      : id === "reset" ? bindings.reset() : bindings.listen(Frets[id]))
    return { menu, label: (id: typeof frets[number]) => bindings.label(Frets[id]), waits: bindings.listening }
  })
}) {}
export const KeyTableView = Browser.node(KeyTable, Effect.fnUntraced(function*(h, { menu, label }) {
  const caps = yield* Effect.forEach(frets, id => Effect.map(label(id), text => h.button.key(id).attrs({ id, ...h.item(menu, id) }).children(String(text))))
  return h.div.id("menu").children(
    ...caps, h.button.attrs({ id: "reset", ...h.item(menu, "reset") }).children("Reset"), h.button.attrs({ id: "done", ...h.item(menu, "done") }).children("Done"))
}))

export const songs = Array.from({ length: 30 }, (_, at) => `song-${at}`)
export class Songs extends Node.Service<Songs>()("Songs", {
  make: Effect.gen(function*() {
    const level = yield* Node.state(1)
    const menu = yield* UI.cursor([...songs, ["back", "stage"]])
    yield* Node.connect(menu.moved, id => app(app => app.say(`hear ${id}`)))
    yield* Node.connect(menu.turned, ({ way }) => level.update(n => Math.max(0, Math.min(3, n + way))))
    yield* Node.connect(menu.chosen, ({ id }) => app(app => id === "back" ? app.go("title") : app.say(`play ${id}`)))
    yield* back
    return { menu, level: level.get }
  })
}) {}
export const SongsView = Browser.node(Songs, (h, { menu }) => h.div.id("menu").children(
  h.div.attrs({ id: "list", style: "height:90px;overflow:auto" }).children(...songs.map(id =>
    h.button.key(id).attrs({ id, style: "display:block;height:30px;width:200px;margin:0;padding:0;border:0", ...h.item(menu, id, { click: "go" }) }).children(id))),
  h.button.attrs({ id: "back", ...h.item(menu, "back") }).children("Back"),
  h.button.attrs({ id: "stage", ...h.item(menu, "stage") }).children("Go on stage")
))

export const AppScene = Node.implement(App, {
  make: Effect.gen(function*() {
    const place = yield* Node.state<Place>("songs"), log = yield* Node.state<readonly string[]>([])
    const at = yield* Node.state<Place | "title">("title")
    const groups = {
      title: yield* Node.group("Titles", Title), songs: yield* Node.group("SongLists", Songs),
      options: yield* Node.group("OptionLists", Options), keys: yield* Node.group("KeyTables", KeyTable)
    }
    yield* groups.title.spawn({ start: "songs" })
    return {
      place, at: at.get, log: log.get, say: what => log.update(all => [...all, what]),
      go: to => Effect.gen(function*() {
        yield* groups[yield* at.get].free()
        yield* at.set(to)
        if (to === "title") yield* groups.title.spawn({ start: yield* place.get })
        else yield* groups[to].spawn()
      })
    }
  })
})
export const AppView = Browser.node(AppScene, h => h.main(...h.nodes(TitleView, OptionsView, KeyTableView, SongsView)))
