export {
  getR2ConfigStatus,
  isR2Configured,
  loadR2Config,
  R2_OPTIONAL_ENV_VARS,
  R2_REQUIRED_ENV_VARS,
  type R2Config,
  type R2ConfigStatus,
} from './config.ts';
export { isMediaStorageError, MediaStorageError, type MediaStorageErrorCode } from './errors.ts';
export {
  assertKeyBelongsToChurch,
  buildObjectKey,
  formatR2Ref,
  isR2Ref,
  isValidMediaCategory,
  isValidObjectKey,
  MEDIA_CATEGORIES,
  parseObjectKey,
  parseR2Ref,
  R2_KEY_MAX_LENGTH,
  R2_REF_PREFIX,
  resolveImageCategory,
  sanitizeExtension,
  sanitizeOriginalFilename,
  type MediaCategory,
  type ParsedObjectKey,
} from './keys.ts';
export {
  hasLibraryStorageColumns,
  hasMediaObjectsTable,
  recordMediaObject,
  resetMediaSchemaCacheForTests,
  setMediaSchemaProbeForTests,
  softDeleteMediaObjectByKey,
  type MediaSchemaProbe,
  type RecordMediaObjectInput,
} from './metadata.ts';
export {
  deleteMediaObject,
  getMediaObject,
  getSignedDownloadUrl,
  getSignedUploadUrl,
  headMediaObject,
  isNotFoundS3Error,
  resetR2ClientForTests,
  setR2AdapterForTests,
  sha256HexBuffer,
  uploadMediaObject,
  type MediaHeadResult,
  type R2StorageAdapter,
  type RetrievedMediaObject,
  type UploadMediaInput,
  type UploadMediaResult,
} from './storage.ts';
export {
  createUploadToken,
  verifyUploadToken,
  type UploadFinalizeTokenPayload,
} from './upload-token.ts';
export {
  authorizeMediaCategory,
  authorizeMediaUpload,
  CLASS_SCOPED_MEDIA_CATEGORIES,
  isActiveTenantClass,
  type MediaUploadAuthFailureCode,
  type MediaUploadAuthResult,
} from './upload-auth.ts';
export {
  verifyUploadedObject,
  verifyUploadedObjectBytes,
  type FinalizeVerificationFailureCode,
  type UploadedBytesVerificationResult,
  type VerifyUploadedObjectInput,
  type VerifyUploadedObjectResult,
} from './finalize.ts';
export {
  ALLOWED_DOCUMENT_MIME_TYPES,
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  allowedMimeTypesForCategory,
  DIRECT_DOCUMENT_MAX_BYTES,
  extensionForMimeType,
  MEDIA_SIZE_LIMITS,
  normalizeMimeType,
  sniffVideoMime,
  validatePresignedUploadRequest,
} from './validation.ts';
export {
  deleteReplacedMediaRef,
  serveTenantMediaImage,
  storeImageForTenant,
  type StoredImageResult,
} from './delivery.ts';
