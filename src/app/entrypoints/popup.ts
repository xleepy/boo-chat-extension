import { defaults, normalizeSettings } from '@/entities/settings';
import { getLocale } from '@/shared/i18n';

async function showPopup(): Promise<void> {
  let stored: unknown;
  try {
    stored = await chrome.storage.local.get('language');
  } catch {
    // The popup can still use the default language when storage is unavailable.
  }
  const preference = normalizeSettings(stored).language ?? defaults.language;
  const { language, message } = getLocale(preference);
  const { name, version } = chrome.runtime.getManifest();

  // The deferred script runs after popup.html has parsed these elements.
  document.documentElement.lang = language;
  document.getElementById('name')!.textContent = name;
  document.getElementById('description')!.textContent = message('extensionDescription');
  document.getElementById('version')!.textContent = message('settingsVersion', version);
}

void showPopup();
