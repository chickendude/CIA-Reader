import { getLanguage } from '@ciareader/shared-types';

export type ReviewLanguage = 'hi' | 'ru';

export function supportsContextReview(language?: string): language is ReviewLanguage {
  return language === 'hi' || language === 'ru';
}

export function reviewHref(language: ReviewLanguage, from: URL, textId?: string) {
  const params = new URLSearchParams({ returnTo: from.pathname + from.search + from.hash });
  if (textId) params.set('textId', textId);
  return `/moderation/${language === 'ru' ? 'russian' : 'hindi'}?${params}`;
}

export function reviewDestination(url: URL, language: ReviewLanguage) {
  const name = getLanguage(language).displayName;
  const raw = url.searchParams.get('returnTo');
  if (raw?.startsWith('/') && URL.canParse(raw, url.origin)) {
    const target = new URL(raw, url.origin);
    if (target.origin === url.origin && !target.pathname.startsWith('//')) {
      const parent = target.pathname.startsWith('/reader/') ? 'reader'
        : target.pathname.endsWith('/workshop') || target.pathname === '/dictionary/hi/review' ? 'dictionary workshop'
        : ['/moderation', '/moderation/dictionary'].includes(target.pathname) ? 'moderation'
        : target.pathname.startsWith('/library/') ? 'book details'
        : `${name} dictionary`;
      return { href: target.pathname + target.search + target.hash, label: `Return to ${parent}` };
    }
  }
  return { href: `/dictionary/${language}`, label: `Return to ${name} dictionary` };
}
