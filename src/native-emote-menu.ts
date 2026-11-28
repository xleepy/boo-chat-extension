import { EmotePalette } from './emote-palette';
import type { EmoteCatalog } from './emote-catalog';
import { pickerIcon } from './picker-icons';
import type { Settings } from './settings';
import { onTwitchPopover } from './twitch-popover';

export const EMOTE_PICKER_BUTTON = 'button[data-a-target="emote-picker-button"]';
const PICKER = '[data-a-target="chat-emote-picker"]';
const SCROLLER = '.emote-picker__scroll-container';
const TOOLBAR = '[role="toolbar"]';
const DISMISS = 'button[data-test-selector="emote-picker-close"]';
const SEARCH = 'input[type="search"]';
const ACTIVE = 'tcl-native-picker-extra';

interface PickerSearch {
  native: HTMLInputElement;
  extension: HTMLInputElement;
}

function addSearch(picker: HTMLElement, palette: EmotePalette, signal: AbortSignal): PickerSearch | undefined {
  const native = picker.querySelector<HTMLInputElement>(SEARCH);
  if (!native) return;

  // Twitch replaces its browse UI, including the toolbar, when its own search changes.
  const extension = document.createElement('input');
  extension.type = 'search';
  extension.className = native.className + ' tcl-picker-search tcl-owned';
  extension.placeholder = native.placeholder;
  extension.setAttribute('aria-label', native.placeholder || 'Поиск смайлов');
  extension.hidden = true;
  native.dataset.tclNativeSearch = '';
  native.after(extension);

  extension.addEventListener('input', () => palette.setSearch(extension.value), { signal });
  extension.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !extension.value) return;
    event.preventDefault();
    event.stopPropagation();
    extension.value = '';
    palette.setSearch('');
  }, { signal });
  return { native, extension };
}

export class NativeEmoteMenu {
  private picker?: HTMLElement;
  private button?: HTMLButtonElement;
  private palette?: EmotePalette;
  private search?: PickerSearch;
  private events?: AbortController;

  constructor(
    private readonly settings: () => Settings,
    private readonly catalog: () => EmoteCatalog,
    private readonly insert: (code: string) => void,
  ) {}

  connect(root: HTMLElement, signal: AbortSignal): void {
    onTwitchPopover(root, {
      trigger: EMOTE_PICKER_BUTTON,
      popup: PICKER + ':has(' + SCROLLER + '):has(' + TOOLBAR + ')',
      onOpen: picker => this.mount(picker),
    }, signal);

    document.addEventListener('pointerdown', event => {
      if (event.target instanceof Node && this.picker && !this.picker.contains(event.target)) this.checkDismissed(this.picker);
    }, { capture: true, signal });
    signal.addEventListener('abort', () => this.detach(), { once: true });
  }

  refresh(): void {
    if (!this.picker?.isConnected) {
      this.detach();
      return;
    }
    if (!this.button) return;

    this.button.hidden = !this.settings().emoteMenu;
    if (this.button.hidden) this.showExtra(false);
    if (this.picker.classList.contains(ACTIVE)) this.palette?.refreshMenu();
  }

  private mount(picker: HTMLElement): void {
    if (picker === this.picker) return;
    this.detach();

    const scroller = picker.querySelector(SCROLLER);
    const toolbar = picker.querySelector(TOOLBAR);
    if (!scroller || !toolbar) return;

    this.picker = picker;
    this.events = new AbortController();
    const { signal } = this.events;
    const button = this.button = document.createElement('button');
    button.type = 'button';
    button.className = 'tcl-picker-tab tcl-owned';
    button.title = 'Смайлы 7TV и BetterTTV';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', 'false');
    button.append(pickerIcon('picker'));

    const palette = this.palette = new EmotePalette(this.settings, this.catalog, code => {
      const close = picker.querySelector<HTMLButtonElement>(DISMISS);
      close?.click();
      this.detach();
      requestAnimationFrame(() => this.insert(code));
    });
    const placePalette = (content: Element, tabs: Element) => {
      content.after(palette.element);
      tabs.append(button, palette.navigation);
    };
    placePalette(scroller, toolbar);
    this.search = addSearch(picker, palette, signal);

    // Clearing Twitch's search rebuilds the scroller and toolbar inside the same picker.
    const observer = new MutationObserver(() => {
      if (picker.contains(button) && picker.contains(palette.element)) return;
      const content = picker.querySelector(SCROLLER);
      const tabs = picker.querySelector(TOOLBAR);
      if (content && tabs) placePalette(content, tabs);
    });
    observer.observe(picker, { subtree: true, childList: true });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    picker.addEventListener('click', event => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(TOOLBAR) && !palette.navigation.contains(target)) this.showExtra(button.contains(target));
      if (target.closest(DISMISS)) this.checkDismissed(picker);
    }, { signal });
    picker.addEventListener('keydown', event => {
      if (event.key === 'Escape') this.checkDismissed(picker);
    }, { signal });
    this.refresh();
  }

  private showExtra(show: boolean): void {
    if (!this.picker || !this.button || !this.palette) return;

    const wasShown = this.picker.classList.contains(ACTIVE);
    this.picker.classList.toggle(ACTIVE, show);
    this.button.setAttribute('aria-pressed', String(show));
    if (this.search) this.search.extension.hidden = !show;
    if (!show) {
      this.palette.hide();
    } else if (!wasShown) {
      const query = this.search?.native.value ?? '';
      if (this.search) this.search.extension.value = query;
      this.palette.openMenu(query);
    }
  }

  private checkDismissed(picker: HTMLElement): void {
    requestAnimationFrame(() => {
      if (picker === this.picker && !picker.isConnected) this.detach();
    });
  }

  private detach(): void {
    this.events?.abort();
    this.picker?.classList.remove(ACTIVE);
    this.button?.remove();
    this.palette?.element.remove();
    this.palette?.navigation.remove();
    if (this.search) {
      delete this.search.native.dataset.tclNativeSearch;
      this.search.extension.remove();
    }
    this.picker = undefined;
    this.button = undefined;
    this.palette = undefined;
    this.search = undefined;
    this.events = undefined;
  }
}
