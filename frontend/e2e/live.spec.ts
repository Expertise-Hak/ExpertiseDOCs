import { expect, test } from '@playwright/test';

test('file API is documented and protected through Nginx', async ({ request }) => {
  const openapi = await request.get('/openapi.json');
  expect(openapi.ok()).toBe(true);
  const { paths } = await openapi.json();
  expect(Object.keys(paths).sort()).toEqual(['/files', '/files/{file_id}']);
  expect(paths['/files'].post.tags).toEqual(['Файлы']);

  const multipart = {
    file: { name: 'probe.txt', mimeType: 'text/plain', buffer: Buffer.from('probe') },
  };
  const denied = await request.post('/files', { multipart });
  expect(denied.status()).toBe(401);

  const accepted = await request.post('/files', {
    headers: { 'X-Files-API-Key': process.env.FILES_API_KEY! },
    multipart,
  });
  expect(accepted.status()).toBe(503);
  expect(await accepted.json()).toEqual({ detail: 'Файловое хранилище не настроено' });
});
