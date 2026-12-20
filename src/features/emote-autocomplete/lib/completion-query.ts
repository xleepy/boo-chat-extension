export const EMOTE_CODE = /^[^@/\s\p{Cc}]{1,64}$/u;
const WORD = /^[\p{L}\p{N}_-]{1,64}$/u;

export interface CompletionQuery {
  kind: 'emote' | 'word';
  token: string;
  prefix: string;
}

// Keep the exact token for selection and replacement. Case folding can change its length.
export function completionQuery(textBeforeCaret: string): CompletionQuery | undefined {
  const token = textBeforeCaret.match(/\S+$/u)?.[0] ?? '';
  if (token.startsWith(':')) {
    const code = token.slice(1);
    if (code && !EMOTE_CODE.test(code)) {
      return;
    }
    return { kind: 'emote', token, prefix: code.toLowerCase() };
  }
  if (WORD.test(token)) {
    return { kind: 'word', token, prefix: token.toLowerCase() };
  }
}
