# arcadekit

Primitives for building browser games on [Effect](https://effect.website) 4, around an entity component system: a simulation that gives the same result from the same inputs, with actions, saving, replays, input, sound and games of several players built on it.

`arcadekit` draws nothing itself. [`@arcadekit/three`](https://www.npmjs.com/package/@arcadekit/three) draws a game with Three.js, and [`@arcadekit/net`](https://www.npmjs.com/package/@arcadekit/net) plays one on several machines.

> arcadekit is alpha: a minor version may break its interface, and the changelog says how.

## Installation

```sh
npm install arcadekit effect
```

## Links

- [Website](https://arcadekit.dev): the walkthrough, the concepts and the guides.
- [Making a game](https://arcadekit.dev/making-a-game): a game built a file at a time.
- [Reference](https://arcadekit.dev/reference/arcadekit): the API of each module.
- [Examples](https://github.com/lucasthevenet/arcadekit/tree/main/examples): a simulation in real time, a duel in turns, a game in a page, and a relay of `@arcadekit/net`.
- [Releases](https://github.com/lucasthevenet/arcadekit/releases): what changed, and what breaks.
- [Issues](https://github.com/lucasthevenet/arcadekit/issues): bug reports and feature requests.
