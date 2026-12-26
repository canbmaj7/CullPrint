// Kablosuz kamera: bağlantı ayarları (kalıcı), FTP sunucusunun yaşam döngüsü ve arayüze gösterilen durum.
// Electron'a bağlı değildir (dizinler dışarıdan verilir).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CameraFtpServer, listLocalAddresses, type FtpActivity, type ReceivedFile } from './ftpServer';
import type { CameraSettings, CameraStatus } from '../../src/utils/camera';

export type { CameraSettings, CameraStatus };

// Kamerada elle yazılacak: karışan karakterler (0/O, 1/l/I) yok
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const DEFAULT_PORT = 2121; // 21 Linux'ta yönetici ister
const DEFAULT_PASSIVE: [number, number] = [50000, 50010];
export const CAMERA_EXTENSIONS = new Set(['.jpg', '.jpeg', '.arw']);
// Linux NetworkManager ve Windows "Mobil etkin nokta" hotspot adresleri sabittir
const HOTSPOT_ADDRESSES = new Set(['10.42.0.1', '192.168.137.1']);

export function generatePassword(length = 8): string {
  const bytes = crypto.randomBytes(length);
  return Array.from(bytes, (b) => PASSWORD_ALPHABET[b % PASSWORD_ALPHABET.length]).join('');
}

const isPort = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) < 65536;

export class CameraService {
  private settings: CameraSettings;
  private server: CameraFtpServer | null = null;
  private dir: string | null = null;
  private error: string | null = null;
  private sessions = new Map<string, number>(); // adres → açık bağlantı sayısı
  private lastClient: string | null = null;
  private lastFileAt: number | null = null;
  private receivedCount = 0;
  private authFailedAt: number | null = null;
  private lastRejected: CameraStatus['lastRejected'] = null;

  constructor(
    private readonly settingsPath: string,
    defaultRoot: string,
    private readonly handlers: {
      onFile: (file: ReceivedFile) => void;
      onStatus: (status: CameraStatus) => void;
      onActivity?: (activity: FtpActivity) => void;
    }
  ) {
    this.settings = this.loadSettings(defaultRoot);
  }

  private loadSettings(defaultRoot: string): CameraSettings {
    let saved: Partial<CameraSettings> = {};
    try {
      saved = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
    } catch {
      // ilk açılış: varsayılanlar üretilip yazılır
    }
    const settings: CameraSettings = {
      user: typeof saved.user === 'string' && saved.user ? saved.user : 'cullprint',
      password: typeof saved.password === 'string' && saved.password.length >= 6 ? saved.password : generatePassword(),
      port: isPort(saved.port) ? saved.port : DEFAULT_PORT,
      passivePorts:
        Array.isArray(saved.passivePorts) && isPort(saved.passivePorts[0]) && isPort(saved.passivePorts[1]) && saved.passivePorts[0] <= saved.passivePorts[1]
          ? [saved.passivePorts[0], saved.passivePorts[1]]
          : DEFAULT_PASSIVE,
      root: typeof saved.root === 'string' && saved.root ? saved.root : defaultRoot,
    };
    this.saveSettings(settings);
    return settings;
  }

  private saveSettings(settings: CameraSettings) {
    try {
      fs.mkdirSync(path.dirname(this.settingsPath), { recursive: true });
      fs.writeFileSync(this.settingsPath, JSON.stringify(settings, null, 2));
    } catch (err) {
      console.error('Kamera ayarları kaydedilemedi:', err);
    }
  }

  get root() {
    return this.settings.root;
  }

  status(): CameraStatus {
    return {
      running: this.server !== null && !this.error,
      dir: this.dir,
      error: this.error,
      connected: [...this.sessions.keys()],
      lastClient: this.lastClient,
      lastFileAt: this.lastFileAt,
      receivedCount: this.receivedCount,
      authFailedAt: this.authFailedAt,
      lastRejected: this.lastRejected,
      addresses: listLocalAddresses().map((a) => ({ ...a, hotspot: HOTSPOT_ADDRESSES.has(a.address) })),
      settings: { ...this.settings },
    };
  }

  private emit() {
    this.handlers.onStatus(this.status());
  }

  /** Etkinliğin klasörüne alım başlar; aynı klasör için zaten çalışıyorsa dokunulmaz */
  async start(dir: string): Promise<CameraStatus> {
    if (this.server && this.dir === dir && !this.error) return this.status();
    await this.stop();
    this.dir = dir;
    this.receivedCount = 0;
    this.lastFileAt = null;
    this.authFailedAt = null;
    this.lastRejected = null;
    const server = new CameraFtpServer({
      port: this.settings.port,
      user: this.settings.user,
      password: this.settings.password,
      incomingDir: dir,
      passivePorts: this.settings.passivePorts,
      allowedExtensions: CAMERA_EXTENSIONS,
      onFile: (file) => {
        this.lastFileAt = Date.now();
        this.lastClient = file.remoteAddress;
        if (this.lastRejected?.reason === 'incomplete' && this.lastRejected.name === file.name) this.lastRejected = null;
        if (!file.resent) this.receivedCount++;
        this.handlers.onFile(file);
        this.emit();
      },
      onActivity: (activity) => this.onActivity(activity),
    });
    this.server = server;
    try {
      await server.start();
      this.error = null;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      this.error =
        code === 'EADDRINUSE'
          ? `${this.settings.port} numaralı port başka bir program tarafından kullanılıyor.`
          : code === 'EACCES'
            ? `${this.settings.port} numaralı port için yetki yok.`
            : `Kamera sunucusu açılamadı: ${err instanceof Error ? err.message : String(err)}`;
    }
    this.emit();
    return this.status();
  }

  async stop() {
    const server = this.server;
    this.server = null;
    this.dir = null;
    this.error = null;
    this.sessions.clear();
    if (server) await server.stop().catch(() => {});
    this.emit();
  }

  /** Şifre yenilenir: kameraya yeniden girilmesi gerekir. Çalışan sunucu yeni şifreyle yeniden açılır. */
  async regeneratePassword(): Promise<CameraStatus> {
    this.settings = { ...this.settings, password: generatePassword() };
    this.saveSettings(this.settings);
    const dir = this.dir;
    if (dir) {
      await this.stop();
      return this.start(dir);
    }
    this.emit();
    return this.status();
  }

  /** Port değişir (ör. 2121 başka programdaysa); çalışan sunucu yeni portla yeniden açılır. Kameraya yeniden girilmeli. */
  async setPort(port: number): Promise<CameraStatus> {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Port 1024 ile 65535 arasında olmalı.');
    const [pmin, pmax] = this.settings.passivePorts;
    if (port >= pmin && port <= pmax) throw new Error(`Port ${pmin}–${pmax} aralığında olamaz (pasif bağlantılar için ayrılmış).`);
    this.settings = { ...this.settings, port };
    this.saveSettings(this.settings);
    const dir = this.dir;
    if (dir) {
      await this.stop();
      return this.start(dir);
    }
    this.emit();
    return this.status();
  }

  private onActivity(activity: FtpActivity) {
    this.handlers.onActivity?.(activity);
    const { remoteAddress } = activity;
    if (activity.type === 'connect') {
      this.sessions.set(remoteAddress, (this.sessions.get(remoteAddress) ?? 0) + 1);
      this.lastClient = remoteAddress;
      this.emit();
    } else if (activity.type === 'disconnect') {
      const count = (this.sessions.get(remoteAddress) ?? 1) - 1;
      if (count > 0) this.sessions.set(remoteAddress, count);
      else this.sessions.delete(remoteAddress);
      this.emit();
    } else if (activity.type === 'login') {
      this.authFailedAt = activity.ok ? null : Date.now();
      if (!activity.ok) console.warn('Kamera girişi reddedildi (yanlış kullanıcı/şifre):', remoteAddress);
      this.emit();
    } else if (activity.type === 'rejected') {
      const match = /^(file-type|too-large|incomplete):(.*)$/.exec(activity.reason);
      if (match) {
        this.lastRejected = { name: match[2], reason: match[1] === 'too-large' ? 'size' : match[1] === 'incomplete' ? 'incomplete' : 'type', at: Date.now() };
        this.emit();
      }
    }
  }
}
