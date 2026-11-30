import type { PreviewSitePurpose } from '@/entities/preview-site';
import { FieldGroup } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';

const labels = {
  image: 'settingsPreviewSites',
  link: 'settingsLinkCheckSites',
} as const;

export function PreviewSiteList({
  purpose,
  sites,
  forgetSite,
}: {
  purpose: PreviewSitePurpose;
  sites: readonly string[];
  forgetSite: (purpose: PreviewSitePurpose, site: string) => void;
}) {
  const { message } = useI18n();
  const isEmpty = sites.length === 0;
  return (
    <FieldGroup label={message(labels[purpose])}>
      <p hidden={!isEmpty}>{message('settingsNoPreviewSites')}</p>
      <ul className="tcl-preview-sites" hidden={isEmpty}>
        {sites.map((site) => (
          <li key={site}>
            <span>{site}</span>
            <button
              type="button"
              aria-label={message('settingsForgetSiteName', site)}
              onClick={(event) => {
                if (event.isTrusted) {
                  forgetSite(purpose, site);
                }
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
