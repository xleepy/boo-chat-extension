import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

async function waitForReplies(evaluate, count) {
  const deadline = Date.now() + 4_000;
  for (;;) {
    const replyCount = await evaluate("document.querySelectorAll('[data-tcl-reply-hint]').length");
    if (replyCount >= count) {
      return;
    }
    assert.ok(Date.now() < deadline, 'The replies did not become focusable');
    await delay(20);
  }
}

export async function checkOverlappingReplies({ send, evaluate }) {
  await waitForReplies(evaluate, 2);
  const [first, second] = await evaluate(`
    Array.from(document.querySelectorAll('[data-tcl-reply-hint]'), quote => {
      const rect = quote.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })
  `);
  const move = (point) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  async function expectAuthor(expected, message) {
    const author = await evaluate(
      "document.querySelector('.tcl-chat-tooltip-author')?.textContent",
    );
    assert.equal(author, expected, message);
  }
  const covered = ({ x, y }) =>
    evaluate(`Boolean(document.elementFromPoint(${x}, ${y})?.closest('#tcl-chat-tooltip'))`);

  await move(first);
  await expectAuthor('@first');
  const secondCovered = await covered(second);
  assert.ok(secondCovered, 'The long tooltip covers the next reply');
  const readingPoint = { x: second.x, y: second.y + 60 };
  await move(readingPoint);
  await send('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    ...readingPoint,
    deltaX: 0,
    deltaY: 90,
  });
  const deadline = Date.now() + 2_000;
  for (;;) {
    const scrollTop = await evaluate("document.querySelector('.tcl-chat-tooltip-body')?.scrollTop");
    if (scrollTop) {
      break;
    }
    assert.ok(Date.now() < deadline, 'The long quote should remain scrollable');
    await delay(20);
  }

  await move(second);
  await expectAuthor('@second', 'Switch immediately even while moving inside the old tooltip');
  const firstCovered = await covered(first);
  assert.ok(firstCovered, 'The short tooltip covers the previous reply');
  await move(first);
  await expectAuthor('@first', 'Switch back through a short tooltip');
  await delay(220);
  await expectAuthor('@first', 'A pending dismissal must not close the new tooltip');
}

export async function checkTooltipKeyboard({ send, evaluate }) {
  await waitForReplies(evaluate, 1);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  async function press(key, windowsVirtualKeyCode, modifiers = 0) {
    const event = { key, code: key, windowsVirtualKeyCode, modifiers };
    await send('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  }
  const scroll = () => evaluate("document.querySelector('.tcl-chat-tooltip-body')?.scrollTop");
  async function expectQuoteScroll(expected, message) {
    const scrollTop = await scroll();
    assert.equal(scrollTop, expected, message);
  }
  await press('Tab', 9);
  await expectQuoteScroll(0, 'Tab opens the long quote at its beginning');
  await press('ArrowDown', 40);
  const line = await scroll();
  assert.ok(line > 0, 'ArrowDown moves down the quote');
  await press('ArrowUp', 38);
  await expectQuoteScroll(0);
  await press('PageDown', 34);
  const page = await scroll();
  assert.ok(page > line, 'PageDown advances farther than one line');
  await press('PageUp', 33);
  await expectQuoteScroll(0);
  const chatScroll = await evaluate("document.querySelector('main').scrollTop");
  assert.equal(chatScroll, 0, 'Keep the chat still');
  await press('Escape', 27);
  await expectQuoteScroll(undefined);
  const focusAfterEscape = await evaluate('document.activeElement.tagName');
  assert.equal(focusAfterEscape, 'P');
  await press('Tab', 9);
  const focusAfterTab = await evaluate('document.activeElement.tagName');
  assert.equal(focusAfterTab, 'BUTTON', 'Leave the quote with Tab');

  async function expectFocus(selector, message) {
    const focused = await evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`);
    assert.ok(focused, message);
  }
  await press('Tab', 9);
  await expectFocus('a.tcl-emote', 'Tab reaches the emote');
  await press('Enter', 13);
  await press('Tab', 9);
  await expectFocus('a.tcl-chat-tooltip-provider:focus-visible', 'Tab reaches the source link');
  await press('Tab', 9, 8);
  await expectFocus('a.tcl-emote', 'Shift+Tab returns to the emote');
  await press('Tab', 9);
  await press('Escape', 27);
  await expectFocus(
    'a.tcl-emote[aria-expanded="false"]',
    'Escape restores focus and closes the card',
  );
  await press('Enter', 13);
  await press('Tab', 9);
  await press('Tab', 9);
  const nextLabel = await evaluate('document.activeElement.textContent');
  assert.equal(nextLabel, 'After emote', 'Continue through the chat');
  await expectQuoteScroll(undefined);
  await press('Tab', 9, 8);
  await press('Enter', 13);
  await press('Tab', 9);
  const original = await evaluate('location.href');
  await press('Enter', 13);
  const openedBy = Date.now() + 3_000;
  while (Date.now() < openedBy) {
    const { targetInfos } = await send('Target.getTargets');
    if (targetInfos.some((tab) => tab.type === 'page' && tab.url === original + '#emote')) {
      const currentUrl = await evaluate('location.href');
      assert.equal(currentUrl, original, 'Keep the chat open');
      return;
    }
    await delay(20);
  }
  assert.fail('Enter on the source link should open the emote page in another tab');
}
