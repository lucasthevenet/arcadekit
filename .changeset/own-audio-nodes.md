---
"arcadekit": minor
---

Web Audio nodes of your own can play into a bus. `WebAudio.layer` also provides `WebAudio.Device`, with the `AudioContext` and a node to connect to. A synthesiser, a voice chat or a deck that bends the speed of a song then gets the gain, the mixes and the effects of its bus. Before, it went to `context.destination` and missed them all.

```ts
const { context, input } = yield* WebAudio.Device
new OscillatorNode(context).connect(yield* input(music))
```

Each `input` is a node of its own, which fades out with the scope or the node that asked for it. `Audio.silent` has no `WebAudio.Device`, so keep such nodes in a service that a test can replace. [Play audio nodes of your own](https://arcadekit.dev/guides/audio/#play-audio-nodes-of-your-own) shows how.
