import type { Author, MediaType } from '$lib/library/media';
import { deserialize } from '$app/forms';
import { uploadPdfFile, type PdfUpload, type LoadedPdf } from '$lib/pdf/render-client';
import type { PageData } from './$types';

export type UploadFile = PdfUpload & {
  kind: 'txt' | 'epub' | 'zip' | 'pdf';
  body?: string;
  error?: string;
  uploaded?: boolean;
};

export function prepareFile(file: File, limits: PageData['limits']): UploadFile {
  const kind = file.name.split('.').pop()?.toLowerCase();
  if (!file.name.includes('.') || (kind !== 'txt' && kind !== 'epub' && kind !== 'zip' && kind !== 'pdf')) {
    throw new Error(`Unsupported file type: ${file.name}`);
  }
  if (!file.size) throw new Error(`${file.name} is empty.`);
  const cap = { txt: limits.maxTxtBytes, epub: limits.maxEpubBytes, zip: limits.maxZipBytes, pdf: null }[kind];
  if (cap && file.size > cap) throw new Error(`${file.name} exceeds ${cap / 1_000_000} MB.`);
  const title = file.name.slice(0, -(kind.length + 1)).trim().slice(0, limits.maxTitleLength);
  return { file, kind, title };
}

async function postJson(url: string, body: object) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? 'Could not save the collection.');
  return result;
}

export async function createDestination(
  { title, englishTitle, romanizedTitle, mediaType }: PageData['collections'][number],
  language: string,
): Promise<string> {
  const { collection } = await postJson('/api/v1/collections', {
    title, englishTitle, romanizedTitle, language, mediaType, kind: 'anthology',
  });
  return collection.id;
}

// Each file gets its own request so the existing file limits apply separately.
// Only follow the redirect after every file in the queue has succeeded.
export async function submitUpload(action: 'paste' | 'epub' | 'zip', body: FormData, author?: Author) {
  if (author) {
    body.set('authorName', author.name);
    body.set('authorEnglishName', author.englishName);
  }
  const response = await fetch(`?/${action}`, {
    method: 'POST',
    headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
    body,
  });
  const result = deserialize<undefined, { message: string }>(await response.text());
  if (result.type === 'redirect') {
    if (result.location.startsWith('/login')) throw new Error('Sign in again to upload.');
    return result.location;
  }
  if (result.type === 'failure') throw new Error(result.data?.message);
  throw new Error('Upload failed. Please try again.');
}

export async function uploadFile(
  entry: UploadFile,
  language: string,
  mediaType: MediaType,
  collectionId: string,
  preview: LoadedPdf | null,
  author?: Author,
) {
  const title = entry.title.trim();
  if (entry.kind === 'pdf') {
    const textId = await uploadPdfFile(entry, language, mediaType, { preview, author });
    if (!collectionId) return `/reader/${textId}?sp=0`;
    await postJson(`/api/v1/collections/${collectionId}/items`, { textId });
    return `/collections/${collectionId}`;
  }

  const body = new FormData();
  body.set('title', title);
  body.set('language', language);
  body.set('mediaType', mediaType);
  if (collectionId) body.set('collectionId', collectionId);
  if (entry.kind === 'txt') {
    body.set('sourceType', 'txt');
    body.set('body', entry.body ?? await entry.file.text());
    return submitUpload('paste', body, author);
  }
  body.set('file', entry.file);
  return submitUpload(entry.kind, body, author);
}
