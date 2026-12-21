import type { Descendant, Point, Range, Text } from 'slate';
import { isRecord } from '../validation';

export interface DraftWord {
  readonly tclDraftText: Text;
  readonly tclDraftEnd?: true;
}

export function isDraftWord(node: unknown): node is DraftWord {
  if (!isRecord(node) || node.type !== 'emote' || typeof node.emoteName !== 'string') {
    return false;
  }
  const { tclDraftText, tclDraftEnd, emoteName } = node;
  if (tclDraftEnd !== undefined && tclDraftEnd !== true) {
    return false;
  }
  return isRecord(tclDraftText) && tclDraftText.text === emoteName;
}

function draftLength(node: Descendant): number {
  if ('text' in node) {
    return node.text.length;
  }
  // Twitch's own inline nodes stay intact across preview changes.
  return isDraftWord(node) ? node.tclDraftText.text.length : 1;
}

// Twitch stores a draft as paragraphs of inline nodes. Replacing an image by
// its code can also merge the text leaves on either side of it.
function movePoint(point: Point, from: readonly Descendant[], to: readonly Descendant[]): Point {
  const [paragraph, index] = point.path;
  const before = from[paragraph];
  const after = to[paragraph];
  if (before === after || !('children' in before) || !('children' in after)) {
    return point;
  }

  // Keep the side of a formatting boundary and any path inside a native emote.
  const retained = after.children.indexOf(before.children[index]);
  if (retained !== -1) {
    return { path: [paragraph, retained, ...point.path.slice(2)], offset: point.offset };
  }

  let offset = point.offset;
  for (const child of before.children.slice(0, index)) {
    offset += draftLength(child);
  }
  for (const [next, child] of after.children.entries()) {
    const length = draftLength(child);
    if ('text' in child && offset <= length) {
      return { path: [paragraph, next], offset };
    }
    // A caret inside a code that is now an inline image belongs after it.
    offset = Math.max(0, offset - length);
  }
  return point;
}

export function moveDraftSelection(
  selection: Range,
  from: readonly Descendant[],
  to: readonly Descendant[],
): Range {
  return {
    anchor: movePoint(selection.anchor, from, to),
    focus: movePoint(selection.focus, from, to),
  };
}

function isPlainText(node: Descendant | undefined): node is Text & { type?: 'text' } {
  if (!node || !('text' in node)) {
    return false;
  }
  if ('type' in node && node.type !== 'text') {
    return false;
  }
  return Object.keys(node).every((key) => key === 'type' || key === 'text');
}

export function showDraftText(
  children: readonly Descendant[],
  missing: ReadonlySet<DraftWord>,
): Descendant[] {
  const result: Descendant[] = [];
  for (const child of children) {
    const next = isDraftWord(child) && missing.has(child) ? child.tclDraftText : child;
    const previous = result.at(-1);
    // Join plain Twitch leaves here so Slate doesn't record a merge per code.
    // Let Slate normalize any marked text according to its own rules.
    if (isPlainText(previous) && isPlainText(next) && previous.type === next.type) {
      result[result.length - 1] = { ...previous, text: previous.text + next.text };
    } else {
      result.push(next);
    }
  }
  return result;
}
