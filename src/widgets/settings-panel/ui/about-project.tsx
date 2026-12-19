import { useI18n } from '@/shared/ui/i18n';

const manifest = chrome.runtime.getManifest();
const icon = manifest.icons?.['128'];
let iconUrl: string | undefined;
if (icon) {
  iconUrl = chrome.runtime.getURL(icon);
}

export function AboutProject() {
  const { message } = useI18n();
  return (
    <div className="settings-about">
      {iconUrl && <img src={iconUrl} alt="" width={64} height={64} loading="lazy" />}
      <div>
        <p>{message('extensionDescription')}</p>
        <p className="settings-version">{message('settingsVersion', manifest.version)}</p>
        <a
          href="https://github.com/xleepy/boo-chat-extension/issues"
          target="_blank"
          rel="noopener noreferrer"
        >
          {message('settingsGitHub')}
        </a>
      </div>
    </div>
  );
}
