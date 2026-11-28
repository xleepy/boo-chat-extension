import { FieldGroup } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';

export function PreviewSiteList({
  sites,
  forgetSite,
}: {
  sites: readonly string[];
  forgetSite: (site: string) => void;
}) {
  const { message } = useI18n();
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
