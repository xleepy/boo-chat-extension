import { useRef, useTransition } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import { FieldGroup } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';

const labels = {
  image: 'settingsPreviewSites',
  link: 'settingsLinkCheckSites',
  headers: 'settingsPreviewHeaderSites',
  background: 'settingsBackgroundPreviewAccess',
} as const;

type AllowSite = (input: string) => Promise<boolean>;

function AddPreviewSite({ allowSite: allowSiteAction }: { allowSite: AllowSite }) {
  const { message } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isPending, startTransition] = useTransition();

  function addSite(): void {
    const input = inputRef.current;
    if (!input || isPending) {
      return;
    }
    const address = input.value;
    startTransition(async () => {
      const saved = await allowSiteAction(address);
      if (saved && input.value === address) {
        input.value = '';
      }
    });
  }

  function addOnClick(event: MouseEvent<HTMLButtonElement>): void {
    if (!event.isTrusted) {
      return;
    }
    addSite();
  }

  function addOnEnter(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    if (!event.isTrusted || event.repeat) {
      return;
    }
    addSite();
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
      <button type="button" aria-disabled={isPending} onClick={addOnClick}>
        {message('settingsAllowPreviewHeaderSite')}
      </button>
    </div>
  );
}

export function PreviewSiteList({
  purpose,
  sites,
  forgetSite,
  allowSite,
}: {
  purpose: PreviewSitePurpose;
  sites: readonly string[];
  forgetSite: (purpose: PreviewSitePurpose, site: string) => void;
  allowSite?: AllowSite;
}) {
  const { message } = useI18n();
  let addSite;
  if (allowSite) {
    addSite = <AddPreviewSite allowSite={allowSite} />;
  }
  return (
    <FieldGroup label={message(labels[purpose])}>
      {addSite}
      <p hidden={sites.length !== 0}>{message('settingsNoPreviewSites')}</p>
      <ul className="tcl-preview-sites" hidden={sites.length === 0}>
        {sites.map((site) => (
          <li key={site}>
            <span>{site}</span>
            <button
              type="button"
              aria-label={message('settingsForgetSiteName', site)}
              onClick={(event) => {
                if (!event.isTrusted) {
                  return;
                }
                forgetSite(purpose, site);
              }}
            >
              {message('settingsForgetSite')}
            </button>
          </li>
        ))}
      </ul>
    </FieldGroup>
  );
}
