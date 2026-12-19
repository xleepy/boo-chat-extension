import { isRecord } from '@/shared/lib/validation';
import type { SevenTVChannel } from '../model/emotes';
import { watchEmoteSocket } from './emote-socket';

const EVENT_API = 'wss://events.7tv.io/v3';
const Opcode = { DISPATCH: 0, HELLO: 1, RECONNECT: 4, ACK: 5, SUBSCRIBE: 35 } as const;

export function watchSevenTVChannel(
  { setId, userId }: SevenTVChannel,
  onChange: () => void,
): () => void {
  const subscriptions = new Map<string, string>();
  if (setId) {
    subscriptions.set('emote_set.*', setId);
  }
  if (userId) {
    subscriptions.set('user.update', userId);
  }

  return watchEmoteSocket(EVENT_API, {
    onMessage({ op, d }, socket) {
      switch (op) {
        case Opcode.HELLO:
          if (!isRecord(d)) {
            return;
          }
          for (const [type, objectId] of subscriptions) {
            socket.send(
              JSON.stringify({
                op: Opcode.SUBSCRIBE,
                d: { type, condition: { object_id: objectId } },
              }),
            );
          }
          return;
        case Opcode.ACK:
          if (isRecord(d) && d.command === 'SUBSCRIBE') {
            // Catch changes between the REST snapshot and the subscription, including reconnects.
            onChange();
          }
          return;
        case Opcode.DISPATCH: {
          if (!isRecord(d) || !isRecord(d.body)) {
            return;
          }
          const setChanged =
            setId &&
            d.body.id === setId &&
            (d.type === 'emote_set.update' || d.type === 'emote_set.delete');
          const connectionChanged = userId && d.body.id === userId && d.type === 'user.update';
          if (setChanged || connectionChanged) {
            onChange();
          }
          return;
        }
        case Opcode.RECONNECT:
          socket.close();
          return;
      }
    },
  });
}
