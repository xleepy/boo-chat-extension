import type { Settings } from '@/entities/settings';
import type { PreviewSize } from './preview-loader';

export interface PreviewPlacement {
  readonly anchor: HTMLAnchorElement;
  readonly mode: Settings['mediaMode'];
  readonly changes: {
    insertAfter(source: Node, preview: HTMLElement): void;
    setHidden(source: Element, hidden: boolean): void;
  };
}

export type PreviewAction = 'once' | 'remember' | 'access';
export type ChoosePreview = (action: PreviewAction, event: MouseEvent) => void;

export interface PreviewPrompt {
  phase: 'waiting' | 'saving' | 'loading' | 'access' | 'requesting';
  error?: 'unconfirmed' | 'unavailable';
}

// A released image keeps its dimensions until it returns to view.
export type PreviewDisplay =
  { phase: 'ready'; size: PreviewSize; imageUrl?: string } | PreviewPrompt;
