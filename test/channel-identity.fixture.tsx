import { memo } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '@/app/entrypoints/twitch-channel';
import { chatRoute, getChatChannel } from '@/shared/lib/twitch';
import { expect, runFixture } from './browser-fixture';

const Room = memo(function Room({ channelLogin }: { channelLogin: string; channelID: string }) {
  return <div className="chat-room">{channelLogin}</div>;
});

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void runFixture(result, async () => {
  const host = document.body.appendChild(document.createElement('main'));
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<Room channelLogin="alpha" channelID="1" />));
    const room = host.querySelector('.chat-room');
    expect(room, 'Mount the chat');
    const channel = () => getChatChannel(room, chatRoute(location.pathname));
    expect(channel()?.id === '1', 'Identify the first broadcaster');

    history.replaceState(null, '', '/beta');
    expect(!channel(), 'Wait for React to commit the new channel');
    flushSync(() => root.render(<Room channelLogin="beta" channelID="2" />));
    expect(room === host.firstElementChild, 'Reuse the chat element');
    expect(channel()?.id === '2', 'Read the new broadcaster on the first committed render');

    history.replaceState(null, '', '/alpha');
    expect(!channel(), 'The previous React tree is not evidence that navigation has finished');
    flushSync(() => root.render(<Room channelLogin="alpha" channelID="1" />));
    expect(channel()?.id === '1', 'Read the first broadcaster on return');
    flushSync(() => root.render(<Room channelLogin="alpha" channelID="1" />));
    expect(channel()?.id === '1', 'Keep the committed branch when React reuses its children');
  } finally {
    root.unmount();
    host.remove();
  }
});
