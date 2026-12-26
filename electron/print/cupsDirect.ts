// CUPS yazıcı listesi bozulduğunda kullanılan doğrudan IPP yolu.
//
// Baskı filtresi ile yazıcı sürücüsü aynı stderr hattına yazar; satırları iç içe geçince CUPS
// `marker-types=ribbonWaxDEBUG:` gibi geçersiz bir değer saklar. Bundan sonra lp, lpstat -p ve lpoptions
// yazıcı sağlam ve bağlı olduğu hâlde onu bulamaz; değer ancak yeni bir iş basılınca düzelir. Buradaki
// istekler bozulabilen alanları hiç istemez ve yazıcıyı adıyla çağırır, bu yüzden o hâlde de çalışır.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const TIMEOUT_MS = 10_000;

export interface DirectPrinter {
  name: string;
  status: string;
  message: string;
  reasons: string[];
  isDefault: boolean;
  mediaRemaining?: number;
  markerLevel?: number;
}

export function cupsHost(): string {
  const server = process.env.CUPS_SERVER ?? '';
  // CUPS_SERVER bir soket yolu da olabilir; ipptool yalnızca ağ adresiyle çalışır
  if (!server || server.startsWith('/')) return 'localhost:631';
  const host = server.split('/')[0];
  return /:\d+$/.test(host) ? host : `${host}:631`;
}

/** lp/lpstat/lpoptions çıktısı, CUPS'un yazıcı listesini veremediğini mi söylüyor? */
export function isPrinterListFailure(err: unknown): boolean {
  const e = err as { stderr?: string; message?: string } | undefined;
  return /version=1\.1|bad-request|does not exist|unable to get PPD/i.test(`${e?.stderr ?? ''} ${e?.message ?? ''}`);
}

async function runIpp(testFile: string, uriPath: string, extraArgs: string[] = []): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cullprint-ipp-'));
  try {
    const file = path.join(dir, 'istek.test');
    await fs.promises.writeFile(file, testFile);
    const { stdout } = await execFileAsync('ipptool', ['-tv', ...extraArgs, `ipp://${cupsHost()}${uriPath}`, file], {
      env: { ...process.env, LC_ALL: 'C' },
      timeout: TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
    });
    return stdout;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

const HEADER = `GROUP operation-attributes-tag
ATTR charset attributes-charset utf-8
ATTR language attributes-natural-language en
`;

const STATUS_NAMES: Record<string, string> = { idle: 'idle', processing: 'printing', stopped: 'disabled' };

/** ipptool -tv çıktısındaki yanıt alanlarını yazıcılara ayırır (bir alan yinelenince yeni yazıcı başlar). */
export function parsePrinters(output: string): Omit<DirectPrinter, 'isDefault'>[] {
  const groups: Record<string, string>[] = [];
  const response = output.slice(Math.max(0, output.indexOf('status-code =')));
  for (const line of response.split('\n')) {
    const match = line.match(/^\s+(printer-[\w-]+|marker-[\w-]+) \([^)]*\) = (.*)$/);
    if (!match) continue;
    let current = groups[groups.length - 1];
    if (!current || match[1] in current) groups.push((current = {}));
    current[match[1]] = match[2].trim();
  }
  return groups
    .filter((g) => g['printer-name'])
    .map((g) => {
      const remaining = g['marker-message']?.match(/(\d+)\s+(?:native\s+)?prints?\s+remaining/i);
      const level = Number.parseInt(g['marker-levels'] ?? '', 10);
      const state = g['printer-state'] ?? '';
      return {
        name: g['printer-name'],
        status: STATUS_NAMES[state] ?? state,
        message: g['printer-state-message'] ?? '',
        reasons: (g['printer-state-reasons'] ?? '').split(',').filter((r) => r && r !== 'none'),
        mediaRemaining: remaining ? Number(remaining[1]) : undefined,
        markerLevel: level >= 0 ? level : undefined,
      };
    });
}

export async function getPrintersDirect(): Promise<DirectPrinter[]> {
  const wanted = 'printer-name,printer-state,printer-state-message,printer-state-reasons,marker-message,marker-levels';
  const [list, fallback] = await Promise.all([
    runIpp(`{\nOPERATION CUPS-Get-Printers\n${HEADER}ATTR keyword requested-attributes ${wanted}\n}\n`, '/'),
    // Varsayılan yazıcı tanımlı değilse CUPS hata döndürür, bu bir sorun değil
    runIpp(`{\nOPERATION CUPS-Get-Default\n${HEADER}ATTR keyword requested-attributes printer-name\n}\n`, '/').catch(() => ''),
  ]);
  const defaultName = parsePrinters(fallback)[0]?.name;
  return parsePrinters(list).map((p) => ({ ...p, isDefault: p.name === defaultName }));
}

function fetchPpd(printerName: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = `http://${cupsHost()}/printers/${encodeURIComponent(printerName)}.ppd`;
    const req = http.get(url, { timeout: TIMEOUT_MS }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`PPD alınamadı (HTTP ${res.statusCode})`));
        return;
      }
      res.setEncoding('utf8');
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve(body));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('PPD isteği zaman aşımına uğradı')));
    req.on('error', reject);
  });
}

/** PPD'yi `lpoptions -l` biçimine çevirir: "PageSize/Media Size: B7 *w432h576 ..." */
export function ppdToLpOptions(ppd: string): string {
  const lines = ppd.split(/\r?\n/);
  const defaults = new Map<string, string>();
  for (const line of lines) {
    const match = line.match(/^\*Default(\w+):\s*(\S+)/);
    if (match) defaults.set(match[1], match[2]);
  }
  const out: string[] = [];
  let open: { name: string; label: string; choices: string[] } | null = null;
  for (const line of lines) {
    const start = line.match(/^\*(?:JCL)?OpenUI \*(\w+)(?:\/([^:]*))?:/);
    if (start) {
      open = { name: start[1], label: start[2] ?? start[1], choices: [] };
    } else if (open && /^\*(?:JCL)?CloseUI/.test(line)) {
      // lpoptions da PageRegion'ı göstermez (PageSize'ın kopyası)
      if (open.name !== 'PageRegion' && open.choices.length > 0) {
        const selected = defaults.get(open.name);
        out.push(`${open.name}/${open.label}: ${open.choices.map((c) => (c === selected ? `*${c}` : c)).join(' ')}`);
      }
      open = null;
    } else if (open) {
      const choice = line.match(/^\*(\w+) ([^\s/:]+)/);
      if (choice && choice[1] === open.name) open.choices.push(choice[2]);
    }
  }
  return out.join('\n');
}

export async function getLpOptionsDirect(printerName: string): Promise<string> {
  return ppdToLpOptions(await fetchPpd(printerName));
}

// Değerler istek dosyasına yazılır: yalnızca CUPS seçeneklerinde geçerli karakterlere izin verilir
const SAFE_TOKEN = /^[\w.*+-]+$/;

/** Dosyayı `lp` ile aynı seçeneklerle, yazıcı listesine bakmadan kuyruğa koyar. */
export async function printDirect(
  printerName: string,
  filePath: string,
  copies: number,
  options: [name: string, value: string][],
): Promise<string> {
  for (const token of options.flat()) {
    if (!SAFE_TOKEN.test(token)) throw new Error(`Geçersiz baskı seçeneği: ${token}`);
  }
  const attrs = options.map(([name, value]) => `ATTR ${name === 'media' ? 'keyword' : 'name'} ${name} "${value}"`);
  const request = `{
OPERATION Print-Job
${HEADER}ATTR uri printer-uri $uri
ATTR name requesting-user-name $user
ATTR name job-name $basename
ATTR mimeMediaType document-format application/octet-stream
GROUP job-attributes-tag
ATTR integer copies ${Math.max(1, Math.trunc(copies) || 1)}
${attrs.join('\n')}
FILE $filename
STATUS successful-ok
}
`;
  const uriPath = `/printers/${encodeURIComponent(printerName)}`;
  const stdout = await runIpp(request, uriPath, ['-f', filePath, '-d', `basename=${path.basename(filePath)}`]);
  const id = stdout.match(/job-id \(integer\) = (\d+)/)?.[1];
  if (!id) throw new Error('CUPS işi kabul etmedi');
  return `${printerName}-${id}`;
}
