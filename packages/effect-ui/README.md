# @arcadekit/effect-ui

Plays [arcadekit](https://www.npmjs.com/package/arcadekit) games in an [Effect UI](https://github.com/Effect-TS/ui) app. A bridge made of what the UI and the game share hands the run's views and events to the UI as Subscriptions, its views as queries, and sends its actions as Commands. A canvas that a component draws plays whatever run its `start` makes, a game alone, a session with other machines or a replay: it owns its renderer for as long as it lives, and a run starts on it and is replaced on it.

> @arcadekit/effect-ui is alpha, and so is Effect UI, which is published as snapshots only: a minor version may break its interface, and the changelog says how.

## Installation

```sh
npm install @arcadekit/effect-ui arcadekit effect https://pkg.pr.new/Effect-TS/ui/@effect/ui@9a74c82
```

The Effect UI snapshot above is the one this release is built and tested with.

## Links

- [Example](https://github.com/lucasthevenet/arcadekit/tree/main/examples/page): a game in a page built with Effect UI.
- [A party](https://github.com/lucasthevenet/arcadekit/tree/main/examples/party): a page whose canvas plays a party's game and the matches it plays, built with Effect UI.
- [Reference](https://arcadekit.dev/reference/effect-ui): the API.
- [Releases](https://github.com/lucasthevenet/arcadekit/releases): what changed, and what breaks.
- [Issues](https://github.com/lucasthevenet/arcadekit/issues): bug reports and feature requests.
