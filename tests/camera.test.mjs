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
  for (const [entry, out] of [['electron/camera/service.ts', 'service.mjs'], ['electron/camera/ftpServer.ts', 'ftp.mjs'], ['electron/events.ts', 'events.mjs']]) {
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
  fs.writeFileSync(jpg, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(50_000, 7), Buffer.from([0xff, 0xd9])]));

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

test('kopan aktarım: yarım JPEG listeye girmez, takılan bağlantı bırakılır, yeniden gönderilen kare tam iner', async () => {
  const { CameraFtpServer } = await import(path.join(work, 'ftp.mjs'));
  const dir = path.join(work, 'kopma');
  const port = await freePort();
  const pasv = await freePort();
  const files = [];
  const rejected = [];
  const server = new CameraFtpServer({
    port, user: 'u', password: 'p', incomingDir: dir, passivePorts: [pasv, pasv + 5], allowedExtensions: new Set(['.jpg', '.arw']), dataStallMs: 300,
    onFile: (f) => files.push(f),
    onActivity: (a) => a.type === 'rejected' && rejected.push(a.reason),
  });
  await server.start();
  const full = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300_000, 7), Buffer.from([0xff, 0xd9])]);
  // Kamera gibi elle konuşan istemci: bağlantıyı istediğimiz anda bırakabilmek için
  const open = async (name) => {
    const ctl = net.connect(port, '127.0.0.1');
    let log = '';
    ctl.on('data', (d) => (log += d)).on('error', () => {});
    const say = async (cmd, code) => { log = ''; ctl.write(`${cmd}\r\n`); assert.ok(await waitFor(() => log.includes(`${code} `)), `${cmd}: ${log}`); return log; };
    await waitFor(() => log.includes('220 '));
    await say('USER u', 331);
    await say('PASS p', 230);
    const data = net.connect(Number(/\|(\d+)\|/.exec(await say('EPSV', 229))[1]), '127.0.0.1');
    data.on('error', () => {});
    await say(`STOR ${name}`, 150);
    return { ctl, data, log: () => log };
  };
  try {
    // Düzgün kapanan ama yarım veri
    const cut = await open('DSC1.JPG');
    cut.data.end(full.subarray(0, 200_000));
    assert.ok(await waitFor(() => cut.log().includes('426 ')));
    assert.equal(files.length, 0);
    assert.ok(!fs.existsSync(path.join(dir, 'DSC1.JPG')));
    assert.deepEqual(rejected, ['incomplete:DSC1.JPG']);
    cut.ctl.destroy();

    // Veri akmadan asılı kalan bağlantı kapanır
    const stuck = await open('DSC2.JPG');
    stuck.data.write(full.subarray(0, 1000));
    assert.ok(await waitFor(() => stuck.ctl.destroyed || stuck.ctl.readableEnded));

    // Eskisi asılıyken aynı kare yeniden gelir: eski bağlantı bırakılır, tek ve tam dosya kalır
    const old = await open('DSC1.JPG');
    old.data.write(full.subarray(0, 150_000));
    const again = await open('DSC1.JPG');
    again.data.end(full);
    assert.ok(await waitFor(() => files.length === 1));
    assert.ok(fs.readFileSync(path.join(dir, 'DSC1.JPG')).equals(full));
    assert.deepEqual(fs.readdirSync(dir).filter((n) => !n.startsWith('.')), ['DSC1.JPG']);
    again.ctl.destroy();
  } finally {
    await server.stop();
  }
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
  fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]));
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
  const kept = await store.end(e.id, { deletePhotos: false }, camRoot);
  assert.deepEqual([kept.ownDir, kept.photosDeleted], [e.camera.dir, false]);
  assert.ok(fs.existsSync(path.join(e.camera.dir, 'DSC01.JPG')));

  // Aynı adla ikinci etkinlik ayrı klasör alır, silinince yalnız kendi klasörü gider
  const e2 = await store.start({ name: 'Ayşe & Mehmet: Düğün?', date: '2026-12-21', folderPath: null, source: 'camera' }, camRoot);
  assert.equal(e2.camera.dir, path.join(camRoot, '2026-12-21 Ayşe & Mehmet Düğün (2)'));
  fs.writeFileSync(path.join(e2.camera.dir, 'DSC02.JPG'), 'x');
  const deleted = await store.end(e2.id, { deletePhotos: true }, camRoot);
  assert.deepEqual([deleted.ownDir, deleted.photosDeleted], [e2.camera.dir, true]);
  assert.ok(!fs.existsSync(e2.camera.dir));
  assert.ok(fs.existsSync(path.join(e.camera.dir, 'DSC01.JPG')));
  assert.equal((await store.listArchive()).find((a) => a.id === e2.id).photosDeleted, true);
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
  rec.ownDir = precious;
  fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify(rec));
  const s2 = new EventStore(dir, () => {});
  s2.load();
  await assert.rejects(s2.end(e.id, { deletePhotos: true }, camRoot), /beklenen yerde değil/);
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

test('etkinlik klasörü: ada göre açılır, alınanlar kalıcı, boş klasör bitince kalkar', async () => {
  const eventRoot = path.join(work, 'CullPrint-c');
  const dir = path.join(work, 'events-c');
  const store = new EventStore(dir, () => {});
  store.load();
  const e = await store.start({ name: 'Nora', date: '2026-12-26', folderPath: null, source: 'own' }, eventRoot);
  assert.equal(e.ownDir, path.join(eventRoot, '2026-12-26 Nora'));
  assert.equal(e.folderPath, e.ownDir);
  assert.equal(e.camera, undefined);
  store.markImported(e.id, 'DSC01.JPG|10', 'DSC01_2.JPG');
  await store.close();
  const again = new EventStore(dir, () => {});
  again.load();
  assert.deepEqual(again.getCurrent().event.imported, { 'DSC01.JPG|10': 'DSC01_2.JPG' });
  assert.equal(again.getCurrent().event.ownDir, e.ownDir);
  await again.end(e.id, {}, eventRoot);
  assert.ok(!fs.existsSync(e.ownDir), 'boş klasör kalktı');

  // Var olan klasörle başlayan etkinlikte silme isteği klasöre dokunmaz
  const mine = path.join(work, 'benim');
  fs.mkdirSync(mine);
  fs.writeFileSync(path.join(mine, 'a.jpg'), 'x');
  const e2 = await again.start({ name: 'Y', date: '2026-12-26', folderPath: mine, source: 'folder' }, eventRoot);
  assert.equal(e2.ownDir, undefined);
  await again.end(e2.id, { deletePhotos: true }, eventRoot);
  assert.ok(fs.existsSync(path.join(mine, 'a.jpg')));
});
