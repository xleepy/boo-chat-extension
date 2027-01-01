import { useId, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { isLinkPreviewMode, linkPreviewMode } from '@/entities/preview-site';
import type { PreviewSiteChange, PreviewSites } from '@/entities/preview-site';
import { FieldGroup } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';

type AllowSite = (input: string) => Promise<boolean>;

interface SiteControls {
  sites: PreviewSites;
  saveSite: (change: PreviewSiteChange) => Promise<boolean>;
}

// A settings dialog lives in a closed shadow root, while the options page uses the document.
export function updateSiteList(container: HTMLElement, applySites: () => void): void {
  const tree = container.getRootNode();
  const focused = tree instanceof ShadowRoot ? tree.activeElement : document.activeElement;
  const row = focused?.closest('.tcl-preview-sites > li');
  if (!row || !container.contains(row)) {
    applySites();
    return;
  }

  // Only a focused site control needs the updated list before focus can be restored.
  const neighbors = [row, row.nextElementSibling, row.previousElementSibling];
  flushSync(applySites);
  if (focused?.isConnected) {
    return;
  }
  const neighbor = neighbors.find((item) => item?.isConnected);
  const nextFocus =
    neighbor?.querySelector<HTMLButtonElement>('.tcl-site-toggle') ??
    container.querySelector<HTMLButtonElement>('.tcl-preview-sites .tcl-site-toggle') ??
    container.querySelector<HTMLElement>('.tcl-add-preview-site > summary');
  nextFocus?.focus();
}

function AddPreviewSite({ allowSite }: { allowSite: AllowSite }) {
  const { message } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);

  async function addSite(): Promise<void> {
    const input = inputRef.current;
    if (!input || saving) {
      return;
    }
    const address = input.value;
    setSaving(true);
    try {
      const saved = await allowSite(address);
      if (saved && input.value === address) {
        input.value = '';
      }
    } finally {
      setSaving(false);
    }
  }

  function addOnClick(event: MouseEvent<HTMLButtonElement>): void {
    if (event.isTrusted) {
      void addSite();
    }
  }

  function addOnEnter(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    if (event.isTrusted && !event.repeat) {
      void addSite();
    }
  }

  return (
    <div className="tcl-allow-preview-site">
      <label className="boo-field" data-layout="stacked">
        {message('settingsPreviewSiteAddress')}
        <input
          ref={inputRef}
          type="text"
          name="previewHeaderSite"
          inputMode="url"
          placeholder="example.com"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          onKeyDown={addOnEnter}
        />
      </label>
      <button type="button" aria-disabled={saving} onClick={addOnClick}>
        {message('settingsAllowPreviewHeaderSite')}
      </button>
    </div>
  );
}

function PreviewSiteRow({ site, sites, saveSite }: SiteControls & { site: string }) {
  const { message } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const controlsId = useId();
  const host = new URL(site).host;
  const hasBackgroundAccess = sites.background.has(site);

  function changeImages(event: ChangeEvent<HTMLInputElement>): void {
    if (!event.isTrusted) {
      return;
    }
    if (event.currentTarget.checked) {
      void saveSite({ action: 'allow', purpose: 'image', site });
    } else {
      void saveSite({ action: 'forget', purpose: 'image', site });
    }
  }

  function changeLinks(event: ChangeEvent<HTMLSelectElement>): void {
    if (!event.isTrusted) {
      return;
    }
    const mode = event.currentTarget.value;
    if (isLinkPreviewMode(mode)) {
      void saveSite({ action: 'set-link-mode', site, mode });
    }
  }

  function revokeAccess(event: ChangeEvent<HTMLInputElement>): void {
    if (event.isTrusted && !event.currentTarget.checked) {
      void saveSite({ action: 'forget', purpose: 'background', site });
    }
  }

  function forgetSite(event: MouseEvent<HTMLButtonElement>): void {
    if (event.isTrusted) {
      void saveSite({ action: 'forget', purpose: 'all', site });
    }
  }

  return (
    <li>
      <button
        type="button"
        className="tcl-site-toggle"
        aria-expanded={expanded}
        aria-controls={controlsId}
        onClick={() => setExpanded(!expanded)}
      >
        {host}
      </button>
      <button
        type="button"
        className="tcl-forget-site"
        aria-label={message('settingsForgetSiteName', host)}
        onClick={forgetSite}
      >
        {message('settingsForgetSite')}
      </button>
      <div id={controlsId} role="group" aria-label={host} hidden={!expanded}>
        <label className="boo-field">
          {message('settingsAutoImages')}
          <input type="checkbox" checked={sites.image.has(site)} onChange={changeImages} />
        </label>
        <label className="boo-field" data-layout="stacked">
          {message('settingsLinksWithoutExtension')}
          <select value={linkPreviewMode(sites, site)} onChange={changeLinks}>
            <option value="off">{message('settingsLinksOff')}</option>
            <option value="ask">{message('settingsLinksAsk')}</option>
            <option value="auto">{message('settingsLinksAuto')}</option>
          </select>
        </label>
        <p>{message('settingsLinkCheckHint')}</p>
        {hasBackgroundAccess && (
          <label className="boo-field">
            {message('settingsBackgroundPreviewAccess')}
            <input type="checkbox" checked onChange={revokeAccess} />
          </label>
        )}
      </div>
    </li>
  );
}

export function PreviewSiteList({
  sites,
  saveSite,
  allowHeaderSite,
}: SiteControls & { allowHeaderSite: AllowSite }) {
  const { message } = useI18n();
  const origins = new Set([...sites.image, ...sites.headers, ...sites.link, ...sites.background]);
  return (
    <FieldGroup label={message('settingsPreviewSites')}>
      <ul className="tcl-preview-sites" hidden={origins.size === 0}>
        {[...origins].sort().map((site) => (
          <PreviewSiteRow key={site} site={site} sites={sites} saveSite={saveSite} />
        ))}
      </ul>
      <details className="tcl-add-preview-site">
        <summary>{message('settingsAddPreviewSite')}</summary>
        <p>{message('settingsAddPreviewHint')}</p>
        <AddPreviewSite allowSite={allowHeaderSite} />
      </details>
    </FieldGroup>
  );
}
