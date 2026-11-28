import { emoteImage } from './message-content';
import type { Settings } from './settings';
import type { EmoteCatalog, EmoteGroup } from './emote-catalog';
import { hasEmoteProvider } from './emotes';
import type { Emote } from './emotes';
import { pickerIcon } from './picker-icons';

const GROUP_PAGE_SIZE = 24;

function button(text: string): HTMLButtonElement {
  const result = document.createElement('button');
  result.type = 'button';
  result.textContent = text;
  return result;
}

export function createEmoteButton(emote: Emote, settings: Settings, insert: () => void, selected = false): HTMLButtonElement {
  const cell = button('');
  cell.className = 'tcl-palette-emote';
  cell.title = emote.code;
  cell.setAttribute('aria-label', emote.code);
  if (selected) cell.classList.add('tcl-is-selected');
  cell.append(emoteImage(emote, settings));
  cell.addEventListener('pointerdown', event => event.preventDefault());
  cell.addEventListener('click', insert);
  return cell;
}

export class EmotePalette {
  readonly element = document.createElement('div');
  readonly navigation = document.createElement('div');
  private readonly groups = document.createElement('div');
  private readonly limits = new Map<EmoteGroup['id'], number>();
  private query = '';

  constructor(
    private readonly settings: () => Settings,
    private readonly catalog: () => EmoteCatalog,
    private readonly insert: (code: string) => void,
  ) {
    this.element.className = 'tcl-palette tcl-palette-embedded tcl-owned';
    this.element.hidden = true;
    this.groups.className = 'tcl-palette-catalog';
    this.navigation.className = 'tcl-picker-navigation tcl-owned';
    this.navigation.setAttribute('role', 'group');
    this.navigation.setAttribute('aria-label', 'Наборы смайлов');
    this.navigation.hidden = true;
    this.element.append(this.groups);
  }

  openMenu(query: string): void {
    this.query = query.trim().toLowerCase();
    this.limits.clear();
    this.refreshMenu();
    this.groups.scrollTop = 0;
  }

  setSearch(query: string): void {
    const normalized = query.trim().toLowerCase();
    if (normalized === this.query) return;

    this.query = normalized;
    this.limits.clear();
    this.refreshMenu();
    this.groups.scrollTop = 0;
  }

  refreshMenu(): void {
    this.element.hidden = false;
    this.renderGroups();
  }

  hide(): void {
    this.element.hidden = true;
    this.navigation.hidden = true;
    this.groups.replaceChildren();
    this.navigation.replaceChildren();
  }

  private renderGroups(): void {
    if (!hasEmoteProvider(this.settings())) {
      this.groups.replaceChildren(this.notice('Источники смайлов выключены'));
      this.navigation.hidden = true;
      return;
    }

    const { query } = this;
    const { groups } = this.catalog();
    const matches = query ? groups.map(group => ({
      ...group,
      emotes: group.emotes.filter(emote => emote.code.toLowerCase().includes(query)),
    })).filter(group => group.emotes.length) : groups;
    if (query && !matches.length) {
      this.groups.replaceChildren(this.notice('Смайлы не найдены'));
      this.navigation.hidden = true;
      return;
    }

    this.groups.replaceChildren(...matches.map(group => this.renderGroup(group)));
    this.navigation.replaceChildren(...matches.map(group => this.groupShortcut(group)));
    this.navigation.hidden = matches.length < 2;
  }

  private groupShortcut(group: EmoteGroup): HTMLButtonElement {
    const shortcut = button('');
    shortcut.className = 'tcl-picker-group';
    shortcut.dataset.provider = group.provider;
    shortcut.title = group.title;
    shortcut.setAttribute('aria-label', group.title);

    const scope = pickerIcon(group.scope);
    scope.classList.add('tcl-picker-scope');
    shortcut.append(pickerIcon(group.provider), scope);
    shortcut.addEventListener('click', () => {
      const section = this.groups.querySelector<HTMLElement>(`[data-group="${group.id}"]`);
      if (section) this.groups.scrollTop = section.offsetTop;
    });
    return shortcut;
  }

  private renderGroup(group: EmoteGroup): HTMLElement {
    const section = document.createElement('section');
    section.className = 'tcl-palette-group';
    section.dataset.group = group.id;
    section.setAttribute('aria-label', group.title);
    const title = document.createElement('h3');
    title.textContent = group.title;
    section.append(title);
    if (!group.emotes.length) {
      section.append(this.notice('Смайлы ещё недоступны'));
      return section;
    }

    const limit = this.limits.get(group.id) ?? GROUP_PAGE_SIZE;
    const settings = this.settings();
    const list = document.createElement('div');
    list.className = 'tcl-palette-list';
    list.append(...group.emotes.slice(0, limit).map(emote =>
      createEmoteButton(emote, settings, () => this.insert(emote.code))));
    if (group.emotes.length > limit) {
      const more = button('Показать ещё');
      more.className = 'tcl-palette-more';
      more.setAttribute('aria-label', 'Показать ещё · ' + group.title);
      more.addEventListener('click', () => {
        this.limits.set(group.id, limit + GROUP_PAGE_SIZE);
        const next = this.renderGroup(group);
        section.replaceWith(next);
        next.querySelectorAll<HTMLButtonElement>('.tcl-palette-emote')[limit]?.focus();
      });
      list.append(more);
    }
    section.append(list);
    return section;
  }

  private notice(text: string): HTMLElement {
    const element = document.createElement('p');
    element.className = 'tcl-palette-empty';
    element.textContent = text;
    return element;
  }
}
