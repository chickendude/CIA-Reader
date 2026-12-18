import JSZip from 'jszip';

export class ZipParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipParseError';
  }
}

// Both the Upload page and the series editor accept top-level TXT files.
export async function textZipEntries(zipBytes: ArrayBuffer | Uint8Array) {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBytes);
  } catch (e) {
    throw new ZipParseError(
      `Could not open ZIP archive: ${(e as Error).message}`,
    );
  }

  const entries = Object.values(zip.files).filter(
    (file) => !file.dir && !file.name.includes('/') && /\.txt$/i.test(file.name),
  );
  if (!entries.length) {
    throw new ZipParseError('ZIP contains no top-level .txt files (chapters must sit at the root)');
  }
  return entries;
}
