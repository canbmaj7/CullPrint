// Linux: aynı model başka bir yazıcı takılınca CUPS kuyruğunu ona çevirir.
//
// USB kuyruğu yazıcıyı seri numarasıyla arar (gutenprint53+usb://dnp-ds620/<SERİ>). Aynı modelden ikinci yazıcı
// takılınca iş "No matching printers found!" ile sessizce bekler. Kuyruğun yazıcısı takılı değilse ve yerine
// sürücünün bulduğu tek bir aynı model yazıcı varsa adres güncellenir; belirsizlikte hiçbir şey değiştirilmez.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const USB_DEVICES = '/sys/bus/usb/devices';
const NOTICE_MS = 60_000;
const env = () => ({ ...process.env, LC_ALL: 'C' });

/** USB aygıt adresini model ve seri numarasına böler; tanınmayan biçimde null */
export function splitDeviceUri(uri: string): { model: string; serial: string } | null {
  // usb://DNP/DS620?serial=ABC
  const query = /^(usb:\/\/[^?]+)\?(?:.*&)?serial=([^&]+)/.exec(uri);
  if (query) return { model: query[1], serial: decodeURIComponent(query[2]) };
  // gutenprint53+usb://dnp-ds620/ABC
  const plain = /^(gutenprint\d*\+usb:\/\/[^/?]+)\/([^/?]+)$/.exec(uri);
  return plain ? { model: plain[1], serial: decodeURIComponent(plain[2]) } : null;
}

/** Kuyruğun çevrileceği adres; yazıcısı takılıysa, aday yoksa ya da birden çoksa null */
export function findReplacement(queueUri: string, available: string[], attachedSerials: Set<string>): string | null {
  const queue = splitDeviceUri(queueUri);
  if (!queue || attachedSerials.has(queue.serial)) return null;
  const candidates = [...new Set(available)].filter((uri) => {
    const device = splitDeviceUri(uri);
    return device?.model === queue.model && device.serial !== queue.serial && attachedSerials.has(device.serial);
  });
  return candidates.length === 1 ? candidates[0] : null;
}

/** `lpstat -v` → kuyruk adı ve adresi */
export function parseQueues(stdout: string): { name: string; uri: string }[] {
  return [...stdout.matchAll(/^device for (\S+): (\S+)$/gm)].map((m) => ({ name: m[1], uri: m[2] }));
}

async function readUsbSerials(root: string): Promise<Set<string>> {
  const names = await fs.promises.readdir(root).catch(() => [] as string[]);
  const serials = await Promise.all(
    names.map((name) => fs.promises.readFile(path.join(root, name, 'serial'), 'utf8').then((s) => s.trim(), () => ''))
  );
  return new Set(serials.filter(Boolean));
}

const switches = new Map<string, number>(); // kuyruk → son çevrilme anı (ms)
let lastSerials = '';

/** Yazıcı yoklamasında çağrılır; takılı USB aygıtları değişmedikçe hiçbir komut çalıştırmaz */
export async function followReplacedPrinters(usbRoot = USB_DEVICES): Promise<void> {
  if (process.platform !== 'linux') return;
  const attached = await readUsbSerials(usbRoot);
  const signature = [...attached].sort().join('\n');
  if (signature === lastSerials) return;
  try {
    const { stdout } = await execFileAsync('lpstat', ['-v'], { env: env(), timeout: 5000 });
    for (const { name, uri } of parseQueues(stdout)) {
      const queue = splitDeviceUri(uri);
      if (!queue || attached.has(queue.serial)) continue;
      const scheme = uri.slice(0, uri.indexOf(':'));
      const found = await execFileAsync('lpinfo', ['--include-schemes', scheme, '-v'], { env: env(), timeout: 15000 });
      const available = [...found.stdout.matchAll(/^direct (\S+)$/gm)].map((m) => m[1]);
      const next = findReplacement(uri, available, attached);
      if (!next) continue;
      await execFileAsync('lpadmin', ['-p', name, '-v', next], { env: env(), timeout: 10000 });
      switches.set(name, Date.now());
      console.log(`Kuyruk takılı yazıcıya çevrildi: ${name}: ${uri} → ${next}`);
      await resumeHeldJobs(name);
    }
    lastSerials = signature;
  } catch (err) {
    // Yazıcı yeni takılmış ve henüz hazır olmayabilir: sonraki yoklamada yeniden denenir
    console.warn('Takılı yazıcı denetlenemedi:', err instanceof Error ? err.message : err);
  }
}

/** Eski yazıcıyı arayıp 5 dakika bekletilen işler hemen sürer */
async function resumeHeldJobs(name: string) {
  const { stdout } = await execFileAsync('lpstat', ['-o', name], { env: env(), timeout: 5000 });
  for (const line of stdout.split('\n')) {
    const id = line.split(/\s+/)[0];
    if (!id) continue;
    await execFileAsync('lp', ['-i', id, '-H', 'resume'], { env: env(), timeout: 5000 }).catch((err) => {
      console.warn('Bekleyen iş sürdürülemedi, CUPS kendisi yeniden dener:', id, err.message);
    });
  }
}

/** Kuyruk az önce çevrildiyse arayüzde gösterilecek bilgi */
export function replacedNotice(name: string, now = Date.now()): string | undefined {
  const at = switches.get(name);
  return at !== undefined && now - at < NOTICE_MS ? 'Başka bir yazıcı takıldı, kuyruk ona geçirildi.' : undefined;
}

/** Kalan kâğıt değeri önceki yazıcıdan mı: yeni yazıcı ilk baskıda bildirene dek gösterilmez */
export function isSupplyFromOldPrinter(name: string, markerChangeTime: number | undefined): boolean {
  const at = switches.get(name);
  return at !== undefined && (markerChangeTime ?? 0) * 1000 < at;
}
