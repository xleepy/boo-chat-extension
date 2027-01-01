import { MessagePreviews } from '@/features/link-previews';
import { watchPreviewZone } from '@/features/link-previews/model/preview-zone';
import { createLocaleStore } from '@/shared/i18n';
import { MessageChanges } from '../src/widgets/chat-messages/model/message-content';
import { createWaitFor, expect, runFixture } from './browser-fixture';

const waitFor = createWaitFor(1500);

async function exercise(): Promise<void> {
  const requests: string[] = [];
  const originalFetch = window.fetch;
  window.fetch = async (url) => {
    requests.push(String(url));
    return new Response(null, { status: 404 });
  };
  const previews = new MessagePreviews((purpose) => purpose === 'image', createLocaleStore('en'));
  const changes = new MessageChanges();
  const link = document.body.appendChild(document.createElement('a'));
  const sibling = document.body.appendChild(document.createElement('a'));
  const next = 'https://zone.example.test/next.png';
  function render(url: string): void {
    link.href = url;
    link.textContent = url;
    previews.add(new URL(url), { anchor: link, mode: 'both', changes });
    previews.add(new URL(sibling.href), { anchor: sibling, mode: 'both', changes });
    previews.finish();
  }
  // Recycle the anchor while processing the preceding entry of the same native batch.
  const marker = document.createElement('span');
  marker.textContent = 'First';
  document.body.prepend(marker);
  const stop = watchPreviewZone(marker, (zone) => {
    if (zone === 'visible') {
      link.style.cssText = 'position:fixed;top:200vh';
      render(next);
    }
  });
  try {
    sibling.href = 'https://zone.example.test/sibling.png';
    sibling.textContent = sibling.href;
    render('https://zone.example.test/first.png');
    await waitFor(
      () => link.href === next && requests.includes(sibling.href),
      'Keep the sibling report',
    );
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(link.getBoundingClientRect().top > innerHeight, 'Move the edited anchor out of view');
    expect(
      requests.length === 1,
      'Unexpected GET before the edited link is visible: ' + requests.join(', '),
    );
    link.style.cssText = '';
    await waitFor(() => requests.includes(next), 'Start the new GET only after returning to view');
  } finally {
    stop();
    marker.remove();
    previews.clear();
    changes.clear();
    link.remove();
    sibling.remove();
    window.fetch = originalFetch;
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void runFixture(result, exercise);
