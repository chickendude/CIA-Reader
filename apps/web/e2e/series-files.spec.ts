import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';

async function epub(chapters: string[]) {
  const book = new JSZip();
  book.file('mimetype', 'application/epub+zip');
  book.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf" /></rootfiles></container>');
  const manifest = chapters.map((_, i) =>
    `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const spine = chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('');
  book.file('book.opf', `<package><metadata><dc:language>hi</dc:language></metadata>
    <manifest>${manifest}</manifest><spine>${spine}</spine></package>`);
  chapters.forEach((title, i) => book.file(`c${i}.xhtml`, `<html><body><h1>${title}</h1><p>यह एक कहानी है।</p></body></html>`));
  return book.generateAsync({ type: 'base64' });
}

test('Add media uses the official catalog language without a second selector or blur', async ({ page }) => {
  await page.goto('/official?language=ru', { waitUntil: 'networkidle' });
  const catalog = page.waitForRequest('/api/v1/library/media?scope=official&language=ru');
  await page.getByRole('button', { name: 'Add media' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add media' });
  await expect(dialog.getByLabel('Media type')).toBeVisible();
  await expect(dialog.getByLabel('Language')).toHaveCount(0);
  await expect(page.locator('.modal-back')).toHaveCSS('backdrop-filter', 'none');
  await catalog;
});

test('drops books into a series and preserves the order of each EPUB and its chapters', async ({ page, request }) => {
  const series = 'Books ' + randomUUID();
  const api = '/api/v1/library/media?scope=personal';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/library', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add media' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add media' });
  await expect(dialog.getByLabel('Language')).toHaveCount(0);
  await dialog.getByRole('radio', { name: 'Series' }).check();
  await dialog.getByLabel('Series name').fill(series);
  const zone = dialog.getByRole('region', { name: 'File drop zone' });
  await expect(zone).toContainText('Drop files here');
  await expect(zone).toContainText('TXT, EPUB, ZIP or PDF');
  await zone.evaluate((target, books) => {
    const dataTransfer = new DataTransfer();
    for (const [name, encoded] of books) {
      const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      dataTransfer.items.add(new File([bytes], name, { type: 'application/epub+zip' }));
    }
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
    }
  }, [
    ['Book 10.epub', await epub(['Beginning', 'Ending'])],
    ['Book 2.epub', await epub(['Solo'])],
  ] as const);
  await expect(dialog.getByLabel('Title for Book 10.epub')).toHaveValue('Book 10');
  await dialog.getByRole('button', { name: 'Move Book 10 up' }).press('Enter');
  await dialog.getByLabel('Title for Book 10.epub').fill('First book');
  const chooser = page.waitForEvent('filechooser');
  await zone.getByRole('button', { name: 'Add files' }).press('Enter');
  const zip = new JSZip().file('12.txt', 'एक कहानी').file('03.txt', 'दूसरी कहानी');
  await (await chooser).setFiles({
    name: 'Chapters.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }),
  });
  await expect(dialog.getByLabel('Title for 03.txt')).toHaveValue('03');
  try {
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'Broken.epub', mimeType: 'application/epub+zip', buffer: Buffer.from('invalid'),
    });
    await dialog.getByRole('button', { name: 'Add 5 titles' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Broken');
    const beforeRetry = await (await request.get(api + '&language=hi')).json();
    expect(beforeRetry).not.toContainEqual(expect.objectContaining({ seriesTitle: series }));
    await dialog.getByRole('button', { name: 'Remove Broken' }).click();
    const response = page.waitForResponse((r) => r.url().endsWith(api) && r.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Add 4 titles' }).click();
    const saved = await response;
    expect(saved.ok(), await saved.text()).toBe(true);
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('article').getByRole('heading')).toHaveText(['First book', 'Book 2', '03', '12']);
    const href = await page.getByRole('article').first().getByRole('link', { name: 'First book', exact: true }).getAttribute('href');
    const detail = await (await request.get('/api/v1' + href)).json();
    expect(detail.collection).toMatchObject({ visibility: 'private', mediaType: 'book' });
    expect(detail.items).toMatchObject([{ text: { title: 'Beginning' } }, { text: { title: 'Ending' } }]);
    await page.getByRole('link', { name: 'Details for ' + series }).press('Enter');
    await expect(page.getByRole('region', { name: 'Series statistics' })).toContainText('4 volumes');
    await expect(page.getByRole('table').locator('.row-link')).toHaveText(['First book', 'Book 2', '03', '12']);
    const overview = page.getByRole('region', { name: 'Series statistics' });
    await expect(overview.getByRole('heading', { name: series, level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to series' })).toHaveCount(0);
    await expect(overview.getByRole('link', { name: 'View series' })).toHaveCount(0);
    await expect(overview.getByRole('link', { name: '4 volumes' })).toHaveCount(0);
    const range = overview.getByRole('textbox', { name: 'Volumes' });
    await expect(range).toHaveAttribute('placeholder', 'filter volumes (1-10, 15, 17-20)');
    await range.pressSequentially('1-2, 4', { delay: 50 });
    await expect(overview.getByText('Updating…')).toHaveCount(0);
    await expect(overview.getByText('4 volumes', { exact: true })).toBeVisible();
    await expect(overview).toContainText('3 of 4 volumes');
    await expect(range).toBeFocused();
    await expect(page.getByRole('table').locator('.row-link')).toHaveText(['First book', 'Book 2', '12']);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(range).toHaveValue('1-2, 4');
    await range.fill('3-1');
    await expect(overview.getByRole('alert')).toContainText('smaller number first');
    await overview.getByRole('button', { name: 'Clear', exact: true }).press('Enter');
    await expect(page.getByRole('table').locator('.row-link')).toHaveCount(4);
    await expect(range).toBeFocused();
    await page.getByRole('link', { name: 'Details for First book' }).press('Enter');
    await expect(page.getByRole('region', { name: 'Title statistics' })).toContainText('2 parts');
    await expect(page.getByRole('link', { name: 'Open collection' })).toHaveAttribute('href', href!);
    await page.getByRole('link', { name: series, exact: true }).click();
    await page.getByRole('link', { name: 'Details for 03' }).press('Enter');
    await expect(page.getByRole('link', { name: 'Read', exact: true })).toHaveAttribute('href', /\/reader\//);
  } finally {
    const choices = await (await request.get(api + '&language=hi')).json();
    for (const item of choices) {
      if (item.seriesTitle === series) {
        await expect(await request.delete(`/api/v1/${item.collection ? 'collections' : 'texts'}/${item.id}`)).toBeOK();
      }
    }
  }
});

test('numbers uploaded files by series position and keeps individual edits when switching back', async ({ page, request }) => {
  const series = 'Cartoons ' + randomUUID();
  const api = '/api/v1/library/media?scope=personal&language=hi';
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/library', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add media' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add media' });
  await dialog.getByLabel('Media type').selectOption('cartoon');
  await dialog.locator('input[type=file]').setInputFiles(
    ['a.txt', 'b.txt', 'c.txt'].map(name => ({ name, mimeType: 'text/plain', buffer: Buffer.from('एक कहानी') })),
  );
  const individual = dialog.getByRole('radio', { name: 'Individual titles' });
  const numbered = dialog.getByRole('radio', { name: 'Numbered titles' });
  await dialog.getByLabel('Title for c.txt').fill('Pilot');
  await expect(numbered).toHaveCount(0);
  await dialog.getByRole('radio', { name: 'Series' }).check();
  await dialog.getByLabel('Series name').fill(series);
  await individual.press('ArrowRight');
  await expect(numbered).toBeChecked();
  await expect(dialog.getByLabel('Prefix')).toHaveValue('Episode');
  const previews = dialog.locator('.preview');
  await expect(previews.first()).toHaveText('Episode 1 a.txt');
  await dialog.getByLabel('Start at').fill('9');
  await dialog.getByRole('button', { name: 'Move Episode 11 up' }).press('Enter');
  await dialog.getByRole('button', { name: 'Remove Episode 9' }).press('Enter');
  await expect(previews).toHaveText(['Episode 9 c.txt', 'Episode 10 b.txt']);
  await numbered.press('ArrowLeft');
  await expect(dialog.getByLabel('Title for c.txt')).toHaveValue('Pilot');
  await individual.press('ArrowRight');
  await dialog.getByLabel('Prefix').fill('Part');
  await expect(previews).toHaveText(['Part 9 c.txt', 'Part 10 b.txt']);
  try {
    await dialog.getByRole('button', { name: 'Add 2 titles' }).press('Enter');
    await expect(dialog).toHaveCount(0);
    const choices = await (await request.get(api)).json();
    expect(choices).toEqual(expect.arrayContaining([
      expect.objectContaining({ seriesTitle: series, seriesPosition: 9, title: 'Part 9' }),
      expect.objectContaining({ seriesTitle: series, seriesPosition: 10, title: 'Part 10' }),
    ]));
  } finally {
    const choices = await (await request.get(api)).json();
    for (const item of choices) {
      if (item.seriesTitle === series) await expect(await request.delete('/api/v1/texts/' + item.id)).toBeOK();
    }
  }
});

test('adds seasons to one cartoon and switches between season and series statistics', async ({ page, request }) => {
  const series = 'Cartoon ' + randomUUID();
  const api = '/api/v1/library/media?scope=personal';
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/library', { waitUntil: 'networkidle' });
  const dialog = page.getByRole('dialog');
  const season = dialog.getByRole('spinbutton', { name: 'Season' });
  const picker = page.getByRole('combobox', { name: 'Season' });
  const cards = page.getByRole('article');
  try {
    for (const n of [1, 2, 3]) {
      await page.getByRole('button', { name: n === 1 ? 'Add media' : 'Add to series' }).press('Enter');
      if (n === 1) {
        await dialog.getByRole('radio', { name: 'Series' }).check();
        await expect(season).toHaveCount(0);
        await dialog.getByLabel('Media type').selectOption('cartoon');
        await dialog.getByLabel('Series name').fill(series);
      } else {
        await expect(season).toHaveValue(String(n - 1));
        await expect(dialog.getByLabel('Position')).toHaveValue('3');
      }
      await season.fill(String(n));
      await dialog.locator('input[type=file]').setInputFiles(['A', 'B'].map(letter => ({
        name: letter + n + '.txt', mimeType: 'text/plain', buffer: Buffer.from('एक कहानी'),
      })));
      await expect(dialog.getByLabel('Start at')).toHaveValue('1');
      await dialog.getByRole('button', { name: 'Add 2 titles' }).press('Enter');
      await expect(dialog).toHaveCount(0);
      await expect(picker).toHaveValue(String(n));
      await expect(cards.getByRole('heading')).toHaveText(['A' + n, 'B' + n]);
    }
    await cards.first().getByRole('button', { name: 'Actions for A3' }).press('Enter');
    await cards.first().getByRole('button', { name: 'Edit' }).press('Enter');
    await expect(season).toHaveValue('3');
    await season.fill('1');
    await expect(dialog.getByLabel('Position')).toHaveValue('3');
    await season.fill('3');
    await expect(dialog.getByLabel('Position')).toHaveValue('1');
    await dialog.getByRole('button', { name: 'Cancel' }).press('Enter');
    await picker.press('Home');
    await expect(cards).toHaveCount(6);
    await expect(cards.locator('.series span')).toHaveText(['S1 E1', 'S1 E2', 'S2 E1', 'S2 E2', 'S3 E1', 'S3 E2']);
    await page.getByRole('link', { name: 'Details for ' + series }).press('Enter');
    const overview = page.getByRole('region', { name: 'Series statistics' });
    await expect(overview).toContainText('6 episodes');
    await picker.selectOption('2');
    await expect(overview).toContainText('2 episodes');
    const rows = page.getByRole('table').locator('.row-link');
    await expect(rows).toHaveText(['A2', 'B2']);
    await overview.getByRole('textbox', { name: 'Episodes' }).fill('1');
    await expect(rows).toHaveText(['A2']);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(picker).toHaveValue('2');
    await expect(rows).toHaveText(['A2']);
    await picker.press('ArrowDown');
    await expect(rows).toHaveText(['A3', 'B3']);
    await expect(picker).toBeFocused();
    await expect(overview.getByRole('textbox', { name: 'Episodes' })).toHaveValue('');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  } finally {
    const choices = await (await request.get(api + '&language=hi')).json();
    for (const item of choices) {
      if (item.seriesTitle === series) await expect(await request.delete('/api/v1/texts/' + item.id)).toBeOK();
    }
  }
});

test('keeps gaps from subtitle filenames in both episode titles and saved positions', async ({ page, request }) => {
  const series = 'Cartoon ' + randomUUID();
  const api = '/api/v1/library/media?scope=personal&language=hi';
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/library', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add media' }).press('Enter');
  const dialog = page.getByRole('dialog');
  const upload = (numbers: number[], season = 1) => dialog.locator('input[type=file]').setInputFiles(numbers.map(n => ({
    name: 'Pokemon - S0' + season + 'E' + n + '.hi.srt',
    mimeType: 'text/plain',
    buffer: Buffer.from('1\n00:00:00,000 --> 00:00:01,000\nएक कहानी'),
  })));
  await dialog.getByLabel('Media type').selectOption('cartoon');
  await dialog.getByRole('radio', { name: 'Series' }).check();
  await dialog.getByLabel('Series name').fill(series);
  const previews = dialog.locator('.preview');
  const fromNames = dialog.getByRole('radio', { name: 'From filenames' });
  const numbered = dialog.getByRole('radio', { name: 'Numbered titles' });
  try {
    await upload([21, 18, 20]);
    await expect(dialog.getByLabel('Season', { exact: true })).toHaveValue('1');
    await expect(fromNames).toBeChecked();
    await numbered.check();
    await expect(previews).toHaveText([
      'Episode 18 Pokemon - S01E18.hi.srt',
      'Episode 20 Pokemon - S01E20.hi.srt',
      'Episode 21 Pokemon - S01E21.hi.srt',
    ]);
    await fromNames.press('ArrowRight');
    await dialog.getByLabel('Start at').fill('18');
    await expect(previews.nth(1)).toContainText('Episode 19');
    await dialog.getByRole('radio', { name: 'Sequential' }).press('ArrowLeft');
    await expect(dialog.getByLabel('Start at')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Remove Episode 18' }).press('Enter');
    await expect(previews.first()).toContainText('Episode 20');
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole('button', { name: 'Add 2 titles' }).press('Enter');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Add to series' }).press('Enter');
    await upload([18, 22]);
    await numbered.check();
    await dialog.getByRole('button', { name: 'Add 2 titles' }).press('Enter');
    await expect(dialog).toHaveCount(0);
    const cards = page.getByRole('article');
    await expect(cards.getByRole('heading')).toHaveText(['Episode 18', 'Episode 20', 'Episode 21', 'Episode 22']);
    await expect(cards.locator('.series span')).toHaveText(['S1 E18', 'S1 E20', 'S1 E21', 'S1 E22']);
    await page.getByRole('button', { name: 'Add to series' }).press('Enter');
    await upload([19, 22]);
    await dialog.getByRole('button', { name: 'Add 2 titles' }).press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('Episode 22');
    await dialog.getByRole('button', { name: 'Cancel' }).press('Enter');
    await expect(cards).toHaveCount(4);
    await page.getByRole('button', { name: 'Add to series' }).press('Enter');
    const season = dialog.getByLabel('Season', { exact: true });
    await expect(season).toHaveValue('1');
    await upload([12], 2);
    await expect(season).toHaveValue('2');
    await season.fill('3');
    await upload([14], 2);
    await expect(season).toHaveValue('3');
    await dialog.getByRole('button', { name: 'Cancel' }).press('Enter');
  } finally {
    for (const item of await (await request.get(api)).json()) {
      if (item.seriesTitle === series) await expect(await request.delete('/api/v1/texts/' + item.id)).toBeOK();
    }
  }
});
