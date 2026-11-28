import type { Translate } from '@/shared/i18n';
import { FieldGroup } from '@/shared/ui/form-fields';

export function PreviewSiteList({
  sites,
  forgetSite,
  message,
}: {
  sites: readonly string[];
  forgetSite: (site: string) => void;
  message: Translate;
}) {
  return (
    <FieldGroup label={message('settingsPreviewSites')}>
      <p hidden={sites.length !== 0}>{message('settingsNoPreviewSites')}</p>
      <ul className="tcl-preview-sites" hidden={sites.length === 0}>
        {sites.map((site) => (
          <li key={site}>
            <span>{site}</span>
            <button
              type="button"
              aria-label={message('settingsForgetSiteName', site)}
              onClick={(event) => {
                if (event.isTrusted) forgetSite(site);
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
