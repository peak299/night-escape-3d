// UI を隠して、車や街を色々な角度から撮影する（見た目の自己評価用）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 4173;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(`http://localhost:${PORT}/?test=1`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);
await page.addStyleTag({ content: '.layer,#mute{display:none!important}' });
const views = [
  ['car-front', 'P', 6.5, 1.3, 2.6], ['car-rear', 'P', -6.5, 1.6, -2.0], ['police-side', 'C', 0, 1.2, 0], ['street', 'S', 0, 0, 0],
];
for (const [name, who, dz, dy, dx] of views) {
  await page.evaluate(([who, dz, dy, dx]) => {
    const { game, chase, camera } = window.__NE;
    chase.updateTitle = () => {};
    const B = game.player.body;
    if (who === 'P') { camera.position.set(B.x + dx, dy, B.z + dz); camera.lookAt(B.x, 0.7, B.z); }
    if (who === 'C') { const u = game.police.units[0].body; camera.position.set(u.x + 6, 1.4, u.z + 1.5); camera.lookAt(u.x, 0.8, u.z); }
    if (who === 'S') { camera.position.set(B.x + 3, 6, B.z - 30); camera.lookAt(B.x - 4, 3, B.z + 40); }
    camera.fov = 50; camera.updateProjectionMatrix();
  }, [who, dz, dy, dx]);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `screenshots/sc-${name}.png` });
}
await browser.close(); server.kill(); process.exit(0);
