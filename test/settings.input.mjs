import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { checkRenderedFixtureOutput, waitForFixtureAction } from './fixture-input.mjs';

export async function checkSettingsDialog({ send, evaluate }) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1250,
    height: 850,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });

  const backdrop = { x: 14, y: 14 };
  async function editForDismissal(dismiss) {
    await waitForFixtureAction(evaluate, 'dismiss', dismiss);
    await send('Input.insertText', { text: dismiss });
  }
  async function press(key, windowsVirtualKeyCode) {
    const event = { key, code: key, windowsVirtualKeyCode };
    await send('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  }
  async function clickBackdrop(button) {
    const click = { ...backdrop, button, clickCount: 1 };
    await send('Input.dispatchMouseEvent', { ...click, type: 'mousePressed' });
    await send('Input.dispatchMouseEvent', { ...click, type: 'mouseReleased' });
  }
  async function tapBackdrop() {
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ ...backdrop, radiusX: 2, radiusY: 2 }],
    });
    await delay(60);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  await waitForFixtureAction(evaluate, 'pause', 'ready');
  await press('ArrowDown', 40);

  await editForDismissal('escape');
  await press('Escape', 27);

  await editForDismissal('backdrop');
  await clickBackdrop('left');

  await editForDismissal('right-click-then-escape');
  await clickBackdrop('right');
  const dialogOpen = await evaluate('chatSettingsFixture.isDialogOpen()');
  assert.equal(dialogOpen, true, 'Right-clicking the backdrop keeps settings open');
  await press('Escape', 27);

  await editForDismissal('touch');
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await tapBackdrop();
  await checkRenderedFixtureOutput({ evaluate });

  // Allow the click synthesized from the tap to reach its target.
  await delay(350);
  const backgroundClicks = await evaluate(
    "document.getElementById('result').dataset.backgroundClicks",
  );
  assert.equal(
    backgroundClicks,
    '0',
    'The tap that closes settings leaves the page button untouched',
  );
  const elementAtTap = await evaluate(
    `document.elementFromPoint(${backdrop.x}, ${backdrop.y})?.id`,
  );
  assert.equal(elementAtTap, 'settings-background-button');
  await tapBackdrop();
  await waitForFixtureAction(evaluate, 'backgroundClicks', '1');
}

export async function checkFilterDraft({ send, evaluate }) {
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitForFixtureAction(evaluate, 'draft', 'start');
  await send('Input.insertText', { text: '=abc' });
  await waitForFixtureAction(evaluate, 'draft', 'resume');
  await send('Input.insertText', { text: 'd' });
  await waitForFixtureAction(evaluate, 'draft', 'edit');
  await send('Input.insertText', { text: 'd' });
  await waitForFixtureAction(evaluate, 'draft', 'revert');
  const backspace = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 };
  await send('Input.dispatchKeyEvent', { ...backspace, type: 'rawKeyDown' });
  await send('Input.dispatchKeyEvent', { ...backspace, type: 'keyUp' });
  await checkRenderedFixtureOutput({ evaluate });
}
