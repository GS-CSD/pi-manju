export type MediaStorageStatus = {
  deliveryMode: 'local' | 'server';
  configured: boolean;
  revision: string;
};
export type UploadReferenceVideoInput = {
  projectId: string; assetId: string; name: string; base64: string; sourceUri: string;
  approved: true;
  /** Older Studio tabs send this guard. New uploads do not require a settings lookup. */
  configRevision?: string;
};
export type UploadedReferenceVideo = {
  assetId: string; checksum: string; localUri: string; configRevision: string; mode: 'local';
};
export const REFERENCE_VIDEO_BYTE_LIMIT = 32 * 1024 * 1024;
// Image references follow the project's shared media budget; there is no 8 MB-specific cap.
export const REFERENCE_IMAGE_BYTE_LIMIT = 128 * 1024 * 1024;
export type UploadReferenceImageInput = UploadReferenceVideoInput;
export type UploadedReferenceImage = UploadedReferenceVideo & { mimeType: string };
