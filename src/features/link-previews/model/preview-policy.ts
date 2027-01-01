export type ImagePreviewRequest = 'image' | 'background-image';
export type PreviewRequest = 'headers' | ImagePreviewRequest;
export type PreviewTask = PreviewRequest | 'offer' | 'offer-access';
export type BackgroundAccess =
  'idle' | 'blocked' | 'needed' | 'requesting' | 'unavailable' | 'confirmed' | 'observed';

interface PreviewPermissions {
  purpose: 'image' | 'link';
  access: BackgroundAccess;
  canShowImage: boolean;
  canCheckHeaders: boolean;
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
    if (canCheckHeaders) {
      return 'headers';
    }
    return;
  }
  if (
    access === 'blocked' ||
    access === 'needed' ||
    access === 'requesting' ||
    access === 'unavailable'
  ) {
    return 'offer-access';
  }
  const useBackground = access === 'confirmed' || access === 'observed';
  if (canShowImage && useBackground) {
    return 'background-image';
  }
  if (canShowImage) {
    return 'image';
  }
  return 'offer';
}
