import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

test('recent cards keep their desktop width on refresh before JavaScript starts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/library', { waitUntil: 'networkidle' });
  const recent = page.getByRole('region', { name: 'Recent books' });
  const card = recent.locator('.lib-card-wrap').first();
  const width = async () => card.evaluate(el => el.getBoundingClientRect().width);
  const initial = await width();
  expect(initial).toBeGreaterThanOrEqual(200);
  expect(initial).toBeLessThan(260);

  await page.route('**/*', route =>
    route.request().resourceType() === 'script' ? route.abort() : route.continue(),
  );
  await page.reload();
  expect(await width()).toBeCloseTo(initial, 0);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await width()).toBeCloseTo((await recent.boundingBox())!.width, 0);
});

test('a chapter book has one linked cover title and can be renamed with the keyboard', async ({
  page, request,
}) => {
  const title = `Library test ${randomUUID()}`;
  const created = await request.post('/api/v1/collections', {
    data: { title, language: 'hi', kind: 'chapter_book' },
  });
  await expect(created).toBeOK();
  const { collection } = await created.json();
  const path = `/collections/${collection.id}`;
  try {
    await page.goto('/library', { waitUntil: 'networkidle' });
    const card = page.locator('.lib-card-wrap').filter({ has: page.locator(`a[href="${path}"]`) });
    await expect(card.getByText(title, { exact: true })).toHaveCount(1);
    const cover = card.locator('.lib-cover');
    const link = cover.getByRole('link', { name: title, exact: true });
    const menu = cover.getByRole('button', { name: `Actions for ${title}` });
    const progress = cover.getByRole('progressbar', { name: 'Reading progress' });
    await expect(link).toBeVisible();
    await expect(progress).toHaveText('0% read');
    await expect(progress).toHaveAttribute('aria-valuenow', '0');
    const label = link.locator('.title-text');
    await expect(label).toHaveCSS('text-overflow', 'ellipsis');
    expect(await label.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    const [coverBox, titleBox, menuBox, barBox] = await Promise.all(
      [cover, link, menu, progress].map(el => el.boundingBox()),
    );
    expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(menuBox!.x);
    expect(Math.abs(titleBox!.y + titleBox!.height / 2 - menuBox!.y - menuBox!.height / 2)).toBeLessThan(1);
    expect(barBox!.y).toBeGreaterThanOrEqual(menuBox!.y + menuBox!.height);
    expect(barBox!.width).toBeCloseTo(coverBox!.width);
    await expect(card).not.toContainText(/chapter[ _]book|\d+ chapters?\b/i);

    const tip = card.getByRole('tooltip');
    await card.getByRole('link', { name: 'Details for ' + title }).hover();
    await expect(tip).toHaveText('Details');
    await menu.hover();
    await expect(tip).toHaveText('Actions');
    await menu.press('Enter');
    await expect(tip).toHaveCount(0);
    await card.getByRole('button', { name: 'Edit', exact: true }).press('Enter');
    const input = page.getByRole('textbox', { name: 'Title', exact: true });
    await expect(input).toBeFocused();
    const edit = page.getByRole('dialog', { name: 'Edit' });
    await expect(edit.getByLabel('Language')).toHaveCount(0);
    await expect(edit.getByLabel('Media type')).toHaveValue('book');
    const newTitle = `नया नाम ${collection.id}`;
    await input.fill(newTitle);
    await input.press('Enter');
    await expect(card.getByRole('link', { name: newTitle, exact: true })).toBeVisible();
    await page.reload({ waitUntil: 'networkidle' });
    await card.getByRole('link', { name: newTitle, exact: true }).press('Enter');
    await expect(page.getByRole('heading', { name: newTitle, exact: true })).toBeVisible();
    await expect(page.locator('.cd-meta')).not.toContainText(/chapter[ _]book/i);

    await page.getByRole('button', { name: `Actions for ${newTitle}` }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await input.fill('Discard this edit');
    await input.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: newTitle, exact: true })).toBeVisible();
  } finally {
    await expect(await request.delete(`/api/v1/collections/${collection.id}`)).toBeOK();
  }
});

test('personal catalog filters independently of a single row of recent books', async ({ page, request }) => {
  const series = 'Personal ' + randomUUID();
  const api = '/api/v1/library/media?scope=personal';
  const ids: string[] = [];
  try {
    for (const number of [1, 2]) {
      const response = await request.post(api, { multipart: {
        batch: JSON.stringify({
          language: 'hi', mediaType: 'podcast', seriesTitle: series, start: number,
          items: [{ kind: 'paste', title: series + ' ' + number }],
        }),
        body: 'यह एक कहानी है।',
      } });
      await expect(response).toBeOK();
      const choices = await (await request.get(api + '&language=hi')).json();
      ids.push(choices.find((choice: { title: string }) => choice.title === series + ' ' + number).id);
    }
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto('/library?limit=1', { waitUntil: 'networkidle' });
    const row = page.getByRole('region', { name: 'Recent books' });
    const links = row.getByRole('link').filter({ hasText: series });
    await expect(links).toHaveCount(2);
    const tops = await links.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
    expect(tops[0]).toBe(tops[1]);
    await row.getByRole('button', { name: 'Next recent books' }).press('Enter');
    await expect(links.nth(1)).toBeInViewport({ ratio: 0.95 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

    const media = page.getByRole('navigation', { name: 'Media type' });
    await media.getByRole('link', { name: 'Podcasts' }).press('Enter');
    await expect(page).toHaveURL(/media=podcast/);
    const search = page.getByRole('searchbox', { name: 'Search titles and series' });
    await search.fill(series + ' 2');
    await expect(page.getByText('1 title', { exact: true })).toBeVisible();
    await expect(search).toBeFocused();
    await search.fill('');
    await expect(page).not.toHaveURL(/[?&]q=/);
    await search.fill(series);
    await search.press('Enter');
    await expect(page.getByText('2 titles', { exact: true })).toBeVisible();
    const sort = page.getByLabel('Sort titles by');
    const result = page.getByRole('article');
    await sort.selectOption('title');
    await expect(page).toHaveURL(/sort=title/);
    await expect(result).toContainText(series + ' 1');
    await page.getByRole('button', { name: 'Sort descending' }).press('Enter');
    await expect(result).toContainText(series + ' 2');
    await page.getByRole('link', { name: 'Next', exact: true }).click();
    await expect(result).toContainText(series + ' 1');
    await expect(search).toHaveValue(series);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(sort).toHaveValue('title');
    await page.getByRole('button', { name: 'Sort ascending' }).press('Enter');
    await expect(page).not.toHaveURL(/offset=/);
    await expect(result).toContainText(series + ' 1');
    await sort.selectOption('recent');
    await expect(result).toContainText(series + ' 2');
    await page.getByRole('link', { name: 'Next', exact: true }).click();
    await expect(result).toContainText(series + ' 1');
    await media.getByRole('link', { name: 'Movies' }).click();
    await expect(page.getByText('No matching titles.')).toBeVisible();
    await expect(links).toHaveCount(2);
    const allMedia = media.getByRole('link', { name: 'All', exact: true });
    await allMedia.click();
    await expect(allMedia).toHaveAttribute('aria-current', 'page');
    await page.getByRole('radio', { name: 'Series', exact: true }).check();
    await expect(result.getByRole('link', { name: /View series/ })).toHaveCount(0);
    await result.getByRole('link', { name: 'Details for ' + series, exact: true }).press('Enter');
    await expect(page).toHaveURL(/\/library\/details\?.*catalog=personal/);
    await expect(page.getByRole('heading', { name: series, exact: true })).toBeVisible();
    await expect(page.getByRole('table').locator('.row-link')).toHaveText([series + ' 1', series + ' 2']);
    await page.goBack();
    await page.getByRole('radio', { name: 'Titles', exact: true }).check();
    await result.getByRole('link', { name: /#[12]$/ }).click();
    await expect(result).toContainText(series + ' 1');
    await expect(page).toHaveURL(/\/library\?.*tab=your/);
    await page.getByRole('button', { name: 'Add to series' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Series name')).toHaveValue(series);
    await expect(dialog.getByLabel('Position')).toHaveValue('3');
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await result.getByRole('button', { name: 'Actions for ' + series + ' 1' }).press('Enter');
    await expect(result.getByRole('button', { name: /Rename|Media and series/ })).toHaveCount(0);
    await result.getByRole('button', { name: 'Edit', exact: true }).press('Enter');
    const title = dialog.getByRole('textbox', { name: 'Title', exact: true });
    await expect(title).toHaveValue(series + ' 1');
    await expect(dialog.getByLabel('Language')).toHaveCount(0);
    const mediaType = dialog.getByLabel('Media type');
    await expect(mediaType).toHaveValue('podcast');
    const [titleBox, mediaBox] = await Promise.all([title.boundingBox(), mediaType.boundingBox()]);
    expect(titleBox!.y).toBeCloseTo(mediaBox!.y, 0);
    expect(titleBox!.x + titleBox!.width).toBeLessThan(mediaBox!.x);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(dialog.getByLabel('Series name')).toHaveValue(series);
    await expect(dialog.getByLabel('Position')).toHaveValue('1');
    const renamed = 'Changed ' + series;
    await title.fill(renamed);
    await dialog.getByLabel('Position').fill('2');
    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    await save.press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('already in use');
    await expect(title).toHaveValue(renamed);
    await dialog.getByLabel('Media type').selectOption('show');
    await dialog.getByLabel('Series name').fill(series + ' TV');
    await dialog.getByLabel('Position').fill('4');
    await save.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(row.getByRole('link', { name: renamed, exact: true })).toBeVisible();
    await page.goto('/library/all?q=' + encodeURIComponent(renamed), { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Actions for ' + renamed }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(title).toHaveValue(renamed);
    await expect(dialog.getByLabel('Media type')).toHaveValue('show');
    await expect(dialog.getByLabel('Series name')).toHaveValue(series + ' TV');
    await expect(dialog.getByLabel('Position')).toHaveValue('4');
    await expect(dialog.getByLabel('Language')).toHaveCount(0);
    await expect(dialog).toBeInViewport({ ratio: 1 });
  } finally {
    for (const id of ids) await expect(await request.delete('/api/v1/texts/' + id)).toBeOK();
  }
});
