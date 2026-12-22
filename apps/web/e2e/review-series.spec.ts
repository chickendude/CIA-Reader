import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

async function addWords(db: postgres.Sql, textId: string, word: string, count: number) {
  const chapter = randomUUID();
  await db`INSERT INTO text_chapters (id, text_id, idx, body) VALUES (${chapter},${textId},0,${word.repeat(count)})`;
  await db`INSERT INTO text_tokens (chapter_id,idx,surface,is_word,is_oov)
    SELECT ${chapter},i,${word},true,true FROM generate_series(0,${count - 1}::int) i`;
}

test('reviews a series in order and keeps each result linked to its own episode', async ({ page }) => {
  const db = postgres(process.env.DATABASE_URL ?? 'postgres://ciareader:ciareader@localhost:5432/ciareader');
  const series = 'Review ' + randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  try {
    for (const [i, id] of ids.entries()) {
      await db`INSERT INTO texts (id, owner_id, title, source_type, language, media_type, series_title, series_position, status)
        SELECT ${id}, id, ${'Episode ' + (i + 1)}, 'paste', 'ru', 'podcast', ${series}, ${i + 1}, 'ready'
        FROM users WHERE email='crush@test.local'`;
      await addWords(db, id, i === 2 ? 'вьюгинка' : 'снежинка', 12);
    }
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/moderation/russian?textId=' + ids[1] + '&returnTo=%2Fdictionary%2Fru&status=unparsed', { waitUntil: 'networkidle' });
    const rows = page.getByRole('article');
    await expect(rows).toHaveCount(12);
    await page.getByRole('radio', { name: 'Series' }).press('Space');
    await expect(page).toHaveURL(/view=series/);
    await expect(rows).toHaveCount(20);
    await expect(page.getByRole('combobox', { name: 'Series' })).toHaveValue(series + ' (3 episodes)');
    const summary = page.locator('summary[aria-label^="Review status"]');
    await expect(summary).toContainText('36');
    await expect(page.getByText('Page 1 of 2')).toBeVisible();
    const status = page.getByRole('navigation', { name: 'Review status' });
    await summary.click();
    await status.getByRole('link', { name: /^Uncertain/ }).click();
    await expect(page).toHaveURL(/view=series.*status=uncertain/);
    await expect(page.getByText('No occurrences match this filter.')).toBeVisible();
    await summary.click();
    await expect(status.getByRole('link', { name: /^Unparsed/ })).toContainText('36');
    await status.getByRole('link', { name: /^Unparsed/ }).click();
    await expect(rows).toHaveCount(20);
    await expect(rows.first().getByText('Episode 1')).toBeVisible();
    await expect(rows.last().getByRole('link', { name: 'Read context' })).toHaveAttribute('href', new RegExp('/reader/' + ids[1]));
    await expect(rows.last().getByRole('link', { name: 'Find dictionary entry' })).toHaveAttribute('href', new RegExp('textId=' + ids[1]));
    await page.getByRole('link', { name: 'Next', exact: true }).click();
    await expect(rows).toHaveCount(16);
    await expect(summary).toContainText('36');
    await expect(rows.last().getByText('Episode 3')).toBeVisible();
    const episode = page.getByRole('combobox', { name: 'Episode' });
    await expect(episode).toHaveAttribute('placeholder', 'All episodes');
    await episode.press('End');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp('episode=' + ids[2]));
    await expect(page).not.toHaveURL(/offset=/);
    await expect(episode).toHaveValue(series + ' / #3 Episode 3');
    await expect(rows).toHaveCount(12);
    await expect(summary).toContainText('12');
    await expect(page.getByRole('button', { name: 'AI check episode' })).toBeVisible();
    await page.getByRole('button', { name: 'Reprocess', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Reprocess episode' })).toContainText('Episode 3');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('searchbox', { name: 'Word' }).fill('вьюг');
    await expect(rows).toHaveCount(12);
    await expect(page).toHaveURL(/view=series.*status=unparsed.*q=/);
    await expect(summary).toContainText('12');
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByRole('radio', { name: 'Series' })).toBeChecked();
    await expect(episode).toHaveValue(series + ' / #3 Episode 3');
    await expect(rows.first().getByText('Episode 3')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.getByRole('button', { name: 'Clear episode' }).press('Enter');
    await expect(episode).toHaveAttribute('placeholder', 'All episodes');
    await expect(page).not.toHaveURL(/episode=/);
    await page.getByRole('radio', { name: 'Titles' }).press('Space');
    await expect(page).not.toHaveURL(/view=series/);
    await expect(page).toHaveURL(new RegExp('textId=' + ids[1]));
    await expect(rows).toHaveCount(0);
    await expect(page.getByRole('searchbox', { name: 'Word' })).toHaveValue('вьюг');
  } finally {
    await db`DELETE FROM texts WHERE id IN ${db(ids)}`;
    await db.end();
  }
});

test('filters the dictionary Review tab by series and then episode', async ({ page }) => {
  const db = postgres(process.env.DATABASE_URL ?? 'postgres://ciareader:ciareader@localhost:5432/ciareader');
  const series = 'Workshop ' + randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  try {
    for (const [i, id] of ids.entries()) {
      await db`INSERT INTO texts (id, owner_id, title, source_type, language, media_type, series_title, season, series_position, status)
        SELECT ${id}, id, ${'Opening ' + i}, 'paste', 'hi', ${i === 2 ? 'cartoon' : 'show'}, ${i === 2 ? series + ' other' : series}, ${i + 1}, 1, 'ready'
        FROM users WHERE email='crush@test.local'`;
      await addWords(db, id, 'कथाकल्पना', i + 1);
    }
    await page.setViewportSize({ width: 360, height: 740 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/dictionary/hi?textId=' + ids[2], { waitUntil: 'networkidle' });
    await page.getByRole('navigation', { name: 'Workshop views' }).getByRole('button', { name: /Review/ }).click();
    const group = page.getByRole('combobox', { name: 'Review series' });
    const episode = page.getByRole('combobox', { name: 'Review episode' });
    const book = page.getByRole('combobox', { name: 'Review book' });
    const options = page.getByRole('listbox').getByRole('option');
    await expect(book).toHaveValue(series + ' other / S3 E1 Opening 2');
    await expect(group).toHaveValue('');
    await expect(group).toHaveAttribute('placeholder', 'All series');
    await group.click();
    await expect(options.filter({ hasText: 'All series' })).toHaveCount(0);
    await expect(options.filter({ hasText: series })).toHaveCount(2);
    await group.fill(series.toLowerCase());
    await expect(options).toHaveCount(2);
    async function checkTruncation(fullText: string) {
      const longLabel = options.first().locator('bdi');
      await expect(longLabel).toHaveAttribute('title', fullText);
      await expect(longLabel.locator('span').last()).toHaveText(fullText.slice(-3));
      expect(await longLabel.evaluate(label => {
        const prefix = label.firstElementChild!;
        const suffix = label.lastElementChild!;
        return prefix.scrollWidth > prefix.clientWidth && getComputedStyle(prefix).textOverflow === 'ellipsis'
          && prefix.getBoundingClientRect().top === suffix.getBoundingClientRect().top
          && suffix.getBoundingClientRect().right <= label.getBoundingClientRect().right + 1;
      })).toBe(true);
    }
    await checkTruncation(series);
    await options.first().click();
    await episode.click();
    await expect(options).toHaveText([series + ' / S1 E1 Opening 0', series + ' / S2 E1 Opening 1']);
    await expect(episode).not.toHaveAttribute('title');
    await checkTruncation(series + ' / S1 E1 Opening 0');
    const row = page.locator('aside .results button').filter({ hasText: 'कथाकल्पना' });
    await expect(row).toContainText('3');
    await expect(page.getByRole('combobox', { name: 'Example book' }).locator('option')).toHaveCount(2);
    await episode.fill('s2');
    await expect(options).toHaveText([series + ' / S2 E1 Opening 1']);
    await episode.press('Enter');
    await expect(row).toContainText('2');
    await expect(page.getByRole('link', { name: 'View in text' })).toHaveAttribute('href', new RegExp('/reader/' + ids[1]));
    await page.getByRole('combobox', { name: 'Review type' }).selectOption('unresolved');
    await page.getByRole('searchbox', { name: 'Search words' }).fill('कथा');
    await expect(page).toHaveURL(new RegExp('series=' + ids[0] + '.*episode=' + ids[1]));
    await page.reload({ waitUntil: 'networkidle' });
    await expect(episode).toHaveValue(series + ' / S2 E1 Opening 1');
    await expect(row).toContainText('2');
    await expect(page.getByRole('link', { name: 'Book review' })).toHaveAttribute('href', new RegExp('view=series&episode=' + ids[1]));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.goto('/dictionary/hi?view=review', { waitUntil: 'networkidle' });
    await expect(episode).toHaveValue(series + ' / S2 E1 Opening 1');
    await expect(row).toContainText('2');
    await episode.click();
    await expect(options).toHaveCount(2);
    await episode.fill('no such episode');
    await expect(options).toHaveText(['No matches']);
    await episode.press('Escape');
    await expect(episode).toHaveValue(series + ' / S2 E1 Opening 1');
    await group.fill(series + ' other');
    await group.press('Enter');
    await expect(episode).toHaveAttribute('placeholder', 'All episodes');
    await expect(row).toContainText('3');
    await page.getByRole('button', { name: 'Clear series' }).click();
    await expect(group).toHaveValue('');
    await expect(group).toHaveAttribute('placeholder', 'All series');
    await expect(book).toHaveValue('');
    await expect(book).toHaveAttribute('placeholder', 'All titles');
    await book.click();
    await expect(options.filter({ hasText: 'All titles' })).toHaveCount(0);
    await book.press('Escape');
    await expect(row).toContainText('6');
    const shows = page.getByRole('group', { name: 'Media type' }).getByRole('button', { name: 'TV shows' });
    await shows.click();
    await expect(shows).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/media=show/);
    await expect(page.getByRole('link', { name: 'Book review' })).toHaveAttribute('href', /&media=show/);
    await expect(row).toContainText('3');
    await group.click();
    await expect(options.filter({ hasText: series })).toHaveCount(1);
    await expect(options.filter({ hasText: series }).getByRole('img', { name: 'TV show' })).toBeVisible();
    await group.press('Escape');
    await shows.click();
    await expect(row).toContainText('6');
    await book.fill('opening 0');
    await book.press('Enter');
    await expect(row).toContainText('1');
    await expect(page).not.toHaveURL(/series=|episode=/);
    await page.getByRole('button', { name: 'Clear title' }).click();
    await expect(book).toHaveValue('');
    await expect(row).toContainText('6');
  } finally {
    await db`DELETE FROM texts WHERE id IN ${db(ids)}`;
    await db.end();
  }
});

test('keeps the selected episode through pagination and resets it for another series', async ({ page }) => {
  const db = postgres(process.env.DATABASE_URL ?? 'postgres://ciareader:ciareader@localhost:5432/ciareader');
  const series = 'Show ' + randomUUID();
  const other = 'Other ' + randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  try {
    for (const [i, id] of ids.entries()) {
      await db`INSERT INTO texts (id, owner_id, title, source_type, language, media_type, series_title, season, series_position, status)
        SELECT ${id}, id, 'Premiere', 'paste', 'hi', 'show', ${i === 2 ? other : series}, ${i === 0 ? 2 : 1}, 1, 'ready'
        FROM users WHERE email='crush@test.local'`;
      await addWords(db, id, 'कहानी', i === 0 ? 22 : 1);
    }
    await page.goto('/moderation/hindi?view=series&textId=' + ids[1], { waitUntil: 'networkidle' });
    const episode = page.getByRole('combobox', { name: 'Episode' });
    await episode.click();
    const options = page.getByRole('listbox', { name: 'Episode' }).getByRole('option');
    await expect(options).toHaveText([/S1 E1/, /S2 E1/]);
    await options.last().click();
    await expect(episode).toHaveValue(series + ' / S2 E1 Premiere');
    await page.locator('summary[aria-label^="Review status"]').click();
    await page.getByRole('link', { name: /^Unparsed/ }).click();
    await expect(page).toHaveURL(/status=unparsed/);
    await page.getByRole('link', { name: 'Next', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('episode=' + ids[0] + '.*offset=20'));
    const rows = page.getByRole('article');
    await expect(rows).toHaveCount(2);
    await expect(rows.last().getByRole('link', { name: 'Read context' })).toHaveAttribute('href', new RegExp('/reader/' + ids[0]));
    await page.getByRole('combobox', { name: 'Series' }).fill(other);
    await page.getByRole('option', { name: new RegExp(other) }).click();
    await expect(episode).toHaveAttribute('placeholder', 'All episodes');
    await expect(page).not.toHaveURL(/episode=|offset=/);
    await expect(rows).toHaveCount(1);
    await rows.first().getByRole('link', { name: 'Premiere' }).click();
    await expect(page).toHaveURL(new RegExp('episode=' + ids[2]));
  } finally {
    await db`DELETE FROM texts WHERE id IN ${db(ids)}`;
    await db.end();
  }
});
