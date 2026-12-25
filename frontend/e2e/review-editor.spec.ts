import { expect, test, type Page } from '@playwright/test';
import type { Viewer } from '@embedpdf/viewer-react';

async function openEditor(page: Page, expert: number) {
  await page.getByRole('button', { name: 'Демо-вход · выбрать аккаунт' }).click();
  await page.getByRole('button', { name: new RegExp(`expert${expert}@example\\.com`) }).click();
  await page.getByRole('button', { name: /№4 ·/ }).click();
  await page.getByRole('button', { name: /Демо PDF/ }).click();
  await page.getByRole('button', { name: 'Открыть редактор' }).click();
  await expect(page.getByRole('button', { name: 'Сохранить личный черновик' })).toBeEnabled();
  await page.getByRole('button', { name: 'Разметка', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Выделить текст', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Заметка на странице', exact: true })).toBeVisible();
}

function annotations(page: Page) {
  return page.locator('embedpdf-viewer').evaluate((element: HTMLElement & { viewer: Viewer }) =>
    element.viewer.get('annotation').list().map(item => ({ subtype: item.subtype, contents: item.contents, color: item.color?.toLowerCase() })));
}

async function markPage(page: Page, comment: string) {
  await page.locator('embedpdf-viewer').evaluate(async (element: HTMLElement & { viewer: Viewer }, contents) => {
    const annotation = element.viewer.get('annotation');
    for (const [y, color] of [[145, '#FDE047'], [190, '#67E8F9']] as const) {
      await annotation.create(0, {
        subtype: 'highlight',
        color,
        quadPoints: [{
          upperLeft: { x: 65, y },
          upperRight: { x: 270, y },
          lowerLeft: { x: 65, y: y + 14 },
          lowerRight: { x: 270, y: y + 14 },
        }],
        contents: y === 145 ? contents : undefined,
      });
    }
  }, comment);
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'К заявке' }).click();
  await page.getByRole('button', { name: 'Выйти' }).click();
}

test('two experts save and reopen independent drafts on the same PDF', async ({ page }) => {
  await page.goto('/');
  await openEditor(page, 12);
  await expect.poll(() => annotations(page)).toEqual([]);
  await markPage(page, 'Уточнить условия испытаний');
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect.poll(() => annotations(page)).toHaveLength(1);
  await page.getByRole('button', { name: 'Вперёд', exact: true }).click();
  await expect.poll(() => annotations(page)).toHaveLength(2);
  await page.getByRole('button', { name: 'Сохранить личный черновик' }).click();
  await expect(page.getByText(/Личный черновик сохранён/)).toBeVisible();

  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать PDF' }).click();
  expect((await downloaded).suggestedFilename()).toMatch(/с замечаниями\.pdf$/);

  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Сбросить разметку', exact: true }).click();
  await expect.poll(() => annotations(page)).toHaveLength(2);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Сбросить разметку', exact: true }).click();
  await expect.poll(() => annotations(page)).toEqual([]);
  await page.getByRole('button', { name: 'Сохранить личный черновик' }).click();
  await expect(page.getByText('Личный черновик сохранён · v2.')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Открыть резервную версию', exact: true }).click();
  await expect.poll(() => annotations(page)).toHaveLength(2);
  await page.getByRole('button', { name: 'Сохранить личный черновик' }).click();
  await expect(page.getByText('Личный черновик сохранён · v3.')).toBeVisible();
  await signOut(page);
  await openEditor(page, 14);
  await expect.poll(() => annotations(page)).toEqual([]);
  await markPage(page, 'Уточнить список иллюстраций');
  await page.getByRole('button', { name: 'Сохранить личный черновик' }).click();
  await expect(page.getByText(/Личный черновик сохранён/)).toBeVisible();
  await signOut(page);

  await openEditor(page, 12);
  await expect(page.getByText('Открыт черновик v3.')).toBeVisible();
  await expect.poll(() => annotations(page)).toEqual([
    expect.objectContaining({ subtype: 'highlight', contents: 'Уточнить условия испытаний', color: '#fde047' }),
    expect.objectContaining({ subtype: 'highlight', color: '#67e8f9' }),
  ]);
});
