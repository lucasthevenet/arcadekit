import { Context, type Effect } from "effect"

// What the game asks of the browser. The player's saved time is not part of the
// race, so a test provides its own.
export class Platform extends Context.Service<
  Platform,
  {
    readonly best: number | null
    readonly save: (ticks: number) => Effect.Effect<void>
  }
>()("ion-rush/Platform") {}
