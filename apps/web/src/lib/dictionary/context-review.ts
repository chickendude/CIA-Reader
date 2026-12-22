import { getLanguage } from '@ciareader/shared-types';
import type { MediaType } from '$lib/library/media';

export type ReviewLanguage = 'hi' | 'ru';
export type ReviewTarget = string | { textId: string; grouped: boolean; episode?: string; media?: MediaType };

export function supportsContextReview(language?: string): language is ReviewLanguage {
  return language === 'hi' || language === 'ru';
}

export function reviewHref(language: ReviewLanguage, from: URL, target?: ReviewTarget) {
  const params = new URLSearchParams({ returnTo: from.pathname + from.search + from.hash });
  if (target && typeof target === 'object') {
    if (target.textId) params.set('textId', target.textId);
    if (target.grouped) params.set('view', 'series');
    if (target.episode) params.set('episode', target.episode);
    if (target.media) params.set('media', target.media);
  } else if (target) params.set('textId', target);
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
