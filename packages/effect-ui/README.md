# @arcadekit/effect-ui

Plays [arcadekit](https://www.npmjs.com/package/arcadekit) games in an [Effect UI](https://github.com/Effect-TS/ui) app. A canvas that a component draws hosts the runs: it owns its renderer for as long as it lives, a run starts on it and is replaced on it, and the run's views, events and actions reach the UI as Subscriptions and Commands.

> @arcadekit/effect-ui is alpha, and so is Effect UI, which is published as snapshots only: a minor version may break its interface, and the changelog says how.

## Installation

```sh
npm install @arcadekit/effect-ui arcadekit effect https://pkg.pr.new/Effect-TS/ui/@effect/ui@9a74c82
```

The Effect UI snapshot above is the one this release is built and tested with.

## Links

- [Example](https://github.com/lucasthevenet/arcadekit/tree/main/examples/page): a game in a page built with Effect UI.
- [Reference](https://arcadekit.dev/reference/effect-ui): the API.
- [Releases](https://github.com/lucasthevenet/arcadekit/releases): what changed, and what breaks.
- [Issues](https://github.com/lucasthevenet/arcadekit/issues): bug reports and feature requests.
