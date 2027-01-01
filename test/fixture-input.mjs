import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import fixtureActions from './fixture-actions.json' with { type: 'json' };

export async function checkFocusedFixture({ send, evaluate }) {
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await checkRenderedFixtureOutput({ evaluate });
}

export async function checkRenderedFixtureOutput({ evaluate }) {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const { status, message } = await evaluate(`(() => {
      const output = document.getElementById('result');
      return { status: output?.dataset.status, message: output?.textContent };
    })()`);
    if (status) {
      assert.equal(status, 'passed', message);
      return;
    }
    await delay(20);
  }
  assert.fail('The browser did not report a test result.');
}

export async function waitForFixtureAction(evaluate, dataKey, step, previous) {
  let actual;
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const { status, message, action } = await evaluate(`(() => {
      const output = document.getElementById('result');
      return {
        status: output?.dataset.status,
        message: output?.textContent,
        action: output?.dataset[${JSON.stringify(dataKey)}],
      };
    })()`);
    assert.notEqual(status, 'failed', message);
    if (action === step) {
      return;
    }
    actual = action;
    // Only ordered input sequences finish with the page. A backdrop click can arrive later.
    if (previous !== undefined && (status === 'passed' || (action && action !== previous))) {
      break;
    }
    await delay(20);
  }
  assert.fail(`Expected ${dataKey} step "${step}", got "${actual ?? '(none)'}"`);
}

const fixtureKeys = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  KeyA: { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, text: 'a' },
  KeyD: { key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, text: 'd' },
  KeyS: { key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, text: 's' },
};

export async function confirmFixtureActions({ send, evaluate }, dataKey) {
  let previous = '';
  for (const [name, code] of Object.entries(fixtureActions[dataKey])) {
    await waitForFixtureAction(evaluate, dataKey, name, previous);
    previous = name;
    const { text, ...key } = fixtureKeys[code];
    await send('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text, unmodifiedText: text });
    await send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
  }
  await checkRenderedFixtureOutput({ evaluate });
}

export async function clickTarget({ send, evaluate }, target, button = 'left') {
  const point = await evaluate(`(() => {
    const { x, y, width, height } = ${target}.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  const event = { ...point, button, clickCount: 1 };
  await send('Input.dispatchMouseEvent', { ...event, type: 'mousePressed' });
  await send('Input.dispatchMouseEvent', { ...event, type: 'mouseReleased' });
}
