import { message } from '../shared/i18n';
import { html } from 'lit';
import type { TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';

export function previewSiteList(sites: readonly string[], forgetSite: (site: string) => void): TemplateResult {
  return html`
    <fieldset>
      <legend>${message('settingsPreviewSites')}</legend>
      <p ?hidden=${sites.length !== 0}>${message('settingsNoPreviewSites')}</p>
      <ul class="tcl-preview-sites" ?hidden=${sites.length === 0}>
        ${repeat(sites, site => site, site => html`
          <li>
            <span>${site}</span>
            <button type="button" aria-label=${message('settingsForgetSiteName', site)}
              @click=${(event: MouseEvent) => { if (event.isTrusted) forgetSite(site); }}>${message('settingsForgetSite')}</button>
          </li>
        `)}
      </ul>
    </fieldset>
  `;
}
