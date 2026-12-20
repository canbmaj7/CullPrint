# Plan: Etkinlik Akışı (karşılama ekranı + oturum yedeği + çökme kurtarma)

> **Durum:** KODLANDI (2026-12-20, dal `feat/etkinlik-akisi`). Planla farkları: fotoğraf kimliği yol değil `photoKey`
> (ad + boyut; kart başka yola bağlansa da ayar korunur, değişen dosya yeni fotoğraf sayılır); seçili fotoğraf `view.selectedKey`
> ile saklanır; kayıp klasör için "Tekrar Dene"nin yanında 3 sn'lik kendiliğinden yoklama ve "Başka Klasör Seç" eklendi;
> arayüz süreci çökerse pencere kendiliğinden yeniden yüklenir. Açık sorular öneriyle kapandı (klasörsüz başlatma serbest,
> ad yalnızca etikette, geçmiş sınırsız ve listede son 20 + "Tümünü göster").
> Bu plan `planOturumYedegi.md`'nin yerini alır: oradaki "oturum" burada **etkinlik** oldu ve açık soruların hepsi
> cevaplandı. Teknik ayrıntılar (atomik yazma, kurtarma akışı) oradan alınıp güncellendi.

## Fikir
Uygulama bir **etkinlik** (düğün, nişan, mezuniyet…) ile çalışır. Açılışta karşılama ekranı gelir: yeni etkinlik
aç ya da son etkinliğe devam et. Üst çubuktaki **"Klasör Seç" ve "Fotoğraf Ekle" düğmeleri kalkar**; klasör etkinlik
açılırken bir kez seçilir ve izlenir, makineden düşen fotoğraflar kendiliğinden gelir.

## Kullanıcı kararları (2026-11-29)
| Konu | Karar |
|---|---|
| Etkinlik içinde başka yerden fotoğraf | **Sürükle-bırak kalır** (dosya ya da klasör pencereye sürüklenir, etkinliğe eklenir). Düğme yok. |
| Normal kapatıp açınca | **Etkinlik sürer.** Yalnızca "Etkinliği Bitir" ile biter. Açılışta "Devam et" öne çıkar. |
| Biten etkinlikler | **Özetle saklanır** (ad, tarih, baskı sayısı, rulo kullanımı, baskı günlüğü). Fotoğraflar saklanmaz. CSV dışa aktarma. |
| Rulo sayacı | **Global kalır** (fiziksel rulo etkinlikler arasında devreder). Etkinlik özeti yalnızca o etkinliğin baskılarını sayar. |
| Fotoğrafları diske kopyalama | Yok (eski karar sürüyor, kullanıcı fotoğraf saklanmasını istemiyor). |

## Ekranlar

### 1. Karşılama ekranı (`WelcomeScreen`), uygulama her açıldığında
```
┌─────────────────────────────────────────────────┐
│                   CullPrint                     │
│                                                 │
│  ↻ DEVAM ET (varsa, en üstte, büyük)            │
│    Ayşe & Mehmet Düğünü · 29.11.2026            │
│    /media/SD/DCIM/100MSDCF · 312 foto · 142 bas │
│    ⚠ Uygulama beklenmedik şekilde kapandı       │  ← yalnızca closedCleanly=false ise
│                        [ Devam Et ]  [ Bitir ]  │
│                                                 │
│  ＋ YENİ ETKİNLİK                               │
│    Ad:     [                              ]     │  ← boşsa "Etkinlik 29.11.2026 14:05"
│    Tarih:  [29.11.2026]  (bugün, değişebilir)   │
│    Klasör: [Klasör seç…]  📁                    │  ← sürükle-bırak da olur
│                         [ Etkinliği Başlat ]    │
│                                                 │
│  GEÇMİŞ ETKİNLİKLER                             │
│    Zeynep & Can · 22.11 · 98 baskı      [CSV]   │
│    …                                            │
│                          Yazıcı: DS620 ● Hazır  │  ← yazıcıyı etkinlik öncesi görmek için
└─────────────────────────────────────────────────┘
```
- Devam eden etkinlik varken "Yeni Etkinlik" başlatmak önce onu bitirir (onay: "Ayşe & Mehmet etkinliği
  bitirilip geçmişe kaydedilecek").
- Klasör seçmeden başlatmak serbest (yalnızca sürükle-bırakla çalışan durumlar için). **Küçük açık soru**, aşağıda.
- Klavye: Enter = Devam Et (varsa) / Başlat. Karşılama ekranında baskı kısayolları çalışmaz.

### 2. Ana ekran (bugünkü ekran)
- `Header.tsx`: "Klasör Seç / Klasör Değiştir" ve "Fotoğraf Ekle" kalkar. Yerine etkinlik adı + klasör yolu
  (kısaltılmış) ve bir **etkinlik menüsü**: "Etkinliği Bitir…", "Karşılama ekranına dön".
- `CropViewer` boş durum metni: "üst kısımdan klasör seçin" → "Klasöre fotoğraf düştüğünde burada görünür,
  ya da fotoğrafları pencereye sürükleyin."
- Sürükle-bırak bugünkü gibi çalışır; eklenenler etkinliğin `extraFiles` listesine yazılır.

### 3. Etkinliği bitir
Onay penceresi (uygulama içi modal, `confirm()` değil): özet gösterilir (baskı sayısı, kopya, iptal/başarısız,
süre) → "Bitir ve Kaydet". Etkinlik geçmişe taşınır, karşılama ekranına dönülür. Bekleyen/hazırlanan baskı
varsa bitirme engellenir ("3 baskı hâlâ kuyrukta").

## Veri

Ana süreçte, `userData/events/` (Linux `~/.config/CullPrint/events/`, Windows `%APPDATA%\CullPrint\events\`):
- `current.json`: süren etkinlik (yoksa süren etkinlik yok).
- `archive/<id>.json`: biten etkinlikler (özet + baskı günlüğü; fotoğraf listesi tutulmaz, yalnızca basılanlar).

```jsonc
{
  "version": 1,
  "id": "2026-11-29T14-05-12",
  "name": "Ayşe & Mehmet Düğünü",
  "date": "2026-11-29",
  "createdAt": "…", "updatedAt": "…", "endedAt": null,
  "closedCleanly": false,                 // normal kapanışta true; açılışta false = çökme
  "folderPath": "/media/SD/DCIM/100MSDCF", // null olabilir
  "extraFiles": ["…"],                     // sürükle-bırakla eklenenler
  "photos": {                              // yalnızca kullanıcının dokunduğu fotoğraflar (yol → ayar)
    "/media/…/DSC0001.JPG": {
      "size": 123, "mtimeMs": 0,            // dosya değişti mi kontrolü
      "userRotation": 0, "cropOffsetX": 0, "cropOffsetY": -40,
      "fitMode": "fill", "adjust": { … },
      "printCount": 2, "lastPrintedAt": "…"
    }
  },
  "jobs": [                                // baskı günlüğü (CSV buradan)
    { "at": "…", "photoPath": "…", "name": "DSC0001.JPG", "copies": 1, "finish": "Glossy",
      "mediaSize": "w432h576", "printer": "…", "status": "sent" | "completed" | "cancelled" | "failed" }
  ],
  "view": { "selectedPath": "…", "filterMode": "all" }
}
```
- Fotoğraf listesinin kendisi saklanmaz: devam ederken klasör yeniden okunur (0,3 sn), `photos` ayarları yola
  göre geri giydirilir. Böylece dosya 300 fotoğrafta da küçük kalır.
- Global kalanlar (localStorage, değişmiyor): rulo sayacı, rulo kapasitesi, yazıcı ayarları, tema, iptal süresi.
- **Kaldırılan:** `cullprint_printed_counts` (global "Basıldı" kaydı). Basıldı bilgisi artık etkinlikte yaşar.
  Geçişte eski anahtar okunmaz, silinir (eski çekimlere ait yollar zaten anlamsız).

### Yazma (çökmeye dayanıklı)
- Renderer değişikliği IPC ile bildirir; ana süreç **~1 sn debounce** ile yazar, **baskı gönderildiği an beklemeden** yazar.
- Atomik: `current.json.tmp` → `fsync` → `rename`. Yarım dosya asla okunmaz; bozuk JSON → `current.broken-<zaman>.json`
  olarak kenara al, kullanıcıya söyle, temiz başla.
- `will-quit`'te son hâl + `closedCleanly: true`. `render-process-gone` yakalanır, son bilinen hâl korunur.

### Devam ederken
1. `folderPath` okunur ve izleme başlar; `extraFiles` tek tek eklenir.
2. Bulunamayan klasör/dosya: "Klasör bulunamadı, SD kartı takıp **Tekrar Dene**" (etkinlik bozulmaz, yalnızca bekler).
   Boyutu/tarihi değişen dosyada kadraj ayarı yine uygulanır ama işaretlenir.
3. Kadraj, döndürme, sığdır, renk ayarı, Basıldı sayıları, seçili fotoğraf ve filtre geri gelir.
4. Çökme anında yazıcıya gitmiş işler yazıcı tarafında basılmaya devam eder; günlükte `sent` kalır,
   CUPS/Windows kuyruğu ile eşleştirme ileri adım (ilk sürümde yok).

## Etkilenecek dosyalar
| Dosya | Değişiklik |
|---|---|
| yeni `electron/events.ts` | current/archive okuma-yazma, atomik yazma, debounce, CSV üretimi |
| `electron/main.ts` | IPC kanalları (`event-get-current`, `event-start`, `event-update`, `event-end`, `event-list-archive`, `event-export-csv`), `will-quit`/`render-process-gone`. Yazıcı koduna dokunulmaz. |
| `electron/preload.ts`, `src/vite-env.d.ts` | yeni API |
| yeni `src/components/WelcomeScreen.tsx` (+ CSS) | karşılama ekranı |
| yeni `src/components/EndEventModal.tsx` | bitirme onayı + özet |
| `src/App.tsx` | `appMode: 'welcome' \| 'event'`; `handleSelectFolder`/`handleSelectFiles` kalkar (klasör seçimi karşılama ekranına taşınır); `printedCounts` → etkinlik; değişiklik bildirimi; klavye işleyicisi karşılamada kapalı |
| `src/components/Header.tsx` | klasör/foto düğmeleri yerine etkinlik adı + menü |
| `src/components/CropViewer.tsx` | boş durum metni |
| `select-files` IPC | kullanılmayan hâle gelir, kaldırılır |

Dokunulmayacaklar: `electron/print/*`, `electron/raster.ts`, `src/utils/crop.ts`, `src/utils/adjust.ts`, baskı zinciri (`enqueuePrint`).

## Uygulama sırası (her adım ayrı commit, `npm run compile` temiz)
1. **Veri katmanı:** `electron/events.ts` + IPC + preload. Arayüz değişmez. Birim düzeyinde dene: başlat → güncelle →
   süreci öldür → oku (closedCleanly=false) → bitir → arşivde.
2. **Karşılama ekranı + başlatma:** `WelcomeScreen`, `appMode`, Header'dan düğmelerin kalkması, boş durum metni.
3. **Kalıcılık:** fotoğraf ayarları/basıldı/günlük etkinliğe yazılır, devam ederken geri giydirilir; `cullprint_printed_counts` kalkar.
4. **Bitirme + geçmiş + CSV.**
5. **Doğrulama:** ayrı `--user-data-dir` ile izole örnek (kullanıcının açık uygulamasına dokunmadan), kuru baskı
   (`cupsdisable`), çökme benzetimi (`kill -9` ana süreç) → devam akışı; SD kart çıkarılmış hâli; Windows'ta derleme.
   Kod agy'ye yazdırılır, diff + compile + izole örnekle ben doğrularım.

## Küçük açık sorular (kodlamadan önce, kısa)
1. Klasör seçmeden etkinlik başlatılabilsin mi (yalnızca sürükle-bırak)? Öneri: **evet**, düğme pasif değil.
2. Etkinlik adı ileride baskıya yazı/çerçeve olarak da kullanılacak (öneriler listesinde 4. madde). Şimdilik yalnızca
   ad alanı; baskıya yazma ayrı iş. Uygun mu?
3. Geçmiş kaç etkinlik tutsun? Öneri: sınırsız (dosyalar birkaç KB), listede son 20 görünsün.
