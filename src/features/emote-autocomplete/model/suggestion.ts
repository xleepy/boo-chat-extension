import type { EmoteSelection, EmoteThumbnail } from '@/entities/emote';
import type { StoreApi } from 'zustand/vanilla';

export type Suggestion = EmoteThumbnail & EmoteSelection;

export interface SuggestionList {
  token: string;
  items: readonly Suggestion[];
  selected: number;
  animated: boolean;
}

export interface SuggestionState {
  label: string;
  shown?: SuggestionList;
}

export type SuggestionStore = StoreApi<SuggestionState>;
