# CullPrint — Claude için notlar

Bu dosya sadece Claude'un otomatik yüklediği, projeye özel kritik kurallar ve tuzaklar içindir. Genel mimari/ilerleme için `memory-bank/` (Claude + Gemini ortak, elle güncellenen) klasörüne bakın — orası araçtan bağımsız, burası Claude'a özel.

## Kesinlikle uyulması gereken kurallar

- **Baskı raster'ı her zaman tam çözünürlüklü orijinal dosyadan üretilir.** Asıl yol ana süreçte sharp'tır (`electron/raster.ts`, `render-print-raster` IPC, dosya yolundan okur); sharp yoksa `src/utils/rasterizer.ts` canvas yedeği `media://` kullanır. `media-thumb://` sadece önizlemeler içindir: `Filmstrip.tsx` ve `QueueDrawer.tsx` (240px), `CropViewer.tsx` (1600px). Arayüzde `media://` (26 MP orijinal) ile küçük resim gösterme, çözümlemesi arayüzü kilitler — baskıda asla kullanılmaz.
- **Baskı JPEG'i başlıksız yazılmaz:** `electron/raster.ts` içindeki sharp zinciri `.withMetadata({ density: 300 })` içermek zorundadır. sharp varsayılan olarak APP bloğu yazmaz (dosya `ffd8 ffdb` ile başlar); CUPS'un `imagetoraster` filtresi böyle bir JPEG'i açamaz, **hata vermeden 0 baytlık raster** üretir ve iş `canceled-at-device` ile düşer — arayüzde hiçbir belirti olmadan hiçbir baskı çıkmaz (2026-09-20'de gerçek DS620 ile bulundu). Sorunun renk alt örneklemesiyle ilgisi yok, `4:4:4` kalabilir. Doğrulama: `cupsfilter -p /etc/cups/ppd/<yazıcı>.ppd -m application/vnd.cups-raster <dosya.jpg> | wc -c` — 0 dönerse dosyayı filtre tanımıyordur.
- **RAW (ARW) kimliği özgün yoldur, okuma `resolveImageSource`'tandır** (`electron/raw.ts`): liste, rozet, kuyruk ARW yolunu tutar; `media://`, `media-thumb://`, `parseImageInfo` ve baskı raster'ı dosyayı yalnızca `resolveImageSource` ile açar (gömülü JPEG'i çıkarır). Yeni bir okuma yolu eklersen ham dosyayı doğrudan `sharp`/`fs` ile açma.
- **Renk ayarı hesabı tek yerdedir:** `src/utils/adjust.ts` (`buildColorTransform`). Önizleme (SVG), sharp ve canvas yedeği bunu kullanır; nötr ayar hiç uygulanmaz (çıktı bayt bayt eski). Sığdır modunda beyaz şeritlere uygulanmaz.
- **Kırpma hesabı tek yerdedir:** `src/utils/crop.ts` (`computeCropRect`, `getTargetRatio`, `getCropAxis`). Önizleme çerçevesi, kadraj ekseni, canvas ve sharp yolu hep bunu ve seçili kâğıdın oranını kullanır; sabit 4:3 yazma.
- **Baskı arayüzü bekletmez:** `enqueuePrint` (App.tsx) işleri `printChainRef` zincirinde sırayla hazırlayıp gönderir; buton/Space kilitlenmez. Ayarlar basıldığı anda iş nesnesine sabitlenir.
- **Yazıcıyı DNP DS620'ye özel hardcode etme** (arayüz metinleri dahil; README'de yalnızca "DS620 ile test edildi" notu var). DNP varsayılan/öncelikli davranış olarak korunur ama yeni kod herhangi bir CUPS/Windows yazıcısıyla ve kâğıt boyutuyla çalışmalı.
- **`execute-print`/`cancel-print-job` her zaman `execFile` (argüman dizisi) kullanır, `exec` (shell string) değil** — shell injection riski. Sadece salt-okunur `lpstat`/`lpoptions`/`lsusb` çağrıları `exec` kalabilir.
- **Yazıcı kodu `electron/print/` altındadır** (`PrintBackend`: `cups.ts` Linux/macOS, `windows.ts` + `windows.ps1` Windows). `main.ts`'e yazıcı komutu ekleme; iki arka ucu da güncelle.
- **Windows arka ucu tek, kalıcı bir `powershell.exe` sürecidir.** Parametreler yalnızca base64 JSON olarak gider; `windows.ps1`'e ya da komut satırına kullanıcı verisi (yazıcı adı, dosya yolu) asla string olarak gömülmez. Kullanıcıya gösterilen metinler `windows.ts`'tedir, `.ps1` yalnızca `CP_*` kodu atar. `windows.ps1` UTF-8 **BOM** ile kaydedilir (PowerShell 5.1). PowerShell'i Linux'ta test etmek için taşınabilir `pwsh` scratchpad'e indirilebilir (sözdizimi + protokol; System.Printing yok).
- Windows medya değeri `w<pt>h<pt>|<RawKind>` biçimindedir (rasterizer boyutu okur, arka uç sürücü kâğıdını RawKind ile seçer).

## İş akışı

- Kod değişikliğinden sonra **her zaman** `npm run compile` (`tsc && vite build`) ile doğrula, hata yoksa commit at.
- Bu proje hem Claude hem **Gemini (Antigravity CLI / `agy`, MCP köprüsü üzerinden)** tarafından geliştiriliyor — `mcp__antigravity__use_antigravity` ile görev gönderilip `git diff` + derleme ile doğrulanıyor. Gemini'nin çıktısını asla kör kabul etme.
- Önemli bir mimari/özellik değişikliğinden sonra `memory-bank/aktifBaglam.md` ve `ilerleme.md`'yi güncelle (bu ikisi hem Claude hem Gemini tarafından güncel tutulmalı).
- Gerçek DNP DS620 ile fiziksel test 2026-09-19'da yapıldı (Gutenprint, `gutenprint53+usb://dnp-ds620/<SERİ>`). Kullanıcı `sys` grubunda: `lpadmin`/`cupsdisable`/`cupsenable` sudo'suz çalışır (`sudo` Claude Code içinde şifre soramaz).
- **Kâğıt harcamadan test (kuru baskı):** `cupsdisable -r "CullPrint kuru test" <yazıcı>` → uygulamadan bas → `/tmp/cullprint-spool/` içindeki son JPEG'i **uygulama açıkken** incele (geçici dosyalar kapanışta ve açılışta silinir) → işleri `cancel` ile sil. **`cupsenable`'dan önce mutlaka `lpstat -o` ile kuyruğun boş olduğunu doğrula** — bekleyen iş anında basılır.
- Yazıcı değişirse CUPS kuyruğu eski seri numarasını arar ("No matching printers found!"); `lpadmin -p <yazıcı> -v gutenprint53+usb://dnp-ds620/<YENİ_SERİ>` (seri: `lsusb -v -d 1452:` → iSerial).

## Kalıcılık

- **Etkinlik akışı (2026-12-20):** uygulama karşılama ekranıyla açılır; klasör etkinlik başlarken seçilir (üst çubukta klasör/fotoğraf düğmesi yok, sürükle-bırak var). Kadraj, döndürme, sığdır, renk, "Basıldı" sayıları ve baskı günlüğü **etkinlikte** yaşar: `userData/events/current.json` (süren), `archive/<id>.json` (biten; fotoğraf ayarları atılır). Yazma tek yerde: `electron/events.ts` (`EventStore`; atomik tmp→fsync→rename, ~1 sn toplama, baskıda beklemeden). Arayüz fark bildirir: `src/hooks/useEventPersistence.ts`. Model ve saf yardımcılar: `src/utils/event.ts`. Fotoğraf kimliği yol değil `photoKey` (ad + bayt boyutu): kart başka yola bağlansa da ayarlar korunur.
- Yeni bir fotoğraf ayarı eklersen `photoEdits` / `samePhotoState` / `addFilesToPhotos`'a da ekle, yoksa yeniden açılışta kaybolur. Baskı sayısını yalnızca `recordPrintedCount` değiştirir.
- Etkinliğin dışında kalıcı (localStorage, global): rulo sayacı, yazıcı ayarları, tema, rulo kapasitesi, iptal süresi. Kuyruk çekmecesi her açılışta boştur. Eski `cullprint_printed_counts` açılışta silinir.
- Çökme: `closedCleanly` kapanışta (`will-quit`, kayıt bitene dek bekletilir) yazılır; açılışta `false` ise karşılama ekranı uyarı gösterir. Arayüz süreci çökerse pencere yeniden yüklenir ve karşılama ekranı açılır. `npm test` kayıt katmanını dener (`tests/events.test.mjs`).
- Kablosuz kamera (Wi‑Fi FTP, uygulama içi FTP sunucusu; her kare akar + kameradan yeniden gönderilen kare kendiliğinden basılır; hotspot + mekân Wi‑Fi'ı) **kodlandı, gerçek Sony ile denenmedi**: `memory-bank/planKamera.md`. Sunucu `electron/camera/ftpServer.ts`, yaşam döngüsü/ayarlar `electron/camera/service.ts` (`userData/camera.json`), paylaşılan tipler `src/utils/camera.ts`, kameradan baskı `App.tsx` (`schedulePrint`, en az 5 sn iptal, yalnız etkinlik ekranında). Kamera etkinliğinin klasörü silinirken `isInside` kök kontrolü kaldırılmaz. Testte gerçek `~/Resimler`'e yazmamak için test profiline `camera.json` (`root`, `port`) önceden yaz. Sunucuya kullanıcı verisini (dosya adı) yalnızca `safeFileName` ile sok; gelen dosya `.part`'tan taşınmadan listeye/baskıya girmez.
- Arayüzü sahte yazıcıyla uçtan uca denemek için ekranı kirletmeyen sanal masaüstü: `kwin_wayland --virtual --no-lockscreen --socket wayland-cpt --width 1440 --height 900` + Electron'a `WAYLAND_DISPLAY=wayland-cpt --ozone-platform=wayland`. Electron'un `--headless` kipinde pencere 0×0 olur, tıklamalar güvenilmez.
- Tek örnek kilidi var (`requestSingleInstanceLock`): test için ikinci bir örnek açarken ayrı `--user-data-dir`, `XDG_CACHE_HOME` ve **kısa** `TMPDIR` kullan (uzun TMPDIR'de Chromium soketi SIGTRAP ile çöker), yoksa kullanıcının açık uygulamasının geçici dosyalarını silebilir.

## Bilinen küçük eksik

- (Düzeltildi 2026-09-19) Ayarlar Modalı açıkken `Q` artık Kuyruk Çekmecesini açmıyor.
