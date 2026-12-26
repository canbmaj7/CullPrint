# Aktif Bağlam

## Mevcut Odak
**Windows testi bekleniyor (2026-09-20).** Linux sürümü DS620 ile fiziksel olarak test edildi ve kullanımda.
Windows yazdırma arka ucu yazıldı ama gerçek Windows + DS620 ile henüz denenmedi; kullanıcı Actions
run 35460504144'ün `.exe`'siyle (taşınabilir `CullPrint 1.0.0.exe`) test edecek. Sonuçlar gelince önce
onlara göre düzeltme yapılacak. Uygulama artık yazıcıdan bağımsız sunuluyor (README: "DS620 ile test edildi").

## Son Deneme: Kablosuz kamera, gerçek etkinlik (2026-12-26)
A7 V kareleri iPhone hotspot'undan geldi, ama kamera uzaklaşınca hız 0,1–1 MB/sn'ye düştü ve bağlantı koptu; etkinlik karttan
sürdü. Yarım kare hatası düzeltildi. Öneri: 5 GHz seyahat router'ı, küçük JPEG, yalnızca basılacak kareyi göndermek.

## Son Eklenen: Etkinlik klasörü + Karttan Al (2026-12-26)
Etkinlik başlayınca klasörü kendiliğinden açılır; SD kart takılınca seçim penceresi (yeni/alınan, saat grupları, büyük
görünüm) çıkar, seçilenler arka planda klasöre kopyalanır. Karşılama ekranı sadeleşti. Çekim saatinin 3 saat kayık
görünmesi de düzeltildi. Sahte kartla uçtan uca denendi; gerçek kartla bağlama, seçme ve alma da doğrulandı.
Ayrıntı: `planKarttanAl.md`.

## Son Düzeltme: "Yazıcı bulunamadı" (2026-12-26, canlı etkinlikte bulundu)
Yazıcı bağlıyken bile baskı "printer or class does not exist" ile düşüyordu. Neden: sürücünün durum satırına filtrenin
`DEBUG:` metni karışıyor, CUPS geçersiz `marker-types` yüzünden yazıcı listesini hiç veremiyor. Çözüm:
`electron/print/cupsDirect.ts` (liste, seçenekler ve baskı doğrudan IPP ile). Ayrı bir deneme CUPS'unda hata üretilip
doğrulandı: yazıcıya giden veri `lp` ile bayt bayt aynı. Gerçek DS620'de yedek yoldan baskı henüz görülmedi.
Etkinlik akışı aynı gün gerçek yazıcıyla kullanıldı.

## Son Eklenen: Kablosuz Kamera (2026-12-21)
Etkinlik kaynağı olarak **Kamera (Wi‑Fi)**: uygulama içi FTP sunucusu (port 2121), Sony FTP aktarımı; gelen kare listeye
akar, kameradan yeniden gönderilen kare (ya da ayara göre her kare) 5 sn iptal süresiyle 1 kopya basılır. Bitirirken
gelen fotoğraflar sakla/sil. Ayrıntı `planKamera.md`. **Gerçek Sony kamerayla ve Windows'ta denenmedi** (sıradaki iş).

## Etkinlik Akışı (2026-12-20)
Uygulama artık karşılama ekranıyla açılır ve bir **etkinlik** içinde çalışır (`planEtkinlik.md`, ayrıntı `ilerleme.md`).
Fotoğraf ayarları, "Basıldı" sayıları ve baskı günlüğü `userData/events/current.json`'da; biten etkinlik `archive/`'a
özetle taşınır. Gerçek yazıcıyla ve Windows'ta henüz denenmedi. Kablosuz kamera bunun üstüne kuruldu (yukarıda).

## Son Eklenenler (2026-10-03)
Klasör izleme, ARW desteği, renk ayarı, fotoğraf bilgisi ve baskı öncesi iptal süresi eklendi (ayrıntı: `ilerleme.md`).
Gerçek yazıcıyla yalnızca renk ayarsız/ARW'siz yol ve CUPS filtresi doğrulandı; arayüz akışları (bekleme/iptal, panel,
EXIF satırı) izole bir test örneğinde (ayrı `--user-data-dir`, sahte `lp`, Chrome DevTools protokolü) denendi.
Dev sunucusu `electron/` değişince bazen "esbuild service is no longer running" der: vite'i kapatıp yeniden başlat.

## Tamamlanan Geliştirme Adımları
1. **İsim:** `CullPrint` (*Fast Photo Culling & Direct Print for DNP DS620*) olarak belirlendi.
2. **Mimari & Proje Kurulumu:**
   - Electron v34 + Vite + React 19 + TypeScript + Vanilla CSS karanlık tema mimarisi kuruldu.
   - `cullprint-media://` güvenli yerel dosya ve SD kart protokolü tanımlandı.
3. **CUPS Yazdırma Köprüsü:**
   - `lpstat -p -d` ile `Dai_Nippon_Printing_DP-DS620` otomatik tespit edildi.
   - `w432h576` (6x8 inç / 15x20 cm) ve `Glossy/Matte` seçenekleri doğrudan CUPS komut kuyruğuna bağlandı.
4. **Fotoğraf & EXIF Motoru:**
   - `exifr` kütüphanesi ile JPEG EXIF `Orientation` etiketi ve boyutlar okunup otomatik dikey/yatay yönlendirme sağlandı.
5. **6x8 Canlı Kadraj & Akıllı Kırpıcı:**
   - 3:2 sensör oranını 4:3 (6x8) kağıda göre gösteren şeffaf kadrajlama arayüzü yazıldı.
   - Klavye yön tuşları (`Yukarı`/`Aşağı` veya `Sağ`/`Sol`) ve fareyle sürükleme ile kadraj ofseti ayarlama (gelin tacı / damat kafası kesilmesini önleme) eklendi.
   - 90° çevirme (`R`) ve kadraj sıfırlama (`C`) eklendi.
   - Yazdırma öncesinde tam **1800 x 2400 piksel @ 300 DPI** piksel-kusursuz raster üretim motoru (`src/utils/rasterizer.ts`) yazıldı.
6. **Klavye Odaklı Seri İş Akışı:**
   - `Space` / `Enter` ile fotoğrafı yazıcıya gönderip, "✓ BASILDI" damgası vurup anında bir sonraki fotoğrafa geçme akışı sağlandı.
   - Rakam tuşları (`1-9`) ile anında kopya adedi belirleme entegre edildi.
7. **Tasarım & Çoklu Tema:**
   - 3 Farklı Tema Modu: **Koyu Stüdyo** (varsayılan), **Açık Stüdyo** (Lightroom tarzı) ve **%18 Nötr Gri** (renk doğruluğu modu).
   - Kullanıcı tercihi `localStorage` içine kaydedilir.
8. **Esnek Fotoğraf Alma (Drag & Drop + Tekil Seçim):**
   - Klasör zorunluluğu kaldırıldı: Masaüstünden veya dosya yöneticisinden fotoğraf sürükleyip bırakma (Drag & Drop) ve "Fotoğraf Ekle" butonu eklendi.
9. **Gerçek USB Donanım Takibi:**
   - CUPS kuyruk durumu ("idle") ile fiziksel USB bağlantısı ayrıştırıldı (`lsusb` kontrolü). Kablo takılı olmadığında panelde açıkça `⚠️ USB Kablosu Takılı Değil` uyarısı verilir ve kablo takıldığı an canlı olarak yeşile döner.
10. **Dağıtım ve CI/CD:**
   - `.github/workflows/release.yml` ile Linux, Windows ve macOS için bulut derleme pipeline'ı kuruldu.
   - Yerel Linux `CullPrint-1.0.0.AppImage` paketi başarıyla derlendi ve test edildi.
11. **Baskı Kuyruğu & Geçmişi Çekmecesi (Queue Drawer):**
   - `Q` tuşu veya üst bar rozeti `[ 📋 Kuyruk (n) ]` ile sağdan açılan şık slide-over panel.
   - CUPS kuyruğu ile arka plan senkronizasyonu (`lpstat -o`) ve anında iş iptali (`cancel <job_id>`).
   - Tek tıkla "⟲ Tekrar Bas (Reprint)" akışı: Önceki kadraj ve yüzey ayarlarını koruyarak anında ek baskı gönderme.
   - DNP DS620 6x8 rulo kağıt tüketim göstergesi (`X / 200 baskı`) ve yeni rulo sıfırlama sayacı.
12. **Kararlılık ve Güvenlik Düzeltmeleri (7 Onaylı Hata Çözümü):**
    - **Fotoğraf Atlama Hatası:** `filterMode==='unprinted'` modunda basılan fotoğraf filtreden düştüğünde sonraki fotoğrafın atlanması sorunu `nextTargetPathRef` ve `useEffect` ile çözüldü.
    - **Tainted Canvas Riski:** `rasterizer.ts` içindeki gereksiz `img.crossOrigin = 'anonymous'` kaldırılarak `media://` şemasında güvenlik hatası riski bertaraf edildi.
    - **Sürükle-Bırak Çoklu Dosya Kaybı:** Chromium'daki async await sonrası `e.dataTransfer.files` erişim kaybı `Array.from()` kopyalaması ile giderildi.
    - **CUPS İş İptali Güvenilirliği:** Henüz CUPS ID almamış işlerin sahte dahili ID ile iptale gönderilmesi engellendi; `onCancelJob` `PrintJob` nesnesi alacak şekilde güncellendi.
    - **Kuyruk Arkası Klavye Kısayolları:** Çekmece açıkken arka plandaki fotoğrafın yön tuşları veya space ile etkilenmesi engellendi (yalnızca `Escape` ve `Q` aktif).
    - **Sürükle-Bırak Titremesi:** Çocuk elementler arası geçişte `handleDragLeave` titremesi `dragCounterRef` sayacı ile çözüldü.
    - **Güvenli Komut Çağrısı:** `execute-print` (`lp`) ve `cancel-print-job` (`cancel`) IPC işleyicileri `execAsync` yerine `execFileAsync` ve argüman dizisi kullanacak şekilde güncellendi.
13. **Thumbnail & Proxy Önbellek Boru Hattı (`media-thumb://`):**
    - Yüksek çözünürlüklü (20-45MB) ham JPEG dosyalarının filmstrip ve ana sahne geçişlerinde oluşturduğu gecikme (lag) çözüldü.
    - Electron dahili `nativeImage.createThumbnailFromPath` API'si ve disk önbelleği (`os.tmpdir()/cullprint-thumbs`) kullanılarak bağımlılıksız `media-thumb://` şeması eklendi.
    - `Filmstrip` 240px küçük resimler, `CropViewer` 1600px proxy önizleme için bu şemayı kullanırken, `App.tsx` içindeki baskı raster motoru (`generatePrintRaster`) orijinal tam çözünürlüklü `media://` şemasını korudu.
14. **Genel CUPS Yazıcı Yetenekleri & Ayarlar Modalı (SettingsModal):**
    - Hardcoded DNP DS620 bağımlılığı genelleştirildi; `lpoptions -p <printer> -l` çıktısı `parseLpOptions` ile yapısal `PrinterOption` ve `PrinterCapabilities` nesnelerine dönüştürüldü.
    - Medya boyutları dinamik çözümlenerek (`resolveMediaPixelSize`) rasterizer motoru hedef piksel boyutlarını seçilen medya boyutuna ve DPI'a göre otomatik hesaplayacak şekilde uyarlandı.
    - Yeni `SettingsModal` bileşeni ile kağıt boyutları, yüzey/kalite ve diğer CUPS seçenekleri yapılandırılabilir hale getirildi.
    - Ayarlar yazıcı bazında `localStorage` içine kaydedilirken, geriye dönük tam uyumluluk (DNP DS620 için 6x8 ve Parlak/Mat varsayılanları) korundu.
15. **Tasarım Sistemi & Görsel Yenileme (Design Tokens & Visual Re-skin):**
    - **Indigo Vurgu Skalası:** Koyu, Açık ve Nötr temalardaki `--accent-blue` ve `--border-focus` renkleri indigo tonlarına retune edildi; semantik durum renkleri korundu.
    - **Boşluk (Spacing), Yarıçap (Radius) ve Tipografi Skalası:** `--space-1` .. `--space-8`, `--radius-xl`, `--radius-full`, `--text-xs` .. `--text-xl` ile `--weight-normal/medium/semibold` tokenları tanımlandı ve ana yüzeylere uygulandı.
    - **Hareket (Motion) & Animasyonlar:** Buton basma geri bildirimi (`:active { transform: scale(0.97) }`), CropViewer fotoğraf geçiş kararması (`imgLoaded` + `.stage-photo.is-loading`), kuyruk çekmecesi yumuşak kayışı (`--duration-slow` + `--ease-standard`) ve baskı durumu bildirim animasyonu (`bannerEnter`) entegre edildi.
    - **SettingsModal Temizliği:** `SettingsModal.tsx` içindeki ~40 satır içi `style={{...}}` bloğu tamamen kaldırılarak `src/index.css` içindeki tokenlaştırılmış sınıflarla değiştirildi.

16. **İlk Fiziksel DNP DS620 Testi (2026-09-19) ve Sahada Bulunan Düzeltmeler:**
    - Dikey, yatay (sürücü otomatik döndürüyor), 90° elle döndürme, 2 kopya ve uygulamadan iptal gerçek yazıcıda doğrulandı. Yazıcıya giden dosya 1800x2400 ve orijinalden üretiliyor (küçük resimle keskinlik karşılaştırması yapıldı).
    - **Linux küçük resim hatası:** `nativeImage.createThumbnailFromPath` yalnızca macOS/Windows'ta var; Linux'ta `media-thumb://` her istekte 500 dönüyordu. Artık `sharp` (libvips) ile EXIF yönü uygulanarak 240/1600px üretilip diske önbellekleniyor; eşzamanlı istekler tek üretimi paylaşıyor. `sharp` yüklenemezse yerel API'ye, o da yoksa orijinale düşülür. `sharp` Vite'ta `external`, electron-builder'da `asarUnpack`.
    - **Akıcı geçiş:** `App.tsx` seçili fotoğrafın komşularının (+1, -1, +2) 1600px önizlemesini önden yüklüyor.
    - **CropViewer yarış durumu:** Önbellekten anında gelen görselde `onLoad`, sıfırlama efektinden önce tetiklenip görseli `opacity:0`'da bırakıyordu; yüklenme durumu artık `loadedPath === photo.path` ile hesaplanıyor.
    - **Yazıcı durumu ayrıştırma:** `lpstat -p` baskı sırasında `now printing`, duraklatılınca `disabled` yazıyor; eski regex bunları tanımadığı için yazıcı listeden düşüp "Yazıcı bulunamadı" görünüyordu. `lpstat` artık `LC_ALL=C` ile çalışıyor.
    - **Kuyruk Duraklat / Devam Ettir butonu:** Yazıcı kartında; `set-printer-enabled` IPC → `cupsdisable`/`cupsenable` (`execFile`). Duraklatılınca işler kâğıda çıkmadan CUPS'ta bekler (kâğıt harcamadan kuru test için). Kullanıcının CUPS yönetici grubunda (`sys`/`lpadmin`) olması gerekir.
    - Açık temada görünmeyen sabit `#fff` metinler `--text-primary`'ye çevrildi.
    - **Ortam notu:** Bu makinedeki CUPS kuyruğu başka bir DS620'nin seri numarasıyla kurulmuştu (`No matching printers found!`); `lpadmin -v gutenprint53+usb://dnp-ds620/<SERİ>` ile düzeltildi. Yazıcı değiştirilince aynı hata beklenmeli.

17. **Sürüm Öncesi Düzeltme Turu (2026-09-19, ikinci tur):**
    - **Döndürülmüş önizleme:** 90/270°'de önizleme baskıyla uyuşmuyordu (kutu dolmuyor, şerit görünüyordu). `.aspect-box` artık container query ile alandan boyutlanır, `<img>` en/boyu değiştirilmiş çizilip döndürülür; kadraj ofsetleri rasterizer'ın döndürmesinin tersiyle `object-position`'a eşlenir. Kuru baskıyla doğrulandı.
    - **Yazıcı/iş hataları arayüzde:** `get-printers` `lpstat -l -p` ile durum mesajı + `printer-state-reasons` okur (Türkçe açıklama, hata ile durma ↔ kullanıcı duraklatması ayrımı `pausedByUser`); `get-cups-queue` `lpstat -l -o` ile iş `Status`/`Alerts` okur (`resources-are-not-ready`). Kenar çubuğu: takılı iş / hata ile durma kırmızı; CUPS'un sonraki başarılı işe kadar sakladığı eski mesaj turuncu "Son baskı denemesinde". Yanlış seri numaralı URI ile gerçek hata üretilerek doğrulandı.
    - **Kalıcı "Basıldı":** `localStorage['cullprint_printed_counts']` (dosya yolu → kopya); klasör açılınca geri yüklenir. İptal edilen iş rozetten ve rulo sayacından düşülür.
    - **Klavye kadraj:** Yukarı/Aşağı fotoğrafın kırpılan ekseninde kaydırır (`src/utils/crop.ts` `getCropAxis`, önizleme + rasterizer ile aynı kural).
    - **Geçici dosyalar:** Küçük resim önbelleği `~/.cache/cullprint/thumbs` (1 GB sınır, açılışta temizlik); spool'da son 20 dosya tutulur.
    - **Gerçek kalan baskı:** Gutenprint'in CUPS'a yazdığı `marker-message` ('147 native prints remaining…') ve `marker-levels` `lpoptions -p` ile okunur (`readPrinterSupply`); kenar çubuğunda gösterilir ve varsa kuyruk çekmecesindeki elle rulo sayacının yerine geçer. Değer son baskı anına aittir.
    - **Dışarıdan iptal edilen işler:** Kuyruktan çıkan iş `get-job-state` IPC'si ile `ipptool -tv ipp://localhost/jobs/<n> get-job-attributes.test` üzerinden sorgulanır (`completed`/`canceled`/`aborted`); iptal edilen iş rozetten ve sayaçtan düşülür. `ipptool` yoksa "tamamlandı" sayılır.
    - PNG/WebP boyut/yön `sharp().metadata()` ile okunur; Ayarlar açıkken `Q` devre dışı.
    - **AppImage testi:** `sharp` paketlenmiş sürümde `app.asar.unpacked` içinden yükleniyor ve küçük resim üretiyor (doğrulandı).
    - **Geliştirme ortamı notu:** `electron/main.ts` değişince vite-plugin-electron'un otomatik yeniden başlatması Linux'ta GPU hatasıyla takılabiliyor; uygulamayı elle yeniden başlat. Preload değişikliği sayfayı yeniden yükler.
    - **Yazdırma arka uçları (2026-09-19):** Yazıcı kodu `electron/print/` altında. `types.ts` içindeki `PrintBackend` arayüzü; `cups.ts` (Linux/macOS), `windows.ts` + `windows.ps1` (Windows), `index.ts` (`process.platform`'a göre seçim). `main.ts`'teki IPC handler'ları yalnızca `printBackend`'e devrediyor; renderer ve IPC kanal adları değişmedi.
    - **Windows arka ucu (2026-09-19, gerçek donanımda henüz test edilmedi):** Tek kalıcı `powershell.exe` (`windowsHide`), satır başına bir çağrı, parametreler base64 JSON, yanıt `<<CP:id>>` + JSON; 20 sn (baskıda 120 sn) zaman aşımında süreç yeniden başlatılır, uygulama kapanınca sonlandırılır. Durum/kuyruk/iptal/duraklatma `System.Printing`; baskı `System.Drawing.PrintDocument` (raster sayfayı kenarsız kaplar, yatay raster için sayfa yatay). Kâğıt: `PrinterSettings.PaperSizes`, değer `w<pt>h<pt>|RawKind`; varsayılan `w432h576` aynı boyuttaki tek parçalı kâğıda eşlenir (`(4x6)x2` gibi bölünmüş kâğıt seçilmez). Yüzey (parlak/mat): sürücünün PrintCapabilities özelliği bulunur, PrintTicket'a yazılır, `PrintTicketConverter` ile DEVMODE'a çevrilip uygulanır. İş kimliği CUPS biçiminde `<yazıcı>-<no>` (belge adıyla bulunur). Kalan baskı sayısı yok. Duraklatma yönetici izni isteyebilir. Tanı: `scripts/windows-tani.ps1`.
    - **Baskıdan sonra ilerleme kaldırıldı (2026-09-19, kullanıcı isteği):** `Space`/`Enter` ve buton (`handlePrint`, eski adı `handlePrintAndNext`) yalnızca basar, aynı fotoğrafta kalır. Tek istisna "Basılmayan" filtresi: basılan fotoğraf listeden çıktığı için komşusu seçilir.
    - **EXIF yön hatası düzeltildi (2026-09-19):** `exifr.parse` `Orientation`'ı metne çeviriyordu ('Rotate 270 CW'), dikey çekimler yatay algılanıyordu; artık `exifr.orientation()` kullanılıyor.
    - **Genelleştirme turu (2026-09-19):** Arayüzden DS620 adları kaldırıldı (başlık "CullPrint", üst çubuk "Seç · Kadrajla · Bas", genel rulo sayacı), README'de "DS620 ile test edildi". Kadraj çerçevesi/ekseni/raster seçili kâğıdın oranını kullanıyor (`src/utils/crop.ts`, `media.ts`); eskiden önizleme 4:3 sabitti, 4x6 vb. seçilince önizleme ≠ baskı oluyordu. Rulo kapasitesi kâğıt boyutu başına düzenlenebilir (varsayılan 6x8 → 200, 4x6 → 400). Uygulama ikonu `build/icon.svg` (`scripts/make-icons.sh` ile `build/icon.png` + `public/icon.png`).
    - **Donmayan baskı (2026-09-19):** Raster ana süreçte sharp ile (`electron/raster.ts`; EXIF + kullanıcı döndürmesi → ortak kırpma → lanczos3 → JPEG q96 4:4:4), canvas yalnızca yedek. İşler `enqueuePrint` ile sırayla arka planda; Space tekrarı (`e.repeat`) ve hazırlanan fotoğrafın tekrar gönderimi engellenir. Seçim, liste değişince görüntülenen fotoğrafta kalır (`viewedPathRef`).
    - **Oturum temizliği (2026-09-19):** Kuyruk/geçmiş artık kalıcı değil; kuyruk rozeti yalnızca bekleyen işleri sayar. Geçici JPEG'ler (spool + küçük resim önbelleği) `will-quit`'te ve açılışta silinir; 1 GB önbellek sınırı kaldırıldı (önbellek çalıştırma başına). Tek örnek kilidi eklendi. Kuyruk çekmecesi 240px küçük resim kullanır (26 MP orijinal kasıyordu); "Tümünü İptal Et" ve hazırlanan işin iptali eklendi.
    - **Planlanan: Oturum yedeği / çökme kurtarma** → `planOturumYedegi.md` (kodlanmadı, açık sorular var).

## Kadraj Modu: Sayfaya Sığdır (2026-09-21)

Kullanıcı isteği: Windows'taki "sayfaya sığdır" seçeneğinin karşılığı. İki kadraj modu var:

- **`fill` (varsayılan, eski davranış):** kâğıt tamamen dolar, taşan kenarlar kesilir. Kadraj kaydırma
  (ok tuşları, fare) yalnızca bu modda anlamlı.
- **`fit`:** fotoğrafın tamamı basılır, oran tutmadığında kısa kenarlarda **beyaz** şerit kalır.
  Boşluk rengi `FIT_BACKGROUND` (`src/utils/crop.ts`) — sharp, canvas ve önizleme aynı sabiti kullanır.

**Yalnızca `F` tuşuyla, fotoğraf başına.** Ayarlar Modalı'nda karşılığı yoktur ve kalıcı değildir
(kullanıcı kararı, 2026-09-21: ayrı bir ayar fazlalık). `getFitMode(photo)` → `photo.fitMode ?? 'fill'`.
Kısayol kenar çubuğundaki listede duruyor ("F · Sayfaya Sığdır / Kırp"). Mod baskı anında
`PrintJob.fitMode`'a sabitlenir, tekrar basmada korunur. Sığdırmada kadraj kaydırma ve "Sıfırla (C)"
gizlenir (kırpma yok, kaydıracak bir şey yok); önizlemede turuncu "SIĞDIR" rozeti çıkar.

Uygulama: `electron/raster.ts` sığdırmada `extract` yapmaz, doğrudan `resize(fit: 'contain', background)`
kullanır; JPEG yazımı iki moda da ortak `writeJpeg()`'ten geçer, böylece `withMetadata({ density: 300 })`
kuralı tek yerde kalır. Canvas yedeği (`src/utils/rasterizer.ts`) `computeFitRect` + beyaz `fillRect` ile
aynı sonucu üretir. Önizlemede tek fark `objectFit: contain` + `.aspect-box.is-fit` beyaz zemini — 90/270°
döndürme hesabı ikisinde de aynı çalışır.

**Doğrulandı (2026-09-21, gerçek dosyayla, kâğıt harcanmadan):** 6240x4160 (3:2) yatay fotoğraf → 2400x1800
(6x8 yatay) raster. Sığdırmada üst/alt şerit tam 100px ve tam beyaz (255,255,255), doldurmada dört kenar da
fotoğraf. Her iki dosya da `ffd8 ffe1` ile başlıyor (APP1 var) ve `cupsfilter ... | wc -c` **95800 bayt**
döndürüyor — başlıksız JPEG tuzağı yeni yolda da tekrarlamıyor. Yazıcıda fiziksel test yapılmadı.

Ayrıca üst çubuk (`.header-container`) `flex/space-between` yerine üç sütunlu grid
(`minmax(0,1fr) auto minmax(0,1fr)`): "Klasör Değiştir / Fotoğraf Ekle" bölümü marka ve sağ aksiyonların
genişliğinden bağımsız olarak pencerenin tam ortasında durur. Uzun klasör yolu ortalamayı bozmasın diye
`.folder-path-display` `max-width: 28ch`.

## Windows Testi — Bulgular (2026-09-20, sürüyor)

Test edilen paket: Actions run `35460504144` (commit `1b7be65`) taşınabilir `CullPrint 1.0.0.exe`.

- **Kalan baskı sayısı Windows'ta okunamıyor (kapandı, tekrar araştırmaya gerek yok).** Gerçek DS620 ile
  `Get-Printer`, `Get-PrinterProperty` ve `Win32_Printer` çıktıları incelendi: medya sayacına dair alan yok
  (`MarkingTechnology`, `PaperTypesAvailable`, `AvailableJobSheets`, `Comment` hepsi boş; `Get-PrinterProperty`
  hiç çıktı vermiyor). Windows Spooler API'sinde "kalan medya" diye standart bir alan yok — yalnızca kâğıt bitti/
  sıkıştı gibi bayraklar var. Linux'taki değer Gutenprint'in yazıcıya kendi sorup CUPS `marker-message`'ına
  yazmasından geliyor; DNP'nin kapalı Windows sürücüsünde o köprü yok ve sürücü arayüzünde de gösterilmiyor
  (kullanıcı aradı, bulunamadı). DNP bu bilgiyi **PrinterInfo** adlı ayrı bir GUI aracıyla veriyor
  (`printerinfo_1.2.1.1.zip`, DNP indirme sayfasında "Status Display Tool"): kalan medya, medya formatı, durum,
  life counter, firmware, seri no. Belgelenmiş komut satırı/çıktı dosyası yok. Entegrasyon seçenekleri ekran
  kazıma (kırılgan) veya USB'den doğrudan sorgulama (sürücü portu tuttuğu için çakışır) — ikisi de reddedildi.
  **Karar:** Windows'ta elle rulo sayacı kalıyor; rulo kartına bunun elle tutulduğunu söyleyen not eklendi
  (`QueueDrawer.tsx`, `.roll-meter-note`). Linux'ta not görünmez, davranış değişmedi.
- **Doğrulanan:** yazıcı algılanıyor (`DP-DS620`, `USB003`), kâğıt listesi geliyor (`PrinterPaperNames`),
  çözünürlük 300x300 DPI, duraklatma eşlememiz doğru (`ExtendedPrinterStatus: 8` → `paused`),
  hata durumu eşlemesi doğru (`DetectedErrorState: 2` → hata yok).
- **Henüz bakılmadı:** parlak/mat gerçekten değişiyor mu, kenarsız baskı ölçeği, kopya, iptal/tümünü iptal,
  duraklatmanın yönetici izni isteyip istemediği, tek örnek kilidi, kapanışta `%TEMP%\cullprint-spool` temizliği.

## Linux'ta Hiçbir Baskının Çıkmaması (2026-09-20, çözüldü)

sharp raster yolu (2026-09-19) devreye girdiğinden beri Linux'ta **hiçbir baskı kâğıda çıkmıyordu**;
işler sessizce `canceled-at-device` ile düşüyordu. 19 Eylül'deki başarılı fiziksel test canvas
yedeğiyle yapıldığı için bu fark edilmemişti.

- **Sebep:** sharp varsayılan olarak APP bloğu (JFIF/EXIF) yazmaz, dosya `ffd8 ffdb` ile başlar.
  CUPS'un `imagetoraster` filtresi böyle bir JPEG'i tanıyamıyor ve **hata vermeden 0 baytlık raster**
  üretiyor; backend açacak dosya bulamayınca işi iptal ediyor. Günlükte tek ipucu
  `Gutenprint: stats 0B` ve `Backend gutenprint53+usb returned status 5 (cancel job)`.
- **Çözüm:** `electron/raster.ts` → `.withMetadata({ density: 300 })` (commit `5814fde`).
  `chromaSubsampling: '4:4:4'` korundu, kalite kaybı yok; 300 DPI bilgisi de dosyaya girmiş oldu.
- **Yanlış iz (tekrarlanmasın):** İlk teşhis "4:4:4 sorunlu" idi; çünkü karşılaştırmadaki çalışan dosya
  ImageMagick'ten geçirilmişti ve dönüşüm JFIF başlığını da ekliyordu. Doğrudan sharp'tan çıkan 4:2:0
  da 0 bayt üretiyor. Ayrıca sharp `chromaSubsampling` için yalnızca `'4:2:0'` ve `'4:4:4'` kabul eder.
- **Teşhis yöntemi (yine işe yarar):** `cupsfilter -p /etc/cups/ppd/<yazıcı>.ppd -m application/vnd.cups-raster
  <dosya.jpg> | wc -c` yazıcıya hiç dokunmadan filtre zincirini test eder; 0 bayt = dosya tanınmıyor.
  Zincirin nerede koptuğunu görmek için: spool klasörü (raster üretildi mi) → `lpstat -o` (CUPS'a ulaştı mı)
  → `lpstat -W completed -l -o` (`Alerts:` satırı) → `/var/log/cups/error_log`.
- **Doğrulama:** İş 92 ve 93 `job-completed-successfully` ile tamamlandı, yazıcı `now printing` durumuna geçti.
- Bu arada firmware güncellemesinin ilgisi olmadığı da gösterildi (sorun veri yazıcıya ulaşmadan önce).

## AÇIK SORUN: Windows'ta işler kuyrukta görünmüyor (2026-09-20, devam edecek)

Windows'ta baskı **çalışıyor** (kâğıt çıkıyor) ve işler Windows'un kendi kuyruğunda görünüyor, ama
CullPrint işi anında "Basıldı" işaretliyor: kuyrukta "sırada" görünmüyor, **İptal Et butonu çıkmıyor**.

Kesinleşenler (kullanıcının makinesinde ölçüldü):
- `System.Printing` API'si çalışıyor: `GetPrintQueues`, `GetPrintQueue`, `Get-PrintJob`, `Win32_PrintJob`
  dördü de işleri görüyor (3-4 iş döndü). Belge adı biçimimiz doğru: `CullPrint spool_<...>.jpg`.
- **İş numarası alınıyor**: kuyruk çekmecesinde `#<no>` görünüyor, yani `CP-Print` jobId buluyor ve
  `cupsJobId` set ediliyor. Sorun numara bulmada değil.
- Test yazıcı **duraklatılmışken** yapıldı, yani iş gerçekten kuyrukta bekliyordu; "Basıldı" kesin yanlış.
- Makinede hata durumunda takılı eski bir iş var (JobId 54, "Hata | Yazdırılıyor", başka yazıcıda).

Denenen ve YETMEYEN düzeltmeler (ikisi de mantıklıydı, ikisi de sorunu çözmedi):
1. `8933dca` — baskı öncesi/sonrası kuyruk karşılaştırmasıyla yeni işi bulma (jobId zaten alınıyormuş).
2. `372d4d1` — `CP-GetJobs`'a yazıcı/iş başına try-catch (tek bozuk yazıcı tüm kuyruğu düşürmesin diye).
   Doğru bir sağlamlaştırma ama asıl sebep bu değilmiş.

Kalan hipotez: `getQueue`'dan dönen kimlik (`<FullName>-<JobIdentifier>`) ile `executePrint`'in ürettiği
`cupsJobId` (`<printerName>-<jobId>`) eşleşmiyor, ya da `host.call('CP-GetJobs')` zaman aşımına uğrayıp
boş dönüyor (`windows.ts` catch → `[]`). Kuyruk boş dönünce `App.tsx`'teki senkronizasyon bekleyen işi
"kuyruktan çıkmış, demek bitti" sayıp `completed` yapıyor (`App.tsx` ~187-228). Kod tarafında adlar
tutarlı görünüyor (`CP-GetPrinters` ve `CP-GetJobs` ikisi de `$q.FullName` kullanıyor).

**2026-10-31: ölçüm uygulamaya gömüldü.** `windows.ts` artık `%APPDATA%\CullPrint\windows-yazdirma.log`
dosyasına yazıyor (her açılışta sıfırlanır): gönderilen işin yazıcı adı + jobId, kuyruk her değiştiğinde
tüm kimlikler ve durumları, kuyruk okuma hataları/zaman aşımları, PowerShell'in durması ve uygulamanın
"iş kuyrukta yok" dediği an. Ayrıca `getQueue` hata olunca `[]` yerine hata fırlatıyor; böylece okunamayan
kuyruk işleri yanlışlıkla "Basıldı" yapmıyor (renderer o turu atlıyor). Sorun sürerse günlükte
`baskı gönderildi` satırındaki `yazıcı-jobId` ile `kuyruk` satırlarındaki kimlikler karşılaştırılacak.

Eski el yöntemi (günlük yetmezse): Kullanıcı yazıcı duraklatılmışken 1 iş gönderip çekmecedeki
`#<no>`yu not edecek, sonra şu komutu çalıştıracak (uygulamanın ürettiği kimliğin aynısını basar):

```powershell
$srv = New-Object System.Printing.LocalPrintServer
$types = @([System.Printing.EnumeratedPrintQueueTypes]::Local,
           [System.Printing.EnumeratedPrintQueueTypes]::Connections)
foreach ($q in $srv.GetPrintQueues($types)) {
  $jobs = $null
  try { $jobs = @($q.GetPrintJobInfoCollection()) }
  catch { "PATLIYOR -> $($q.FullName) : $($_.Exception.Message)"; continue }
  if ($jobs.Count -eq 0) { "bos     -> $($q.FullName)"; continue }
  foreach ($j in $jobs) { "kimlik  -> {0}-{1}   ad: {2}   durum: {3}" -f $q.FullName, $j.JobIdentifier, $j.Name, $j.JobStatus }
}
```

Yorum: kimlik uyuşuyorsa sorun PowerShell köprüsünde (zaman aşımı) → `windows.ts` `getQueue`'un sessizce
`[]` dönmesi yerine hatayı ayırt etmesi gerekir; `bos` ise bu API işi görmüyor → WMI `Win32_PrintJob`'a
geçilir; yazıcı adı farklıysa kimlik biçimi düzeltilir. Uygulamadaki yazıcı adının tam yazılışı da sorulacak.

## Sonraki Adımlar
1. **Windows test sonuçları** (kullanıcı 2026-09-20'de test ediyor). Bakılacaklar: yazıcı ve USB algılama, kâğıt
   listesi, parlak/mat gerçekten değişiyor mu, kenarsız baskı ölçeği, kopya, iptal/tümünü iptal, Windows'ta
   duraklatmanın yönetici izni isteyip istemediği, tek örnek kilidi, kapanışta `%TEMP%\cullprint-spool` temizliği.
   Sorun olursa `scripts\windows-tani.ps1` çıktısını (`cullprint-tani.txt`) iste. Yüzey özelliği sürücüde
   bulunamazsa yedek plan: iki ayrı Windows yazıcı örneği (Parlak/Mat).
2. **Oturum yedeği / çökme kurtarma** — `planOturumYedegi.md`; önce 6 açık soruyu kullanıcıyla netleştir.
3. Sahada gerçek bir düğünde uzun seri baskı testi (yüzlerce fotoğraf, rulo bitişi, ribbon bitişi).
4. İsteğe bağlı temizlik: `electron/main.ts`'teki eski sharp tip hataları (`npx tsc -p tsconfig.node.json` ile görünür, `npm run compile` denetlemiyor);
   (`exif.ts` silindi, `example/` `.gitignore`'a eklendi — 2026-10-31.)
