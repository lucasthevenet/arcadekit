import * as Save from "arcadekit/Save";
import { Effect, Exit } from "effect";

import * as Drift from "../Drift.ts";
import * as Message from "../Message.ts";
import type { Made, Turn } from "../Message.ts";
import type * as Room from "../Room.ts";
import { AwayTooLong, Dropped, JoinRefused } from "../Session.ts";
import { FRAME, MOST_ID, askLength, jsonLength } from "./frame.ts";

/** How many pieces a peer that comes in takes before it says what it has. */
const TELL = 8;

/**
 * Dies when `ask`, with the greatest number a peer draws for one, takes more
 * than a frame, naming what its hello takes and the most it may: a relay
 * takes no frame past it.
 *
 * @internal
 */
export const fits = (me: string, ask: Message.Ask): Effect.Effect<void> =>
  Effect.suspend(() => {
    const length = askLength({ ...ask, id: MOST_ID });
    if (Exit.isFailure(length) || length.value <= FRAME) {
      return Effect.void;
    }
    const size = jsonLength(ask.hello);
    const beside =
      ask.alike === undefined
        ? ""
        : ` beside the game's alike of ${new TextEncoder().encode(ask.alike).length} bytes`;
    return Effect.die(
      new Error(
        `What "${me}" says as it asks to come in, its hello, takes ${size} bytes in its JSON form, and ${Math.max(0, FRAME - (length.value - size))} at most${beside}, so that a relay takes the ask it goes in. Say less: a ticket or a code the host looks up.`
      )
    );
  });

/**
 * What a peer that asks a host to let it in is told of it: who it is, its
 * host, what its game is, with its host's name, how long it waits for an
 * answer, and how to read a refusal.
 *
 * @internal
 */
export interface AskOptions<Refusal> {
  readonly me: string;
  readonly host: string;
  readonly made: Made;
  readonly awayFor: number;
  readonly refusal: (said: unknown) => Refusal | undefined;
}

/**
 * Asks the host on `channel` to let this peer in with `ask`, the same once a
 * second of its own hz until the host lets it in, takes the pieces of the
 * save the host sends, in any order and however often, says how many it has
 * once a second and every few, and returns the save, with the host's turns
 * from its tick on that came after a piece said what tick that is. It holds
 * no turn before, and says with its last word how far it has them, so that
 * its host sends it the rest. It fails when the host refuses it, when the
 * peer it asked answers with what it was made with, otherwise, when the host
 * let it in and has let it go, and when the host says nothing and no piece
 * comes for `awayFor`: the host says what it was made with once a second as
 * it decides.
 *
 * @internal
 */
export const asking = <Refusal>(
  channel: Room.Channel,
  ask: Message.Ask,
  options: AskOptions<Refusal>
): Effect.Effect<
  { readonly save: Save.Save; readonly turns: ReadonlyMap<number, Turn> },
  | JoinRefused<Refusal>
  | Drift.Unlike
  | AwayTooLong
  | Dropped
  | Save.LoadRefused
  | Room.Closed
> =>
  Effect.gen(function* () {
    const { awayFor, host, made, me } = options;
    const { hz } = made;
    const { id } = ask;
    // How many of its own calls it waits for an answer, or the next piece.
    const allowed = (awayFor / 1000) * hz;
    const asks = yield* Effect.orDie(Message.encodeAsk(ask));
    const pieces: (Uint8Array | undefined)[] = [];
    // How many pieces the save takes and its tick, as the first piece says.
    let save: { readonly of: number; readonly tick: number } | undefined;
    // How many pieces it has, each before them too, and how many it had
    // when it last said so.
    let have = 0;
    let told = 0;
    // The host's turns from the save's tick on. Before a piece says that
    // tick it can't tell which it needs, and holds none.
    const turns = new Map<number, Turn>();
    // Its calls, and the calls it last asked, last said what it has, and
    // last heard an answer or a new piece at.
    let calls = 0;
    let asked = Number.NEGATIVE_INFINITY;
    let said = Number.NEGATIVE_INFINITY;
    let answered = 0;
    for (;;) {
      // The host came to the channel again: what it may have missed, at once.
      let back = false;
      for (const arrived of yield* channel.receive()) {
        if (!("bytes" in arrived)) {
          back ||= "joined" in arrived && arrived.joined === host;
          continue;
        }
        if (arrived.from !== host) {
          continue;
        }
        const { bytes } = arrived;
        const piece = Message.decodePiece(bytes);
        if (Exit.isSuccess(piece)) {
          const { at, of, tick } = piece.value;
          if (
            piece.value.id === id &&
            (save === undefined || (save.of === of && save.tick === tick)) &&
            at < of
          ) {
            save ??= { of, tick };
            if (pieces[at] === undefined) {
              pieces[at] = piece.value.bytes;
              answered = calls;
            }
          }
          continue;
        }
        const turn = Message.decodeTurn(bytes);
        if (Exit.isSuccess(turn)) {
          if (save !== undefined && turn.value.tick >= save.tick) {
            turns.set(turn.value.tick, turn.value);
          }
          continue;
        }
        const gone = Message.decodeGone(bytes);
        if (Exit.isSuccess(gone)) {
          // The host let this ask in, and has let it go since.
          if (gone.value.id === id) {
            return yield* new Dropped({ peer: me, host });
          }
          continue;
        }
        const refused = Message.decodeRefused(bytes);
        if (Exit.isSuccess(refused)) {
          if (refused.value.id === id) {
            const { refusal } = refused.value;
            return yield* new JoinRefused({
              host,
              refusal:
                refusal === undefined ? undefined : options.refusal(refusal),
            });
          }
          continue;
        }
        const answer = Message.decodeMade(bytes);
        if (Exit.isSuccess(answer)) {
          const differ = Drift.differences(made, answer.value);
          if (differ.length > 0) {
            return yield* new Drift.Unlike({
              peer: me,
              other: host,
              mine: made,
              theirs: answer.value,
              differ,
            });
          }
          // Its host is there, and decides on it.
          answered = calls;
        }
      }
      if (save !== undefined) {
        while (have < save.of && pieces[have] !== undefined) {
          have++;
        }
        if (have === save.of) {
          // All of it: the host lets go of the save, and sends the turns
          // from the first it is missing, which came before it knew the
          // save's tick, or are on their way.
          let heard = save.tick;
          while (turns.has(heard)) {
            heard++;
          }
          yield* channel.send(
            yield* Effect.orDie(Message.encodeHave({ id, have, heard })),
            { to: host }
          );
          break;
        }
      }
      if (calls - answered >= allowed) {
        return yield* new AwayTooLong({ peers: [host], awayFor });
      }
      if (save === undefined) {
        if (back || calls - asked >= hz) {
          asked = calls;
          yield* channel.send(asks, { to: host });
        }
      } else if (back || have - told >= TELL || calls - said >= hz) {
        said = calls;
        told = have;
        yield* channel.send(
          yield* Effect.orDie(Message.encodeHave({ id, have })),
          { to: host }
        );
      }
      calls++;
      yield* Effect.sleep(1000 / hz);
    }
    const whole = new Uint8Array(
      pieces.reduce((length, piece) => length + piece!.length, 0)
    );
    let at = 0;
    for (const piece of pieces) {
      whole.set(piece!, at);
      at += piece!.length;
    }
    return { save: yield* Save.decode(whole), turns };
  });
