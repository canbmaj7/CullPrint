// SD karttan alma (electron/card/*) testleri: npm test. Sahte kart geçici bir klasördür.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import sharp from 'sharp';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cullprint-card-'));
const lib = {};
let n = 0;
const newDir = (name) => {
  const dir = path.join(work, `${name}-${++n}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const newCard = () => {
  const card = newDir('kart');
  fs.mkdirSync(path.join(card, 'DCIM', '100MSDCF'), { recursive: true });
  return card;
};
const put = (card, rel, content, mtime) => {
  const file = path.join(card, 'DCIM', rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (mtime) fs.utimesSync(file, mtime, mtime);
  return { root: card, rel: path.join('DCIM', rel), size: fs.statSync(file).size };
};
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('zaman aşımı');
    await new Promise((r) => setTimeout(r, 10));
  }
};

before(async () => {
  const outdir = path.join(work, 'js');
  await build({
    entryPoints: ['detect', 'preview', 'scan', 'importer'].map((f) => path.join(root, `electron/card/${f}.ts`)),
    bundle: true, platform: 'node', format: 'esm', outdir, outExtension: { '.js': '.mjs' }, logLevel: 'warning',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  for (const f of ['detect', 'preview', 'scan', 'importer']) Object.assign(lib, await import(path.join(outdir, `${f}.mjs`)));
});
after(() => fs.rmSync(work, { recursive: true, force: true }));

test('kart algılama: yalnızca DCIM olan bağlama noktası', async () => {
  const media = newDir('media');
  fs.mkdirSync(path.join(media, 'KART', 'DCIM'), { recursive: true });
  fs.mkdirSync(path.join(media, 'BELLEK', 'Belgeler'), { recursive: true });
  process.env.CULLPRINT_CARD_DIRS = media;
  try {
    assert.deepEqual(await lib.findCards(), [{ root: path.join(media, 'KART'), label: 'KART' }]);
  } finally {
    delete process.env.CULLPRINT_CARD_DIRS;
  }
});

test('bağlanmamış kart bölümü: sabit disk, boş yuva ve bağlı kart alınmaz', () => {
  const dev = (o) => ({ type: 'part', rm: false, hotplug: false, fstype: null, mountpoints: [null], ...o });
  const json = JSON.stringify({ blockdevices: [
    dev({ path: '/dev/sda', type: 'disk', rm: true }),
    dev({ path: '/dev/sdd', type: 'disk', rm: true, children: [dev({ path: '/dev/sdd1', rm: true, fstype: 'exfat' })] }),
    dev({ path: '/dev/sde1', hotplug: true, fstype: 'vfat', mountpoints: ['/run/media/x/A'] }),
    dev({ path: '/dev/nvme0n1p1', fstype: 'vfat' }),
    dev({ path: '/dev/sdf1', hotplug: true, fstype: 'ext4' }),
  ] });
  assert.deepEqual(lib.unmountedCardDevices(json), ['/dev/sdd1']);
});

test('tarama: bütün klasörler, RAW+JPEG tek kare, alındı/silindi işaretleri, yeniden eskiye', async () => {
  const card = newCard();
  const folder = newDir('etkinlik');
  put(card, '100MSDCF/DSC01.JPG', 'aaa', 1000);
  put(card, '100MSDCF/DSC01.ARW', 'raw-aaa', 1000);
  put(card, '100MSDCF/DSC02.ARW', 'yalniz-raw', 1010);
  put(card, '610_FUJI/DSC03.JPG', 'ccccc', 1020);
  put(card, '610_FUJI/DSC04.JPG', 'dddddd', 1030);
  put(card, '610_FUJI/DSC05.JPG', 'eeeeeee', 1040);
  put(card, '610_FUJI/._DSC05.JPG', 'mac', 1040);
  put(card, '610_FUJI/BOS.JPG', '', 1040);
  fs.writeFileSync(path.join(folder, 'DSC03.JPG'), 'ccccc'); // elle kopyalanmış
  fs.writeFileSync(path.join(folder, 'DSC04_2.JPG'), 'dddddd'); // başka adla alınmış
  fs.writeFileSync(path.join(folder, 'DSC01.JPG'), 'baska icerik'); // ad aynı, kare başka
  const photos = await lib.scanCard(card, { 'DSC04.JPG|6': 'DSC04_2.JPG', 'DSC05.JPG|7': 'DSC05.JPG' }, folder);
  assert.deepEqual(photos.map((p) => [p.name, p.state, p.hasRaw]), [
    ['DSC05.JPG', 'removed', false],
    ['DSC04.JPG', 'imported', false],
    ['DSC03.JPG', 'imported', false],
    ['DSC02.ARW', 'new', false],
    ['DSC01.JPG', 'new', true],
  ]);
  assert.equal(photos[1].importedName, 'DSC04_2.JPG');
});

test('çekim saati EXIF\'ten: kartın kayık dosya tarihi düzeltilir', async () => {
  const card = newCard();
  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#888' } })
    .withExif({ IFD2: { DateTimeOriginal: '2026:12:26 14:06:17' } }).jpeg().toBuffer();
  put(card, '100MSDCF/DSC01.JPG', jpeg, Date.UTC(2026, 11, 26, 17, 6, 17) / 1000);
  const [photo] = await lib.scanCard(card, {}, null);
  assert.equal(new Date(photo.takenAt).toISOString(), '2026-12-26T14:06:17.000Z');
});

test('gömülü önizleme: MPF içinden okunur, yön bilgisi gelir', async () => {
  const small = await sharp({ create: { width: 160, height: 100, channels: 3, background: '#0a0' } }).jpeg().toBuffer();
  const main = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#a00' } })
    .withMetadata({ orientation: 8 }).jpeg().toBuffer();
  // SOI'den sonra MPF bölümü: II başlık, tek girdili (0xB002) dizin, iki görüntü kaydı
  const mpf = Buffer.alloc(8 + 2 + 12 + 4 + 32);
  mpf.write('II', 0, 'latin1'); mpf.writeUInt16LE(42, 2); mpf.writeUInt32LE(8, 4);
  mpf.writeUInt16LE(1, 8); mpf.writeUInt16LE(0xb002, 10); mpf.writeUInt16LE(7, 12); mpf.writeUInt32LE(32, 14); mpf.writeUInt32LE(26, 18);
  // EXIF bölümü önde kalsın diye MPF, ilk bölümden (APP1) sonra girer
  const app1End = 4 + main.readUInt16BE(4);
  const segLen = 2 + 4 + mpf.length;
  const total = main.length + segLen + 2;
  const mpfStart = app1End + 8;
  mpf.writeUInt32LE(total, 26 + 4);
  mpf.writeUInt32LE(small.length, 26 + 16 + 4); mpf.writeUInt32LE(total - mpfStart, 26 + 16 + 8);
  const seg = Buffer.concat([Buffer.from([0xff, 0xe2, segLen >> 8, segLen & 255]), Buffer.from('MPF\0', 'latin1'), mpf]);
  const file = path.join(newDir('onizleme'), 'A.JPG');
  fs.writeFileSync(file, Buffer.concat([main.subarray(0, app1End), seg, main.subarray(app1End), small]));
  const preview = await lib.readEmbeddedPreview(file);
  assert.ok(preview);
  assert.ok(preview.data.equals(small));
  assert.equal(preview.orientation, 8);
  assert.equal(lib.orientationAngle(8), 270);

  fs.writeFileSync(file, main);
  assert.equal(await lib.readEmbeddedPreview(file), null, 'önizleme yok');
  fs.writeFileSync(file, 'jpeg degil');
  assert.equal(await lib.readEmbeddedPreview(file), null);
});

test('kopyalama: içerik ve tarih korunur, ad çakışması, zaten olan kare, yarım dosya artığı', async () => {
  const card = newCard();
  const folder = newDir('etkinlik');
  const a = put(card, '100MSDCF/DSC01.JPG', 'kare-1', 5000);
  const b = put(card, '610_FUJI/DSC01.JPG', 'baska-kare-1', 6000);
  const c = put(card, '100MSDCF/DSC02.JPG', 'kare-2', 7000);
  fs.writeFileSync(path.join(folder, 'DSC02.JPG'), 'kare-2');
  fs.writeFileSync(path.join(folder, '.DSC09.JPG.cullprint-part'), 'yar');
  const files = [];
  const statuses = [];
  const importer = new lib.Importer((s) => statuses.push(s));
  await importer.enqueue(folder, [a, b, c], (f) => files.push(f));
  await until(() => !importer.current.active);
  assert.deepEqual(files.map((f) => [f.name, f.sourceKey]), [
    ['DSC01.JPG', 'DSC01.JPG|6'],
    ['DSC01_2.JPG', 'DSC01.JPG|12'],
    ['DSC02.JPG', 'DSC02.JPG|6'],
  ]);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['DSC01.JPG', 'DSC01_2.JPG', 'DSC02.JPG']);
  assert.equal(fs.readFileSync(path.join(folder, 'DSC01_2.JPG'), 'utf8'), 'baska-kare-1');
  assert.equal(fs.statSync(path.join(folder, 'DSC01.JPG')).mtimeMs, 5000 * 1000);
  assert.deepEqual([statuses.at(-1).done, statuses.at(-1).total, statuses.at(-1).failed], [3, 3, 0]);
  assert.equal(fs.readFileSync(path.join(card, a.rel), 'utf8'), 'kare-1');
});

test('kart çekilir, başka noktaya takılınca sürer; başka kartın aynı adlı karesi alınmaz', async () => {
  const card = newCard();
  const folder = newDir('etkinlik');
  const a = put(card, '100MSDCF/DSC01.JPG', 'kare-1');
  const b = put(card, '100MSDCF/DSC02.JPG', 'kare-2');
  const roots = [];
  const files = [];
  const importer = new lib.Importer(() => {}, () => roots, 15);
  const away = `${card}-yeni`;
  fs.renameSync(card, away);
  await importer.enqueue(folder, [a, b], (f) => files.push(f));
  await until(() => importer.current.waitingForCard);
  const other = newCard();
  put(other, '100MSDCF/DSC01.JPG', 'bambaska bir kare');
  roots.push(other);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(files.length, 0);
  roots.push(away);
  await until(() => !importer.current.active);
  assert.equal(files.length, 2);
  assert.equal(importer.current.waitingForCard, false);
});

test('beklerken vazgeçme, silinen kaynak ve dolu disk', async () => {
  const card = newCard();
  const folder = newDir('etkinlik');
  const a = put(card, '100MSDCF/DSC01.JPG', 'kare-1');
  const b = put(card, '100MSDCF/DSC02.JPG', 'kare-2');
  const importer = new lib.Importer(() => {}, () => [], 15);
  fs.rmSync(path.join(card, a.rel));
  await importer.enqueue(folder, [a, b], () => {});
  await until(() => !importer.current.active);
  assert.deepEqual([importer.current.done, importer.current.failed], [1, 1]);
  assert.match(importer.current.error, /DSC01/);

  await assert.rejects(importer.enqueue(folder, [{ ...b, size: 1e18 }], () => {}), /Diskte yer yok/);

  fs.renameSync(card, `${card}-yok`);
  await importer.enqueue(folder, [b], () => {});
  await until(() => importer.current.waitingForCard);
  await importer.cancel();
  assert.equal(importer.current.active, false);
  assert.deepEqual(fs.readdirSync(folder), ['DSC02.JPG']);
});
