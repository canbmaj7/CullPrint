// Kablosuz kamera hizmeti (electron/camera/service.ts) ve kamera kaynaklı etkinlik testleri: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cullprint-cam-'));
let CameraService, generatePassword, EventStore, folderSafeName, isInside;
console.warn = () => {};
console.error = () => {};

before(async () => {
  for (const [entry, out] of [['electron/camera/service.ts', 'service.mjs'], ['electron/events.ts', 'events.mjs']]) {
    await build({ entryPoints: [path.join(root, entry)], bundle: true, platform: 'node', format: 'esm', outfile: path.join(work, out), logLevel: 'warning' });
  }
  ({ CameraService, generatePassword } = await import(path.join(work, 'service.mjs')));
  ({ EventStore, folderSafeName, isInside } = await import(path.join(work, 'events.mjs')));
});

after(() => fs.rmSync(work, { recursive: true, force: true }));

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const curl = (args) => new Promise((resolve) => execFile('curl', ['-sS', '--max-time', '15', ...args], (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stderr })));
const waitFor = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };

async function makeService() {
  const port = await freePort();
  const settingsPath = path.join(work, `camera-${port}.json`);
  const pasv = await freePort();
  fs.writeFileSync(settingsPath, JSON.stringify({ port, passivePorts: [pasv, pasv + 5] }));
  const events = { files: [], statuses: [] };
  const service = new CameraService(settingsPath, path.join(work, 'Resimler', 'CullPrint'), {
    onFile: (f) => events.files.push(f),
    onStatus: (s) => events.statuses.push(s),
  });
  return { service, events, port, settingsPath };
}

test('ayarlar ilk açılışta üretilir, kalıcıdır; şifre karışan harf içermez', async () => {
  const { service, settingsPath } = await makeService();
  const saved = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(saved.user, 'cullprint');
  assert.match(saved.password, /^[a-hjkmnp-z2-9]{8}$/);
  assert.equal(saved.root, path.join(work, 'Resimler', 'CullPrint'));
  assert.equal(service.status().settings.password, saved.password);
  for (let i = 0; i < 200; i++) assert.doesNotMatch(generatePassword(), /[01ilo]/);
});

test('kameradan gelen kare, bağlantı durumu, yanlış şifre ve reddedilen dosya', async () => {
  const { service, events, port } = await makeService();
  const dir = path.join(work, 'etkinlik-1');
  fs.mkdirSync(dir);
  const st = await service.start(dir);
  assert.equal(st.running, true);
  assert.equal(st.dir, dir);
  const { user, password } = st.settings;
  const jpg = path.join(work, 'DSC01.JPG');
  fs.writeFileSync(jpg, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(50_000, 7)]));

  assert.equal((await curl(['-u', `${user}:yanlis`, '-T', jpg, `ftp://127.0.0.1:${port}/`])).code, 67);
  assert.ok(await waitFor(() => service.status().authFailedAt !== null));

  assert.equal((await curl(['-u', `${user}:${password}`, '-T', jpg, `ftp://127.0.0.1:${port}/`])).code, 0);
  assert.equal((await curl(['-u', `${user}:${password}`, '-T', jpg, `ftp://127.0.0.1:${port}/`])).code, 0);
  assert.ok(await waitFor(() => events.files.length === 2));
  assert.deepEqual(events.files.map((f) => [f.name, f.resent, f.path]), [['DSC01.JPG', false, path.join(dir, 'DSC01.JPG')], ['DSC01.JPG', true, path.join(dir, 'DSC01.JPG')]]);
  const s = service.status();
  assert.equal(s.receivedCount, 1); // yeniden gönderim yeni kare sayılmaz
  assert.equal(s.authFailedAt, null); // doğru şifreyle girince uyarı kalkar
  assert.equal(s.lastClient, '127.0.0.1');
  assert.ok(s.lastFileAt > 0);
  assert.ok(events.statuses.some((x) => x.connected.includes('127.0.0.1')));
  assert.ok(await waitFor(() => service.status().connected.length === 0)); // curl çıkınca bağlantı düşer

  const heif = path.join(work, 'DSC02.HIF');
  fs.writeFileSync(heif, 'x');
  assert.notEqual((await curl(['-u', `${user}:${password}`, '-T', heif, `ftp://127.0.0.1:${port}/`])).code, 0);
  assert.ok(await waitFor(() => service.status().lastRejected?.name === 'DSC02.HIF'));
  assert.equal(service.status().lastRejected.reason, 'type');

  // Aynı klasörle yeniden başlatma sunucuyu kapatmaz (arayüz yeniden yüklenince)
  await service.start(dir);
  assert.equal(service.status().receivedCount, 1);

  // Şifre yenilenince eski şifre geçmez
  const renewed = await service.regeneratePassword();
  assert.notEqual(renewed.settings.password, password);
  assert.equal(renewed.running, true);
  assert.equal((await curl(['-u', `${user}:${password}`, '-T', jpg, `ftp://127.0.0.1:${port}/`])).code, 67);
  assert.equal((await curl(['-u', `${user}:${renewed.settings.password}`, '-T', jpg, `ftp://127.0.0.1:${port}/`])).code, 0);

  await service.stop();
  const stopped = service.status();
  assert.equal(stopped.running, false);
  assert.equal(stopped.dir, null);
  assert.notEqual((await curl(['-u', `${user}:x`, `ftp://127.0.0.1:${port}/`])).code, 0);
});

test('port doluysa anlaşılır hata, sonra düzelir', async () => {
  const { service, port } = await makeService();
  const blocker = net.createServer();
  await new Promise((r) => blocker.listen(port, r));
  const dir = path.join(work, 'etkinlik-2');
  fs.mkdirSync(dir);
  const st = await service.start(dir);
  assert.equal(st.running, false);
  assert.match(st.error, new RegExp(`${port} numaralı port başka bir program`));
  await new Promise((r) => blocker.close(r));
  assert.equal((await service.start(dir)).running, true);
  await service.stop();
});

test('port değiştirme: doğrulanır, sunucu yeni portta açılır, ayar kalıcı', async () => {
  const { service, settingsPath } = await makeService();
  const dir = path.join(work, 'etkinlik-3');
  fs.mkdirSync(dir);
  await service.start(dir);
  await assert.rejects(service.setPort(80), /1024 ile 65535/);
  const pasv = service.status().settings.passivePorts[0];
  await assert.rejects(service.setPort(pasv), /pasif/);
  const port = await freePort();
  const st = await service.setPort(port);
  assert.equal(st.running, true);
  assert.equal(st.settings.port, port);
  assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).port, port);
  const jpg = path.join(work, 'P.JPG');
  fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  assert.equal((await curl(['-u', `${st.settings.user}:${st.settings.password}`, '-T', jpg, `ftp://127.0.0.1:${port}/`])).code, 0);
  await service.stop();
});

test('kamera kaynaklı etkinlik: klasör açılır, ayar kalıcı, bitirirken sil/sakla', async () => {
  const camRoot = path.join(work, 'CullPrint');
  const store = new EventStore(path.join(work, 'events-a'), () => {});
  store.load();
  const e = await store.start({ name: 'Ayşe & Mehmet: Düğün?', date: '2026-12-21', folderPath: '/yok/sayilir', source: 'camera' }, camRoot);
  assert.equal(e.camera.dir, path.join(camRoot, '2026-12-21 Ayşe & Mehmet Düğün'));
  assert.equal(e.folderPath, e.camera.dir);
  assert.equal(e.camera.autoPrint, 'resent');
  assert.ok(fs.statSync(e.camera.dir).isDirectory());
  store.update(e.id, { cameraAutoPrint: 'all' }, true);
  await store.flush();
  const reread = new EventStore(path.join(work, 'events-a'), () => {});
  reread.load();
  assert.equal(reread.getCurrent().event.camera.autoPrint, 'all');

  fs.writeFileSync(path.join(e.camera.dir, 'DSC01.JPG'), 'x');
  const kept = await store.end(e.id, { deleteCameraPhotos: false }, camRoot);
  assert.deepEqual(kept.camera, { dir: e.camera.dir, photosDeleted: false });
  assert.ok(fs.existsSync(path.join(e.camera.dir, 'DSC01.JPG')));

  // Aynı adla ikinci etkinlik ayrı klasör alır, silinince yalnız kendi klasörü gider
  const e2 = await store.start({ name: 'Ayşe & Mehmet: Düğün?', date: '2026-12-21', folderPath: null, source: 'camera' }, camRoot);
  assert.equal(e2.camera.dir, path.join(camRoot, '2026-12-21 Ayşe & Mehmet Düğün (2)'));
  fs.writeFileSync(path.join(e2.camera.dir, 'DSC02.JPG'), 'x');
  const deleted = await store.end(e2.id, { deleteCameraPhotos: true }, camRoot);
  assert.deepEqual(deleted.camera, { dir: e2.camera.dir, photosDeleted: true });
  assert.ok(!fs.existsSync(e2.camera.dir));
  assert.ok(fs.existsSync(path.join(e.camera.dir, 'DSC01.JPG')));
  assert.equal((await store.listArchive()).find((a) => a.id === e2.id).camera.photosDeleted, true);
});

test('kamera klasörü beklenen yerin dışındaysa silinmez, etkinlik bitmez', async () => {
  const camRoot = path.join(work, 'CullPrint-b');
  const dir = path.join(work, 'events-b');
  const store = new EventStore(dir, () => {});
  store.load();
  const e = await store.start({ name: 'X', date: '2026-12-21', folderPath: null, source: 'camera' }, camRoot);
  // Kayıt elle bozulmuş: kamera klasörü kullanıcının başka klasörünü gösteriyor
  const precious = path.join(work, 'onemli');
  fs.mkdirSync(precious);
  fs.writeFileSync(path.join(precious, 'a.jpg'), 'x');
  await store.close();
  const rec = JSON.parse(fs.readFileSync(path.join(dir, 'current.json'), 'utf8'));
  rec.camera.dir = precious;
  fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify(rec));
  const s2 = new EventStore(dir, () => {});
  s2.load();
  await assert.rejects(s2.end(e.id, { deleteCameraPhotos: true }, camRoot), /beklenen yerde değil/);
  assert.ok(fs.existsSync(path.join(precious, 'a.jpg')));
  assert.ok(s2.getCurrent().event);
});

test('klasör adı ve yol yardımcıları', () => {
  assert.equal(folderSafeName('2026-12-21 a/b\\c:d*?"<>|'), '2026-12-21 a b c d');
  assert.equal(folderSafeName('Son nokta...  '), 'Son nokta');
  assert.equal(folderSafeName('///'), 'Etkinlik');
  assert.equal(isInside('/a/b', '/a/b/c'), true);
  assert.equal(isInside('/a/b', '/a/b'), false);
  assert.equal(isInside('/a/b', '/a/bc'), false);
  assert.equal(isInside('/a/b', '/a/b/../x'), false);
});
