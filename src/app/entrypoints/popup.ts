import { defaults, normalizeSettings } from '@/entities/settings';
import { getPopupText } from '@/shared/i18n';

async function showPopup(): Promise<void> {
  let stored: unknown;
  try {
    stored = await chrome.storage.local.get('language');
  } catch {
    // The popup can still use the default language when storage is unavailable.
  }
  const preference = normalizeSettings(stored).language ?? defaults.language;
  const { name, version } = chrome.runtime.getManifest();
  const text = getPopupText(preference, version);

  // The deferred script runs after popup.html has parsed these elements.
  document.documentElement.lang = text.language;
  document.getElementById('name')!.textContent = name;
  document.getElementById('description')!.textContent = text.description;
  document.getElementById('version')!.textContent = text.version;
}

void showPopup();
