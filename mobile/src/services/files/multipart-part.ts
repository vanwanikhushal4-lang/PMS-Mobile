export type NativeFormDataFile = {
  uri: string;
  name: string;
  type: string;
};

export type SelectedUploadFile = Blob | NativeFormDataFile;

/**
 * Build a React Native `FormData` file part (`{ uri, name, type }`).
 * Native `NetworkingModule` rejects Blob-like objects that lack `uri`.
 */
export function toNativeFormDataFile(
  asset: { uri: string; name: string; mimeType?: string | null },
  fileUri: string,
  fileType?: string | null,
): NativeFormDataFile {
  const uri = (fileUri || asset.uri).trim();
  if (!uri) throw new Error('Missing file URI');
  return {
    uri,
    name: asset.name,
    type: asset.mimeType?.trim() || fileType?.trim() || 'application/octet-stream',
  };
}

/**
 * Append a validated file to `FormData` using the platform's expected shape:
 * React Native `FormData` expects `{ uri, name, type }` without a 3rd arg,
 * while Web `FormData` accepts `(field, blob, filename)`.
 */
export function appendUploadFile(
  formData: FormData,
  field: string,
  file: SelectedUploadFile,
  filename: string,
): void {
  if ('uri' in file) {
    formData.append(field, file as unknown as Blob);
    return;
  }
  formData.append(field, file, filename);
}
