import { Context, type Effect } from "effect"

// The best time that this browser keeps. It is no part of the race, so a test
// provides its own.
export class Platform extends Context.Service<
  Platform,
  {
    readonly best: number | null
    readonly save: (ticks: number) => Effect.Effect<void>
  }
>()("ion-rush/Platform") {}
