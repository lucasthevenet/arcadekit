---
"arcadekit": minor
---

`Browser.layerDisplay` provides a page's display alone, as `Browser.layer` provides it for the same `whenHidden`, with no devices, files or sound. Provided to one run, it is that run's: a session keeps playing while its tab is hidden, and a solo run on the same canvas pauses as the page does.

```ts
Driver.start(session).pipe(
  Effect.provide(Browser.layerDisplay({ whenHidden: "play" }))
);
```

The run keeps the devices, the files and the sound of the program around it. The display of `whenHidden: "play"` now makes its worker when a run first asks it for a frame, and stops it when no run follows it any more, where before the scope of its layer held it. So a run keeps it for as long as the run goes on, though `Driver.start` hands the run back before then.
