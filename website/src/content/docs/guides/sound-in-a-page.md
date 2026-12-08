---
title: "Playing sound in a page"
description: "In a page, cues and music play through Web Audio, from the files of the cue sheets the page is given, clips a level's bundle loads, and streams for long music."
---

In a page, cues and music play through **Web Audio**. A sound comes from one of three places: a file of a cue sheet that the page keeps for its lifetime, a clip that a level's bundle loads, or a stream for long music. A title screen plays with no app, through a player of the page's own. [Sound](sound.md) covers cues and music themselves.

## Give the page its cue sheets

`Browser.runMain` and `Browser.layer` provide the Web Audio output. Their `sounds` option takes the cue sheets, made with `Sound.sheet`, whose files the page keeps for its lifetime: `sounds: [Sfx, Tracks]`. Their `volume` option sets the master volume, which scales every bus. `Audio.layerSound(sheets)` provides the same sound layer on its own.

Give the page every sheet the game plays from. A game whose systems ask for the clips of a sheet that `sounds` doesn't list doesn't compile, and the error names the sheet that is missing: `Plays<"game/Tracks">`.

- The page's sound opens with the first app that has `Sound.plugin`, or the first player of [`Sound.openPlayer`](#play-sound-outside-an-app), wherever the layer is provided. The apps and players under one `Browser.layer` share one audio context, because a browser allows a page only a few. They fetch each file once.
- `Assets.Loader` fetches the files when the page's sound opens, and each file is decoded on arrival.
- A browser lets a page make no sound until the user interacts with it. The page creates the audio context on the first key or pointer press, and cues requested from the next frame on play. A cue requested before that, or before its file has loaded, is dropped, because a late sound is worse than none. The first cue dropped before the first interaction is logged once by name, through Effect's logger, so a game that opens with a sound learns why it isn't heard.
- Cues play only while the audio is running. Resuming takes a moment when the page becomes visible again or a laptop lid opens. While the audio is suspended or resuming, cues are dropped, because otherwise they would queue up and all play at once.
- Music is never late, because it describes what should be playing. A track requested before the first interaction, or before its file has loaded, starts as soon as it can.
- A sound whose file couldn't be fetched or decoded is logged once, with its name, and plays nothing.
- Each cue and track plays at the volume `Sound.Player` gives it, its [bus's](sound.md#set-how-loud-each-kind-of-sound-is) volume included.
- While the page is hidden, its audio sleeps, music included, as the frame loop rests. The audio wakes when the page is visible again, and the music goes on where it was: an app tells it nothing again.
- A run whose display hides while the page's audio is awake, as a run [set aside](running-a-game.md#play-a-match-in-a-second-run) does, silences what it plays at once. From its first frame back, its music plays again from the top of the track, but for a track it played once.
- A page without sounds of its own still has audio, for its levels' clips. `sounds: false` turns audio off. The page creates no audio context, `audible` on `Sound.Player` is false, and a game may play from any sheet.
- When the last app or player that plays through the page's sound is closed, or the page closes, the audio context closes and pending requests are cancelled. An app made after that opens the page's sound again, and the page waits for another touch. A player opened for the program's lifetime keeps it open from one app to the next.
- An app or a player that plays after it was closed throws, with an error that says so.

## Play sound outside an app

A title screen has music, and its buttons click, before any app is made. Its music can carry on into a run, and from one run to the next. `Sound.openPlayer` opens the page's sound in the current scope and returns a player of the program's own, which plays at once:

```ts
import { App, Driver, Sound } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Menu = Sound.sheet("game/Menu", {
  click: "/click.wav",
  title: "/title.ogg",
  battle: "/battle.ogg",
});
const Game = App.define({ plugins: [Sound.plugin] });
const start = document.querySelector<HTMLButtonElement>("#start")!;

const main = Effect.gen(function* () {
  // The page's own player, open for as long as the program runs.
  const sound = yield* Sound.openPlayer;
  const { battle, click, title } = yield* Sound.Clips(Menu);
  sound.music("score", title);
  yield* Effect.callback<void>((resume) => {
    start.onclick = () => {
      sound.play(click);
      resume(Effect.void);
    };
  });
  sound.music("score", battle, { fade: 1 });
  yield* Driver.run(Game, { hz: 60 });
}).pipe(Effect.scoped);

Browser.runMain(main, { sounds: [Menu] });
```

- It plays as soon as it is asked, outside any frame, so a button's handler calls it. A cue asked for twice plays twice, and a sheet's pace doesn't apply to it, because the pace counts an app's frames.
- Its `music(channel, track, options)` tells the page of a change only, so a page can set it each time its screen changes. A later track takes over from an earlier one, fading over `fade` seconds.
- It plays through the page's audio, which the apps made under the page share. A player opened for the program's lifetime keeps that audio open between them, and its music plays on while runs come and go. Without one, the audio closes with the last app, and the page waits for another touch.
- Its [buses](sound.md#set-how-loud-each-kind-of-sound-is) are its own, as each app's are. A menu that sets how loud the music and the effects are sets this player's buses with `volume`, and a run's frame system sets the run's from the same settings.
- It follows no display: a hidden page or a run set aside leaves what it plays as it is, and its music sleeps and wakes with the page's audio.
- An app that plays on one of its channels takes the channel over, and silences it when the app is closed, unless the player has set the channel since: the page's audio drops a silence from whoever didn't set a channel last. Give the page's music a channel of its own, such as `"score"` here, apart from the `"music"` channel of `Sound.music`.
- When its scope closes, it silences every channel it plays, but for one an app has set since, and lets go of the page's audio.

## Play a level's own sounds

The sounds of a page's sheets last for the page's lifetime. A level's own sounds are assets of its bundle, made with `Audio.sound(url)`. They load when the game enters the level and are released when it leaves. See [assets](assets.md).

```ts
import { Assets, Event, Sound } from "arcadekit";
import { Audio } from "arcadekit/Browser";
import { Schema } from "effect";

const Stepped = Event.define(
  "forest/Stepped",
  Schema.Struct({ hard: Schema.Boolean })
);

const Forest = Assets.bundle("game/Forest", {
  creak: Audio.sound("/creak.wav"),
  wind: Audio.sound("/wind.ogg"),
});

// Its cues, built from what the bundle holds.
const ForestCues = Sound.cues("forest/Cues", Forest, ({ creak }) => [
  Sound.on(Stepped, ({ hard }) => ({ cue: creak, volume: hard ? 1 : 0.4 })),
]);

// Its music: a clip from the bundle, while the bundle is loaded.
// It plays alongside the score, so on its own channel.
const Air = Sound.music(
  "forest/Air",
  function* () {
    const forest = yield* Assets.Status(Forest);
    return forest._tag === "Ready"
      ? { track: forest.assets.wind, volume: 0.3 }
      : undefined;
  },
  { channel: "air" }
);
```

- A loaded sound is a `Sound.Clip`, as a sound of a sheet is. It works anywhere a cue or a track does, such as `Sound.on(event, clip)`, `{ cue: clip, volume }`, `{ track: clip }`, and `player.play(clip)`.
- `Sound.cues(name, bundle, (assets) => mappings)` builds the mappings from the bundle's assets, once each time the bundle loads. While the bundle isn't loaded, the system plays nothing, and the events of that time aren't played later.
- A level's music is a body that reads the bundle and returns one of its clips once the bundle is `Ready`. When the game enters the level again, the bundle loads again and its music restarts.
- Both require `Assets.plugin`, and both systems' types say so.
- `Audio.sound(url)` is decoded in full on arrival. When its bundle releases it, a sound still playing plays to its end, or stops when its channel changes.

## Stream long music

A sheet's file given by URL, and an `Audio.sound`, are downloaded in full and kept decoded. A few minutes of decoded music take tens of megabytes. Stream a long piece instead, so the page downloads and decodes it as it plays. Put it in a sheet, `Sound.sheet("game/Tracks", { theme: Audio.stream("/theme.ogg") })`, or return `Audio.stream(url)` directly wherever a track is returned.

- A stream isn't an asset and belongs to no bundle. Nothing is downloaded until it plays, and there is nothing to release.
- It starts, fades, and stops like any track. It is for tracks only. Played as a cue, it is logged once and doesn't play.
- The page fetches it directly, not through `Assets.Loader`, as it plays: a page given its sheet fetches nothing of it when it starts. A test's recorder records it by its name in the sheet.
- A streamed track may have an audible gap where it loops. For a short piece that must loop without a gap, give its URL in the sheet so the page decodes it in full.

## Read more

- [Assets](assets.md), for a level's bundle.
- [`Sound`](/reference/arcadekit/Sound) and [`Browser`](/reference/arcadekit/Browser/Browser) in the API reference.
