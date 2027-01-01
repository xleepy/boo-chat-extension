import type { Settings } from '@/entities/settings';
import type { PreviewAction, PreviewOffer } from './preview-policy';
import type { PreviewSize } from './preview-loader';

export interface PreviewPlacement {
  readonly anchor: HTMLAnchorElement;
  readonly mode: Settings['mediaMode'];
  readonly changes: {
    insertAfter(source: Node, preview: HTMLElement): void;
    setHidden(source: Element, hidden: boolean): void;
  };
}

export type ChoosePreview = (action: PreviewAction, event: MouseEvent) => void;

export type PreviewPrompt =
  | ({ phase: 'offer' } & PreviewOffer)
  | {
      phase: 'saving' | 'loading' | 'requesting';
      primary?: never;
      secondary?: never;
      error?: never;
    };

// A released image keeps its dimensions until it returns to view.
export type PreviewDisplay =
  { phase: 'ready'; size: PreviewSize; imageUrl?: string } | PreviewPrompt;
