const failureMessages = {
  tooLarge: 'Preview image too large',
  tooManyPixels: 'Preview dimensions too large',
  unsupported: 'Unsupported preview image type',
  requestFailed: 'Preview request failed',
  interrupted: 'Preview download interrupted',
  unavailable: 'Preview image unavailable',
  timeout: 'Preview image timed out',
  invalid: 'Invalid preview image',
};

export type PreviewImageFailure = keyof typeof failureMessages;

export function isPreviewImageFailure(value: unknown): value is PreviewImageFailure {
  return typeof value === 'string' && Object.hasOwn(failureMessages, value);
}

export class PreviewImageError extends Error {
  constructor(
    readonly reason: PreviewImageFailure,
    options?: ErrorOptions & { message?: string },
  ) {
    super(options?.message ?? failureMessages[reason], options);
  }
}

export function failureReason(error: unknown): PreviewImageFailure {
  if (error instanceof PreviewImageError) {
    return error.reason;
  }
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return 'timeout';
  }
  return 'unavailable';
}
