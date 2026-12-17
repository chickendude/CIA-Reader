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

export function mediaFilter(url: URL): MediaFilter {
  const type = mediaTypes.find((key) => key === url.searchParams.get('media'));
  const series = url.searchParams.get('series')?.trim();
  const query = url.searchParams.get('q')?.trim();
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

export const maxBatch = 100;
export const maxBatchBytes = 50_000_000;
