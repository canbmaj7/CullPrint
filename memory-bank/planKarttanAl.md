# Plan: Etkinlik klasörü + Karttan Al

> **Durum:** KODLANDI (2026-12-26). Gerçek kartla ölçüldü (exFAT, 555 kare): bağlama + pencere 2,3 sn, ilk ekranın
> önizlemeleri 1,1 sn, büyük görünüm ~70 ms, 10 kare (~210 MB) 5,9 sn. Gerçek kart etkinlik ortasında çekilmedi (sahte kartla denendi). Planla fark: ızgara sanal liste yerine
> `content-visibility` + tembel yükleme kullanır; dosya tarihleri EXIF'teki saate göre klasör başına düzeltilir (exFAT kayması).
> `planEtkinlik.md`'deki "fotoğraflar diske kopyalanmaz" kararının yerini alır.

## Kullanıcı kararları (2026-12-26)
- Etkinlik başlayınca `Resimler/CullPrint/<tarih> <ad>` klasörü kendiliğinden açılır; fotoğraflar orada toplanır.
- Uygulama kart takıldığını anlar; kullanıcı fotoğrafları bir pencerede **kendisi seçer**, seçilenler klasöre kopyalanır.
- Daha önce seçilenler pencerede "alındı" diye görünür.

## Akış
1. **Karşılama:** ad + tarih + Başlat. Klasör sorulmaz. Kaynak seçimi (Klasör / Kamera) formdan kalkar; küçük bağlantılar:
   "Var olan bir klasörü kullan", "Kamera (Wi‑Fi)". Süren etkinlik varken form "+ Yeni etkinlik" düğmesine iner.
2. **Etkinlik boşken:** "Karttan Al", "Klasörü Aç", "ya da sürükleyin".
3. **Kart takılınca:** etkinlik boşsa seçim penceresi kendiliğinden açılır. Fotoğraf varsa **açılmaz** (baskı sırasında Space'i
   kapar): üstte şerit çıkar, "SD kart · 34 yeni kare  [Fotoğraf Seç]". Üst çubukta kart takılıyken kalıcı düğme.
4. **Seç → Al:** pencere hemen kapanır, kopya arka planda sürer, her kare indikçe listeye düşer ve basılabilir.

## Seçim penceresi (`CardImportModal`)
```
┌ SD kart · 448 kare                    [Yeni 220] [Tümü 448] [Alınan 228]  ✕ ┐
│ 26 Aralık · 16.00–17.00                                   [Bu grubu seç]    │
│ ▣ ▣ ▢ ▢ ▣ ▢ ▢ ▢      ▣ seçili   ▢ boş   soluk + "✓ Alındı"   "2 baskı"     │
├─────────────────────────────────────────────────────────────────────────────┤
│ 12 kare seçili · 259 MB                               [Vazgeç] [12 Kareyi Al]│
└─────────────────────────────────────────────────────────────────────────────┘
```
- **Yeni** sekmesi açılışta seçilidir: alınmamış kareler, en yeni üstte, güne ve saate göre gruplu.
- Alınmış kare soluk ve işaretlidir, yeniden seçilemez (kopya oluşmaz). Klasörden silindiyse "Yeniden al" çıkar.
- Tık = seç, Shift+tık = aralık, Ctrl+A = görünenler, oklar + Space = klavyeyle, Enter = al, Esc = kapat.
- Çift tık / F = büyük görünüm: oklarla gez, Space ile seç (netlik ve göz kontrolü burada yapılır).
- Yarım kalan seçim pencere kapanınca kaybolmaz (kart takılı kaldıkça bellekte).
- RAW+JPEG çifti tek kare görünür, JPEG alınır; yalnız RAW varsa RAW alınır.

## Teknik
- **Kart algılama** `electron/card/detect.ts`: içinde `DCIM` olan çıkarılabilir bağlama noktası, 2 sn yoklama.
  Linux `/run/media/$USER/*`, `/media/$USER/*`; macOS `/Volumes/*`; Windows sürücü harfleri. Aynı anda birden çok kart olabilir.
  **Bu makinede KDE otomatik bağlama kapalı görünüyor:** bağlanmamış çıkarılabilir bölüm `lsblk -J` ile bulunur, `udisksctl mount`
  (`execFile`) ile bağlanır. Boş kart yuvaları (0B) atlanır.
- **Tarama** `scan.ts`: DCIM altındaki **bütün** klasörler (kartta 3 klasör vardı, biri dolu). Önce ad+boyut+mtime ile liste gelir,
  çekim zamanı sonradan dolar.
- **Önizleme:** 26 MP çözülmez. Ölçüm (A7 V, `ILCE-7M5`, dosya ort. 21,6 MB): EXIF küçük resmi 160×120 / ~2 ms; MPF içindeki
  1616×1080 önizleme ~260 KB; tam dosyadan sharp 240px ~210 ms. Izgara ve büyük görünüm MPF'yi kullanır, yoksa EXIF küçük
  resmi, o da yoksa `media-thumb://`. Ölçüm SSD'de yapıldı, **karttan okuma ayrıca ölçülecek**. Izgara sanal listelenir.
  exifr'e dosya yolu verme (Node 26'da `fstat` hatası), baştaki tamponu ver.
- **Kopyalama** `import.ts`: sıralı, `.ad.part` → boyut doğrula → rename; `utimes` ile çekim zamanı korunur. Aynı ad farklı içerik
  `_2`. Başlamadan boş alan denetimi. Kart çekilirse biten kareler kalır, kalanlar "kart takılınca sürer" diye bekler.
  Karta **hiç yazılmaz**. Dosya `folder-new-files` ile hemen bildirilir (izleyicinin 2 yoklamalık beklemesi atlanır).
- **"Alındı" kaydı** etkinlikte yaşar: `EventRecord.imported: Record<photoKey, hedefAd>` (ad + bayt boyutu; kart başka yere
  bağlansa ya da başka kart takılsa da doğru). Uygulama kapansa da korunur.
- **Klasör:** kameradaki klasör açma mantığı ortaklaşır: `EventRecord.ownDir`. Yalnızca `ownDir` bitirirken silinebilir ve `isInside`
  kök denetimi kalır. "Var olan klasör" hiç silinmez. Eski kayıtlar (ör. süren "nora") `ownDir` olmadan aynen çalışır.
- **Sürükle-bırak:** `ownDir` varsa dosyalar aynı kopyalama yolundan klasöre girer.
- **Bitirirken:** "Fotoğraflar kalsın / silinsin", varsayılan **kalsın**.
- **Dokunulmayacaklar:** `electron/print/*`, `raster.ts`, `crop.ts`, `adjust.ts`, baskı kısayolları.

## Adımlar (her biri ayrı commit, derleme + test ile)
1. Etkinlik klasörü: `ownDir`, sade karşılama ekranı, Klasörü Aç, bitirirken sakla/sil, sürükle-bırak kopyası.
2. Kart arka ucu: algılama, bağlama, tarama, önizleme, kopyalama. Sahte kart klasörüyle birim testleri (kart çekilmesi, dolu disk,
   ad çakışması, RAW+JPEG, yarım dosya).
3. Seçim penceresi, şerit ve üst çubuk düğmesi, "Alındı" işaretleri.
4. Gerçek kartla test: hız, etkinlik ortasında kart takma, kart çekme.

## Sonraya kalanlar
- Karttaki korumalı/yıldızlı kareleri kendiliğinden işaretleme. Alınan kareyi pencereden doğrudan basma. Windows/macOS'ta deneme.
