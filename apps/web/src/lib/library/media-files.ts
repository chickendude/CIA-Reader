import { maxBatch, maxBatchBytes } from './media';
import type { PdfUpload } from '$lib/pdf/render-client';

export type MediaFile = PdfUpload & { kind: 'pdf' | 'file' };

export async function prepareMediaFiles(existing: MediaFile[], incoming: File[]): Promise<MediaFile[]> {
  const added: MediaFile[] = [];
  let bytes = existing.reduce((total, row) => total + row.file.size, 0);
  const key = (file: File) => [file.name, file.size, file.lastModified].join('/');
  const seen = new Set(existing.map(({ file }) => key(file)));

  function add(file: File) {
    if (!file.size) throw new Error(`${file.name} is empty.`);
    if (!/\.(txt|epub|pdf|srt|vtt)$/i.test(file.name)) {
      throw new Error(`Unsupported file type: ${file.name}`);
    }
    if (/\.(txt|srt|vtt)$/i.test(file.name) && file.size > 10_000_000) {
      throw new Error(`${file.name} exceeds 10 MB.`);
    }
    bytes += file.size;
    if (bytes > maxBatchBytes) throw new Error('The batch exceeds 50 MB.');
    if (existing.length + added.length >= maxBatch) throw new Error(`Select up to ${maxBatch} titles.`);
    if (seen.has(key(file))) throw new Error(`${file.name} is already in this batch.`);
    seen.add(key(file));
    added.push({
      file,
      title: file.name.replace(/\.[^.]+$/, '').trim().slice(0, 200),
      kind: /\.pdf$/i.test(file.name) ? 'pdf' : 'file',
    });
  }

  for (const file of incoming) {
    if (!/\.zip$/i.test(file.name)) {
      add(file);
      continue;
    }
    if (file.size > maxBatchBytes) throw new Error(`${file.name} exceeds 50 MB.`);
    // Show the individual titles before saving so their order and positions are editable.
    const { textZipEntries } = await import('./text-zip');
    const entries = await textZipEntries(await file.arrayBuffer());
    if (existing.length + added.length + entries.length > maxBatch) {
      throw new Error(`Select up to ${maxBatch} titles.`);
    }
    for (const entry of entries) {
      const blob = await entry.async('blob');
      add(new File([blob], entry.name, { type: 'text/plain', lastModified: file.lastModified }));
    }
  }
  return added.sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
}
