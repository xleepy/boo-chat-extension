import chatStyles from '../extension/chat.css';
import type { Emote } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import { ChatRows } from '@/widgets/chat-messages';

document.head.appendChild(document.createElement('style')).textContent = chatStyles;
const root = document.body.appendChild(document.createElement('main'));
root.style.cssText = 'width: 300px; height: 360px; overflow: auto';
const row = root.appendChild(document.createElement('div'));
row.className = 'chat-line__message';
row.style.height = '1200px';
const quote = row.appendChild(document.createElement('p'));
quote.textContent = 'Replying to @pixeltea: A long message…';
quote.title = 'A long message. '.repeat(180);
row.appendChild(document.createElement('button')).textContent = 'Next';

const emote: Emote = {
  provider: 'sevenTV',
  id: '54fa8f1401e468494b85b537',
  code: 'Sample',
  page: location.href + '#emote',
  image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  width: 28,
  height: 28,
  listed: true,
  overlay: false,
};
const message = row.appendChild(document.createElement('span'));
message.dataset.aTarget = 'chat-line-message-body';
message.textContent = emote.code;
row.appendChild(document.createElement('button')).textContent = 'After emote';

const chat = new ChatRows(createLocaleStore('en'), () => ({
  settings: defaults,
  emotes: new Map([[emote.code, emote]]),
}));
chat.mount(root);
chat.invalidate();
