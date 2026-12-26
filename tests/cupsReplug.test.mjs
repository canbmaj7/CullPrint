// Yazıcı değişince kuyruğun takılı yazıcıya çevrilmesi: npm test. Gerçek CUPS'a dokunmaz (sahte komutlar PATH'te).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cullprint-replug-'));
const usb = path.join(work, 'usb');
const log = path.join(work, 'log');
const oldPath = process.env.PATH;
const A = 'gutenprint53+usb://dnp-ds620/AAA';
const B = 'gutenprint53+usb://dnp-ds620/BBB';
let lib;

const plug = (...serials) => {
  fs.rmSync(usb, { recursive: true, force: true });
  for (const s of serials) {
    fs.mkdirSync(path.join(usb, s), { recursive: true });
    fs.writeFileSync(path.join(usb, s, 'serial'), `${s}\n`);
  }
};
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);

before(async () => {
  const bin = path.join(work, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(work, 'uri'), A);
  const script = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${log}\n${body}\n`, { mode: 0o755 });
  script('lpstat', `if [ "$1" = -v ]; then echo "device for DNP: $(cat ${work}/uri)"; else echo "DNP-7 can 1024 Sat"; fi`);
  script('lpinfo', `for f in ${usb}/*; do echo "direct gutenprint53+usb://dnp-ds620/$(basename $f)"; done`);
  script('lpadmin', `[ -f ${work}/yetki-yok ] && exit 1; printf %s "$4" > ${work}/uri`);
  script('lp', '');
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  const outfile = path.join(work, 'replug.mjs');
  await build({ entryPoints: [path.join(root, 'electron/print/cupsReplug.ts')], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'warning' });
  lib = await import(outfile);
});
after(() => {
  process.env.PATH = oldPath;
  fs.rmSync(work, { recursive: true, force: true });
});

test('yerine geçecek yazıcı: yalnızca tek ve aynı model', () => {
  const on = (...s) => new Set(s);
  assert.equal(lib.findReplacement(A, [B], on('BBB')), B);
  assert.equal(lib.findReplacement(A, [A, B], on('AAA', 'BBB')), null, 'kendi yazıcısı takılı');
  assert.equal(lib.findReplacement(A, [B, 'gutenprint53+usb://dnp-ds620/CCC'], on('BBB', 'CCC')), null, 'iki aday');
  assert.equal(lib.findReplacement(A, ['gutenprint53+usb://dnp-dsrx1/BBB'], on('BBB')), null, 'başka model');
  assert.equal(lib.findReplacement('usb://HP/X?serial=1', ['usb://HP/X?serial=2'], on('2')), 'usb://HP/X?serial=2');
  assert.equal(lib.findReplacement('ipp://ofis/yazici', [B], on('BBB')), null, 'ağ yazıcısı');
});

test('yazıcı değişimi: bir kez çevrilir, bekleyen iş sürer, eski kâğıt bilgisi gizlenir', { skip: process.platform !== 'linux' }, async () => {
  plug('AAA');
  await lib.followReplacedPrinters(usb);
  assert.ok(!calls().some((c) => /^(lpadmin|lpinfo)/.test(c)), 'doğru yazıcıda dokunulmaz');

  plug(); // kablo çekildi
  await lib.followReplacedPrinters(usb);
  assert.ok(!calls().some((c) => c.startsWith('lpadmin')));

  plug('BBB');
  fs.writeFileSync(path.join(work, 'yetki-yok'), '');
  await lib.followReplacedPrinters(usb);
  assert.equal(lib.replacedNotice('DNP'), undefined);
  fs.rmSync(path.join(work, 'yetki-yok'));
  await lib.followReplacedPrinters(usb); // başarısız deneme yinelenir
  assert.equal(fs.readFileSync(path.join(work, 'uri'), 'utf8'), B);
  assert.ok(calls().includes('lp -i DNP-7 -H resume'));
  assert.match(lib.replacedNotice('DNP'), /geçirildi/);
  assert.equal(lib.replacedNotice('DNP', Date.now() + 120_000), undefined);
  const now = Math.floor(Date.now() / 1000);
  assert.equal(lib.isSupplyFromOldPrinter('DNP', now - 100), true);
  assert.equal(lib.isSupplyFromOldPrinter('DNP', now + 5), false);
  assert.equal(lib.isSupplyFromOldPrinter('Baska', now - 100), false);

  const count = calls().length;
  await lib.followReplacedPrinters(usb);
  assert.equal(calls().length, count, 'aygıtlar değişmedikçe komut çalışmaz');
});
