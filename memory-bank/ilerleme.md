# İlerleme Durumu

## Tamamlanan Aşamalar
- [x] Problem analizi (Düğün fotoğrafçılığı sahadaki seri baskı ihtiyacı).
- [x] DNP DS620 yazıcı karakteristikleri ve 6x8 (15x20 cm) rulo kağıt dinamikleri incelendi.
- [x] EXIF tabanlı yön algılama (yatay/dikey) ve 3:2 -> 4:3 canlı kırpma çözümü tasarlandı.
- [x] Teknisyen/Fotoğrafçı odaklı UX ve klavye kısayolları haritası çıkarıldı.
- [x] Çoklu platform (Linux, Windows, macOS) yazdırma altyapısı (CUPS & WinSpooler) ve GitHub Actions CI/CD dağıtım modeli planlandı.
- [x] `memory-bank` mimari belgeleri oluşturuldu ve güncellendi.
- [x] İsim belirlendi: **CullPrint**
- [x] Electron + Vite + React 19 + TypeScript çekirdek projesi ayağa kaldırıldı.
- [x] CUPS `lp` / `lpstat` / `lpoptions` yazdırma motoru entegre edildi.
- [x] `exifr` ile EXIF yön ve boyut çözümleme modülü yazıldı.
- [x] 6x8 canlı kırpma, kaydırma ve 1800x2400 @ 300 DPI rasterizer motoru tamamlandı.
- [x] `Space`/`Enter` ile "Bas & Geç" seri iş akışı ve çift basım önleme rozetleri uygulandı.
- [x] Capture One / Leica tarzı minimalist karanlık stüdyo teması oluşturuldu.
- [x] Linux AppImage derlendi ve doğrulandı (`release/CullPrint-1.0.0.AppImage`).
- [x] GitHub Actions çapraz platform dağıtım iş akışı (`release.yml`) hazırlandı.
- [x] Baskı Kuyruğu & Geçmişi Çekmecesi (QueueDrawer, CUPS senkronizasyonu, tek tıkla tekrar basma, rulo sayacı) tamamlandı.
- [x] 7 kritik kararlılık ve güvenlik hatası giderildi (fotoğraf atlama, tainted canvas, drag-drop await kaybı, cancel job ID, drawer klavye kilitleri, dragleave titremesi, execFileAsync dönüşümü).
- [x] Yüksek çözünürlüklü fotoğraflar (20-45MB) için `media-thumb://` önbellekli thumbnail & proxy boru hattı uygulandı.
- [x] Genel CUPS yazıcı yetenekleri (`lpoptions -l` ayrıştırma), dinamik rasterizer piksel boyutu ve `SettingsModal` ayarlar yönetimi uygulandı.
- [x] Tasarım Sistemi ve Görsel Yenileme (Design Tokens: Indigo aksan, Spacing, Radius, Typography, Motion, buton geri bildirimi, CropViewer fotoğraf geçiş kararması ve SettingsModal CSS temizliği) tamamlandı.

- [x] DNP DS620 ile ilk fiziksel baskı testi (2026-09-19): dikey/yatay/döndürme/kopya/iptal doğrulandı; Linux küçük resim (`sharp`), akıcı geçiş (önden yükleme), önizleme yarış durumu, `lpstat` durum ayrıştırma ve açık tema metin hataları düzeltildi; kuyruk duraklat/devam butonu eklendi.

- [x] AppImage'da `sharp` doğrulandı; gerçek kalan baskı sayısı (Gutenprint marker), dışarıdan iptal edilen işlerin doğru gösterimi, PNG/WebP boyutları, Ayarlar+Q (2026-09-19).
- [x] Sürüm öncesi düzeltme turu (2026-09-19): döndürülmüş önizleme, yazıcı/iş hatalarının arayüzde gösterimi, kalıcı "Basıldı" durumu, yatay fotoğrafta klavye kadrajı, geçici dosyaların RAM'de birikmesi, DNP USB kimliği.
- [x] Yazdırma katmanı platform arka uçlarına ayrıldı (`electron/print/`, 2026-09-19) — Windows desteğinin 1. adımı.

- [x] Kablosuz kamera (2026-12-21): bağımlılıksız FTP sunucusu, kamera kaynaklı etkinlik, bağlantı penceresi ve üst çubuk
  durumu, kameradan baskı (yeniden gönderilen / her kare / kapalı), bitirirken sakla/sil. Birim (13) + uçtan uca (15) test.
  Gerçek Sony kamerayla saha testi bekliyor (`planKamera.md` 4. adım).

## Yapılacaklar (Sonraki İyileştirmeler)

- [x] Windows yazdırma arka ucu yazıldı (`electron/print/windows.ts` + `windows.ps1`, 2026-09-19); protokol ve PrintTicket yardımcıları Linux'ta `pwsh` ile test edildi.
- [x] **Linux'ta hiçbir baskının çıkmaması çözüldü (2026-09-20):** sharp başlıksız JPEG yazıyordu, CUPS
      `imagetoraster` dosyayı tanımayıp 0 baytlık raster üretiyor ve iş sessizce `canceled-at-device` ile
      düşüyordu. `.withMetadata({ density: 300 })` eklendi (`5814fde`); gerçek DS620 ile doğrulandı.
      Ayrıntı ve teşhis yöntemi: `aktifBaglam.md`.
- [ ] Windows'ta gerçek DS620 ile test (2026-09-20'de başladı, sürüyor). **Açık sorun:** baskı çalışıyor
      ama işler kuyrukta "sırada" görünmüyor, anında "Basıldı" oluyor ve İptal Et çıkmıyor; iş numarası
      alınıyor, `System.Printing` işleri görüyor. İki düzeltme denendi (`8933dca`, `372d4d1`), ikisi de
      yetmedi. Devam etmeden önce ölçüm yapılacak — ayrıntı ve komut: `aktifBaglam.md`. Yazıcı/kâğıt/durum algılama doğrulandı;
      kalan baskı sayısının Windows'ta okunamadığı kesinleşti (bkz. `aktifBaglam.md` → Windows Testi — Bulgular),
      elle sayaç kalıyor ve rulo kartında bunu belirten not eklendi.
- [x] **Kadraj modu "Sayfaya Sığdır" eklendi (2026-09-21):** fotoğrafın tamamı kırpılmadan basılır, kenarlarda
      beyaz boşluk kalır. Yalnızca `F` tuşu, fotoğraf başına (ayrı ayar yok). sharp/canvas/önizleme aynı sabiti
      ve aynı hesabı kullanır; raster ve CUPS filtre zinciri gerçek dosyayla doğrulandı (ayrıntı: `aktifBaglam.md`).
      Yazıcıda fiziksel test edilmedi.

- [x] **Klasör izleme (2026-10-03):** seçili klasöre sonradan düşen fotoğraflar listenin sonuna eklenir, silinenler
      listeden çıkar (`electron/main.ts` 2 sn'lik yoklama; boyut iki yoklamada sabit kalana dek beklenir).
- [x] **ARW (Sony RAW) desteği (2026-10-03):** `electron/raw.ts` ARW içindeki gömülü tam boyutlu JPEG'i çıkarır
      (A7 V'te 7008x4672); önizleme/küçük resim/baskı bu JPEG'i kullanır. Gerçek RAW çözme (demosaic) YOK.
- [x] **Renk ayarı (2026-10-03):** parlaklık/kontrast/doygunluk/sıcaklık, fotoğraf başına, tek hesap `src/utils/adjust.ts`
      (önizleme SVG matrisi = sharp = canvas yedeği). Nötr ayar çıktıyı eskisiyle bayt bayt aynı bırakır.
      Arayüz: sağ panelde YAZDIR'ın hemen üstünde "Renk Ayarı" kartı (`ColorAdjustCard`): 4 kaydırıcı, Sıfırla, Tümüne uygula.
- [x] **Fotoğraf bilgisi (2026-10-03):** ad satırının altında çekim tarihi-saati, kamera, pozlama (`electron/shot.ts`, EXIF).
- [x] **Baskı öncesi iptal süresi (2026-10-03):** Space/Enter sonrası varsayılan 2 sn bekler, Esc/İptal ile vazgeçilir;
      süre Ayarlar'dan değişir (0-10 sn, 0 = anında; `cullprint_print_delay_sec`). Tekrar Bas (kuyruk çekmecesi) beklemez.

- [x] **Yükleme çubuğu ve hızlı klasör okuma (2026-10-03):** klasör seçilince/dosya eklenince ilerleme çubuğu
      (`LoadProgressBar`, ana süreçten `load-progress` olayı). Sony JPEG'lerde SOF ilk 64 KB'ın dışında kaldığı için
      her dosya `sharp.metadata`'ya düşüyordu (349 dosya 14 sn); `electron/jpeg.ts` bölümleri atlayarak boyutu okur,
      dosyalar 6'şar paralel işlenir (349 dosya 0,3 sn).

- [x] **Etkinlik akışı (2026-12-20):** karşılama ekranı (devam et / yeni etkinlik / geçmiş + CSV, yazıcı durumu),
      etkinlik menüsü (karşılamaya dön, bitir), bitirme özeti (iş sürerken engelli), çökme sonrası kurtarma, kayıp klasörü
      bekleme. `electron/events.ts`, `src/utils/event.ts`, `src/hooks/useEventPersistence.ts`, `WelcomeScreen`,
      `EndEventModal`, `EventMenu`, `EventNotices`. Doğrulama: `npm test` (9 birim testi: kill -9, bozuk kayıt, dolu disk,
      eşzamanlı yazma) + sanal Wayland ekranında 18 adımlı uçtan uca senaryo (sahte `lp`). Gerçek yazıcıyla denenmedi.
      Bu turda bulunan: kayıt anında bittiğinde `will-quit` içindeki ikinci `app.quit()` yok sayılıp uygulama kapanmıyordu
      (`setImmediate` ile düzeltildi).
- [ ] **Kablosuz kamera** (Wi‑Fi FTP → uygulama, kameradan seçip basma, kamera/yazıcı durumu, hotspot + Wi‑Fi). Plan: `planKamera.md` (2026-11-29), açık sorular bekliyor, kodlanmadı.

- [x] **"Yazıcı bulunamadı" düzeltmesi (2026-12-26):** CUPS yazıcı listesi bozulunca doğrudan IPP yedeği
      (`electron/print/cupsDirect.ts`, `tests/cupsDirect.test.mjs`). Ayrıntı: `aktifBaglam.md`.

- [x] **Etkinlik klasörü + Karttan Al (2026-12-26):** `electron/card/`, `CardImportModal`, `CardNotices`, `useCardImport`,
      `tests/card.test.mjs`. Gerçek SD kartla da denendi (`planKarttanAl.md`).

- [x] **Yazıcı değişince kuyruk kendiliğinden geçer (2026-12-26):** `electron/print/cupsReplug.ts`, `tests/cupsReplug.test.mjs`.
      Sahte komutlarla denendi; iki gerçek DS620 arasında geçiş henüz denenmedi.

- [x] **Kablosuz kamera gerçek A7 V ile denendi (2026-12-26):** kare alma çalışıyor; zayıf Wi‑Fi'da yarım kalan JPEG artık listeye
      girmez (`ftpServer.ts`). Bu düzeltme gerçek kamerayla, yeniden gönderince baskı ise hiç denenmedi (`planKamera.md`).

- [ ] İsteğe bağlı: Fotoğraf üzerine stüdyo logosu / filigran basma seçeneği.
- [x] Hafif pozlama / kontrast telafisi ayarı → renk ayarı olarak yapıldı (yukarıda).
