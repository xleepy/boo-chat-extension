import { POINTS_SUMMARY } from '@/shared/lib/twitch';

const BONUS_BUTTON = [
  'button[aria-label="Claim Bonus"]',
  'button[aria-label="Получить бонус"]',
  'button:has(.claimable-bonus__icon, [data-test-selector="claimable-bonus__icon"])',
].join(', ');

export class ChannelPointCollector {
  private root?: HTMLElement;
  private summary?: HTMLElement;
  private readonly clicked = new WeakSet<HTMLButtonElement>();
  private readonly observer = new MutationObserver(() => this.claim());

  mount(root: HTMLElement | undefined, enabled: boolean): void {
    this.root = enabled ? root : undefined;
    this.observe(this.root?.querySelector<HTMLElement>(POINTS_SUMMARY) ?? undefined);
  }

  discover(controls: readonly HTMLElement[]): void {
    if (!this.root) {
      return;
    }
    if (this.summary) {
      // The replacement can arrive before Twitch removes the old summary.
      if (!this.isCurrent(this.summary)) {
        this.observe(this.root.querySelector<HTMLElement>(POINTS_SUMMARY) ?? undefined);
      }
      return;
    }

    for (const node of controls) {
      const summary = node.matches(POINTS_SUMMARY)
        ? node
        : node.querySelector<HTMLElement>(POINTS_SUMMARY);
      if (summary?.isConnected) {
        this.observe(summary);
        return;
      }
    }
  }

  private isCurrent(summary: HTMLElement): boolean {
    return Boolean(this.root?.contains(summary) && summary.matches(POINTS_SUMMARY));
  }

  private observe(summary: HTMLElement | undefined): void {
    if (this.summary === summary) {
      return;
    }
    this.observer.disconnect();
    this.summary = summary;
    if (!summary) {
      return;
    }

    this.observer.observe(summary, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'aria-label',
        'class',
        'data-test-selector',
        'aria-disabled',
        'aria-hidden',
        'disabled',
        'hidden',
      ],
    });
    this.claim();
  }

  private claim(): void {
    if (!this.summary?.isConnected || !this.isCurrent(this.summary)) {
      return;
    }

    for (const button of this.summary.querySelectorAll<HTMLButtonElement>(BONUS_BUTTON)) {
      if (this.clicked.has(button)) {
        continue;
      }
      const disabled = button.disabled || button.getAttribute('aria-disabled') === 'true';
      if (disabled) {
        continue;
      }
      if (button.closest('[hidden], [aria-hidden="true"]') || !button.getClientRects().length) {
        continue;
      }
      // The button can remain mounted while Twitch processes the claim.
      this.clicked.add(button);
      button.click();
      break;
    }
  }
}
