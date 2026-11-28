import type { ReactNode } from 'react';

interface Tab<Id extends string> {
  id: Id;
  label: string;
  content: ReactNode;
  focusable?: boolean;
}

export interface TabsOptions<Id extends string> {
  items: readonly Tab<Id>[];
  active: Id;
}

export function tabId(id: string): string {
  return 'tab-' + id;
}
