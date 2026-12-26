import { Context, type Effect } from "effect"

// What the game asks of the browser. Neither the audio device nor the player's
// saved time is part of the race, so a test provides its own.
export class Platform extends Context.Service<
  Platform,
  {
    readonly best: number | null
    readonly save: (ticks: number) => Effect.Effect<void>
    readonly mute: (muted: boolean) => Effect.Effect<void>
    readonly raceAudio: (action: "start" | "pause" | "resume" | "stop") => Effect.Effect<void>
    readonly sound: (name: "rush" | "signal" | "impact", rate?: number) => Effect.Effect<void>
  }
>()("ion-rush/Platform") {}
