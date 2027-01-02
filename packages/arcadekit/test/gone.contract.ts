/**
 * The names that places, rooms, branches and nodes that are heard took over. None has an alias, so each use is a compile error: a line under
 * `@ts-expect-error` that starts to compile fails the type check.
 */
import { Effect } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, Canvas, WebAudio } from "arcadekit/browser"
import * as Levels from "arcadekit/level"
import * as Quality from "arcadekit/quality"
import * as Server from "arcadekit/server"
import { Bounds2, Vec2 } from "arcadekit/math"
import * as Space from "arcadekit/spatial"
import { Spatial2D } from "arcadekit/spatial"
import { Property, Story, TestDevices } from "arcadekit/testing"
import { Replica } from "arcadekit/replication"
import { Transport } from "arcadekit/transport"
// @ts-expect-error `Draw2D.Camera` and `Draw3D.Camera`, and `Mat4.perspective` with `Mat4.lookAt` for a renderer
import type * as Cameras from "arcadekit/camera"

declare const element: Element
const Pad = Input.actions("Pad", { Go: Input.button() })
class Root extends Node.Service<Root>()("Root", { make: Effect.succeed({}) }) {}
const Game = Node.simulation(Root, { input: [Pad] }), View = Browser.node(Root, h => h.p("root"))

// Where a match runs is `at` of `Session.add`.
// @ts-expect-error `Session.here`, or the game itself in `Session.run`
void Session.local
// @ts-expect-error `Session.room`
void Session.online
// @ts-expect-error `Replica.add` of `arcadekit/replication`
void Session.replica
// @ts-expect-error `Replica.add` of `arcadekit/replication`, because the core knows nothing of views
void Session.watch

// What a view has, how it is made and how it is shown are apart.
// @ts-expect-error `Replica.Contract`
void Replica.define
// @ts-expect-error `Replica.implement`
void Replica.project
// @ts-expect-error `Replica.add`
void Replica.watch

// A room is the only way to run a match for several machines.
// @ts-expect-error `Room`
void Server.SessionHost
// @ts-expect-error the library writes the first messages, so a transport gives the link and nothing else
void Session.Transport.of({ join: () => Effect.map(Transport.pair(), ([connection]) => ({ connection, member: "0" })) })
// @ts-expect-error `version` of the game says which rules these are
void Server.Room.open(Game, { name: "harbor", signature: "race/1" })

// Who plays is a matter of `Player`, and of `Seat` on a page.
// @ts-expect-error `Player.all`
void Node.players
// @ts-expect-error `Player.joined`
void Node.joined
// @ts-expect-error `Player.left`
void Node.left

// The controls belong to a branch, or to whom `Player.of` and `Seat.of` name.
// @ts-expect-error `Input.read`
void Node.input
// @ts-expect-error `Input.pressed`
void Node.pressed
// @ts-expect-error `Input.press`
void Node.press
// @ts-expect-error `Input.capture`
void Node.capture
// @ts-expect-error `Input.bindings`
void Input.Bindings
declare const keys: Input.Bindings
const Stick = Input.actions("Stick", { Turn: Input.axis() })
// @ts-expect-error `reset()`, or `reset(action)` for one
void Browser.node(Root, h => h.button.on("click", keys.reset))
// @ts-expect-error one of its `slots`
void keys.listen(Stick.Turn)

// One name for a pointer that goes down on the picture, and another for a press from the page.
// @ts-expect-error `Input.pointerDown`
void Input.click
// @ts-expect-error `Input.pointerDown`
void Input.press()
// @ts-expect-error a source has no press
void Input.press({ device: "mouse" })
// @ts-expect-error `Input.pointerDown("Right")`
void Input.pointerDown({ button: 2 })
// @ts-expect-error `Input.PointerDownOptions`
export type Click = Input.ClickOptions

// A pointer is always on the picture. What only a part of the screen does is a control of the page, with `hold`.
const zone = { x: 0, y: 0, width: 0.5, height: 1 }
// @ts-expect-error
void Input.pointerDown({ zone })
// @ts-expect-error
void Input.pointerDown({ surface: true })
// @ts-expect-error
void Input.pointer("x", { zone })
// @ts-expect-error
void Input.pointer("x", { surface: true })
// @ts-expect-error
void Input.pointer("x", { zone, hover: false })
// @ts-expect-error
export type Part = Input.Zone
// @ts-expect-error
export type Follows = Input.PointerOptions
// @ts-expect-error `x` and `y` of a pointer are its place on the picture
export type On = Input.Pointer["on"]

// A declaration names no device. `Input.bind` does, and `Input.layer` gives that to a page.
// @ts-expect-error
void Input.button([Input.key("Space")])
// @ts-expect-error
void Input.axis([Input.keys("KeyA", "KeyD")], { steps: 4 })
// @ts-expect-error `Input.layerSeats`
void Input.button({ seats: { 1: [Input.key("KeyN")] } })
// @ts-expect-error a table for the whole group
void Input.bind(Pad.Go, Input.key("Space"))
// @ts-expect-error `Input.layerStore`
void Input.layerBindings
// @ts-expect-error `use`, with another `Input.bind`, or `change` for one key
void keys.rebind
// @ts-expect-error `slots`, or `label`
void keys.sources
// @ts-expect-error `controls`
void Input.sampler({ actions: [Pad] })
// @ts-expect-error `controls` of each seat
void TestDevices.seats({ actions: [Pad], count: 2 })
// What a frame holds is in its `actions`.
// @ts-expect-error
void Input.read(Input.neutral, Pad.Go)
// @ts-expect-error
void Input.pressed(Input.neutral, Pad.Go)

// What a player does with data is a `Message.player`.
// @ts-expect-error `Message.player`
void Input.choice
// @ts-expect-error the message itself is the type of its data
export type Data = Input.DataOf<typeof Pad.Go>
// @ts-expect-error `accepts` of a game, and `input` has axes and buttons only
export type Choices = Input.Choices<typeof Pad>
// @ts-expect-error `Input.Act`, or `Input.Pressable` for a button
export type Chosen = Input.Chosen
// @ts-expect-error `Input.Action`
export type Declared = Input.Declared<"Pad.Go", Input.Button>
// @ts-expect-error `maxMessages`
Property.turns(Game, { maxChoices: 1 })
// @ts-expect-error `message`
Property.turns(Game, { choice: undefined as never })
// @ts-expect-error `told`
const turn: Property.Turn = { chosen: [] }
void turn

// A page asks for the actions it listens to, and `Input.layer` or `Input.layerSeats` has them.
// @ts-expect-error
void Browser.run(View, element, { input: [Pad] })
// @ts-expect-error
void Browser.attach(View, element, { input: [Pad] })
// @ts-expect-error
void Story.run(View, { input: [Pad] })
// @ts-expect-error `Input.layerSeats`
void Browser.run(View, element, { seats: 2 })
// @ts-expect-error `Input.layerSeats`
void Story.run(View, { seats: 2 })
// @ts-expect-error `pad` of a seat in `Input.layerSeats`
void Browser.run(View, element, { pads: { 0: 0 } })

// A camera is a node, which does all of this itself.
// @ts-expect-error `camera.frustum`
void Quality.Visibility
declare const draw: Canvas.Draw
// @ts-expect-error `Draw2D.Camera`
void draw.camera

// A node says what is heard, so nobody holds a voice, a controller or the mixer.
const boom = Asset.sound("boom.ogg"), wind = Audio.bus("wind")
// @ts-expect-error `Audio.Sound`
void Audio.play
// @ts-expect-error `Audio.stream` is the `clip` of an `Audio.Sound`
Audio.stream("song.ogg", { bus: "music" })
// @ts-expect-error `Audio.Sound` with `fade`, in each mode
void Audio.music
// @ts-expect-error `Audio.inStep`, and an `Audio.Sound` for each layer
void Audio.playTogether
// @ts-expect-error the camera, `Audio.ears2D` and `Audio.ears3D`
void Audio.listener
// @ts-expect-error `Audio.mix`
void Audio.duck
// @ts-expect-error an `Audio.mix` for each bus
void Audio.snapshot
// @ts-expect-error `WebAudio.layer` does it
void Audio.unlock
// @ts-expect-error `WebAudio.layer` does it, or `Audio.mix(Audio.master, { gain: 0 })`
void Audio.suspend
// @ts-expect-error `Audio.cue(signal, boom)` in `make`
void Audio.cue(boom)
// @ts-expect-error `Audio.prepare`, which fails
void Audio.cue(Seat.anyone.pressed(Pad.Go), boom, { onError: () => {} })
// @ts-expect-error a constant, `Audio.bus("effects")`
void Audio.cue(Seat.anyone.pressed(Pad.Go), boom, { bus: "effects" })
// @ts-expect-error `Audio.mix`
void wind.gain(1)
// @ts-expect-error `Audio.mix`
void wind.fade
// @ts-expect-error `Audio.mix(wind, { gain: 0 })`
void wind.mute
// @ts-expect-error `Audio.mix`
void wind.lowpass(500, 250)
// @ts-expect-error `sends` of `Audio.mix`
void wind.send
// @ts-expect-error the impulse loads with the first node on the bus
void wind.prepare
// @ts-expect-error `[{ to: hall, gain: 0.3 }]`
Audio.bus("steps", { sends: { hall: 0.3 } })
// @ts-expect-error `attack`
Audio.bus("steps", { compressor: { attackMs: 5 } })
// @ts-expect-error `release`
Audio.bus("steps", { compressor: { releaseMs: 5 } })
// @ts-expect-error `from: Audio.point2D()`
void Audio.Sound.add("Boom", { clip: boom, position: { x: 0, y: 0 } })
// @ts-expect-error `fade`
void Audio.Sound.add("Boom", { clip: boom, fadeMs: 250 })
// @ts-expect-error `state`
Audio.silent({ suspended: true })
// @ts-expect-error `length`
Audio.silent({ durationMs: 100 })
// @ts-expect-error the constants of `Audio.bus`
Audio.silent({ buses: {} })
// @ts-expect-error the constants of `Audio.bus`
WebAudio.layer({ buses: {} })
// @ts-expect-error the asset store bounds what loads
WebAudio.layer({ maxPending: 4 })
// @ts-expect-error `WebAudio.layer` does it, or `WebAudio.layer({ unlockOn: element })`
void WebAudio.unlockOn
// @ts-expect-error `WebAudio.layer` does it, unless `playHidden` is true
void WebAudio.pauseWhileHidden
// @ts-expect-error `WebAudio.layer`
void WebAudio.make
// @ts-expect-error `WebAudio.layer` and `Audio.silent` are the devices
void Audio.make
// @ts-expect-error `Audio.silent`
void Audio.makeSilent
declare const stats: Audio.Stats
// @ts-expect-error
void stats.pending
// @ts-expect-error `gain` is 0
void stats.buses.wind!.muted
// @ts-expect-error `"locked"` and `"hidden"`
export const state: Audio.State = "suspended"
// @ts-expect-error a sound that finds no voice is silent, and nothing fails
export const reason: Audio.AudioError["reason"] = "limit"
// @ts-expect-error `Start`, `Stop` and `End`
export const played: Audio.Trace["_tag"] = "Play"
// @ts-expect-error
export type Voice = Audio.Voice
// @ts-expect-error
export type End = Audio.End
// @ts-expect-error `Audio.Shot` and `Audio.SoundProps`
export type Options = Audio.Options
// @ts-expect-error
export type Position = Audio.Position
// @ts-expect-error `Audio.Sound`
export type Track = Audio.Track
// @ts-expect-error `Audio.Sound`
export type Music = Audio.Music
// @ts-expect-error `Audio.Sound`
export type Together = Audio.Part
// @ts-expect-error `Audio.BusSettings`
export type Settings = Audio.Settings
// @ts-expect-error `WebAudio.layer` and `Audio.silent` are the devices
export type Driver = Audio.Driver
// @ts-expect-error `Audio.Mixer` is the device of a page
export type Service = Audio.Service

// A spatial index holds the items of a list, and not references to entities.
const things = [{ entity: { index: 0, generation: 1 }, bounds: Bounds2.point(Vec2.zero) }]
// @ts-expect-error `Spatial2D.bvh(things, thing => thing.bounds)`
Spatial2D.bvh(things)
// @ts-expect-error `Spatial2D.grid(things, thing => thing.bounds, { cellSize: 8 })`
Spatial2D.grid(things, { cellSize: 8 })
const index = Spatial2D.bvh(things, thing => thing.bounds)
// @ts-expect-error `where: thing => thing !== mine`
index.nearest(Vec2.zero, { exclude: things[0]!.entity })
// @ts-expect-error `hit.item`
void index.within(Vec2.zero, 1)[0]!.entity
// @ts-expect-error the type of your own items
export type Indexed = Spatial2D.Entry

// A world in sections is one thing, and nobody names the tick in which a section comes in.
// @ts-expect-error `Level.world`
void Levels.Partition
// @ts-expect-error `stream` and `load` of a `Level.world`
void Levels.Region

// Transforms are components of an ECS world.
// @ts-expect-error `Transform2D` from `arcadekit/ecs`
void Space.Transform2D
// @ts-expect-error `Transform3D` from `arcadekit/ecs`
void Space.Transform3D
