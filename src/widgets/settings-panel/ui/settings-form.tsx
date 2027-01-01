import { Suspense } from 'react';
import type { FormEvent } from 'react';
import { useStore } from 'zustand';
import type { PreviewSiteChange } from '@/entities/preview-site';
import type { Settings } from '@/entities/settings';
import { CloseButton } from '@/shared/ui/close-button';
import { useI18n } from '@/shared/ui/i18n';
import { TabList, TabPanels } from '@/shared/ui/tabs';
import { settingsNotices, settingsTabs } from '../model/form';
import type { SettingsTab } from '../model/form';
import { displayedSettings } from '../model/settings-panel-store';
import type { SettingsPanelStore } from '../model/settings-panel-store';
import { settingLabel } from '../model/setting-labels';
import { AboutProject } from './about-project';
import { LegacyImportReview } from './legacy-import-review';
import { PreviewSiteList } from './preview-site-list';
import { SettingsTabFields } from './settings-tab-fields';

const settingsTitle = chrome.runtime.getManifest().name;

interface SettingsFormProps {
  store: SettingsPanelStore;
  initialSettings: Promise<Settings | undefined>;
  selectTab: (tab: SettingsTab) => void;
  saveSite: (change: PreviewSiteChange) => Promise<boolean>;
  allowHeaderSite: (input: string) => Promise<boolean>;
  dismiss?: () => void;
  showLegacyImport?: boolean;
}

function commitFocusedField(event: FormEvent<HTMLFormElement>): void {
  event.preventDefault();
  event.currentTarget.querySelector<HTMLElement>(':focus')?.blur();
}

export function SettingsForm({
  store,
  initialSettings,
  selectTab,
  saveSite,
  allowHeaderSite,
  dismiss,
  showLegacyImport,
}: SettingsFormProps) {
  const state = useStore(store);
  const { tab, notice, problems, previewSites, chatPause } = state;
  const { fields, unconfirmedKeys } = displayedSettings(state);
  const { message } = useI18n();
  const loading = <p role="status">{message('settingsLoading')}</p>;
  const warnings = problems.map(({ target, notice }) => {
    const label =
      typeof target === 'string' ? settingLabel(target, message) : new URL(target.site).host;
    return message(settingsNotices[notice]) + ' — ' + label;
  });
  if (unconfirmedKeys.length) {
    const labels = unconfirmedKeys.map((key) => settingLabel(key, message));
    warnings.push(message('settingsSaveUnconfirmed') + ' — ' + labels.join(', '));
  }
  if (notice && (notice !== 'saved' || !warnings.length)) {
    warnings.unshift(message(settingsNotices[notice]));
  }
  if (state.settings === null) {
    warnings.unshift(message('settingsUnavailable'));
  }
  const status = warnings.join(' · ');
  let legacyImportReview;
  if (showLegacyImport) {
    legacyImportReview = <LegacyImportReview />;
  }

  const items = settingsTabs.map(({ id, label }) => {
    const title = message(label);
    if (id === 'about') {
      return { id, label: title, content: <AboutProject />, focusable: true };
    }
    const showPreviewSites = id === 'media';
    return {
      id,
      label: title,
      content: (
        <>
          <Suspense fallback={loading}>
            <SettingsTabFields
              tab={id}
              initialSettings={initialSettings}
              settings={fields}
              chatPause={chatPause}
            />
          </Suspense>
          {showPreviewSites && (
            <PreviewSiteList
              sites={previewSites}
              saveSite={saveSite}
              allowHeaderSite={allowHeaderSite}
            />
          )}
        </>
      ),
    };
  });

  return (
    <main>
      <header>
        <h1 id="settings-title">{settingsTitle}</h1>
        <output id="status" role="status" aria-live="polite">
          {status}
        </output>
        {dismiss && (
          <CloseButton
            label={message('settingsClose')}
            dismiss={dismiss}
            className="settings-close"
          />
        )}
      </header>
      {legacyImportReview}
      <TabList label={message('settings')} items={items} active={tab} onSelect={selectTab} />
      <form onSubmit={commitFocusedField}>
        <TabPanels items={items} active={tab} />
      </form>
    </main>
  );
}
