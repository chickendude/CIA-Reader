import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

test('reviews a series in order and keeps each result linked to its own episode', async ({ page }) => {
  const db = postgres(process.env.DATABASE_URL ?? 'postgres://ciareader:ciareader@localhost:5432/ciareader');
  const series = 'Review ' + randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  try {
    for (const [i, id] of ids.entries()) {
      await db`INSERT INTO texts (id, owner_id, title, source_type, language, media_type, series_title, series_position, status)
        SELECT ${id}, id, ${'Episode ' + (i + 1)}, 'paste', 'ru', 'podcast', ${series}, ${i + 1}, 'ready'
        FROM users WHERE email='crush@test.local'`;
      const word = i === 2 ? 'вьюгинка' : 'снежинка';
      const chapter = randomUUID();
      await db`INSERT INTO text_chapters (id, text_id, idx, body) VALUES (${chapter},${id},0,${word.repeat(12)})`;
      await db`INSERT INTO text_tokens (chapter_id,idx,surface,is_word,is_oov)
        SELECT ${chapter},i,${word},true,true FROM generate_series(0,11) i`;
    }
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/moderation/russian?textId=' + ids[1] + '&returnTo=%2Fdictionary%2Fru&status=unparsed', { waitUntil: 'networkidle' });
    const rows = page.getByRole('article');
    await expect(rows).toHaveCount(12);
    await page.getByRole('radio', { name: 'Series' }).press('Space');
    await expect(page).toHaveURL(/view=series/);
    await expect(rows).toHaveCount(20);
    await expect(page.locator('summary[aria-label^="Series"]')).toContainText('3 episodes');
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
    await page.getByRole('searchbox', { name: 'Word' }).fill('вьюг');
    await expect(rows).toHaveCount(12);
    await expect(page).toHaveURL(/view=series.*status=unparsed.*q=/);
    await expect(summary).toContainText('12');
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByRole('radio', { name: 'Series' })).toBeChecked();
    await expect(rows.first().getByText('Episode 3')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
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
