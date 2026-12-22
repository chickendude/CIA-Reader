import { expect, it } from 'vitest';
import { filenameEpisodes } from './media-files';

it('keeps episode numbers aligned with the files, including gaps and language suffixes', () => {
  expect(filenameEpisodes([
    'Pokemon - S01E20.hi.srt', 'Pokemon - s01e018.hi.srt', 'Pokemon Episode 21.vtt',
    'Pokemon - 1x23.txt', 'Pokemon - Ep. 25.srt', 'E27.srt',
  ])).toEqual({ season: 1, positions: [20, 18, 21, 23, 25, 27], error: '' });
});

it('does not treat dates or resolutions as episodes', () => {
  expect(filenameEpisodes(['Show 2024.1080p.hi.srt', 'Video 1920x1080.txt', 'Intro.txt'])).toBeNull();
});

it('flags incomplete, duplicate or mixed-season batches', () => {
  expect(filenameEpisodes(['S01E20.srt', 'Special.srt'])?.error).toContain('Special.srt');
  expect(filenameEpisodes(['S01E20.srt', 'S01E020.hi.srt'])?.error).toContain('more than once');
  expect(filenameEpisodes(['S01E20.srt', 'S02E01.srt'])?.error).toContain('one season');
  expect(filenameEpisodes(['S01E00.srt'])?.error).toContain('positive');
});
