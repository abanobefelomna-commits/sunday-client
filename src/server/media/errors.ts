/**
 * Stable error type for server-side media storage operations.
 * Messages are safe to return to clients; secrets and raw keys are never embedded.
 */
export type MediaStorageErrorCode =
  | 'R2_NOT_CONFIGURED'
  | 'R2_INVALID_CONFIG'
  | 'R2_KEY_INVALID'
  | 'R2_KEY_FORBIDDEN'
  | 'R2_VALIDATION_FAILED'
  | 'R2_NOT_FOUND'
  | 'R2_TIMEOUT'
  | 'R2_UNAVAILABLE'
  | 'R2_UPLOAD_FAILED'
  | 'R2_CLIENT_BUNDLE_FORBIDDEN';

export class MediaStorageError extends Error {
  readonly code: MediaStorageErrorCode;
  readonly status: number;

  constructor(code: MediaStorageErrorCode, message: string, status = 500) {
    super(message);
    this.name = 'MediaStorageError';
    this.code = code;
    this.status = status;
  }
}

export function isMediaStorageError(error: unknown): error is MediaStorageError {
  return error instanceof MediaStorageError;
}
