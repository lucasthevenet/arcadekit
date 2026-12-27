/** The real game with the ported files, so that it can be played and listened to. */
import { recorded } from "./recorder.ts"
import { game } from "../nodes/ion-rush/web/main.ts"

const tape = await recorded()
Object.assign(globalThis, { tape })
game(tape.context)
