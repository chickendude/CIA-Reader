import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';

test('saves an official title and opens the original from either catalog', async ({ page }) => {
  const db = postgres(process.env.DATABASE_URL ?? 'postgres://ciareader:ciareader@localhost:5432/ciareader');
  const id = randomUUID();
  const title = 'Test episode';
  try {
    await db`INSERT INTO texts (id, title, language, source_type, status, visibility, staff_only, media_type, series_title, series_position)
      VALUES (${id}, ${title}, 'hi', 'txt', 'ready', 'official', true, 'podcast', ${id}, 1)`;
    await db`INSERT INTO text_chapters (text_id, idx, body) VALUES (${id}, 0, 'A test transcript.')`;
    await page.setViewportSize({ width: 320, height: 640 });
    const url = '/official?language=hi&q=' + id;
    await page.goto(url, { waitUntil: 'networkidle' });
    const details = page.getByRole('link', { name: 'Details for ' + title });
    const add = page.getByRole('button', { name: 'Add ' + title + ' to my library' });
    const tip = page.getByRole('tooltip');
    await details.hover();
    await expect(tip).toHaveText('Details');
    await expect(details).not.toHaveAttribute('title');
    await add.hover();
    await expect(tip).toHaveText('Add to my library');
    await expect(tip).toBeInViewport({ ratio: 1 });
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
    await details.press('Tab');
    await expect(add).toBeFocused();
    await expect(tip).toHaveText('Add to my library');
    await add.press('Escape');
    await expect(tip).toHaveCount(0);
    await expect(add).toBeFocused();
    const top = (await details.boundingBox())!;
    const bottom = (await add.boundingBox())!;
    expect(bottom.x + bottom.width / 2).toBeCloseTo(top.x + top.width / 2);
    expect(bottom.y).toBeGreaterThanOrEqual(top.y + top.height);
    const addColor = await add.locator('svg').evaluate(icon => getComputedStyle(icon).color);
    await add.press('Enter');
    const open = page.getByRole('link', { name: 'Open ' + title + ' in my library' });
    await expect(open).toBeFocused();
    await expect(tip).toHaveText('Open in my library');
    await expect(open.locator('svg')).not.toHaveCSS('color', addColor);
    await expect(page).toHaveURL(url);
    expect(await db`SELECT text_id FROM library_saves WHERE text_id=${id}`).toEqual([{ text_id: id }]);
    expect(await db`SELECT text_id FROM official_text_copies WHERE source_text_id=${id}`).toHaveLength(0);
    await expect(open).toHaveAttribute('href', '/reader/' + id);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/library?tab=official&q=' + id);
    await expect(open).toHaveAttribute('href', '/reader/' + id);
    await expect(add).toHaveCount(0);
    await page.goto('/library?tab=your&media=podcast&q=' + id, { waitUntil: 'networkidle' });
    const personal = page.getByRole('article').getByRole('link', { name: title, exact: true });
    await expect(personal).toHaveAttribute('href', '/reader/' + id);

    await page.setViewportSize({ width: 320, height: 720 });
    const actions = page.getByRole('button', { name: 'Actions for ' + title });
    await page.getByRole('region', { name: 'Recent books' }).getByRole('button', { name: 'Actions for ' + title }).press('Enter');
    const remove = page.getByRole('button', { name: 'Remove from library', exact: true });
    await expect(remove).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish to Official library' })).toHaveCount(0);
    await remove.press('Escape');
    await page.getByRole('article').getByRole('button', { name: 'Actions for ' + title }).press('Enter');
    await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Publish to Official library' })).toHaveCount(0);
    await remove.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Remove from library' });
    await expect(dialog).toContainText('Your reading progress will be kept.');
    await dialog.getByRole('button', { name: 'Remove', exact: true }).press('Enter');
    await expect(actions).toHaveCount(0);
    expect(await db`SELECT text_id FROM library_saves WHERE text_id=${id}`).toHaveLength(0);
    expect(await db`SELECT id FROM texts WHERE id=${id}`).toHaveLength(1);
    await page.goto(url, { waitUntil: 'networkidle' });
    await expect(add).toBeVisible();

    await page.context().clearCookies();
    await page.goto(url);
    await expect(details).toBeVisible();
    await expect(add).toHaveCount(0);
    await expect(open).toHaveCount(0);
  } finally {
    await db`DELETE FROM texts WHERE id=${id} OR id IN (SELECT text_id FROM official_text_copies WHERE source_text_id=${id})`;
    await db.end();
  }
});

test('only staff can delete an Official book, its saves and renamed legacy copies', async ({ page, request, baseURL }) => {
  const db = postgres(process.env.DATABASE_URL ?? 'postgres://ciareader:ciareader@localhost:5432/ciareader');
  const source = randomUUID();
  const adminCopy = randomUUID();
  const readerCopy = randomUUID();
  const upload = randomUUID();
  const reader = randomUUID();
  const title = 'Original ' + source;
  const renamed = 'Renamed ' + source;
  const endpoint = '/api/v1/library/official/' + source;
  try {
    const [admin] = await db`SELECT id FROM users WHERE email='crush@test.local'`;
    await db`INSERT INTO users (id, email, role, email_verified_at, onboarded_at)
      VALUES (${reader}, ${reader + '@test.local'}, 'user', now(), now())`;
    await db`INSERT INTO texts (id, owner_id, title, language, source_type, status, visibility) VALUES
      (${source}, NULL, ${title}, 'hi', 'txt', 'ready', 'official'),
      (${readerCopy}, ${reader}, ${title}, 'hi', 'txt', 'ready', 'private'),
      (${adminCopy}, ${admin!.id}, ${renamed}, 'hi', 'txt', 'ready', 'private'),
      (${upload}, ${admin!.id}, ${title}, 'hi', 'txt', 'ready', 'private')`;
    await db`INSERT INTO official_text_copies (source_text_id, user_id, text_id) VALUES
      (${source}, ${admin!.id}, ${adminCopy}), (${source}, ${reader}, ${readerCopy})`;
    // Migrated readers have a save on the published title alongside their old private copy.
    await db`INSERT INTO library_saves (user_id, text_id, legacy_text_id) VALUES
      (${admin!.id}, ${source}, ${adminCopy}), (${reader}, ${source}, ${readerCopy})`;
    await db`INSERT INTO user_text_progress (user_id, text_id, pct_read) VALUES
      (${reader}, ${source}, 11), (${admin!.id}, ${source}, 99),
      (${reader}, ${readerCopy}, 11), (${admin!.id}, ${adminCopy}, 99)`;

    const duplicate = await page.request.patch('/api/v1/texts/' + adminCopy + '/visibility', {
      data: { visibility: 'official' },
    });
    expect(duplicate.status()).toBe(400);
    expect(await duplicate.json()).toMatchObject({ message: 'This title is already in the Official library.' });

    const token = randomUUID();
    const sessionId = createHash('sha256').update(token).digest('hex');
    await db`INSERT INTO sessions (id, user_id, expires_at) VALUES (${sessionId}, ${reader}, now() + interval '1 hour')`;
    const adminCookies = await page.context().cookies();
    await page.context().clearCookies();
    await page.context().addCookies([{ name: 'cia_session', value: token, url: baseURL! }]);
    await page.goto('/library/all?q=' + source, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Actions for ' + title }).click();
    await expect(page.getByRole('button', { name: 'Remove from library' })).toBeVisible();
    const del = page.getByRole('button', { name: 'Delete', exact: true });
    await expect(del).toHaveCount(0);
    expect((await page.request.delete(endpoint)).status()).toBe(403);
    expect((await page.request.delete('/api/v1/texts/' + adminCopy)).status()).toBe(404);

    await db`UPDATE users SET role='curator' WHERE id=${reader}`;
    await page.goto('/official?language=hi&q=' + source, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Actions for ' + title }).click();
    await expect(del).toBeVisible();
    await page.getByRole('button', { name: 'Remove from library' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
    const add = page.getByRole('button', { name: 'Add ' + title + ' to my library' });
    await expect(add).toBeVisible();
    expect(await db`SELECT user_id FROM library_saves WHERE text_id=${source}`).toEqual([{ user_id: admin!.id }]);
    expect(await db`SELECT pct_read FROM user_text_progress WHERE text_id=${source} AND user_id=${reader}`)
      .toEqual([{ pct_read: 11 }]);
    expect(await db`SELECT id FROM texts WHERE id=${readerCopy}`).toHaveLength(1);
    await add.click();
    await expect(page.getByRole('link', { name: 'Open ' + title + ' in my library' })).toBeVisible();
    expect(await db`SELECT text_id FROM library_saves WHERE user_id=${reader}`).toEqual([{ text_id: source }]);

    await page.context().clearCookies();
    await page.context().addCookies(adminCookies);
    expect((await request.delete('/api/v1/texts/' + source)).status()).toBe(404);
    expect((await request.delete('/api/v1/library/official/' + upload)).status()).toBe(404);
    await page.goto('/library/all?q=' + source, { waitUntil: 'networkidle' });
    await expect(page.getByRole('button', { name: 'Actions for ' + renamed })).toHaveCount(0);
    await page.goto('/official?language=hi&q=' + source, { waitUntil: 'networkidle' });
    const menu = page.getByRole('button', { name: 'Actions for ' + title });
    await menu.click();
    await expect(page.getByRole('button', { name: 'Publish to Official library' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove from library' })).toBeVisible();
    await del.click();
    const warning = page.getByRole('dialog', { name: 'Delete for everyone' });
    await expect(warning).toContainText(title);
    await expect(warning).toContainText('everyone’s reading progress');
    await warning.getByRole('button', { name: 'Cancel' }).click();
    await expect(menu).toBeFocused();
    await menu.press('Enter');
    await del.press('Enter');
    await warning.getByRole('button', { name: 'Delete for everyone' }).press('Enter');
    await expect(menu).toHaveCount(0);
    expect(await db`SELECT id FROM texts WHERE id IN (${source}, ${adminCopy}, ${readerCopy})`).toHaveLength(0);
    expect(await db`SELECT user_id FROM library_saves WHERE text_id=${source}`).toHaveLength(0);
    expect(await db`SELECT text_id FROM user_text_progress WHERE text_id IN (${source}, ${adminCopy}, ${readerCopy})`).toHaveLength(0);
    await page.goto('/library/all?q=' + source, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Actions for ' + title }).click();
    await expect(page.getByRole('button', { name: 'Remove from library' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Publish to Official library' })).toBeVisible();
    await del.click();
    await expect(page.getByRole('dialog', { name: 'Delete text' })).toBeVisible();
  } finally {
    await db`DELETE FROM texts WHERE id IN (${source}, ${adminCopy}, ${readerCopy}, ${upload}) OR owner_id=${reader}`;
    await db`DELETE FROM users WHERE id=${reader}`;
    await db.end();
  }
});
