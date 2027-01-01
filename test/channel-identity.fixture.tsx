import { memo } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '@/app/entrypoints/twitch-channel';
import { CHANNEL_REQUEST, CHANNEL_RESPONSE, chatRoute, getChatChannel } from '@/shared/lib/twitch';
import { expect, runFixture } from './browser-fixture';

const Room = memo(function Room({
  channelLogin,
}: {
  channelLogin: string;
  channelID: string | number;
}) {
  return <div className="chat-room">{channelLogin}</div>;
});

function VideoRoom({
  data,
}: {
  data: { video: { id: number; owner: { id: number; login: string } } };
}) {
  return <div className="video-chat">{data.video.owner.login}</div>;
}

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

    const longest = '12345678901234567890';
    const target = document.createElement('div');
    for (const [id, fromReact, fromPage] of [
      [42, '42', undefined],
      [longest, longest, longest],
      ['', undefined, undefined],
      ['12x', undefined, undefined],
      [longest + '1', undefined, undefined],
    ] as const) {
      flushSync(() => root.render(<Room channelLogin="alpha" channelID={id} />));
      expect(channel()?.id === fromReact, 'Validate the live Twitch ID ' + JSON.stringify(id));

      // The bridge normalizes numeric React props. Page replies must already be strings.
      target.addEventListener(
        CHANNEL_REQUEST,
        () => {
          const detail = { id, login: 'alpha' };
          target.dispatchEvent(new CustomEvent(CHANNEL_RESPONSE, { detail }));
        },
        { once: true },
      );
      const received = getChatChannel(target, chatRoute('/alpha'));
      expect(received?.id === fromPage, 'Validate the page reply for ' + JSON.stringify(id));
    }

    history.replaceState(null, '', '/videos/100');
    const data = { video: { id: 100, owner: { id: 42, login: 'alpha' } } };
    flushSync(() => root.render(<VideoRoom data={data} />));
    const video = host.querySelector('.video-chat');
    expect(video, 'Mount the video chat');
    const owner = getChatChannel(video, chatRoute(location.pathname));
    expect(owner?.id === '42', 'Use the video owner ID for the broadcaster');
  } finally {
    root.unmount();
    host.remove();
  }
});
