import type { PreviewImageFailure } from '@/entities/preview-image';

export type ImagePreviewRequest = 'image' | 'background-image';
export type PreviewRequest = 'headers' | ImagePreviewRequest;
export type PreviewTask = PreviewRequest | 'offer' | 'offer-access';
export type BackgroundAccess = 'idle' | 'revoked' | 'confirmed' | 'observed';

interface PreviewPermissions {
  purpose: 'image' | 'link';
  access: BackgroundAccess;
  canShowImage: boolean;
  canCheckHeaders: boolean;
}

// A declined permission preserves the actions offered before the Chrome prompt.
export interface AccessOffer {
  primary: 'access';
  secondary?: 'retry';
  error?: 'unconfirmed' | 'denied';
}

// Both image links and links identified by their headers need download consent.
export const downloadOffer = { primary: 'once', secondary: 'remember' } as const;

export type PreviewOffer =
  | (typeof downloadOffer & { error?: 'unconfirmed' })
  | AccessOffer
  | { primary: 'retry'; secondary?: never; error: PreviewImageFailure };

export type PreviewAction = PreviewOffer['primary'] | NonNullable<PreviewOffer['secondary']>;

export function consentOffer(task: 'offer' | 'offer-access'): PreviewOffer {
  return task === 'offer-access' ? { primary: 'access' } : downloadOffer;
}

export function failureOffer(reason: PreviewImageFailure | 'blocked'): PreviewOffer {
  if (reason === 'blocked') {
    return { primary: 'access', secondary: 'retry' };
  }
  return { primary: 'retry', error: reason };
}

export function shouldDownloadImage(task: PreviewTask | undefined): task is ImagePreviewRequest {
  return task === 'image' || task === 'background-image';
}

// Chrome host access only chooses the transport. Downloading still needs a separate user choice.
export function allowedPreviewTask({
  purpose,
  access,
  canShowImage,
  canCheckHeaders,
}: PreviewPermissions): PreviewTask | undefined {
  if (purpose === 'link' && !canShowImage) {
    return canCheckHeaders ? 'headers' : undefined;
  }
  if (access === 'revoked') {
    return 'offer-access';
  }
  if (!canShowImage) {
    return 'offer';
  }
  const useBackground = access === 'confirmed' || access === 'observed';
  return useBackground ? 'background-image' : 'image';
}
