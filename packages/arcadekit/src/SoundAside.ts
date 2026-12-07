import { Effect } from "effect";

import type { OutputShape, Playable, Speaker } from "./Sound.ts";

/**
 * The speaker of an output that plays nothing, which `Sound.Player` tells
 * apart to say that sound goes nowhere.
 *
 * @internal
 */
export const silent: Speaker = {
  play(_cue, _options, ended) {
    ended();
  },
  music() {},
};

/** What a channel was last told, which a run brought back tells it again. */
interface Told {
  readonly track: Playable | undefined;
  readonly options: { readonly volume: number; readonly once: boolean };
}

/**
 * An output whose speakers a run can set aside, as `Driver.start` does: set
 * aside, every channel they play is silenced at once, and what they are told
 * reaches no one. Brought back, each channel is told again what it was last
 * told, so its track plays from its top, at once. A track that plays once is
 * not played again. A cue that sounds when they are set aside plays to its
 * end.
 *
 * @internal
 */
export const asideOf = (
  output: OutputShape
): {
  readonly output: OutputShape;
  readonly setAside: () => void;
  readonly bringBack: () => void;
} => {
  let aside = false;
  const opened: { speaker: Speaker; told: Map<string, Told> }[] = [];
  return {
    output: {
      open: Effect.map(output.open, (speaker) => {
        if (speaker === silent) {
          return speaker;
        }
        const told = new Map<string, Told>();
        opened.push({ speaker, told });
        return {
          play: (cue, options, ended) => speaker.play(cue, options, ended),
          music(channel, track, options) {
            told.set(channel, { track, options });
            if (!aside) {
              speaker.music(channel, track, options);
            }
          },
        };
      }),
    },
    setAside() {
      aside = true;
      for (const { speaker, told } of opened) {
        for (const [channel, { track }] of told) {
          if (track !== undefined) {
            speaker.music(channel, undefined, {
              volume: 0,
              fade: 0,
              once: false,
            });
          }
        }
      }
    },
    bringBack() {
      aside = false;
      for (const { speaker, told } of opened) {
        for (const [channel, { track, options }] of told) {
          if (track !== undefined && !options.once) {
            speaker.music(channel, track, { ...options, fade: 0 });
          }
        }
      }
    },
  };
};
