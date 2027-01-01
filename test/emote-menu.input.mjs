import assert from 'node:assert/strict';
import { checkRenderedFixtureOutput, clickTarget } from './fixture-input.mjs';

export async function checkEmoteMenu({ send, evaluate }) {
  await checkRenderedFixtureOutput({ evaluate });
  const waitForLayout = () =>
    send('Runtime.evaluate', {
      expression:
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      awaitPromise: true,
    });
  async function resize(width, height) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForLayout();
  }
  async function press(key, windowsVirtualKeyCode, text) {
    const event = { key, code: key, windowsVirtualKeyCode };
    await send('Input.dispatchKeyEvent', { ...event, type: 'keyDown', text });
    await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  }
  async function expectMenuBounds(expected) {
    const bounds = await evaluate(`(() => {
      const menu = document.querySelector('#tcl-emote-menu:popover-open');
      const { x, y, width, height } = menu.getBoundingClientRect();
      return { x, y, width, height };
    })()`);
    assert.deepEqual(bounds, expected);
  }
  await resize(800, 600);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await press('Enter', 13, '\r');
  await expectMenuBounds({ x: 435, y: 160, width: 350, height: 384 });
  const inputFocused = await evaluate(
    "document.activeElement.shadowRoot.activeElement.matches('input')",
  );
  assert.ok(inputFocused);
  const shadow = "document.querySelector('#tcl-emote-menu').shadowRoot";
  await evaluate(`${shadow}.querySelector('button.emote').focus()`);
  await evaluate('menuFixture.clearCatalog()');
  await waitForLayout();
  const restored = await evaluate(`${shadow}.activeElement?.matches('input')`);
  assert.ok(restored, 'Focus search after removing the last group');
  for (const language of ['ru', 'be', 'uk', 'en']) {
    await evaluate(`menuFixture.setLanguage('${language}')`);
    await waitForLayout();
    const label = await evaluate('menuFixture.catalogLabel()');
    const { nodes } = await send('Accessibility.getFullAXTree');
    const catalogs = nodes.filter(
      ({ role, name }) => role?.value === 'group' && name?.value === label,
    );
    assert.equal(catalogs.length, 1, `Expose one named catalog group in ${language}`);
  }
  await press('Escape', 27);
  const activeId = await evaluate('document.activeElement.id');
  assert.equal(activeId, 'opener', 'Escape returns focus to the opener after a live update');
  await evaluate(`(() => {
    document.documentElement.dir = 'rtl';
    document.querySelector('#opener').style.right = '450px';
  })()`);
  await press('Enter', 13, '\r');
  await expectMenuBounds({ x: 10, y: 160, width: 350, height: 384 });
  await evaluate(`(() => {
    document.documentElement.dir = 'ltr';
    document.body.style.height = '1200px';
    const style = document.querySelector('#opener').style;
    style.position = 'absolute';
    style.inset = '65px auto auto 15px';
  })()`);
  await expectMenuBounds({ x: 10, y: 106, width: 350, height: 384 });

  async function scrollTo(y) {
    await evaluate(`window.scrollTo(0, ${y})`);
    await waitForLayout();
    const scrollY = await evaluate('window.scrollY');
    assert.equal(scrollY, y);
  }
  await scrollTo(50);
  await expectMenuBounds({ x: 10, y: 56, width: 350, height: 384 });
  await resize(300, 240);
  await expectMenuBounds({ x: 10, y: 56, width: 280, height: 174 });
  await scrollTo(0);
  await expectMenuBounds({ x: 10, y: 106, width: 280, height: 124 });
  // Make room on the same side again without resizing the viewport.
  await scrollTo(50);
  await expectMenuBounds({ x: 10, y: 56, width: 280, height: 174 });
  await scrollTo(0);

  // Scrolling can flip the menu without resizing either the opener or the viewport.
  await evaluate("document.querySelector('#opener').style.top = '175px'");
  await expectMenuBounds({ x: 10, y: 10, width: 280, height: 158 });
  await scrollTo(45);
  await expectMenuBounds({ x: 10, y: 10, width: 280, height: 113 });
  await scrollTo(0);
  await expectMenuBounds({ x: 10, y: 10, width: 280, height: 158 });
  await scrollTo(160);
  await expectMenuBounds({ x: 10, y: 56, width: 280, height: 174 });
  await scrollTo(0);
  await expectMenuBounds({ x: 10, y: 10, width: 280, height: 158 });
  await press('Escape', 27);
  const focusRestored = await evaluate(
    "document.activeElement.matches('#opener:not([aria-expanded])')",
  );
  assert.ok(focusRestored);
  const menuRemoved = await evaluate("document.querySelector('#tcl-emote-menu') === null");
  assert.equal(menuRemoved, true);

  await clickTarget({ send, evaluate }, "document.querySelector('#opener')");
  const focus = 'document.activeElement.shadowRoot.activeElement';
  const search = await evaluate(`${focus}.matches('input[type="search"]')`);
  assert.ok(search, 'Opening with a pointer focuses the search field');
  await press('Tab', 9);
  const close = await evaluate(`${focus}.matches('button.close')`);
  assert.ok(close, 'Tab moves from the search field to the close button');
  await press('Enter', 13, '\r');
  const returnTarget = await evaluate('document.activeElement.id');
  assert.equal(returnTarget, 'opener', 'Activating the close button returns focus');
}
