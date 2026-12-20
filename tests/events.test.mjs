// Etkinlik kaydı (electron/events.ts) testleri: npm test
// events.ts esbuild ile geçici bir ESM paketine derlenip Node'un kendi test koşucusuyla denenir.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cullprint-test-'));
const bundle = path.join(bundleDir, 'events.mjs');
const made = [bundleDir];
after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
let EventStore, jobsToCsv;
before(async () => {
  await build({ entryPoints: [path.join(root, 'electron/events.ts')], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'warning' });
  ({ EventStore, jobsToCsv } = await import(bundle));
});
console.error = () => {}; // beklenen hata kayıtları çıktıyı kirletmesin
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cpe-')); made.push(d); return d; };
const read = (d) => JSON.parse(fs.readFileSync(path.join(d, 'current.json'), 'utf8'));
const open = (d, cb) => { const s = new EventStore(d, cb); s.load(); return s; };
const job = (id, o = {}) => ({ id, at: '2026-11-29T11:05:00.000Z', name: 'A.JPG', photoPath: '/x/A.JPG', copies: 2, finish: 'Parlak', mediaSize: 'w432h576', printer: 'P', status: 'sent', ...o });
const input = { name: 'Ayşe & Mehmet', date: '2026-11-29', folderPath: '/x' };

test('başlat, güncelle, düzgün kapat, devam et', async () => {
  const d = tmp(); let s = open(d); assert.equal(s.getCurrent().event, null);
  const e = await s.start(input);
  s.update(e.id, { photos: { 'A.JPG|1': { userRotation: 90 }, 'B|2': { printCount: 1 } }, addExtraFiles: ['/y/1', '/y/1'], photoCount: 5 }, false);
  s.update(e.id, { photos: { 'B|2': null }, view: { filterMode: 'printed' } }, false);
  s.update(e.id, { view: { selectedKey: 'k' } }, false);
  s.update('baska', { photoCount: 99 }, true);
  await s.close();
  const r = read(d); assert.equal(r.closedCleanly, true); assert.deepEqual(r.photos, { 'A.JPG|1': { userRotation: 90 } });
  assert.deepEqual(r.extraFiles, ['/y/1']); assert.deepEqual(r.view, { filterMode: 'printed', selectedKey: 'k' }); assert.equal(r.photoCount, 5);
  s = open(d); assert.equal(s.getCurrent().crashed, false);
  await s.close(); assert.equal(read(d).closedCleanly, true);
  s = open(d); await s.resume(); await s.flush(); assert.equal(read(d).closedCleanly, false);
});
test('kill -9: anında yazılan iş kaybolmaz, çökme anlaşılır; yalnız bakıp kapatınca uyarı sürer', async () => {
  const d = tmp();
  const p = spawn(process.execPath, ['--input-type=module', '-e', `import {EventStore} from ${JSON.stringify(bundle)};
   const s=new EventStore(${JSON.stringify(d)}); s.load(); const e=await s.start(${JSON.stringify(input)});
   s.update(e.id,{jobs:[${JSON.stringify(job('j1'))}]},true); await s.flush(); console.log('ok'); setInterval(()=>{},1e3)`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => p.stdout.once('data', r)); p.kill('SIGKILL'); await new Promise((r) => p.once('exit', r));
  let s = open(d); assert.equal(s.getCurrent().crashed, true); assert.equal(s.getCurrent().event.jobs.length, 1);
  await s.close(); s = open(d); assert.equal(s.getCurrent().crashed, true);
});
test('yazma sürerken gelen değişiklikler kaybolmaz', async () => {
  const d = tmp(); const s = open(d); const e = await s.start(input);
  for (let i = 0; i < 200; i++) { s.update(e.id, { jobs: [job('j' + i)] }, i % 3 === 0); if (i % 20 === 0) await new Promise((r) => setTimeout(r, 2)); }
  s.update(e.id, { jobs: [job('j5', { status: 'cancelled' })] }, true);
  await s.close(); const r = read(d); assert.equal(r.jobs.length, 200); assert.equal(r.jobs[5].status, 'cancelled'); assert.equal(r.closedCleanly, true);
  assert.ok(!fs.existsSync(path.join(d, 'current.json.tmp')));
});
test('bitir: arşiv, özet, sıra, ikinci etkinlik', async () => {
  const d = tmp(); const s = open(d); const e = await s.start(input);
  await assert.rejects(s.start(input));
  s.update(e.id, { jobs: [job('1', { status: 'completed' }), job('2', { status: 'cancelled' }), job('3', { status: 'failed' }), job('4')] }, true);
  const a = await s.end(e.id); assert.deepEqual(a.summary, { prints: 2, copies: 4, photos: 1, cancelled: 1, failed: 1 });
  assert.ok(!fs.existsSync(path.join(d, 'current.json'))); await assert.rejects(s.end(e.id));
  s.update(e.id, { photoCount: 1 }, true); await s.flush(); assert.ok(!fs.existsSync(path.join(d, 'current.json')));
  const e2 = await s.start({ ...input, name: '  ' }); assert.notEqual(e2.id, e.id); assert.match(e2.name, /^Etkinlik 29\.11\.2026 \d\d:\d\d$/); await s.end(e2.id);
  fs.writeFileSync(path.join(d, 'archive', '2026-01-01T00-00-00.json'), '{bozuk');
  const l = await s.listArchive(); assert.deepEqual(l.map((x) => x.id), [e2.id, e.id]); assert.ok(!('jobs' in l[0]));
  await assert.rejects(s.exportCsv('../current'));
});
test('arşivlenmiş ama silinememiş current.json atılır', async () => {
  const d = tmp(); let s = open(d); const e = await s.start(input); const raw = fs.readFileSync(path.join(d, 'current.json'));
  await s.end(e.id); fs.writeFileSync(path.join(d, 'current.json'), raw);
  s = open(d); assert.equal(s.getCurrent().event, null); assert.ok(!fs.existsSync(path.join(d, 'current.json')));
});
test('bozuk / yeni sürüm kayıt kenara alınır', () => {
  for (const c of ['{"version":1,', '', 'null', '{"version":2,"id":"2026-01-01T00-00-00"}']) {
    const d = tmp(); fs.writeFileSync(path.join(d, 'current.json'), c); const s = open(d);
    assert.equal(s.getCurrent().event, null); assert.ok(s.getCurrent().notice); assert.ok(fs.readdirSync(d).some((f) => f.startsWith('current.broken-')));
  }
});
test('yazılamayan disk bildirilir ve düzelir', async () => {
  const d = tmp(); const seen = []; const s = open(d, (e) => seen.push(e)); const e = await s.start(input);
  fs.mkdirSync(path.join(d, 'current.json.tmp')); s.update(e.id, { photoCount: 3 }, true); await s.flush();
  assert.equal(typeof seen[0], 'string'); fs.rmdirSync(path.join(d, 'current.json.tmp')); await s.close(); assert.equal(seen.at(-1), null); assert.equal(read(d).photoCount, 3);
});
test('arayüz çökmesi ve closeSync', async () => {
  const d = tmp(); const s = open(d); await s.start(input); s.markRendererGone(); assert.equal(s.getCurrent().crashed, true);
  await s.resume(); assert.equal(s.getCurrent().crashed, false); s.closeSync(); assert.equal(read(d).closedCleanly, true);
});
test('CSV', async () => {
  const c = jobsToCsv([job('1', { name: '=A;"b"', status: 'completed' })]); assert.ok(c.startsWith('\ufeffTarih;Saat;'));
  assert.match(c, /;"'=A;""b""";2;6x8 \(15x20 cm\);Parlak;P;Basıldı;\/x\/A\.JPG\r\n$/);
  const d = tmp(); const s = open(d); const e = await s.start({ ...input, name: 'A/B: "x"?' }); await s.end(e.id);
  assert.equal((await s.exportCsv(e.id)).fileName, '2026-11-29 A B x.csv');
});
