const print = ['book'] as const;
const video = ['movie', 'show', 'cartoon', 'youtube'] as const;
const audio = ['podcast'] as const;

export const mediaGroups = [
  { label: 'Print', types: print },
  { label: 'Video', types: video },
  { label: 'Audio', types: audio },
] as const;

export const mediaTypes = [...print, ...video, ...audio] as const;
export type MediaType = (typeof mediaTypes)[number];

export const mediaLabels: Record<MediaType, [string, string]> = {
  book: ['Book', 'Books'],
  movie: ['Movie', 'Movies'],
  show: ['TV show', 'TV shows'],
  cartoon: ['Cartoon', 'Cartoons'],
  youtube: ['YouTube', 'YouTube'],
  podcast: ['Podcast', 'Podcasts'],
};

export type Media = {
  mediaType: MediaType;
  seriesTitle: string | null;
  seriesPosition: number | null;
};

export type MediaFilter = {
  mediaType?: MediaType;
  series?: string;
  query?: string;
};

export function mediaFilter(url: URL | URLSearchParams): MediaFilter {
  const params = url instanceof URL ? url.searchParams : url;
  const type = mediaTypes.find((key) => key === params.get('media'));
  const series = params.get('series')?.trim();
  const query = params.get('q')?.trim();
  return {
    ...(type && { mediaType: type }),
    ...(series && type && { series }),
    ...(query && { query }),
  };
}

export type CatalogChoice = Media & {
  id: string;
  title: string;
  collection: boolean;
};

export const maxBatch = 500;
export const maxBatchBytes = 50_000_000;

export function seriesParams(seriesTitle: string, media: MediaType, language: string, personal: boolean) {
  return { series: seriesTitle, media, language, catalog: personal ? 'personal' : 'official' };
}

export function seriesDetailsHref(title: string, media: MediaType, language: string, personal: boolean) {
  return '/library/details?' + new URLSearchParams(seriesParams(title, media, language, personal));
}

export function titleDetailsHref(id: string, collection: boolean, visibility: string) {
  if (collection) return '/library/details?collection=' + id;
  return visibility === 'official' ? '/library/' + id : '/library/details?text=' + id;
}

export function seriesUnit(type: MediaType, count: number) {
  const unit = type === 'book' ? 'volume' : type === 'movie' ? 'movie' : type === 'youtube' ? 'video' : 'episode';
  return count === 1 ? unit : unit + 's';
}
