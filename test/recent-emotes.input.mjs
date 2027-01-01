import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { clickTarget } from './fixture-input.mjs';

async function waitForRecentEmotes(evaluate) {
  const deadline = Date.now() + 4_000;
  for (;;) {
    const mounted = await evaluate('Boolean(globalThis.recentEmotesFixture)');
    if (mounted) {
      return;
    }
    assert.ok(Date.now() < deadline, 'Chrome did not mount the recent emotes fixture.');
    await delay(20);
  }
}

const recentTiles = `document.getElementById('tcl-emote-menu').shadowRoot.querySelectorAll('[data-group="sevenTV-recent"] button.emote')`;
const recentTile = `${recentTiles}[0]`;

export async function checkRecentCollision(input) {
  const { evaluate } = input;
  await waitForRecentEmotes(evaluate);
  await evaluate('recentEmotesFixture.reset()');
  const { alias, winner, resolvedSavedCode } = await evaluate(`(() => {
    const { alias, winner, resolveCode } = recentEmotesFixture;
    return { alias, winner, resolvedSavedCode: resolveCode(winner.code) };
  })()`);
  assert.deepEqual(resolvedSavedCode, winner, 'The channel emote still wins the shared code');

  await clickTarget(input, 'document.querySelector("[data-a-target=emote-picker-button]")');
  const recentEmotes = await evaluate(`Array.from(${recentTiles}, (button) => ({
      code: button.getAttribute('aria-label'),
      image: button.querySelector('img').src,
    }))`);
  assert.deepEqual(
    recentEmotes,
    [{ code: alias.code, image: alias.image }],
    'Recent emotes show the insertable alias and omit the emote without one',
  );

  await clickTarget(input, recentTile);
  const { draft, history } = await evaluate('recentEmotesFixture.read()');
  assert.equal(draft, `${alias.code} `, 'The trusted recent click inserts the available code');
  assert.deepEqual(history, [{ provider: alias.provider, id: alias.id, code: alias.code }]);
  const insertedEmote = await evaluate(
    'recentEmotesFixture.resolveCode(recentEmotesFixture.read().draft.trim())',
  );
  assert.deepEqual(
    insertedEmote,
    alias,
    'The inserted code resolves to the same emote shown in the picker',
  );
}

export async function checkRecentEmoteHistory({ send, evaluate }) {
  await waitForRecentEmotes(evaluate);
  const emote = await evaluate('recentEmotesFixture.identity');

  async function expectSelection({ name, query, scripted, trusted }) {
    for (const input of [
      { name: 'scripted', select: scripted, history: [] },
      { name: 'trusted', select: trusted, history: [emote] },
    ]) {
      await evaluate('recentEmotesFixture.reset()');
      if (query) {
        await send('Input.insertText', { text: query });
      }
      await input.select();
      const { draft, history } = await evaluate('recentEmotesFixture.read()');
      assert.equal(draft, `${emote.code} `, `Draft after ${name} with ${input.name} input`);
      assert.deepEqual(history, input.history, `History after ${name} with ${input.name} input`);
    }
  }

  const keyCodes = { Enter: 13, Tab: 9 };
  for (const { name, query, key } of [
    { name: 'Enter on a highlighted suggestion', query: ':fi', key: 'Enter' },
    { name: 'Tab on a highlighted suggestion', query: ':fi', key: 'Tab' },
    { name: 'Tab on a plain word', query: 'fi', key: 'Tab' },
  ]) {
    await expectSelection({
      name,
      query,
      scripted: () =>
        evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
        key: '${key}', bubbles: true, cancelable: true,
      }))`),
      async trusted() {
        const event = { key, code: key, windowsVirtualKeyCode: keyCodes[key] };
        await send('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' });
        await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
      },
    });
  }

  for (const mouse of [
    {
      name: 'clicking a suggestion',
      query: ':fi',
      selector: 'button[role="option"][aria-selected="true"]',
      button: 'left',
      event: 'click',
    },
    {
      name: 'right-clicking a chat emote',
      selector: '#chat-emote',
      button: 'right',
      event: 'contextmenu',
    },
  ]) {
    const target = `document.querySelector(${JSON.stringify(mouse.selector)})`;
    await expectSelection({
      name: mouse.name,
      query: mouse.query,
      scripted: () =>
        evaluate(`${target}.dispatchEvent(new MouseEvent('${mouse.event}', {
        bubbles: true, cancelable: true,
      }))`),
      trusted: () => clickTarget({ send, evaluate }, target, mouse.button),
    });
  }

  await evaluate('recentEmotesFixture.reset()');
  await clickTarget(
    { send, evaluate },
    'document.querySelector("[data-a-target=emote-picker-button]")',
  );
  const menu = "document.getElementById('tcl-emote-menu').shadowRoot";
  await clickTarget({ send, evaluate }, `${menu}.querySelector('[data-provider=ffz]')`);
  await clickTarget(
    { send, evaluate },
    `${menu}.querySelector('[data-group=ffz-channel] button.emote')`,
  );
  const selection = await evaluate('recentEmotesFixture.read()');
  assert.deepEqual(selection, {
    draft: 'fallDamage ',
    history: [{ provider: 'ffz', id: '739826', code: 'fallDamage' }],
  });

  for (const [id, draft, history] of [
    [
      'giant-emote',
      'MegaWave ',
      [{ provider: 'sevenTV', id: '100000000000000000000004', code: 'MegaWave' }],
    ],
    ['foreign-emote', 'MegaWave ', []],
    ['stale-emote', 'MegaWave ', []],
    ['changed-source', 'MegaWave ', []],
    ['overlay-emote', 'FixtureWave ', [emote]],
    ['hidden-emote', 'ZrehplaR ', []],
  ]) {
    await evaluate('recentEmotesFixture.reset()');
    await clickTarget({ send, evaluate }, `document.getElementById('${id}')`, 'right');
    const result = await evaluate('recentEmotesFixture.read()');
    assert.deepEqual(result, { draft, history }, `Right-clicking ${id}`);
  }
}

export async function checkEmoteReplacement(input) {
  const { evaluate } = input;
  await waitForRecentEmotes(evaluate);
  const opener = 'document.querySelector("[data-a-target=emote-picker-button]")';
  for (const [text, expected] of [
    ['helloWorld', 'hello ChannelAlias '],
    ['hello World', 'hello ChannelAlias '],
    ['hello\tWorld', 'hello\tChannelAlias '],
    ['hello\u00a0World', 'hello\u00a0ChannelAlias '],
  ]) {
    await evaluate(`recentEmotesFixture.reset(${JSON.stringify(text)}, ${text.indexOf('World')})`);
    await clickTarget(input, opener);
    await clickTarget(input, recentTile);
    const result = await evaluate('recentEmotesFixture.read()');
    assert.equal(result.draft, expected, 'Keep one separator before the selected emote');
  }
  const editable = await evaluate('recentEmotesFixture.replaceEditableSelection(false)');
  assert.equal(editable, 'hello FixtureWave ', 'Separate the code in a contenteditable field');
  const slate = await evaluate('recentEmotesFixture.replaceEditableSelection(true)');
  assert.deepEqual(slate, { text: ' FixtureWave ', start: 5, end: 10 });
  const afterBreak = await evaluate("recentEmotesFixture.replaceEditableSelection(false, 'br')");
  assert.equal(afterBreak, 'hello\nFixtureWave ', 'A line break already separates the emote');
  const newBlock = await evaluate("recentEmotesFixture.replaceEditableSelection(true, 'block')");
  assert.deepEqual(newBlock, { text: 'FixtureWave ', start: 0, end: 5 });
  const inline = await evaluate("recentEmotesFixture.replaceEditableSelection(true, 'inline')");
  assert.deepEqual(inline, { text: ' FixtureWave ', start: 0, end: 5 });

  for (const [draft, expected] of [
    [{ prefix: '' }, 'ChannelAlias '],
    [{ prefix: 'hi ' }, 'ChannelAlias '],
    [{ prefix: 'hi\n' }, 'ChannelAlias '],
    [{ prefix: 'hi\t' }, ' ChannelAlias '],
    [{ prefix: 'hi\u00a0' }, ' ChannelAlias '],
    [{ afterEmote: true, prefix: '' }, ' ChannelAlias '],
    [{ afterEmote: true, prefix: ' ' }, 'ChannelAlias '],
    [{ afterEmote: true, prefix: '\t' }, ' ChannelAlias '],
    [{ afterEmote: true, prefix: '\u00a0' }, ' ChannelAlias '],
  ]) {
    await evaluate(`recentEmotesFixture.focusSlate(${JSON.stringify(draft)})`);
    await clickTarget(input, opener);
    await clickTarget(input, recentTile);
    const insertion = await evaluate('recentEmotesFixture.takeSlateInsertion()');
    const caret = draft.prefix.length || 1;
    assert.deepEqual(
      insertion,
      { text: expected, selected: '', start: caret, end: caret },
      `Insert the selected emote at the Slate caret after ${JSON.stringify(draft)}`,
    );
  }

  const selected = { afterEmote: true, prefix: ' abc def', selectFrom: 5 };
  for (const [draft, value, expected] of [
    [
      selected,
      'FixtureWave abc def',
      { text: 'ChannelAlias ', selected: 'def', start: 16, end: 19 },
    ],
    [selected, 'FixtureWave abc xyz', { text: ' ChannelAlias ', selected: '', start: 19, end: 19 }],
    [
      { afterEmote: true, prefix: '' },
      'FixtureWave',
      { text: ' ChannelAlias ', selected: '', start: 11, end: 11 },
    ],
  ]) {
    await evaluate(`recentEmotesFixture.focusSlate(${JSON.stringify(draft)})`);
    await clickTarget(input, opener);
    await evaluate(`recentEmotesFixture.replaceSlateText(${JSON.stringify(value)})`);
    await clickTarget(input, recentTile);
    const insertion = await evaluate('recentEmotesFixture.takeSlateInsertion()');
    assert.deepEqual(insertion, expected, 'Restore the selection only in the same draft');
  }

  for (const [draft, value, expected] of [
    [{ prefix: 'old draft', selectFrom: 4 }, 'new words', { selected: '', start: 9, end: 9 }],
    [{ prefix: 'old draft', selectFrom: 4 }, 'longer text', { selected: '', start: 11, end: 11 }],
    [{ prefix: 'old draft', selectFrom: 4 }, 'old draft', { selected: 'draft', start: 4, end: 9 }],
    [
      { previousLeaf: 'old ', prefix: 'draft', selectFrom: 0, backward: true },
      'draft',
      { selected: 'draft', start: 0, end: 5 },
    ],
  ]) {
    await evaluate(`recentEmotesFixture.focusSlate(${JSON.stringify(draft)})`);
    await clickTarget(input, opener);
    await evaluate(`recentEmotesFixture.updateSlateLeaf(${JSON.stringify(value)})`);
    await clickTarget(input, recentTile);
    const insertion = await evaluate('recentEmotesFixture.takeSlateInsertion()');
    const text = expected.selected ? 'ChannelAlias ' : ' ChannelAlias ';
    assert.deepEqual(
      insertion,
      { text, ...expected },
      'Recover offsets after an in-place Slate edit',
    );
  }

  for (const kind of ['br', 'div', 'p', 'marker', 'explicit']) {
    const previousLeaf = kind === 'explicit' ? 'old\n' : 'old ';
    const draft = { previousLeaf, prefix: 'draft', selectFrom: 0 };
    await evaluate(`recentEmotesFixture.focusSlate(${JSON.stringify(draft)})`);
    await clickTarget(input, opener);
    await evaluate(`recentEmotesFixture.splitSlateLines('${kind}')`);
    await clickTarget(input, recentTile);
    const insertion = await evaluate('recentEmotesFixture.takeSlateInsertion()');
    const sameDraft = kind === 'marker' || kind === 'explicit';
    const expected = sameDraft
      ? { text: 'ChannelAlias ', selected: 'draft', start: 0, end: 5 }
      : { text: ' ChannelAlias ', selected: '', start: 5, end: 5 };
    assert.deepEqual(insertion, expected, `Respect logical Slate line breaks for ${kind}`);
  }

  await evaluate('recentEmotesFixture.focusEditable()');
  await clickTarget(input, opener);
  await evaluate(
    "document.querySelector('[contenteditable]').prepend(document.createElement('br'))",
  );
  await clickTarget(input, recentTile);
  const updated = await evaluate("document.querySelector('[contenteditable]').textContent");
  assert.equal(
    updated,
    'old draft ChannelAlias ',
    'Keep the selected text after adding a line break in a plain editor',
  );
  await evaluate('recentEmotesFixture.finishEditable()');

  for (const [setup, field, content] of [
    ["recentEmotesFixture.reset('old draft', 4)", 'textarea', 'value'],
    ['recentEmotesFixture.focusEditable()', '[contenteditable]', 'textContent'],
  ]) {
    for (const value of ['new words', 'longer text']) {
      await evaluate(setup);
      await clickTarget(input, opener);
      const target = `document.querySelector('${field}')`;
      const property = field === 'textarea' ? 'value' : 'firstChild.data';
      await evaluate(`${target}.${property} = ${JSON.stringify(value)}`);
      await clickTarget(input, recentTile);
      const draft = await evaluate(`${target}.${content}`);
      assert.equal(draft, `${value} ChannelAlias `, `Keep the new draft in ${field}`);
      await evaluate("document.execCommand('undo')");
      const undone = await evaluate(`${target}.${content}`);
      assert.equal(undone, value, 'Undo only the emote insertion');
      if (field !== 'textarea') {
        await evaluate('recentEmotesFixture.finishEditable()');
      }
    }
  }

  for (const change of ['rebuildSuggestions', 'moveEditor']) {
    await evaluate("recentEmotesFixture.reset('old draft', 4)");
    await clickTarget(input, opener);
    await evaluate("document.querySelector('textarea').setRangeText('words', 4, 9, 'preserve')");
    await evaluate(`recentEmotesFixture.${change}()`);
    await clickTarget(input, recentTile);
    const changedDraft = await evaluate('recentEmotesFixture.read().draft');
    assert.equal(changedDraft, 'old words ChannelAlias ', 'Keep new text after ' + change);
  }

  await evaluate("recentEmotesFixture.reset('old draft', 4)");
  await clickTarget(input, opener);
  await evaluate("document.querySelector('textarea').setRangeText('words', 4, 9, 'preserve')");
  await evaluate('recentEmotesFixture.addSecondComposer(false)');
  await clickTarget(input, recentTile);
  const afterMount = await evaluate('recentEmotesFixture.read().draft');
  assert.equal(
    afterMount,
    'old words ChannelAlias ',
    'Keep the changed draft when another editor appears while the picker is open',
  );
  await evaluate("document.execCommand('undo')");
  const undone = await evaluate('recentEmotesFixture.read().draft');
  assert.equal(undone, 'old words');
  await evaluate("document.getElementById('second-picker').parentElement.remove()");
  await evaluate("recentEmotesFixture.reset('old draft', 4)");
  await clickTarget(input, opener);
  await clickTarget(input, opener);
  await evaluate("document.querySelector('textarea').setSelectionRange(0, 4)");
  await clickTarget(input, opener);
  await clickTarget(input, recentTile);
  const reopened = await evaluate('recentEmotesFixture.read().draft');
  assert.equal(
    reopened,
    'ChannelAlias draft',
    'Discard the cancelled selection before reopening the menu',
  );

  await evaluate("recentEmotesFixture.focusSlate({ prefix: 'old draft', selectFrom: 4 })");
  await clickTarget(input, opener);
  await evaluate("recentEmotesFixture.replaceSlateText('old draft')");
  await evaluate('recentEmotesFixture.rebuildSuggestions()');
  await clickTarget(input, recentTile);
  const restored = await evaluate('recentEmotesFixture.takeSlateInsertion()');
  assert.deepEqual(
    restored,
    { text: 'ChannelAlias ', selected: 'draft', start: 4, end: 9 },
    'Restore the Slate selection after rebuilding suggestions for the same draft',
  );

  await evaluate("recentEmotesFixture.reset('old draft', 4)");
  await clickTarget(input, opener);
  await evaluate(`(() => {
    const previous = document.querySelector('textarea');
    const next = document.createElement('textarea');
    next.dataset.aTarget = 'chat-input';
    next.value = 'next';
    previous.before(next);
    previous.hidden = true;
  })()`);
  await clickTarget(input, recentTile);
  const drafts = await evaluate(
    "Array.from(document.querySelectorAll('textarea'), input => input.value)",
  );
  assert.deepEqual(
    drafts,
    ['next ChannelAlias ', 'old draft'],
    'Keep the old selection in the hidden editor',
  );
}

export async function checkSecondComposer(input) {
  const { evaluate } = input;
  await waitForRecentEmotes(evaluate);
  await evaluate("recentEmotesFixture.reset('old draft', 4)");
  await evaluate('recentEmotesFixture.addSecondComposer()');
  await clickTarget(input, "document.getElementById('second-picker')");
  await clickTarget(input, recentTile);
  const drafts = "Array.from(document.querySelectorAll('textarea'), input => input.value)";
  const afterNested = await evaluate(drafts);
  assert.deepEqual(
    afterNested,
    ['second ChannelAlias ', 'old draft'],
    'Use the editor beside the picker when it becomes enabled without receiving focus',
  );
  await clickTarget(input, "document.getElementById('original-picker')");
  await clickTarget(input, recentTile);
  const afterOuter = await evaluate(drafts);
  assert.deepEqual(
    afterOuter,
    ['second ChannelAlias ', 'old ChannelAlias '],
    'Return to the outer composer even when the nested editor is still available',
  );
  const keptPanel = await evaluate(`(() => {
    const panel = document.querySelector('.tcl-composer');
    const picker = document.getElementById('second-picker');
    picker.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    picker.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
    return panel.isConnected && panel.nextElementSibling === document.activeElement;
  })()`);
  assert.ok(keptPanel, 'An aborted click must leave suggestions with the active editor');
}
