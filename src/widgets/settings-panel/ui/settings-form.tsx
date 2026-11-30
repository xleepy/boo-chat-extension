import { Suspense } from 'react';
import type { FormEvent } from 'react';
import { useStore } from 'zustand';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import type { Settings } from '@/entities/settings';
import { CloseButton } from '@/shared/ui/close-button';
import { useI18n } from '@/shared/ui/i18n';
import { TabList, TabPanels } from '@/shared/ui/tabs';
import { settingsNotices, settingsTabs } from '../model/form';
import type { SettingsTab } from '../model/form';
import type { SettingsPanelStore } from '../model/settings-panel-store';
import { AboutProject } from './about-project';
import { LegacyImportReview } from './legacy-import-review';
import { PreviewSiteList } from './preview-site-list';
import { SettingsTabFields } from './settings-tab-fields';

const settingsTitle = chrome.runtime.getManifest().name;

interface SettingsFormProps {
  store: SettingsPanelStore;
  initialSettings: Promise<Settings | undefined>;
  selectTab: (tab: SettingsTab) => void;
  forgetSite: (purpose: PreviewSitePurpose, site: string) => void;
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
  forgetSite,
  dismiss,
  showLegacyImport,
}: SettingsFormProps) {
  const { settings, tab, notice, previewSites } = useStore(store);
  const { message } = useI18n();
  const loading = <p role="status">{message('settingsLoading')}</p>;
  let status = '';
  if (notice) status = message(settingsNotices[notice]);
  let legacyImportReview;
  if (showLegacyImport) {
    legacyImportReview = <LegacyImportReview />;
  }

  const items = settingsTabs.map(({ id, label }) => {
    let title = '7TV';
    if (label) title = message(label);
    if (id === 'about') {
      return { id, label: title, content: <AboutProject />, focusable: true };
    }
    let siteLists;
    if (id === 'media') {
      siteLists = (
        <>
          <PreviewSiteList purpose="image" sites={previewSites.image} forgetSite={forgetSite} />
          <PreviewSiteList purpose="link" sites={previewSites.link} forgetSite={forgetSite} />
        </>
      );
    }
    return {
      id,
      label: title,
      content: (
        <>
          <Suspense fallback={loading}>
            <SettingsTabFields tab={id} initialSettings={initialSettings} settings={settings} />
          </Suspense>
          {siteLists}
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
