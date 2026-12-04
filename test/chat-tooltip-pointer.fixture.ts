import chatStyles from '../extension/chat.css';
import { defaults } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import { ChatRows } from '@/widgets/chat-messages';

document.head.appendChild(document.createElement('style')).textContent = chatStyles;
const root = document.body.appendChild(document.createElement('main'));
root.style.cssText = 'width: 310px; height: 400px; padding-top: 35px';

function addReply(author: string, message: string): void {
  const row = root.appendChild(document.createElement('div'));
  row.className = 'chat-line__message';
  row.style.height = '52px';
  const quote = row.appendChild(document.createElement('p'));
  quote.style.cssText = 'margin: 0; line-height: 24px';
  quote.textContent = 'Replying to @' + author + ': ' + message.slice(0, 16);
  quote.title = message;
}

addReply('first', 'A long message. '.repeat(180));
addReply('second', 'A short message.');

const chat = new ChatRows(createLocaleStore('en'), () => ({
  settings: defaults,
  emotes: new Map(),
}));
chat.mount(root);
chat.invalidate();
