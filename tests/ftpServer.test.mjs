// Kamera FTP sunucusu (electron/camera/ftpServer.ts) testleri: npm test
// Gerçek bir FTP istemcisi olarak curl kullanılır (kameranın yerine).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cullprint-ftp-'));
const incoming = path.join(work, 'gelen');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const received = [];
let server, safeFileName;

before(async () => {
  const bundle = path.join(work, 'ftpServer.mjs');
  await build({ entryPoints: [path.join(root, 'electron/camera/ftpServer.ts')], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'warning' });
  const mod = await import(bundle);
  safeFileName = mod.safeFileName;
  server = new mod.CameraFtpServer({
    port: PORT, user: 'kamera', password: 'gizli-123', incomingDir: incoming, passivePorts: [PORT + 1, PORT + 20],
    allowedExtensions: new Set(['.jpg', '.jpeg', '.arw']), maxFileBytes: 5 * 1024 * 1024, onFile: (f) => received.push(f),
  });
  await server.start();
});
after(async () => { await server.stop(); fs.rmSync(work, { recursive: true, force: true }); });

const photo = (name, bytes = 300_000, seed = name) => {
  const p = path.join(work, name);
  fs.writeFileSync(p, Buffer.concat([Buffer.from([0xff, 0xd8]), crypto.createHash('sha512').update(seed).digest(), crypto.randomBytes(bytes), Buffer.from([0xff, 0xd9])]));
  return p;
};
const curl = (args) => new Promise((resolve) => execFile('curl', ['-sS', '--max-time', '15', ...args], (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr })));
const url = (p = '') => `ftp://127.0.0.1:${PORT}/${p}`;
const auth = ['-u', 'kamera:gizli-123'];
const files = () => fs.readdirSync(incoming).sort();

test('yanlış şifre reddedilir, dosya yazılmaz', async () => {
  const r = await curl(['-u', 'kamera:yanlis', '-T', photo('A.JPG'), url()]);
  assert.equal(r.code, 67);
  assert.deepEqual(files(), []);
});

test('EPSV, PASV ve aktif modla yükleme; kamera klasörleri düzleştirilir', async () => {
  const before = received.length;
  assert.equal((await curl([...auth, '-T', photo('DSC00001.JPG'), url()])).code, 0);
  assert.equal((await curl([...auth, '--disable-epsv', '-T', photo('DSC00002.JPG'), url()])).code, 0);
  assert.equal((await curl([...auth, '-P', '127.0.0.1', '-T', photo('DSC00003.ARW'), url()])).code, 0);
  assert.equal((await curl([...auth, '--ftp-create-dirs', '-T', photo('DSC00004.JPG'), url('DCIM/100MSDCF/')])).code, 0);
  assert.equal((await curl([...auth, '-T', photo('DSC00005.JPG'), url('%2E%2E/%2E%2E/etc/')])).code, 0);
  assert.deepEqual(files(), ['DSC00001.JPG', 'DSC00002.JPG', 'DSC00003.ARW', 'DSC00004.JPG', 'DSC00005.JPG']);
  assert.ok(fs.readFileSync(path.join(work, 'DSC00004.JPG')).equals(fs.readFileSync(path.join(incoming, 'DSC00004.JPG'))));
  assert.deepEqual(received.slice(before).map((f) => [f.name, f.resent, f.remoteAddress]), [
    ['DSC00001.JPG', false, '127.0.0.1'], ['DSC00002.JPG', false, '127.0.0.1'], ['DSC00003.ARW', false, '127.0.0.1'],
    ['DSC00004.JPG', false, '127.0.0.1'], ['DSC00005.JPG', false, '127.0.0.1'],
  ]);
});

test('aynı kare yeniden gelirse kopya yazılmaz, yeniden gönderim sayılır; farklı içerik _2 olur', async () => {
  const before = received.length;
  assert.equal((await curl([...auth, '-T', path.join(work, 'DSC00001.JPG'), url()])).code, 0);
  assert.equal((await curl([...auth, '-T', photo('DSC00001.JPG', 300_000, 'başka kare'), url()])).code, 0);
  assert.equal((await curl([...auth, '-T', path.join(work, 'DSC00001.JPG'), url()])).code, 0);
  assert.deepEqual(received.slice(before).map((f) => [f.name, f.resent]), [['DSC00001.JPG', true], ['DSC00001_2.JPG', false], ['DSC00001_2.JPG', true]]);
  assert.ok(files().includes('DSC00001_2.JPG'));
});

test('izin verilmeyen tür ve büyük dosya reddedilir, artık kalmaz', async () => {
  assert.notEqual((await curl([...auth, '-T', photo('not.txt', 10), url()])).code, 0);
  assert.notEqual((await curl([...auth, '-T', photo('BUYUK.JPG', 6 * 1024 * 1024), url()])).code, 0);
  assert.ok(!files().some((f) => /not\.txt|BUYUK/.test(f)));
});

test('kesilen yüklemeye kaldığı yerden devam edilir', async () => {
  const full = photo('DSC00009.JPG', 2_000_000);
  fs.writeFileSync(path.join(incoming, '.DSC00009.JPG.part'), fs.readFileSync(full).subarray(0, 700_000));
  const r = await curl([...auth, '-C', '-', '-T', full, url()]);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(fs.readFileSync(path.join(incoming, 'DSC00009.JPG')).equals(fs.readFileSync(full)));
  assert.ok(!fs.existsSync(path.join(incoming, '.DSC00009.JPG.part')));
});

const raw = (lines) => new Promise((resolve) => {
  const s = net.connect(PORT, '127.0.0.1'); let out = ''; let i = 0;
  s.setEncoding('utf8');
  s.on('data', (d) => { out += d; if (/\r\n$/.test(out) && i < lines.length) s.write(lines[i++] + '\r\n'); });
  s.on('close', () => resolve(out));
  setTimeout(() => s.destroy(), 3000);
});

test('girişsiz komut, başka makineye PORT ve art arda yanlış şifre', async () => {
  assert.match(await raw(['STOR x.jpg', 'QUIT']), /530 /);
  assert.match(await raw(['USER kamera', 'PASS gizli-123', 'PORT 10,0,0,9,0,21', 'QUIT']), /504 PORT must point to client/);
  const out = await raw(['USER kamera', 'PASS a', 'USER kamera', 'PASS b', 'USER kamera', 'PASS c', 'NOOP']);
  assert.equal((out.match(/530 /g) || []).length, 3);
  assert.doesNotMatch(out, /200 OK/);
});

test('dosya adı süzgeci', () => {
  assert.equal(safeFileName('../../etc/passwd'), 'passwd');
  assert.equal(safeFileName('C:\\x\\DSC1.JPG'), 'DSC1.JPG');
  assert.equal(safeFileName('.gizli.jpg'), null);
  assert.equal(safeFileName('a\u0000b.jpg'), 'ab.jpg');
  assert.equal(safeFileName(''), null);
});
