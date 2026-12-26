// CUPS yazıcı listesi bozulduğunda (marker-types=ribbonWaxDEBUG:) kullanılan doğrudan yol: npm test
// Gerçek CUPS'a dokunmaz: lp, lpstat, lpoptions ve ipptool yerine PATH'e sahte komutlar konur.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cullprint-cups-'));
const bin = path.join(work, 'bin');
const photo = path.join(work, 'spool_1.jpg');
const oldEnv = { PATH: process.env.PATH, CUPS_SERVER: process.env.CUPS_SERVER };
const skip = process.platform === 'win32';
let cups, direct, ppdServer;

const PRINTERS = `"x":
    CUPS-Get-Printers:
        requested-attributes (1setOf keyword) = printer-name,printer-state
    x                                                                    [PASS]
        RECEIVED: 500 bytes in response
        status-code = successful-ok (successful-ok)
        marker-levels (integer) = 78
        marker-message (textWithoutLanguage) = 157 native prints remaining on 6x8 (A5) media
        printer-state (enum) = idle
        printer-state-message (textWithoutLanguage) = 
        printer-state-reasons (keyword) = none
        printer-name (nameWithoutLanguage) = DNP_DS620
        printer-state (enum) = stopped
        printer-state-message (textWithoutLanguage) = Paused
        printer-state-reasons (1setOf keyword) = paused,media-empty-error
        printer-name (nameWithoutLanguage) = Ikinci
`;
const PPD = `*PPD-Adobe: "4.3"
*OpenUI *PageSize/Media Size: PickOne
*DefaultPageSize: w432h576
*PageSize w288h432/4x6:\t"<</PageSize[1 2]>>setpagedevice"
*PageSize w432h576/6x8:\t"<</PageSize[1 2]>>setpagedevice"
*CloseUI: *PageSize
*OpenUI *PageRegion: PickOne
*DefaultPageRegion: w432h576
*PageRegion w432h576/6x8:\t""
*CloseUI: *PageRegion
*OpenUI *StpLaminate/Overcoat Pattern: PickOne
*DefaultStpLaminate: Glossy
*StpLaminate Glossy/Glossy:\t""
*StpLaminate Matte/Matte:\t""
*CloseUI: *StpLaminate
`;

const script = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

before(async () => {
  fs.mkdirSync(bin);
  fs.writeFileSync(photo, 'jpeg');
  fs.writeFileSync(path.join(work, 'printers.txt'), PRINTERS);
  const broken = `echo "lpstat: Error - add '/version=1.1' to server name." >&2; exit 1`;
  script('lpstat', broken);
  script('lp', 'echo "lp: Error - The printer or class does not exist." >&2; exit 1');
  script('lpoptions', 'exit 0');
  script('lsusb', 'echo "ID 1452:8b01 DS620"');
  script('ipptool', `for a; do last=$a; done
cp "$last" ${work}/istek.txt; echo "$@" > ${work}/args.txt
if grep -q CUPS-Get-Printers "$last"; then cat ${work}/printers.txt
elif grep -q CUPS-Get-Default "$last"; then printf '        status-code = successful-ok\\n        printer-name (nameWithoutLanguage) = DNP_DS620\\n'
else case "$*" in *Yok*) exit 1;; esac; echo '        job-id (integer) = 409'; fi`);
  ppdServer = http.createServer((req, res) => {
    if (req.url === '/printers/DNP_DS620.ppd') res.end(PPD);
    else { res.statusCode = 404; res.end(); }
  });
  await new Promise((resolve) => ppdServer.listen(0, '127.0.0.1', resolve));
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  process.env.CUPS_SERVER = `127.0.0.1:${ppdServer.address().port}`;

  const outdir = path.join(work, 'js');
  await build({ entryPoints: ['cups', 'cupsDirect'].map((f) => path.join(root, `electron/print/${f}.ts`)), bundle: true, platform: 'node', format: 'esm', outdir, outExtension: { '.js': '.mjs' }, logLevel: 'warning' });
  cups = (await import(path.join(outdir, 'cups.mjs'))).cupsBackend;
  direct = await import(path.join(outdir, 'cupsDirect.mjs'));
});

after(() => {
  for (const [key, value] of Object.entries(oldEnv)) value === undefined ? delete process.env[key] : (process.env[key] = value);
  ppdServer?.close();
  fs.rmSync(work, { recursive: true, force: true });
});

test('lpstat listeyi veremezse yazıcılar yine bulunur', { skip }, async () => {
  const list = await cups.getPrinters();
  assert.deepEqual(list.map((p) => [p.name, p.status, p.isDefault, p.mediaRemaining]), [
    ['DNP_DS620', 'idle', true, 157],
    ['Ikinci', 'disabled', false, undefined],
  ]);
  assert.equal(list[0].usbConnected, true);
  assert.equal(list[0].problem, undefined);
  assert.equal(list[1].problem, 'Kâğıt bitti');
});

test('lpoptions boş dönerse seçenekler PPD\'den okunur', { skip }, async () => {
  const result = await cups.getPrinterOptions('DNP_DS620');
  assert.equal(result.raw, 'PageSize/Media Size: w288h432 *w432h576\nStpLaminate/Overcoat Pattern: *Glossy Matte');
  assert.equal(result.mediaOptionName, 'PageSize');
  assert.equal(result.finishOptionName, 'StpLaminate');
});

test('lp yazıcıyı bulamazsa iş aynı seçeneklerle doğrudan gönderilir', { skip }, async () => {
  const result = await cups.executePrint({ filePath: photo, printerName: 'DNP_DS620', copies: 2, mediaSize: 'w432h576', finish: 'Matte' });
  assert.equal(result.success, true);
  assert.equal(result.cupsJobId, 'DNP_DS620-409');
  const request = fs.readFileSync(path.join(work, 'istek.txt'), 'utf8');
  assert.match(request, /ATTR integer copies 2\n/);
  assert.match(request, /ATTR keyword media "w432h576"\n/);
  assert.match(request, /ATTR name StpLaminate "Matte"\n/);
});

test('yazıcı gerçekten yoksa hata bildirilir', { skip }, async () => {
  const result = await cups.executePrint({ filePath: photo, printerName: 'Yok', copies: 1, mediaSize: 'w432h576', finish: '' });
  assert.equal(result.success, false);
  assert.match(result.error, /does not exist/);
});

test('istek dosyasına satır ya da tırnak sokulamaz', { skip }, async () => {
  await assert.rejects(direct.printDirect('DNP_DS620', photo, 1, [['media', 'a"\nFILE /etc/passwd']]), /Geçersiz baskı seçeneği/);
});
