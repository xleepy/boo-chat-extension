const POINTS_SUMMARY = '[data-test-selector="community-points-summary"]';
const BONUS_BUTTON = [
  'button[aria-label="Claim Bonus"]',
  'button[aria-label="Получить бонус"]',
  'button:has(.claimable-bonus__icon, [data-test-selector="claimable-bonus__icon"])',
].join(', ');

export class ChannelPointCollector {
  private summary?: HTMLElement;
  private readonly clicked = new WeakSet<HTMLButtonElement>();
  private readonly observer = new MutationObserver(() => this.claim());

  mount(root: HTMLElement | undefined, enabled: boolean): void {
    this.observe(
      enabled ? (root?.querySelector<HTMLElement>(POINTS_SUMMARY) ?? undefined) : undefined,
    );
  }

  discover(node: HTMLElement): void {
    if (this.summary?.isConnected) return;

    const summary = node.matches(POINTS_SUMMARY)
      ? node
      : (node.querySelector<HTMLElement>(POINTS_SUMMARY) ?? undefined);
    if (summary) this.observe(summary);
  }

  private observe(summary: HTMLElement | undefined): void {
    if (this.summary === summary) return;
    this.observer.disconnect();
    this.summary = summary;
    if (!summary) return;

    this.observer.observe(summary, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-label', 'aria-disabled', 'aria-hidden', 'disabled', 'hidden'],
    });
    this.claim();
  }

  private claim(): void {
    if (!this.summary?.isConnected) return;

    for (const button of this.summary.querySelectorAll<HTMLButtonElement>(BONUS_BUTTON)) {
      if (
        this.clicked.has(button) ||
        button.disabled ||
        button.getAttribute('aria-disabled') === 'true' ||
        button.closest('[hidden], [aria-hidden="true"]') ||
        !button.getClientRects().length
      )
        continue;
      // The button can remain mounted while Twitch processes the claim.
      this.clicked.add(button);
      button.click();
      break;
    }
  }
}
