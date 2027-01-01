import { isRecord } from '../validation';
import type { DraftWord } from './twitch-draft-layout';

// Twitch pads an inline emote with spaces when it touches other whitespace.
// Keep those characters in the word so it remains editable as plain text.
const separators = ' \n';
const finalWordCharacter = new RegExp(`[^${separators}]$`, 'u');
const pastedWord = new RegExp(`[^${separators}]+`, 'gu');
// Only a typed space completes the word, even if it starts after a line break.
const completedWord = new RegExp(`(?:^|[${separators}])(\\S+) $`, 'u');

export function needsTwitchDraftSeparator(prefix: string): boolean {
  return finalWordCharacter.test(prefix);
}

function leafText(node: unknown): string | undefined {
  if (isRecord(node) && typeof node.text === 'string') {
    return node.text;
  }
}

export function isWholeDraftWord(
  children: readonly unknown[],
  index: number,
  word: DraftWord,
): boolean {
  const before = leafText(children[index - 1]);
  if (before && !separators.includes(before[before.length - 1])) {
    return false;
  }

  // Replacing a selection can leave empty text leaves until Slate normalizes them.
  for (let next = index + 1; next < children.length; next++) {
    const text = leafText(children[next]);
    if (text !== '') {
      return text !== undefined && separators.includes(text[0]);
    }
  }
  // A paste may end without a space. Deleting a typed space must restore the code.
  return word.tclDraftEnd === true;
}

export function* pastedDraftWords(text: string) {
  for (const match of text.matchAll(pastedWord)) {
    const code = match[0];
    yield { code, start: match.index, end: match.index + code.length };
  }
}

export function completedDraftWord(text: string, caret: number): string | undefined {
  return completedWord.exec(text.slice(0, caret))?.[1];
}
