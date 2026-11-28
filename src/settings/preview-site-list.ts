import { changePreviewSite, watchPreviewSites } from './preview-sites';

export function mountPreviewSiteList(
  panel: HTMLElement,
  showStatus: (message: string) => void,
  signal?: AbortSignal,
): void {
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Разрешённые сайты для превью';
  const empty = document.createElement('p');
  empty.textContent = 'Список пуст';
  const list = document.createElement('ul');
  list.className = 'tcl-preview-sites';
  group.append(legend, empty, list);
  panel.append(group);

  const unwatch = watchPreviewSites(sites => {
    const root = list.getRootNode();
    const active = root instanceof ShadowRoot ? root.activeElement : document.activeElement;
    const restoreFocus = list.contains(active);
    empty.hidden = sites.size > 0;
    list.hidden = sites.size === 0;
    list.replaceChildren(...[...sites].sort().map(site => {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = site;
      const forget = document.createElement('button');
      forget.type = 'button';
      forget.textContent = 'Забыть';
      forget.setAttribute('aria-label', 'Забыть ' + site);
      forget.addEventListener('click', event => {
        if (!event.isTrusted) {
          return;
        }
        void changePreviewSite('forget', site).then(
          () => showStatus('Сохранено'),
          () => showStatus('Не удалось подтвердить удаление'),
        );
      }, { signal });
      item.append(label, forget);
      return item;
    }));
    if (restoreFocus) {
      (list.querySelector('button') ?? panel.querySelector('select'))?.focus({ preventScroll: true });
    }
  });
  signal?.addEventListener('abort', unwatch, { once: true });
}
