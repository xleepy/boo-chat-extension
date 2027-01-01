import type { Settings } from '@/entities/settings';
import type { PreviewImageFailure } from '@/entities/preview-image';
import type { PreviewSize } from './preview-loader';

export interface PreviewPlacement {
  readonly anchor: HTMLAnchorElement;
  readonly mode: Settings['mediaMode'];
  readonly changes: {
    insertAfter(source: Node, preview: HTMLElement): void;
    setHidden(source: Element, hidden: boolean): void;
  };
}

export type PreviewAction = 'once' | 'remember' | 'access' | 'retry';
export type ChoosePreview = (action: PreviewAction, event: MouseEvent) => void;

export interface PreviewPrompt {
  phase: 'waiting' | 'saving' | 'loading' | 'access' | 'blocked' | 'requesting' | 'failed';
  error?: 'unconfirmed' | 'denied' | PreviewImageFailure;
}

// A released image keeps its dimensions until it returns to view.
export type PreviewDisplay =
  { phase: 'ready'; size: PreviewSize; imageUrl?: string } | PreviewPrompt;
