import { isRecord } from '@/shared/lib/validation';
import type { SevenTVChannel } from '../model/emotes';
import { watchEmoteSocket } from './emote-socket';

const EVENT_API = 'wss://events.7tv.io/v3';

export function watchSevenTVChannel(
  { setId, userId }: SevenTVChannel,
  onChange: () => void,
): () => void {
  const subscriptions = new Map<string, string>();
  if (setId) subscriptions.set('emote_set.*', setId);
  if (userId) subscriptions.set('user.update', userId);

  return watchEmoteSocket(EVENT_API, {
    onMessage({ op, d }, socket) {
      if (op === 4) {
        socket.close();
        return;
      }
      if (!isRecord(d)) return;
      if (op === 1) {
        for (const [type, objectId] of subscriptions) {
          socket.send(JSON.stringify({ op: 35, d: { type, condition: { object_id: objectId } } }));
        }
      }
      if (op === 5 && d.command === 'SUBSCRIBE') {
        // Catch changes between the REST snapshot and the subscription, including reconnects.
        onChange();
      }
      if (op !== 0 || !isRecord(d.body)) return;
      const setChanged =
        setId &&
        d.body.id === setId &&
        (d.type === 'emote_set.update' || d.type === 'emote_set.delete');
      const connectionChanged = userId && d.body.id === userId && d.type === 'user.update';
      if (setChanged || connectionChanged) onChange();
    },
  });
}
