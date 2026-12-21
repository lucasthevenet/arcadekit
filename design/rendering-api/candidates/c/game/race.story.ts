import { Player, Session, Story } from "../api/index.ts"
import { GameView } from "./app/view.ts"
import { Boat, Drive } from "./boat/contract.ts"
import { Inventory } from "./boat/inventory.ts"
import { System } from "./pause/pause.ts"
import { Race } from "./race/contract.ts"
import { RaceLogic } from "./race/logic.ts"
import { Ui } from "./menu/controls.ts"

const ana = Player.Id.make("ana")
const bo = Player.Id.make("bo")
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what) }

const story = Story.start(GameView, { room: null }, { players: [ana, bo], seed: 7 })
const speed = (player: Player.Id) => story.read(Boat.at(player)).speed

// New race. The countdown holds the boats still although both players floor it.
story.press(Ui.confirm, ana).step().hold(Drive.throttle, 1, ana).hold(Drive.throttle, 1, bo).step(100)
check(speed(ana) === 0, "the countdown captures the throttle")
story.step(120)
check(speed(ana) > 0 && speed(bo) > 0, "both boats move after Go")

// Ana's inventory captures her menu keys and her steering. Bo still steers.
const heading = story.read(Boat.at(bo)).heading
story.press(Drive.inventory, ana).step().hold(Drive.steer, 1, ana).hold(Drive.steer, 1, bo).press(Ui.down, ana).step(10)
check(story.read(Boat.at(ana), Inventory).cursor === 1, "the inventory hears its own player")
check(story.read(Boat.at(ana)).heading === heading, "the inventory withholds Ana's steering")
check(story.read(Boat.at(bo)).heading !== heading, "Bo is not affected")

// Pause passes the inventory. It silences everyone here, and the shared simulation goes on.
const { tick } = story
story.press(System.pause, bo).step()
const before = speed(bo)
story.step(60)
check(speed(ana) < before && speed(bo) < before, "no boat receives throttle while paused")
check(story.tick === tick + 61, "the race still ticks")
story.press(System.pause, ana).step(60)
check(speed(bo) > 1, "input returns after closing")

// The recording holds what reached the simulation, so it replays without views, pause or devices.
const replayed = Session.replay(RaceLogic, story.recording(Race))
check(replayed.checkpoint === story.checkpoint(Race), "the replay reaches the same state")
