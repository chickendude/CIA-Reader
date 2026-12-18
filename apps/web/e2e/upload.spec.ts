import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';

const txt = (name: string, body = 'यह एक कहानी है।') => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(body),
});

test('uploads an ordered batch and retries from the failed file', async ({ page, request }) => {
  const title = `Batch ${randomUUID()}`;
  const created = await request.post('/api/v1/collections', {
    data: { title, language: 'hi', kind: 'chapter_book', mediaType: 'show' },
  });
  await expect(created).toBeOK();
  const { collection } = await created.json();
  const path = `/collections/${collection.id}`;
  try {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(path, { waitUntil: 'networkidle' });
    await page.getByRole('link', { name: 'Upload files' }).press('Enter');
    await expect(page.getByRole('combobox', { name: 'Collection' })).toHaveValue(title);
    const media = page.getByLabel('Media type');
    await expect(media).toHaveValue('show');
    await expect(media.locator('option')).toHaveText(['Book', 'Movie', 'TV show', 'Cartoon', 'YouTube', 'Podcast']);
    await media.selectOption('cartoon');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Choose files' }).press('Enter');
    const zip = new JSZip().file('B.txt', 'दूसरा').file('A.txt', 'पहला');
    await (await chooser).setFiles([
      txt('Start.txt'),
      { name: 'Book.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) },
      txt('End.TXT'),
      txt('Remove.txt'),
    ]);
    await page.getByRole('button', { name: 'Remove Remove.txt' }).press('Enter');
    await page.getByRole('textbox', { name: 'Title for Start.txt' }).fill('Introduction');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.route('**/upload?/zip', (route) => route.abort(), { times: 1 });
    await page.getByRole('button', { name: 'Upload 3 files' }).press('Enter');
    await expect(page.getByText('Uploaded', { exact: true })).toHaveCount(1);
    await expect(media).toBeDisabled();
    await page.getByRole('button', { name: 'Retry upload' }).press('Enter');
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('listitem').getByRole('link')).toHaveText(['Introduction', 'A', 'B', 'End']);

    await page.getByRole('link', { name: 'Upload files' }).press('Enter');
    await expect(media).toHaveValue('show');
    await page.getByRole('region', { name: 'File drop zone' }).evaluate((zone) => {
      const dataTransfer = new DataTransfer();
      for (const name of ['Extra.txt', 'Last.txt', 'Unknown.jpg']) {
        dataTransfer.items.add(new File(['एक और पाठ'], name));
      }
      zone.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }));
    });
    await expect(page.getByRole('alert')).toContainText('Unknown.jpg');
    await page.getByRole('button', { name: 'Upload 2 files' }).press('Enter');
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('listitem').getByRole('link')).toHaveText([
      'Introduction', 'A', 'B', 'End', 'Extra', 'Last',
    ]);
    const saved = await (await request.get(`/api/v1${path}`)).json();
    expect(saved.collection.mediaType).toBe('show');
    expect(saved.items.map((item: { text: { mediaType: string } }) => item.text.mediaType)).toEqual([
      'cartoon', 'cartoon', 'cartoon', 'cartoon', 'show', 'show',
    ]);
  } finally {
    await expect(await request.delete(`/api/v1${path}`)).toBeOK();
  }
});

test('creates one collection for a batch and resumes a PDF on the failed page', async ({ page, request }) => {
  const title = `New batch ${randomUUID()}`;
  await page.setContent('<p>First page with enough embedded text for automatic detection.</p><p style="break-before: page">Second page.</p>');
  const pdf = await page.pdf();
  await page.goto('/upload', { waitUntil: 'networkidle' });
  const pages: string[] = [];
  let begins = 0;
  const textId = randomUUID();
  await page.route('**/api/v1/texts/pdf/begin', (route) => {
    expect(route.request().postDataJSON().mediaType).toBe('podcast');
    begins++;
    return route.fulfill({ json: { id: textId } });
  });
  await page.route(`**/api/v1/texts/${textId}/pages/*`, (route) => {
    pages.push(route.request().url().split('/').pop()!);
    if (pages.length === 2) return route.fulfill({ status: 400, json: { message: 'Page rejected' } });
    return route.fulfill({ status: 201, json: {} });
  });
  await page.route('**/api/v1/collections/*/items', (route) => {
    expect(route.request().postDataJSON()).toEqual({ textId });
    return route.fulfill({ status: 201, json: {} });
  });

  await page.locator('input[type=file]').setInputFiles([
    txt('First.txt'), { name: 'Second.pdf', mimeType: 'application/pdf', buffer: pdf },
  ]);
  const picker = page.getByRole('combobox', { name: 'Collection' });
  await expect(page.getByLabel('Media type')).toHaveValue('book');
  await page.getByLabel('Media type').selectOption('podcast');
  await picker.fill(title);
  await page.getByRole('option', { name: `Create “${title}”` }).click();
  await page.getByLabel('English title').fill('Modern stories');
  await page.getByLabel('Romanized title').fill('Ādhunik kahāniyā̃');
  const created = page.waitForResponse('**/api/v1/collections');
  await page.getByRole('button', { name: 'Upload 2 files' }).click();
  const { collection } = await (await created).json();
  const path = `/collections/${collection.id}`;
  try {
    expect(collection).toMatchObject({ title, mediaType: 'podcast', englishTitle: 'Modern stories', romanizedTitle: 'Ādhunik kahāniyā̃' });
    await expect(page.getByText('Page rejected')).toBeVisible();
    await expect(picker).toBeDisabled();
    await page.getByRole('button', { name: 'Retry upload' }).click();
    await expect(page).toHaveURL(path);
    expect(begins).toBe(1);
    expect(pages).toEqual(['0', '1', '1']);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByRole('listitem').getByRole('link')).toHaveText(['First']);
  } finally {
    const { items } = await (await request.get(`/api/v1${path}`)).json();
    for (const item of items) {
      await expect(await request.delete(`/api/v1/texts/${item.text.id}`)).toBeOK();
    }
    await expect(await request.delete(`/api/v1${path}`)).toBeOK();
  }
});

test('keeps single text files editable and supports pasting into a collection', async ({ page, request }) => {
  const title = `Pasted text ${randomUUID()}`;
  const created = await request.post('/api/v1/collections', {
    data: { title, language: 'hi', kind: 'chapter_book' },
  });
  await expect(created).toBeOK();
  const { collection } = await created.json();
  const path = `/collections/${collection.id}`;
  try {
    await page.goto('/upload', { waitUntil: 'networkidle' });
    const picker = page.getByRole('combobox', { name: 'Collection' });
    await picker.fill(title);
    await picker.press('ArrowDown');
    await picker.press('Enter');
    await expect(picker).toHaveValue(title);
    await page.locator('input[type=file]').setInputFiles(txt('Sample.txt', 'नमस्ते'));
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Sample');
    const editor = page.getByRole('textbox', { name: 'Text', exact: true });
    await expect(editor).toHaveValue('नमस्ते');
    await editor.fill('सुप्रभात');
    await page.getByLabel('Media type').selectOption('youtube');
    await page.getByRole('button', { name: 'Treat as paste' }).press('Enter');
    await expect(page.getByRole('textbox', { name: 'Paste text' })).toHaveValue('सुप्रभात');
    await page.getByRole('button', { name: 'Upload text' }).press('Enter');
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('listitem').getByRole('link')).toHaveText(['Sample']);
    const saved = await (await request.get(`/api/v1${path}`)).json();
    expect(saved.items[0].text.mediaType).toBe('youtube');
  } finally {
    await expect(await request.delete(`/api/v1${path}`)).toBeOK();
  }
});

test('finds a collection by all three titles after renaming it', async ({ page, request }) => {
  const title = `कहानियाँ ${randomUUID()}`;
  const response = await request.post('/api/v1/collections', { data: { title, language: 'hi' } });
  await expect(response).toBeOK();
  const { collection } = await response.json();
  const path = `/collections/${collection.id}`;
  try {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(path, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: `Actions for ${title}` }).click();
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await page.getByLabel('English title').fill('Winter tales');
    await page.getByLabel('Romanized title').fill('Sardī kī kahāniyā̃');
    await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.goto('/upload', { waitUntil: 'networkidle' });
    const picker = page.getByRole('combobox', { name: 'Collection' });
    for (const query of ['कहानियाँ', 'WINTER TALES', 'sardi ki kahaniya']) {
      await picker.fill(query);
      const match = page.getByRole('option').filter({ hasText: title });
      await expect(match).toContainText('Winter tales');
      await expect(match).toContainText('Sardī kī kahāniyā̃');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      if (query === 'WINTER TALES') await expect(page.getByRole('option', { name: /Create/ })).toHaveCount(0);
      await match.click();
      await expect(picker).toHaveValue(title);
      await expect(page.locator('input[name=collectionId]')).toHaveValue(collection.id);
      await page.getByRole('button', { name: 'Clear collection' }).click();
      await expect(picker).toHaveValue('');
    }
    await picker.fill('Another collection');
    await picker.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(page.locator('input[name=collectionId]')).toHaveValue('');
    expect(await picker.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
  } finally {
    await expect(await request.delete(`/api/v1${path}`)).toBeOK();
  }
});
