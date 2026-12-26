// Keep the stored value and existing library links for novels.
export const printTypes = ['book', 'nonfiction'] as const;
const video = ['movie', 'show', 'cartoon', 'youtube'] as const;
const audio = ['podcast'] as const;

export const mediaGroups = [
  { label: 'Print', types: printTypes },
  { label: 'Video', types: video },
  { label: 'Audio', types: audio },
] as const;

export const mediaTypes = [...printTypes, ...video, ...audio] as const;
export type MediaType = (typeof mediaTypes)[number];

export const mediaLabels: Record<MediaType, [string, string]> = {
  book: ['Novel', 'Novels'],
  nonfiction: ['Non-fiction', 'Non-fiction'],
  movie: ['Movie', 'Movies'],
  show: ['TV show', 'TV shows'],
  cartoon: ['Cartoon', 'Cartoons'],
  youtube: ['YouTube', 'YouTube'],
  podcast: ['Podcast', 'Podcasts'],
};

export type Author = { name: string; englishName: string };

export type Media = {
  author?: Author | null;
  mediaType: MediaType;
  seriesTitle: string | null;
  seriesPosition: number | null;
  season: number | null;
};

export type MediaFilter = {
  mediaType?: MediaType;
  series?: string;
  // Omitted selects every season. Null selects only episodes without one.
  season?: number | null;
  query?: string;
};

export function isPrint(type: MediaType) {
  return printTypes.some(key => key === type);
}

export function supportsSeasons(type: MediaType) {
  return type === 'show' || type === 'cartoon';
}

export function seasonParam(season?: number | null) {
  return season === undefined ? '' : season === null ? 'none' : String(season);
}

export function seasonLabel(season: number | null) {
  return season === null ? 'No season' : 'Season ' + season;
}

export function episodeLabel(season: number, episode: number) {
  return `S${season} E${episode}`;
}

function readSeason(raw: string | null) {
  if (raw === 'none') return null;
  if (raw && /^[1-9]\d*$/.test(raw) && Number(raw) <= 2147483647) return Number(raw);
  return undefined;
}

export function mediaFilter(url: URL | URLSearchParams): MediaFilter {
  const params = url instanceof URL ? url.searchParams : url;
  const type = mediaTypes.find((key) => key === params.get('media'));
  const series = params.get('series')?.trim();
  const query = params.get('q')?.trim();
  const season = series && type && supportsSeasons(type) ? readSeason(params.get('season')) : undefined;
  return {
    ...(type && { mediaType: type }),
    ...(series && type && { series }),
    ...(season !== undefined && { season }),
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

export function seriesDetailsHref(title: string, media: MediaType, language: string, personal: boolean, season?: number | null) {
  const params = new URLSearchParams(seriesParams(title, media, language, personal));
  if (season !== undefined) params.set('season', seasonParam(season));
  return '/library/details?' + params;
}

export function titleDetailsHref(id: string, collection: boolean, visibility: string) {
  if (collection) return '/library/details?collection=' + id;
  return visibility === 'official' ? '/library/' + id : '/library/details?text=' + id;
}

export function seriesUnit(type: MediaType, count: number) {
  const unit = isPrint(type) ? 'volume' : type === 'movie' ? 'movie' : type === 'youtube' ? 'video' : 'episode';
  return count === 1 ? unit : unit + 's';
}
