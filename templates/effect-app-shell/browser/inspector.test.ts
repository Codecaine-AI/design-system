import { test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

test('the inspector returns focus after Close or Escape inside a shadow root', async () => {
  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 4245, strictPort: true },
  });
  try {
    await server.listen();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ reducedMotion: 'reduce' });
      await page.goto('http://127.0.0.1:4245/browser/shadow.html');
      const details = page.getByRole('button', { name: 'Details', exact: true });
      const close = page.getByRole('button', { name: 'Close Details' });
      const focused = page.locator(':focus');
      for (const action of ['Escape', 'Close']) {
        await details.click();
        await close.and(focused).waitFor({ timeout: 2000 });
        if (action === 'Escape') await page.keyboard.press('Escape');
        else await close.click();
        await page.locator('.ds-shell[data-inspector="closed"]').waitFor({ timeout: 2000 });
        await details.and(focused).waitFor({ timeout: 2000 });
      }
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
});
