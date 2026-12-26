import { error, fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { authorSchema } from '$lib/server/texts/authors.js';
import { mediaTypes } from '$lib/library/media.js';
import { collectionSearchOptions } from '$lib/server/collection-titles.js';
import { CollectionError, listOwnedCollectionSummaries } from '$lib/server/collections.js';

import {
  createChapterBookFromEpub,
  createChapterBookFromZip,
  createPastedText,
  createTxtText,
  EpubParseError,
  TextValidationError,
  ZipParseError,
  MAX_EPUB_BYTES,
  MAX_PASTE_BYTES,
  MAX_TXT_BYTES,
  MAX_TITLE_LEN,
  MAX_ZIP_BYTES,
  MIN_TITLE_LEN,
} from '$lib/server/texts/upload.js';
import {
  LANGUAGES,
  SUPPORTED_LANGUAGE_CODES,
  isSupportedLanguage,
  type LanguageCode,
} from '@ciareader/shared-types';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

// Source-type-aware schemas: paste keeps the tight 1MB cap, txt
// allows up to 10MB. The body field comes from the same `<textarea>`
// either way — the only difference is which service runs and which
// cap applies.
const pasteFormSchema = z.object({
  sourceType: z.literal('paste').optional(),
  language: z.enum(SUPPORTED_LANGUAGE_CODES as readonly [LanguageCode, ...LanguageCode[]]),
  title: z.string().min(1).max(MAX_TITLE_LEN),
  body: z.string().min(1).max(MAX_PASTE_BYTES),
});

const txtFormSchema = z.object({
  sourceType: z.literal('txt'),
  language: z.enum(SUPPORTED_LANGUAGE_CODES as readonly [LanguageCode, ...LanguageCode[]]),
  title: z.string().min(1).max(MAX_TITLE_LEN),
  body: z.string().min(1).max(MAX_TXT_BYTES),
});

const formSchema = z.union([txtFormSchema, pasteFormSchema]);

export const load: PageServerLoad = async ({ locals, url, parent }) => {
  if (!locals.user) {
    throw redirect(303, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  const { currentLanguage } = await parent();
  const owned = await listOwnedCollectionSummaries(locals.user.id);
  const requestedId = url.searchParams.get('collection');
  const parentCollection = owned.find(({ collection }) => collection.id === requestedId)?.collection;
  if (requestedId && !parentCollection) error(404, 'Collection not found');

  // A link from a collection keeps its language even when the sidebar
  // is set to another language.
  const language = parentCollection?.language ?? currentLanguage;
  const selectedLanguage = language && isSupportedLanguage(language)
    ? language as LanguageCode
    : SUPPORTED_LANGUAGE_CODES[0]!;
  return {
    selectedLanguage,
    parentCollectionId: parentCollection?.id,
    collections: await collectionSearchOptions(owned, selectedLanguage),
    selectedLanguageName: LANGUAGES[selectedLanguage].nativeName,
    selectedLanguageDisplay: LANGUAGES[selectedLanguage].displayName,
    limits: {
      maxTitleLength: MAX_TITLE_LEN,
      // The browser uses the paste cap by default and bumps to the
      // txt cap when a file has been dropped. Both numbers are
      // surfaced so the live byte counter can swap thresholds without
      // a server round-trip.
      maxPasteBytes: MAX_PASTE_BYTES,
      maxTxtBytes: MAX_TXT_BYTES,
      maxEpubBytes: MAX_EPUB_BYTES,
      maxZipBytes: MAX_ZIP_BYTES,
    },
  };
};

function readUploadOptions(fd: FormData) {
  const id = z.string().uuid().optional().safeParse(fd.get('collectionId') || undefined);
  if (!id.success) throw new CollectionError('Invalid collection id.');
  const media = z.enum(mediaTypes).optional().safeParse(fd.get('mediaType') ?? undefined);
  if (!media.success) throw new TextValidationError('Invalid media type.');
  const name = fd.get('authorName');
  const englishName = fd.get('authorEnglishName');
  const author = authorSchema.optional().safeParse(name || englishName ? { name, englishName } : undefined);
  if (!author.success) throw new TextValidationError('Enter both author names.');
  return { collectionId: id.data, mediaType: media.data, author: author.data };
}

export const actions: Actions = {
  paste: async ({ request, locals }) => {
    if (!locals.user) {
      throw redirect(303, '/login?next=/upload');
    }
    const fd = await request.formData();
    const sourceType = fd.get('sourceType')?.toString() === 'txt' ? 'txt' : 'paste';
    const raw = {
      sourceType,
      language: fd.get('language')?.toString() ?? '',
      title: fd.get('title')?.toString() ?? '',
      body: fd.get('body')?.toString() ?? '',
    };
    if (!locals.user.emailVerifiedAt) {
      return fail(403, {
        ok: false,
        message:
          'Please verify your email before uploading. Check your inbox for the verification link.',
        // Echo values so the user keeps their paste on resubmit.
        values: raw,
      });
    }
    const parsed = formSchema.safeParse(raw);
    if (!parsed.success) {
      return fail(400, {
        ok: false,
        message: parsed.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; '),
        // Echo the raw values back so the user doesn't lose their paste
        // on a validation error.
        values: raw,
      });
    }
    try {
      const options = readUploadOptions(fd);
      const { sourceType, ...input } = parsed.data;
      const create = sourceType === 'txt' ? createTxtText : createPastedText;
      const created = await create({ id: locals.user.id }, { ...input, ...options });
      redirect(303, options.collectionId ? `/collections/${options.collectionId}` : `/reader/${created.text.id}?sp=0`);
    } catch (err) {
      if (err instanceof TextValidationError || err instanceof CollectionError) {
        return fail(err.status, {
          ok: false,
          message: err.message,
          values: raw,
        });
      }
      throw err;
    }
  },

  epub: (event) => uploadArchive(event, 'epub'),
  zip: (event) => uploadArchive(event, 'zip'),
};

async function uploadArchive({ request, locals }: RequestEvent, section: 'epub' | 'zip') {
  if (!locals.user) redirect(303, '/login?next=/upload');
  const reject = (message: string, status = 400) => fail(status, { ok: false, section, message });
  if (!locals.user.emailVerifiedAt) {
    return reject('Please verify your email before uploading. Check your inbox for the verification link.', 403);
  }

  const fd = await request.formData();
  const language = fd.get('language')?.toString() ?? '';
  const file = fd.get('file');
  if (!isSupportedLanguage(language)) return reject(`Unsupported language '${language}'`);
  if (!(file instanceof File)) return reject(`Please select a .${section} file to upload`);
  const limit = section === 'epub' ? MAX_EPUB_BYTES : MAX_ZIP_BYTES;
  if (!file.size) return reject(`${section.toUpperCase()} file is empty`);
  if (file.size > limit) return reject(`${section.toUpperCase()} exceeds ${limit.toLocaleString()} bytes`);

  const title = fd.get('title')?.toString().trim() || file.name.replace(/\.(epub|zip)$/i, '').trim();
  if (title.length < MIN_TITLE_LEN) return reject('title is required');
  if (title.length > MAX_TITLE_LEN) return reject(`title exceeds ${MAX_TITLE_LEN} characters`);

  try {
    const owner = { id: locals.user.id };
    const input = { language, title, ...readUploadOptions(fd) };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const created = section === 'epub'
      ? await createChapterBookFromEpub(owner, { ...input, epubBytes: bytes })
      : await createChapterBookFromZip(owner, { ...input, zipBytes: bytes });
    redirect(303, created.kind === 'text'
      ? `/reader/${created.text.id}?sp=0`
      : `/collections/${created.collection.id}`);
  } catch (err) {
    if (err instanceof TextValidationError || err instanceof CollectionError) {
      return reject(err.message, err.status);
    }
    if (err instanceof EpubParseError || err instanceof ZipParseError) return reject(err.message);
    throw err;
  }
}
