import russian from '@/shared/i18n/locales/ru.json';
import { matchRule, readRules } from '@/widgets/chat-messages/lib/filters';
import { createSettingsPanelStore } from '@/widgets/settings-panel/model/settings-panel-store';
import {
  applyLegacyImport,
  approveLegacyImport,
  defaults,
  normalizeSettings,
  readLegacySettings,
  saveSettings,
} from '@/entities/settings';
import { expect, fixtureActions, rejectionOf, runFixture } from './browser-fixture';

const extensionId = 'fixture-extension';
const optionsPage = 'chrome-extension://' + extensionId + '/options.html';
const twitch: chrome.runtime.MessageSender = {
  id: extensionId,
  origin: 'https://www.twitch.tv',
  frameId: 0,
};
const options: chrome.runtime.MessageSender = { id: extensionId, url: optionsPage };

type Listener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  respond: (reply: unknown) => void,
) => boolean;

type Changes = Record<string, chrome.storage.StorageChange>;

function event<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>();
  return {
    addListener: (listener: (...args: Args) => void) => listeners.add(listener),
    removeListener: (listener: (...args: Args) => void) => listeners.delete(listener),
    dispatch(...args: Args) {
      for (const listener of listeners) {
        listener(...args);
      }
    },
  };
}

function storage(publish: (changes: Changes) => void, initial: Record<string, unknown> = {}) {
  const data = { ...initial };
  const onChanged = event<[Changes]>();
  function notify(changes: Changes) {
    onChanged.dispatch(changes);
    publish(changes);
  }
  return {
    data,
    onChanged,
    async get(keys: string | string[]) {
      return structuredClone(
        Object.fromEntries(
          [keys]
            .flat()
            .filter((key) => Object.hasOwn(data, key))
            .map((key) => [key, data[key]]),
        ),
      );
    },
    async set(changes: Record<string, unknown>) {
      const patch = structuredClone(changes);
      const events = Object.fromEntries(
        Object.entries(patch).map(([key, newValue]) => [key, { oldValue: data[key], newValue }]),
      );
      Object.assign(data, patch);
      notify(events);
    },
    async remove(key: string) {
      const oldValue = data[key];
      delete data[key];
      notify({ [key]: { oldValue } });
    },
  };
}

async function waitFor<Value>(
  read: () => Value | null | undefined,
  message: string,
): Promise<Value> {
  const deadline = performance.now() + 800;
  let value = read();
  while (!value && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 16));
    value = read();
  }
  expect(value, message);
  return value;
}

function checkSettingsValidation(): void {
  const input = {
    copyMessages: false,
    emoteMargin: -1,
    fontSize: 0,
    imageWidth: 800,
    language: 'uk',
    stripeColor: '',
    highlightColor: '#aBc123',
    fontFamily: '  Noto Sans  ',
    hideRules: 'x'.repeat(12000),
  };
  const settings = normalizeSettings(input);
  expect(settings.copyMessages === false && settings.fontSize === 0, 'Keep false and zero');
  expect(
    settings.emoteMargin === -1 && settings.imageWidth === 800,
    'Accept both range boundaries',
  );
  expect(
    settings.language === 'uk' &&
      settings.stripeColor === '' &&
      settings.highlightColor === input.highlightColor,
    'Preserve supported choices and colors',
  );
  expect(
    settings.fontFamily === 'Noto Sans' && input.fontFamily === '  Noto Sans  ',
    'Trim the font without modifying the input',
  );
  expect(settings.hideRules === input.hideRules, 'Accept rules at the length limit');
  const sizes = normalizeSettings({ fontSize: 1, chatWidth: 100 });
  expect(sizes.fontSize === 8 && sizes.chatWidth === 220, 'Store the sizes actually rendered');
  const twitch = normalizeSettings({ fontSize: 0, chatWidth: 0 });
  expect(twitch.fontSize === 0 && twitch.chatWidth === 0, 'Keep Twitch sizing at zero');
  const invalid = normalizeSettings({
    copyMessages: 1,
    emoteScale: '1',
    chatWidth: false,
    emoteMargin: NaN,
    fontSize: Infinity,
    imageWidth: 801,
    imageHeight: 49,
    language: 'unknown',
    mediaMode: 'all',
    stripeColor: '#abc',
    highlightColor: '',
    fontFamily: 'url(example)',
    hideRules: 'x'.repeat(12001),
    unknown: true,
  });
  expect(Object.keys(invalid).length === 0, 'Reject invalid values and unknown keys');
}

function checkSavedSettingsSnapshots(): void {
  const store = createSettingsPanelStore();
  const { applySavedSettings } = store.getState();
  applySavedSettings({ fontSize: defaults.fontSize });
  const initial = store.getState();
  expect(initial.settings?.chatWidth === defaults.chatWidth, 'Fill defaults on the first update');

  const pending = { fontSize: 15, chatWidth: 350 };
  store.setState({ unconfirmed: pending });
  applySavedSettings({ copyMessages: true });
  const saved = store.getState();
  expect(saved.settings?.copyMessages, 'Apply a changed value');
  expect(!initial.settings.copyMessages, 'Keep prior settings intact');
  expect(saved.unconfirmed === pending, 'Keep unrelated pending settings by reference');

  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications++;
  });
  applySavedSettings({ copyMessages: true });
  unsubscribe();
  expect(store.getState() === saved && notifications === 0, 'Ignore a repeated storage event');

  applySavedSettings({ fontSize: defaults.fontSize });
  const confirmed = store.getState();
  expect(confirmed.settings === saved.settings, 'Keep the settings when confirming a saved value');
  expect(!Object.hasOwn(confirmed.unconfirmed, 'fontSize'), 'Clear the confirmed key');
  expect(pending.fontSize === 15, 'Keep the previous pending values intact');
  expect(confirmed.unconfirmed.chatWidth === 350, 'Keep the other pending value');
}

function readRteSettings(source: Record<string, unknown>) {
  localStorage.setItem('rte_settings', JSON.stringify(source));
  try {
    return readLegacySettings(localStorage);
  } finally {
    localStorage.removeItem('rte_settings');
  }
}

function checkLegacyFilters(): void {
  const settings = readRteSettings({
    blacklistKeywords: {
      global: { keyword: 'all' },
      empty: { keyword: 'everywhere', channels: [] },
      scoped: { keyword: 'only', channels: ['foo ', '#foo'] },
      malformed: { keyword: 'broken', channels: 'foo' },
      invalid: { keyword: 'spam', channels: [' ', '#foo'] },
    },
    highlightKeywords: { invalid: { keyword: 'spam', channels: [null] } },
  });
  expect(settings.hideRules === '=all\n=everywhere\n[foo] =only', 'Never widen a scoped rule');
  expect(settings.highlightRules === undefined, 'Skip a list with no usable rules');
  const rules = readRules(settings.hideRules);
  const message = { text: 'only', user: 'viewer', badges: [] };
  expect(matchRule(rules, message, 'foo'), 'Apply a trimmed login to its own channel');
  expect(!matchRule(rules, message, 'bar'), 'Keep the rule out of other chats');
  expect(!matchRule(rules, { ...message, text: 'spam' }, 'bar'), 'Skip invalid scopes');

  const mixed = readRteSettings({
    highlightKeywords: {
      empty: { keyword: '<>' },
      valid: { keyword: '<hello>', channels: ['foo'], color: '#AABBCC' },
      spaces: { type: 2, keyword: '<   >' },
    },
  });
  expect(mixed.highlightRules === '[foo] {#AABBCC} !hello', 'Skip only empty wrapped filters');
}

function checkFilterSyntax(): void {
  const highlightKeywords = {
    user: { type: '3', keyword: 'Alice', channels: ['Foo', 'bar'], color: '#AABBCC' },
    badge: { type: 4, keyword: 'VIP', color: 'invalid' },
    exact: { keyword: '<hello>' },
    literal: { type: 2, keyword: '<a*b>' },
    text: { keyword: '@literal' },
    wildcard: { keyword: 'test*' },
    regex: { keyword: '~/hello/i' },
    unsupported: { type: 1, keyword: 'ignored' },
  };
  const { highlightRules } = readRteSettings({ highlightKeywords });
  expect(
    highlightRules === '[Foo, bar] {#AABBCC} @Alice\n#VIP\n!hello\n!a*b\n=@literal',
    'Preserve the editable filter syntax and omit unsupported RTE patterns',
  );
  const rules = readRules(highlightRules);
  const message = { text: 'Hello', user: 'ALICE', badges: ['VIP member'] };
  const scoped = matchRule(rules, message, 'bar');
  expect(scoped?.color === '#aabbcc', 'The first matching rule supplies the highlight color');
  expect(matchRule(rules, message, 'other')?.type === 'badge', 'Honor channel scope for users');
  const plain = { ...message, badges: [] };
  expect(matchRule(rules, plain, undefined)?.type === 'exact', 'Match exact text without a login');
  expect(!matchRule(rules, { ...plain, text: 'hello world' }, 'other'), 'Require the entire text');
  expect(
    matchRule(rules, { ...plain, text: 'a*b' }, 'other'),
    'Keep literal asterisks in exact rules',
  );
  expect(
    matchRule(rules, { ...plain, text: '@literal' }, 'other')?.type === 'text',
    'Escape a leading prefix',
  );
  const typed = readRules('  \n!\n[foo] {#123456} hello world\n');
  expect(typed.length === 1 && typed[0].pattern === 'hello world', 'Accept unprefixed user input');
}

function checkLegacyModes(): void {
  const cases = [
    { source: { linkPreviewHideAll: true, linkPreview: false }, expected: 'hide' },
    { source: { linkPreview: false, linkPreviewHideLink2: true }, expected: 'links' },
    { source: { linkPreview: true, linkPreviewHideLink2: true }, expected: 'preview' },
    { source: { linkPreview: true }, expected: 'both' },
    { source: {}, expected: undefined },
  ];
  for (const { source, expected } of cases) {
    const { mediaMode } = readRteSettings(source);
    expect(mediaMode === expected, 'Preserve RTE link preview priority');
  }
  const settings = readRteSettings({
    emotes: [16],
    emoteMenu: 0,
    clickTwitchEmotes: true,
    chatWidthResize: true,
    chatWidth: 340,
    chatLayout: 1,
    pinnedMessages: 1,
    vodChatHideTimestamps: false,
    deletedMessagesNoDim: true,
  });
  expect(settings.sevenTV && !settings.animatedEmotes, 'Read flags from the first bit field');
  expect(settings.emoteMenu === false, 'Prefer explicitly disabled menu over the fallback');
  expect(settings.chatSide === 'left' && settings.chatWidth === undefined, 'Keep Twitch sizing');
  expect(settings.showPinned === false, 'Import hidden pinned messages');
  expect(settings.showVodTimestamps && settings.dimDeleted === false, 'Invert hide and dim flags');
}

async function checkLostImportReply(): Promise<void> {
  const local = storage(() => {});
  const session = storage(() => {});
  const settings = { copyMessages: false, fontSize: 12 };
  const runtime = {
    async sendMessage() {
      await applyLegacyImport(settings);
      throw new Error('Simulated lost reply');
    },
  };
  Object.assign(globalThis, { chrome: { storage: { local, session }, runtime } });
  const result = await approveLegacyImport(settings);
  expect(result === 'imported', 'Recognize a committed import after losing its reply');
  await local.set({ fontSize: 15 });
  const different = await approveLegacyImport(settings);
  expect(different === 'unconfirmed', 'A marker alone does not confirm the reviewed values');
  local.get = async () => {
    throw new Error('Simulated unavailable storage');
  };
  const unknown = await approveLegacyImport(settings);
  expect(unknown === 'unconfirmed', 'A failed readback does not mean the write was rejected');
}

async function checkLostSettingsReply(): Promise<void> {
  const patch = { copyMessages: false, fontSize: 0, stripeColor: '' };
  const local = storage(() => {}, { ...patch, language: 'ru' });
  let writes = 0;
  const runtime = {
    async sendMessage() {
      writes++;
      throw new Error('Simulated lost reply');
    },
  };
  Object.assign(globalThis, { chrome: { storage: { local }, runtime } });
  const saved = await saveSettings(patch);
  expect(saved === 'saved' && writes === 1, 'Confirm all stored values without a second write');
  await local.remove('fontSize');
  const missing = await saveSettings(patch);
  expect(missing === 'unconfirmed', 'A default value cannot substitute for a missing key');
  await local.set({ fontSize: 12 });
  const replaced = await saveSettings(patch);
  expect(replaced === 'unconfirmed', 'A different stored value cannot confirm the write');
  local.get = async () => {
    throw new Error('Simulated unavailable storage');
  };
  const unknown = await saveSettings(patch);
  expect(unknown === 'unconfirmed', 'A failed readback is not a rejection');
}

async function checkStorageAcknowledgement(local: ReturnType<typeof storage>): Promise<void> {
  const { get, set } = local;
  local.set = async (patch) => {
    await set(patch);
    throw new Error('Lost storage acknowledgement');
  };
  try {
    const saved = await saveSettings({ blurPreviews: false });
    expect(saved === 'saved', 'Confirm committed settings after a storage error');
    const writes: string[] = [];
    local.set = async (patch) => {
      if (patch.blurPreviews === true) {
        await Promise.resolve();
        writes.push('rejected');
        throw new Error('Storage unavailable');
      }
      writes.push('next');
      await set(patch);
    };
    const [rejected, next] = await Promise.allSettled([
      saveSettings({ blurPreviews: true }),
      saveSettings({ blurPreviews: false }),
    ]);
    expect(
      rejected.status === 'rejected',
      'Report a storage error confirmed by a mismatched value',
    );
    expect(writes.join() === 'rejected,next', 'Wait for the first write to settle before the next');
    expect(
      next.status === 'fulfilled' && next.value === 'saved',
      'Resume writes after a rejection',
    );
    local.get = async () => {
      throw new Error('Storage unavailable');
    };
    const unknown = await saveSettings({ blurPreviews: true });
    expect(unknown === 'unconfirmed', 'Do not roll back an unverified storage error');
  } finally {
    Object.assign(local, { get, set });
    await local.set({ blurPreviews: true });
  }
}

async function checkImportAcknowledgement(local: ReturnType<typeof storage>): Promise<void> {
  const { get, set } = local;
  const reviewed = { fontSize: 12, blurPreviews: false };
  let writes = 0;
  try {
    local.set = async (patch) => {
      writes++;
      await set(patch);
      throw new Error('Lost acknowledgement after importing settings');
    };
    const saved = await approveLegacyImport(reviewed);
    expect(saved === 'imported', 'Confirm a committed import after losing the storage reply');
    expect(
      local.data.fontSize === 12 && local.data.rteSettingsImported === true,
      'Keep the import',
    );
    expect(local.data.blurPreviews === true, 'Exclude previously saved preferences from readback');
    await local.remove('rteSettingsImported');
    await local.remove('fontSize');

    local.set = async () => {
      writes++;
      throw new Error('Storage rejected the import');
    };
    const failed = await rejectionOf(approveLegacyImport(reviewed));
    expect(failed, 'Report a rejected import when readback confirms nothing was written');

    local.set = async (patch) => {
      writes++;
      await set(patch);
      local.get = async () => {
        throw new Error('Readback unavailable');
      };
      throw new Error('Unknown outcome');
    };
    const unknown = await approveLegacyImport(reviewed);
    expect(unknown === 'unconfirmed', 'Do not report rejection when readback fails');
    expect(writes === 3, 'Never repeat an import automatically');
  } finally {
    Object.assign(local, { get, set });
  }
}

async function checkFilterDraft(container: HTMLElement, local: ReturnType<typeof storage>) {
  container.querySelector<HTMLButtonElement>('#tab-filters')?.click();
  const hide = await waitFor(
    () => container.querySelector<HTMLTextAreaElement>('[name="hideRules"]:enabled'),
    'Ready to edit filter rules',
  );
  const highlight = container.querySelector<HTMLTextAreaElement>('[name="highlightRules"]');
  expect(highlight, 'Show both filter fields');
  const { set } = local;
  // Hold the first storage event until the user resumes editing the same field.
  local.set = async (patch) => {
    Object.assign(local.data, patch);
    local.set = set;
  };
  try {
    hide.focus();
    result.dataset.draft = 'start';
    await waitFor(() => hide.value === '=abc', 'Type the first filter');
    hide.blur();
    await waitFor(() => local.data.hideRules === '=abc', 'Submit the first filter on blur');
    hide.focus();
    hide.setSelectionRange(hide.value.length, hide.value.length);
    result.dataset.draft = 'resume';
    await waitFor(() => hide.value === '=abcd', 'Continue editing before the notification');
    local.onChanged.dispatch({ hideRules: { newValue: local.data.hideRules } });
    await local.set({ highlightRules: '=external' });
    await waitFor(
      () => highlight.value === '=external',
      'Sync an untouched field from another tab',
    );
    expect(hide.value === '=abcd', 'A delayed save must preserve newer input');
    hide.blur();
    await waitFor(() => local.data.hideRules === '=abcd', 'Save the latest draft on the next blur');
    hide.focus();
    await local.set({ hideRules: '=abc' });
    await waitFor(() => hide.value === '=abc', 'Sync a focused field without new edits');

    hide.blur();
    hide.focus();
    hide.setSelectionRange(hide.value.length, hide.value.length);
    result.dataset.draft = 'edit';
    await waitFor(() => hide.value === '=abcd', 'Edit the saved filter again');
    await local.set({ hideRules: '=other', highlightRules: '=second' });
    await waitFor(
      () => highlight.value === '=second',
      'Receive a concurrent edit from another tab',
    );
    expect(hide.value === '=abcd', 'Keep the unfinished edit until blur');
    result.dataset.draft = 'revert';
    await waitFor(() => hide.value === '=abc', 'Delete the last character to undo the draft');
    let committed = false;
    hide.addEventListener(
      'change',
      () => {
        committed = true;
      },
      { once: true },
    );
    hide.blur();
    expect(!committed, 'Leaving a reverted filter should not commit a new value');
    expect(local.data.hideRules === '=other', 'Do not overwrite the other tab');
    await waitFor(
      () => hide.value === '=other',
      'Apply the deferred update after reverting the draft',
    );
  } finally {
    local.set = set;
  }
}

async function checkOverlappingSaves(
  container: HTMLElement,
  local: ReturnType<typeof storage>,
  lifetime: AbortController,
): Promise<void> {
  const { sendMessage } = chrome.runtime;
  const { get } = local;
  const replies: PromiseWithResolvers<{ ok: boolean }>[] = [];
  Object.assign(chrome.runtime, {
    sendMessage() {
      const reply = Promise.withResolvers<{ ok: boolean }>();
      replies.push(reply);
      return reply.promise;
    },
  });
  const status = () => container.querySelector('#status')?.textContent;
  const failed = (label: string) => status()?.includes(label);
  const sevenLabel = russian.settingsSevenTV.message;
  const betterLabel = russian.settingsBetterTTV.message;
  async function submit(step: Parameters<typeof requestInput>[0], control: HTMLElement) {
    control.focus();
    expect(document.activeElement === control, 'Focus the intended control for ' + step);
    requestInput(step);
    return waitFor(() => replies.shift(), 'Submit ' + step);
  }

  try {
    await local.set({ sevenTV: false, betterTTV: false });
    container.querySelector<HTMLButtonElement>('#tab-emotes')?.click();
    const seven = container.querySelector<HTMLInputElement>('[name="sevenTV"]');
    const better = container.querySelector<HTMLInputElement>('[name="betterTTV"]');
    expect(seven && better, 'Edit two independent providers');
    await waitFor(() => !seven.checked && !better.checked, 'Start with both providers disabled');

    const enable = await submit('enable-provider', seven);
    const disable = await submit('disable-provider', seven);
    await local.set({ sevenTV: true });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(!seven.checked, 'Keep the second choice while the first storage event arrives');
    disable.reject(new Error('Lost second reply'));
    enable.resolve({ ok: true });
    const uncertain = () => status()?.includes(russian.settingsSaveUnconfirmed.message);
    await waitFor(() => uncertain() && failed(sevenLabel), 'Name the unconfirmed provider');
    const independent = await submit('independent-provider', better);
    await local.set({ betterTTV: true });
    independent.resolve({ ok: true });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(
      !seven.checked && better.checked && uncertain() && failed(sevenLabel),
      'Preserve the latest choice and warning after another provider is saved',
    );
    const followedByExternalEdit = await submit('external-provider', better);
    await local.set({ betterTTV: false });
    await local.set({ betterTTV: true });
    followedByExternalEdit.resolve({ ok: true });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(better.checked, 'A late acknowledgement must not undo an edit from another tab');
    await local.set({ sevenTV: false, betterTTV: false });
    await waitFor(() => !uncertain() && !better.checked, 'Accept a later storage update');

    for (const [firstStep, secondStep, replyFirst] of [
      ['late-enable', 'lost-disable', false],
      ['acknowledged-enable', 'unconfirmed-disable', true],
    ] as const) {
      const lateEnable = await submit(firstStep, seven);
      const lostDisable = await submit(secondStep, seven);
      if (replyFirst) {
        lateEnable.resolve({ ok: true });
      }
      local.get = async () => {
        local.get = get;
        throw new Error('Lost second readback');
      };
      lostDisable.reject(new Error('Lost second reply before the first storage event'));
      await waitFor(() => uncertain() && failed(sevenLabel), 'Wait for the unconfirmed edit');
      await local.set({ sevenTV: true });
      if (!replyFirst) {
        lateEnable.resolve({ ok: true });
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(!seven.checked && uncertain(), 'The older event must not resolve ' + secondStep);
      await local.set({ sevenTV: false });
      await waitFor(() => !uncertain(), 'Resolve the newer edit with its own storage event');
    }

    const savedEnable = await submit('saved-before-next-click', seven);
    savedEnable.resolve({ ok: true });
    await waitFor(
      () => status() === russian.settingsSaved.message,
      'Finish the previous save before submitting a second edit',
    );
    const lostAfterSave = await submit('lost-after-acknowledgement', seven);
    await local.set({ sevenTV: true });
    lostAfterSave.reject(new Error('Lost reply after a delayed notification'));
    await waitFor(
      () => uncertain() && failed(sevenLabel),
      'Keep the unconfirmed edit after a previously acknowledged save',
    );
    expect(!seven.checked, 'Keep the second edit after the first notification');
    await local.set({ sevenTV: false });
    await waitFor(() => !seven.checked && !uncertain(), 'Confirm the second edit');

    for (const [firstStep, middleStep, lastStep, replyFirst] of [
      ['first-enable', 'middle-disable', 'last-enable', false],
      ['saved-first-enable', 'saved-middle-disable', 'pending-last-enable', true],
    ] as const) {
      const firstEnable = await submit(firstStep, seven);
      if (replyFirst) {
        firstEnable.resolve({ ok: true });
        await waitFor(() => status() === russian.settingsSaved.message, 'Confirm the first edit');
      }
      const middleDisable = await submit(middleStep, seven);
      if (replyFirst) {
        middleDisable.resolve({ ok: true });
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      const lastEnable = await submit(lastStep, seven);
      await local.set({ sevenTV: true });
      await local.set({ sevenTV: false });
      if (!replyFirst) {
        firstEnable.resolve({ ok: true });
        middleDisable.resolve({ ok: true });
      }
      lastEnable.reject(new Error('Lost reply to the repeated choice'));
      await waitFor(() => uncertain() && failed(sevenLabel), 'Keep the warning for ' + lastStep);
      expect(seven.checked, 'Show the latest choice for ' + lastStep);
      await local.set({ sevenTV: true });
      await waitFor(() => !uncertain(), 'Confirm the repeated choice with its own notification');
      await local.set({ sevenTV: false });
      await waitFor(() => !seven.checked, 'Accept a later edit from another tab');
    }

    await local.set({ fontFamily: 'Arial' });
    container.querySelector<HTMLButtonElement>('#tab-chat')?.click();
    const font = container.querySelector<HTMLInputElement>('[name="fontFamily"]');
    expect(font, 'Edit the existing font');
    await waitFor(() => font.value === 'Arial', 'Start with the saved font');
    font.focus();
    font.setSelectionRange(font.value.length, font.value.length);
    requestInput('normalize-font');
    await waitFor(() => font.value === 'Arial ', 'Append a space to the saved font');
    font.blur();
    const unchanged = await waitFor(() => replies.shift(), 'Submit the normalized font');
    expect(font.value === 'Arial', 'Normalize the edit to the stored value');
    await local.set({ fontFamily: 'Verdana' });
    unchanged.resolve({ ok: true });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(String(font.value) === 'Verdana', 'An unchanged save cannot undo a concurrent edit');
    container.querySelector<HTMLButtonElement>('#tab-emotes')?.click();

    const first = await submit('first-provider', seven);
    const second = await submit('second-provider', better);
    first.resolve({ ok: false });
    await waitFor(() => !seven.checked, 'Roll back the rejected provider');
    await local.set({ betterTTV: true });
    second.resolve({ ok: true });
    await waitFor(() => failed(sevenLabel), 'A success must not hide another field’s rejection');
    expect(!failed(betterLabel) && better.checked, 'Identify only the rejected field');
    const retry = await submit('retry-provider', seven);
    await local.set({ sevenTV: true });
    retry.resolve({ ok: true });
    await waitFor(
      () => status() === russian.settingsSaved.message,
      'Resolve the field by retrying',
    );

    const late = await submit('late-provider', seven);
    const earlier = await submit('saved-provider', better);
    await local.set({ betterTTV: false });
    earlier.resolve({ ok: true });
    late.resolve({ ok: false });
    await waitFor(() => failed(sevenLabel), 'Surface a late rejection after another success');

    const additional = await submit('failed-provider', better);
    container.querySelector<HTMLButtonElement>('#tab-media')?.click();
    const forget = container.querySelector<HTMLButtonElement>('.tcl-forget-site');
    expect(forget, 'Allow revoking the preview site');
    const removal = await submit('failed-removal', forget);
    removal.resolve({ ok: false });
    additional.resolve({ ok: false });
    await waitFor(
      () => failed(sevenLabel) && failed(betterLabel) && failed('news.example.test'),
      'Retain independent field and site errors together',
    );
    const removeAgain = await submit('retry-removal', forget);
    container.querySelector<HTMLButtonElement>('.tcl-site-toggle')?.click();
    const images = container.querySelector<HTMLInputElement>(
      '.tcl-preview-sites input[type="checkbox"]',
    );
    expect(images && !images.checked, 'Edit the image permission while a removal is pending');
    await waitFor(() => images.checkVisibility(), 'Expand the site permissions before focusing');
    const enableImages = await submit('failed-images', images);
    enableImages.resolve({ ok: false });
    const imageFailure = russian.settingsSaveFailed.message + ' — news.example.test';
    await waitFor(() => failed(imageFailure), 'Report the newer image rejection');
    await local.set({ previewHeaderSites: [] });
    removeAgain.resolve({ ok: true });
    await waitFor(
      () => !failed(russian.settingsForgetFailed.message),
      'Resolve the earlier removal',
    );
    expect(
      failed(imageFailure),
      'A late whole-site success must not erase a newer control failure',
    );

    await local.set({ previewHeaderSites: ['https://news.example.test'] });
    const restored = await waitFor(
      () => container.querySelector<HTMLButtonElement>('.tcl-forget-site'),
      'Restore the site from another tab',
    );
    const forgetAll = await submit('retry-all', restored);
    await local.set({ previewHeaderSites: [] });
    forgetAll.resolve({ ok: true });
    await waitFor(() => !failed('news.example.test'), 'Resolve only the retried site');
    expect(failed(sevenLabel) && failed(betterLabel), 'Preserve both rejected fields');

    container.querySelector<HTMLButtonElement>('#tab-emotes')?.click();
    const obsolete = await submit('obsolete-provider', seven);
    const replacement = await submit('replacement-provider', seven);
    replacement.resolve({ ok: true });
    obsolete.resolve({ ok: false });
    await waitFor(() => !failed(sevenLabel), 'Ignore a superseded rejection');
    expect(seven.checked && failed(betterLabel), 'Leave the new edit and other failure in place');
    const afterClose = await submit('close-provider', better);
    lifetime.abort();
    afterClose.resolve({ ok: false });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(better.checked && !container.childElementCount, 'Leave the closed form alone');
  } finally {
    chrome.runtime.sendMessage = sendMessage;
    local.get = get;
  }
}

async function exerciseImport(): Promise<void> {
  checkSettingsValidation();
  checkSavedSettingsSnapshots();
  checkLegacyFilters();
  checkFilterSyntax();
  checkLegacyModes();
  await checkLostImportReply();
  await checkLostSettingsReply();
  let receive: Listener | undefined;
  let nextReply: 'reject' | 'missing' | 'unchanged' | 'loseConfirmation' | 'removed' | undefined;
  const resetReply = Promise.withResolvers<void>();
  const onChanged = event<[Changes, string]>();
  const local = storage((changes) => onChanged.dispatch(changes, 'local'), {
    blurPreviews: true,
    language: 'ru',
  });
  const session = storage((changes) => onChanged.dispatch(changes, 'session'));
  function send(message: unknown, sender: chrome.runtime.MessageSender): Promise<unknown> {
    return new Promise((resolve) => {
      expect(receive, 'The extension worker should have registered a message listener');
      if (!receive(message, sender, resolve)) {
        resolve(undefined);
      }
    });
  }
  function failNextReadback(): void {
    const { get } = local;
    local.get = async () => {
      local.get = get;
      throw new Error('Storage unavailable during readback');
    };
  }
  Object.assign(globalThis, {
    chrome: {
      i18n: { getMessage: () => 'en' },
      storage: { local, session, onChanged },
      permissions: {
        onRemoved: { addListener() {} },
        contains: async () => false,
      },
      runtime: {
        id: extensionId,
        getURL: () => optionsPage,
        getManifest: () => ({ name: 'Boo Chat Extension' }),
        onConnect: { addListener() {} },
        onMessage: {
          addListener(listener: Listener) {
            receive = listener;
          },
        },
        async sendMessage(message: { type: string; settings?: { stripeColor?: string } }) {
          const behavior = nextReply;
          nextReply = undefined;
          switch (behavior) {
            case 'reject':
              return { ok: false };
            case 'missing':
              return undefined;
            case 'removed':
              await local.remove('stripeColor');
              return undefined;
            case 'unchanged':
              // Re-saving the stored value does not emit a storage change.
              return { ok: message.settings?.stripeColor === local.data.stripeColor };
          }

          const reply = await send(message, options);
          if (message.settings?.stripeColor === '') {
            await resetReply.promise;
          }
          const loseSettingsReply = behavior === 'loseConfirmation';
          if (loseSettingsReply) {
            // The form already received onChanged before both acknowledgements were lost.
            failNextReadback();
          }
          if (loseSettingsReply || message.type === 'change-preview-site') {
            throw new Error('Lost reply after commit');
          }
          return reply;
        },
      },
    },
  });
  await import('../src/app/entrypoints/worker');
  if (location.pathname === '/import-acknowledgement') {
    return checkImportAcknowledgement(local);
  }
  await checkStorageAcknowledgement(local);
  const { mountSettingsPanel } = await import('@/widgets/settings-panel');
  const container = document.createElement('div');
  document.body.append(container);
  const lifetime = new AbortController();
  mountSettingsPanel(container, { showLegacyImport: true, signal: lifetime.signal });

  const reviewToggle = () =>
    container.querySelector<HTMLButtonElement>('.settings-legacy-import button[aria-expanded]');
  const importStatus = () =>
    container.querySelector<HTMLParagraphElement>('.settings-legacy-import [role="status"]');
  const importMessages = {
    empty: russian.settingsLegacyImportNoChanges.message,
    imported: russian.settingsSaved.message,
  };
  async function confirmImport(outcome: keyof typeof importMessages): Promise<void> {
    const button = container.querySelector<HTMLButtonElement>(
      '.settings-legacy-import div[id] button',
    );
    expect(button, 'The open review should have a confirmation button');
    button.focus();
    requestInput(outcome);
    await waitFor(
      () => importStatus()?.textContent === importMessages[outcome],
      'Confirmation should display the expected import outcome',
    );
  }

  function valueFor(label: string): string | null | undefined {
    const term = Array.from(container.querySelectorAll('.settings-legacy-import dt')).find(
      (element) => element.textContent === label,
    );
    return term?.nextElementSibling?.textContent;
  }

  try {
    await waitFor(
      () => container.lang === 'ru',
      'Options should load before Twitch stages a proposal',
    );
    if (location.pathname === '/filter-draft') {
      return await checkFilterDraft(container, local);
    }
    expect(!reviewToggle(), 'There should be no import UI without a proposal');

    const emptyFilters = readRteSettings({
      blacklistKeywords: { empty: { keyword: '<>' } },
      highlightKeywords: {
        spaces: { type: 2, keyword: '< \t >', channels: ['foo'], color: '#AABBCC' },
      },
    });
    expect(Object.keys(emptyFilters).length === 0, 'Empty filters should yield no proposal');
    const emptyImport = await approveLegacyImport(emptyFilters);
    expect(emptyImport === 'empty', 'Empty filters should leave the one-time import available');
    expect(!Object.hasOwn(local.data, 'rteSettingsImported'), 'Leave the import marker unset');

    const frameReply = await send(
      { type: 'stage-legacy-settings', settings: { chatWidth: 360 } },
      { ...twitch, frameId: 1 },
    );
    expect(frameReply === undefined, 'Only the main Twitch frame may stage an import');

    const write = { type: 'save-settings', settings: { fontSize: 12 } };
    const otherPageReply = await send(write, { id: extensionId, origin: 'https://example.test' });
    expect(otherPageReply === undefined, 'Only Twitch and the options page may save settings');
    const otherExtensionReply = await send(write, { ...twitch, id: 'other-extension' });
    expect(otherExtensionReply === undefined, 'Reject other extensions even on Twitch');

    // An empty proposal waits for earlier writes without replacing a pending import.
    await send({ type: 'stage-legacy-settings', settings: {} }, twitch);
    expect(Object.keys(session.data).length === 0, 'Rejected frames must not stage settings');
    expect(!Object.hasOwn(local.data, 'fontSize'), 'Rejected senders must not change settings');

    await send({ type: 'stage-legacy-settings', settings: { fontSize: 0 } }, twitch);
    expect(Object.keys(local.data).length === 2, 'Staging should leave saved settings unchanged');
    const toggle = await waitFor(
      reviewToggle,
      'An open options page should display a new proposal',
    );
    toggle.click();
    await waitFor(
      () => valueFor(russian.settingsFontSize.message) === '0',
      'The preview should include a value of zero',
    );

    await send({ type: 'save-settings', settings: { fontSize: 12 } }, options);
    await send({ type: 'stage-legacy-settings', settings: { chatWidth: 360 } }, twitch);
    await confirmImport('empty');
    expect(
      document.activeElement === toggle && toggle.getAttribute('aria-expanded') === 'false',
      'An empty import should focus the button for the next proposal',
    );
    expect(local.data.fontSize === 12, 'An empty import should preserve the saved value');
    expect(
      !Object.hasOwn(local.data, 'rteSettingsImported'),
      'An empty import should leave the marker unset',
    );
    await send({ type: 'save-settings', settings: { chatWidth: 420 } }, options);
    await waitFor(
      () => !reviewToggle(),
      'Saving a proposed setting should clear the obsolete proposal',
    );
    expect(
      document.activeElement === importStatus(),
      'Focus should move to the result if the next proposal goes away',
    );

    const reviewed = {
      reverseChat: true,
      copyMessages: false,
      mediaMode: 'hide',
      hideNativeGifs: false,
      fontFamily: '',
      hideRules: '=first\n=second',
    } as const;
    await send(
      { type: 'stage-legacy-settings', settings: { ...reviewed, blurPreviews: false } },
      twitch,
    );
    const nextToggle = await waitFor(reviewToggle, 'A new proposal should appear');
    nextToggle.click();
    await waitFor(
      () => valueFor(russian.settingsMediaMode.message) === russian.settingsMediaHide.message,
      'The preview should show the same localized choice as the settings form',
    );
    expect(
      valueFor(russian.settingsHideNativeGifs.message) ===
        russian.settingsLegacyImportDisabled.message,
      'False should have a localized value',
    );
    expect(
      valueFor(russian.settingsFontFamily.message) === russian.settingsTwitchDefault.message,
      'An empty font family should show the default placeholder',
    );
    expect(
      valueFor(russian.settingsHideRules.message) === reviewed.hideRules,
      'Keep filter lines intact',
    );
    expect(
      valueFor(russian.settingsBlurPreviews.message) === undefined,
      'Omit previously saved preferences',
    );
    const unauthorized = await send({ type: 'import-settings', settings: reviewed }, twitch);
    expect(unauthorized === undefined, 'Only the options page may confirm an import');

    await send({ type: 'stage-legacy-settings', settings: { reverseChat: false } }, twitch);
    await send({ type: 'save-settings', settings: { copyMessages: true } }, options);
    await waitFor(
      () => container.querySelector<HTMLInputElement>('input[name="copyMessages"]')?.checked,
      'The regular form should update when a preference is saved during review',
    );
    expect(
      valueFor(russian.settingsReverseChat.message) === russian.settingsLegacyImportEnabled.message,
      'The open preview should retain the value from when the review began',
    );
    await confirmImport('imported');
    expect(
      document.activeElement === importStatus(),
      'A completed import should focus the result when no proposal remains',
    );
    expect(local.data.reverseChat === true, 'Import the value the user reviewed');
    expect(local.data.copyMessages === true, 'Preserve a preference saved during review');
    expect(local.data.blurPreviews === true, 'Preserve preferences saved before staging');
    expect(local.data.rteSettingsImported === true, 'Persist the one-time import marker');
    expect(Object.keys(session.data).length === 0, 'Clear the pending proposal after import');

    await send({ type: 'stage-legacy-settings', settings: { sevenTV: false } }, twitch);
    expect(Object.keys(session.data).length === 0, 'Respect the marker on a later Twitch load');

    await local.set({ stripeColor: '#123456' });
    container.querySelector<HTMLButtonElement>('#tab-chat')?.click();
    const picker = 'input[type="color"][name="stripeColor"]';
    await waitFor(() => container.querySelector(picker), 'Show the custom stripe color');
    const custom = container.querySelector<HTMLInputElement>(
      'input[type="checkbox"][name="stripeColor"]',
    );
    expect(custom?.checked, 'Offer a way to restore the Twitch theme');
    custom.focus();
    requestInput('resetStripe');
    await waitFor(
      () => local.data.stripeColor === '' && !container.querySelector(picker),
      'Reset the stripe color to the Twitch theme',
    );
    container.querySelector<HTMLButtonElement>('#tab-media')?.click();
    container.querySelector<HTMLElement>('#media summary')?.click();
    const site = container.querySelector<HTMLInputElement>('[name="previewHeaderSite"]');
    expect(site, 'Show preview site input');
    site.value = 'bad site';
    site.focus();
    expect(document.activeElement === site, 'Focus the site input before pressing Enter');
    requestInput('invalidSite');
    const invalid = () =>
      container.querySelector('#status')?.textContent === russian.settingsInvalidValue.message;
    await waitFor(invalid, 'Reject the invalid site');
    expect(site.value === 'bad site', 'Leave the invalid address available for correction');
    resetReply.resolve();
    await new Promise((resolve) => setTimeout(resolve, 16));
    expect(invalid(), 'An older write must not overwrite the latest validation status');

    const status = () => container.querySelector('#status')?.textContent;
    site.value = 'news.example.test';
    site.focus();
    requestInput('saveSite');
    await waitFor(
      () => status() === russian.settingsSaved.message && site.value === '',
      'Clear the site input after confirming the change from storage',
    );
    expect(
      Array.isArray(local.data.previewHeaderSites) &&
        local.data.previewHeaderSites.includes('https://news.example.test'),
      'Save the canonical origin',
    );

    container.querySelector<HTMLButtonElement>('#tab-chat')?.click();
    const checkbox = container.querySelector<HTMLInputElement>(
      'input[type="checkbox"][name="stripeColor"]',
    );
    expect(checkbox && !checkbox.checked, 'Start with the default stripe color');
    checkbox.focus();
    nextReply = 'reject';
    requestInput('rejected');
    await waitFor(
      () =>
        status() ===
        russian.settingsSaveFailed.message + ' — ' + russian.settingsStripeColor.message,
      'Identify the rejected stripe color',
    );
    expect(!checkbox.checked, 'Restore the control after an explicit rejection');
    nextReply = 'loseConfirmation';
    requestInput('saveSetting');
    await waitFor(
      () => status() === russian.settingsSaved.message && local.data.stripeColor === '#352b44',
      'An earlier storage event can confirm a write even when the reply and readback fail',
    );
    nextReply = 'missing';
    requestInput('unknown');
    const unconfirmed = () => status()?.includes(russian.settingsSaveUnconfirmed.message);
    await waitFor(unconfirmed, 'Distinguish a missing acknowledgement from rejection');
    expect(!checkbox.checked, 'Keep the input while the outcome is unknown');
    expect(!container.querySelector(picker), 'The color picker must follow the unconfirmed switch');
    expect(local.data.stripeColor === '#352b44', 'Keep the last confirmed color in storage');

    const other = container.querySelector<HTMLInputElement>('input[name="showNameColors"]');
    expect(other?.checked, 'Start with colored names');
    other.focus();
    requestInput('saveOther');
    await waitFor(() => local.data.showNameColors === false, 'Save an unrelated setting');
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(
      unconfirmed() && status()?.includes(russian.settingsStripeColor.message),
      'Saving another preference must not hide the unconfirmed color',
    );
    expect(!checkbox.checked && !container.querySelector(picker), 'Keep the edited fields in sync');

    checkbox.focus();
    nextReply = 'unchanged';
    requestInput('retryStripe');
    await waitFor(
      () => status() === russian.settingsSaved.message && container.querySelector(picker),
      'Clear the warning when the same preference is confirmed',
    );
    nextReply = 'missing';
    requestInput('delayedStripe');
    await waitFor(unconfirmed, 'Keep the warning while a late storage event is pending');
    await local.set({ stripeColor: '' });
    await waitFor(() => !unconfirmed(), 'A late storage update resolves the pending field');
    expect(
      !checkbox.checked && !container.querySelector(picker),
      'Keep the confirmed stripe state',
    );
    await local.set({ stripeColor: '#123456' });
    await waitFor(() => checkbox.checked, 'Enable the custom color before deleting its key');
    nextReply = 'removed';
    requestInput('removed-stripe');
    await waitFor(unconfirmed, 'Removing a stored key does not confirm saving its default');
    expect(!checkbox.checked && !Object.hasOwn(local.data, 'stripeColor'), 'Show the default');
    await local.set({ stripeColor: '#123456' });
    await waitFor(
      () => checkbox.checked && !unconfirmed(),
      'Follow a replacement from another tab',
    );
    nextReply = 'loseConfirmation';
    requestInput('explicit-reset');
    await waitFor(
      () => status() === russian.settingsSaved.message && local.data.stripeColor === '',
      'An explicit empty value confirms the reset even if readback fails',
    );
    await checkOverlappingSaves(container, local, lifetime);
  } finally {
    lifetime.abort();
    container.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
const requestInput = fixtureActions(result, 'confirmImport');
void runFixture(result, exerciseImport);
