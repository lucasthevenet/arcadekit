# @arcadekit/net

Plays an [arcadekit](https://www.npmjs.com/package/arcadekit) game on several machines. Each machine runs a session of the same game, and the sessions send each other what their players do, in a room of a relay. A game with one player installs none of it.

> @arcadekit/net is alpha: a minor version may break its interface, and the changelog says how.

## Installation

```sh
npm install @arcadekit/net arcadekit effect
```

## Links

- [Several players](https://arcadekit.dev/concepts/several-players): the model.
- [Sessions](https://arcadekit.dev/guides/sessions): the guide.
- [Reference](https://arcadekit.dev/reference/net): the API of each module.
- [Examples](https://github.com/lucasthevenet/arcadekit/tree/main/examples/relay): a relay on Node, and a check of any relay.
- [A dedicated server](https://github.com/lucasthevenet/arcadekit/tree/main/examples/server): a server on Node that hosts a game for whoever comes, and keeps it in a save.
- [A party](https://github.com/lucasthevenet/arcadekit/tree/main/examples/party): a page that plays alone from its first frame, gathers friends by a code, and plays the matches a stub matchmaker finds, each ordered by a referee on Node.
- [Releases](https://github.com/lucasthevenet/arcadekit/releases): what changed, and what breaks.
- [Issues](https://github.com/lucasthevenet/arcadekit/issues): bug reports and feature requests.
