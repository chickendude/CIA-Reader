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

test('drops books into a series and preserves the order of each EPUB and its chapters', async ({ page, request }) => {
  const series = 'Books ' + randomUUID();
  const api = '/api/v1/library/media?scope=personal';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/library', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add media' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add media' });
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
