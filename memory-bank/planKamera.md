# Plan: Kablosuz Kamera (Wi‑Fi FTP) + Kameradan Seçip Basma

> **Durum (2026-12-21):** 0–3. adımlar KODLANDI ve test edildi (birim + sahte yazıcı ve curl ile uçtan uca).
> Kalan: **4. adım, gerçek Sony kamera ile saha testi** (aşağıda "Gerçek kamerayla ölçülecek"). Windows'ta denenmedi.
> `planEtkinlik.md`'nin üstüne kurulur: kamera, etkinliğin bir **kaynak** seçeneğidir (Klasör / Kamera (Wi‑Fi)).

## Amaç
Kart ve kablo olmadan, kamerada çekilen fotoğraf PC'deki CullPrint'te görünsün; basılıp satılsın.

## Kullanıcı kararları (2026-11-29)
| Konu | Karar |
|---|---|
| Bağlantı | **Kablosuz.** Kablo (USB tether) ve kart istemiyor. |
| Yöntem | Kameranın kendi **FTP aktarımı** → CullPrint içindeki FTP sunucusu. |
| Düzen | **İkisi de olacak:** (A) kamerada seç → kendiliğinden basılsın, (B) her kare PC'ye aksın, masada seçilsin. |

## Nasıl çalışır
1. Kamera ve PC aynı Wi‑Fi'da (mekân Wi‑Fi'ı, PC hotspot'u ya da seyahat router'ı).
2. CullPrint içinde küçük bir FTP sunucusu açılır; ekranda **IP, port, kullanıcı, şifre** görünür.
3. Bu bilgiler kameraya **bir kez** girilir (bilgiler global ve kalıcı, etkinliğe göre değişmez).
4. Gelen dosya, yükleme bittiği an (FTP `STOR` tamamlanınca) etkinlik listesine eklenir. Yarım dosya riski yok.

### Düzen A: Kamerada seç, kendiliğinden bas
- Kamerada otomatik aktarım **kapalı**; izleme ekranında kare açılıp tek tuşla (özel tuşa atanmış "bu kareyi gönder") yollanır.
- CullPrint'te etkinlikte **"Gelen kareyi otomatik bas"** açık → kare `enqueuePrint` zincirine girer: o anki yazıcı/kâğıt/yüzey,
  1 kopya, varsayılan kadraj (`computeCropRect`, ortalı), mevcut iptal süresi (Esc) korunur.
- Aynı kare yeniden gönderilirse (aynı ad + aynı boyut) = **tekrar bas** isteği (ikinci baskı).

### Düzen B: Her kare aksın, masada seç
- Kamerada otomatik aktarım **açık**, CullPrint'te otomatik bas **kapalı**. Bugünkü seçme/kadrajlama/basma akışı aynen.

### Kullanıcının istediği: ikisi aynı anda (2026-11-29)
Her kare otomatik akar, dizüstünde eskisi gibi seçilip basılır. Fotoğrafçı isterse kamerada bir kareyi seçip
gönderir, o kare kendiliğinden basılır; istemezse hiçbir şey yapmaz.
- **Ayırt etme kuralı (öneri):** ilk gelen kare = listeye. **Tamamı alınmış aynı kare (ad + boyut + içerik) yeniden
  gelirse = "bas" isteği.** Tek sunucu profiliyle çalışır, ayrı mod gerekmez.
- **Risk:** Wi‑Fi kopunca kamera yarım kalan kareyi yeniden gönderir. Yarım yükleme sayılmaz; yalnızca daha önce
  eksiksiz alınmış kare tekrar sayılır. Yine de kameradan gelen baskı uzun iptal süresiyle (ör. 5 sn, sesli/görsel
  uyarı) kuyruğa girer.
- **Doğrulanacak (gerçek kamera):** Sony elle "bu kareyi gönder" ile daha önce aktarılmış kareyi yeniden yolluyor mu?
  Yollamıyorsa yedek kural: kamerada **koruma (kilit)** ya da **puan** verilen kare gönderilince bas (dosyada
  işaret var mı ölçülecek).
- Anahtar yine kalır: "Kameradan bas isteği" açık/kapalı (kapalıyken tekrar gelen kare yalnızca işaretlenir).

### Durum göstergesi (kullanıcı istedi)
Üst çubukta hem **Kamera** hem **Yazıcı** durumu. FTP'de sürekli bağlantı olmayabilir, bu yüzden kamera durumu:
son bağlanan IP'ye 5 sn'de bir erişim yoklaması ("Kamera ağda ●") + "son kare 12 sn önce · 84 kare".

### Ağ: iki seçenek de (kullanıcı istedi)
Sunucu tüm ağ arayüzlerinde dinler; bağlantı kartı her arayüzün IP'sini ayrı gösterir (Wi‑Fi / Hotspot).
- **Hotspot:** IP sabit (Linux `10.42.0.1`, Windows `192.168.137.1`) → kameraya bir kez girilir, her mekânda çalışır.
- **Mekân Wi‑Fi'ı:** IP her ağda değişebilir → kamerada o mekân için sunucu adresi güncellenir. Kamerada birden çok
  sunucu/ağ profili kaydedilip (Sunucu 1 = hotspot, Sunucu 2 = Wi‑Fi) aralarında seçilir.

## Teknik tasarım
- **Sunucu:** ana süreçte, yeni `electron/camera/ftpServer.ts`. Seçenek 1: hazır kütüphane (`ftp-srv` vb., bakım durumu
  kontrol edilecek). Seçenek 2: kendi küçük FTP sunucumuz (USER/PASS, PWD/CWD/MKD, TYPE, PASV/EPSV, STOR, SIZE, LIST, QUIT;
  bağımlılık yok, ~300 satır). **Karar 0. adımdaki araştırmadan sonra.**
- **Port:** 21 Linux'ta root ister → varsayılan **2121** (kamerada port elle girilir). Pasif mod port aralığı sabit (ör. 50000–50010).
- **Güvenlik:** kullanıcı/şifre zorunlu (ilk açılışta rastgele üretilir, Ayarlar'da görünür/yenilenir); yalnızca resim
  uzantıları (JPG/JPEG/ARW/HEIF?), boyut sınırı, yol kaçışı yok (gelen klasör yapısı düzleştirilir), anonim giriş yok.
- **Nereye yazılır:** etkinliğin gelen klasörü (ör. `userData/events/<id>/kamera/` ya da kullanıcının seçtiği klasör).
  Aynı adla farklı içerik gelirse `_2` eklenir. Var olan klasör izleyici (`watch-folder`) yerine sunucu doğrudan
  `folder-new-files` olayını yollar.
- **Durum göstergesi:** FTP'de sürekli bağlantı yok → üst çubukta "Kamera ● son kare 12 sn önce · 84 kare",
  aktif bağlantı ve son istemci IP'si. Sunucu açılamazsa (port dolu) açık hata.
- **IP gösterimi:** `os.networkInterfaces()`; hotspot'ta sabit adres (Linux NetworkManager `10.42.0.1`, Windows `192.168.137.1`).
- **Windows:** ilk açılışta güvenlik duvarı izni sorar (kullanıcıya söylenir).
- **Dokunulmayacaklar:** `electron/print/*`, `raster.ts`, `crop.ts`, `adjust.ts`. Otomatik bas yalnızca `enqueuePrint`'i çağırır.

## Uygulama sırası (Etkinlik Akışı 1–2. adımlarından sonra)
0. **Araştırma:** FTP kütüphanesi mi kendi sunucu mu; Sony FTP istemcisinin davranışı (pasif mod, klasör oluşturma,
   dosya adı, FTPS). Kod yok.
1. **FTP sunucusu (arayüz yok):** başlat/durdur, giriş, STOR → dosya + olay. `curl -T` / `lftp` ile kamera olmadan test.
2. **Etkinlikte kaynak seçimi:** karşılama ekranında Klasör / Kamera (Wi‑Fi); bağlantı bilgisi kartı; üst çubuk durumu.
3. **Otomatik bas (Düzen A):** etkinlik anahtarı, tekrar gelen kare = tekrar bas, rulo bitmişse/yazıcı hatadaysa basmaz, uyarır.
4. **Gerçek kamerayla test:** otomatik + elle gönderme, Wi‑Fi kopması, hotspot, Windows güvenlik duvarı. Karma düzen burada doğrulanır.

## Kararlar (2026-12-21)
| Konu | Karar |
|---|---|
| Kamera | **Sony** (model henüz belli değil; ARW desteği A7 V ile denenmişti). |
| Gelen fotoğraflar etkinlik bitince | **Bitirirken sor:** sil / sakla. |
| Otomatik baskı | **Ortalı kadraj, 1 kopya**, o anki kâğıt/yüzey, uzun iptal süresi (5 sn). |
| Sunucu | **Kendi sunucumuz** (bağımlılıksız). `ftp-srv` ~2 yıldır sürüm çıkarmıyor, eski bağımlılıkları var. |

## 0. adım araştırma bulguları (Sony yardım kılavuzları)
- Kamerada sunucu başına **pasif mod açık/kapalı** seçilir; ikisi de desteklenir (PASV/EPSV ve PORT).
- **"FTP Trans. (This Img.)"**: izlemedeki tek kareyi gönderen komut; özel tuşa ya da fonksiyon menüsüne atanabilir
  (bazı modellerde yazılım 3.00/4.00 ve üstü). Düzen A'nın kamera tarafı budur.
- **Toplu aktarım** yalnızca korumalı ya da aktarılmamış karelerle sınırlanabilir. Yedek kural (korumalı kare = bas) buna dayanır.
- "Protect Image in FTP transfer": aktarılan kareyi kamerada otomatik korur (yazılım 6.00+ bazı modellerde).
- Kesilen aktarım yeniden bağlanınca sürer: sunucu REST/APPE ile yarım dosyaya devam eder, yarım dosya listeye hiç düşmez.
- **Hâlâ gerçek kamerayla ölçülecek:** daha önce aktarılmış kareyi "This Img." ile yeniden gönderiyor mu, hangi FTP komutlarını
  kullanıyor (sunucu her komutu `onActivity` ile bildirir, tanı günlüğü buradan), dosya adı çakışmasında ne yapıyor.
- Kaynaklar: helpguide.sony.net "About image transfer", "Registering an FTP server", "Protecting transferred files".

## 1. adım: sunucu nasıl davranır
- Kullanıcı/şifre zorunlu (3 yanlışta bağlantı kesilir), en fazla 4 bağlantı, 5 dk boşta kalınca kapanır.
- Klasörler sanal: kamera istediği klasörü kursun, her dosya tek gelen klasörüne yalnızca adıyla iner (yol kaçışı yok).
- `.ad.part`'a yazılır, tamamlanınca asıl adına taşınır. Aynı ad + aynı içerik = **yeniden gönderim** (`resent: true`,
  dosya yeniden yazılmaz); aynı ad + farklı içerik = `_2`.
- Pasif veri bağlantısı yalnızca kameranın adresinden kabul edilir; PORT başka bir makineyi gösteremez.
- Uzantı süzgeci ve boyut sınırı (varsayılan 300 MB). Silme (DELE) yok sayılır: kamera alınmış fotoğrafı silemez.

## 2–3. adım: nasıl kodlandı (2026-12-21)
- **Ana süreç:** `electron/camera/service.ts` (`CameraService`): `userData/camera.json` ayarları (kullanıcı `cullprint`,
  karışmayan harflerden 8 haneli şifre, port **2121**, pasif **50000–50010**, kök `Resimler/CullPrint`), sunucuyu
  etkinlik açılınca/devam edilince başlatır (`syncCamera`, `main.ts`), bitirirken önce kapatır. Port doluysa anlaşılır hata.
  Durum (`camera-status` olayı): bağlı adresler, kare sayısı, son kare, son yanlış şifre, son reddedilen dosya, adresler
  (hotspot `10.42.0.1` / `192.168.137.1` başta). Gelen kare `camera-file` olayıyla `receivedAt` damgalı gider.
- **Etkinlik:** `EventRecord.camera = { dir, autoPrint }`; klasör `<kök>/<tarih> <ad>` (çakışırsa `(2)`), `folderPath` da odur
  (klasör izleyicisi ve "Basıldı" mantığı aynen çalışır). Arşivde `camera: { dir, photosDeleted }`.
  Silme yalnızca kök klasörün **içindeyse** yapılır (`isInside`), değilse etkinlik bitmez.
- **Arayüz:** karşılamada kaynak seçimi (Klasör / Kamera (Wi‑Fi)); üst çubukta `CameraStatusChip` (bağlı / aktif: son 10 dk
  kare geldi / bekleniyor / şifre yanlış / hata); `CameraModal` (kopyalanabilir bilgiler, Sony adımları, şifre yenile,
  kameradan baskı seçimi). Bitirirken sakla/sil seçimi zorunlu (`EndEventModal`).
- **Kameradan baskı** (`App.tsx`, `schedulePrint`): `resent` (varsayılan; aynı kare yeniden gelince) / `all` / `off`.
  1 kopya, o anki kâğıt/yüzey, masada yapılmış kadraj/renk varsa o, yoksa ortalı; iptal süresi **en az 5 sn**
  (`CAMERA_PRINT_DELAY_SEC`), çubukta "Kameradan baskı isteği". Yazıcı yok/USB yok/hata/kâğıt bitti ise basmaz, uyarır.
  Yalnızca etkinlik ekranı açıkken dinlenir; karşılamadayken gelen kare listeye girer ama sonradan basılmaz.
  RAW+JPEG kaydında aynı adın ikinci uzantısı 2 dk içinde gelirse basılmaz (`CAMERA_PAIR_WINDOW_MS`).
- Port doluysa pencereden değiştirilir ("Portu değiştir", 1024–65535, pasif aralık dışında; `setPort`).
- **Testler:** `tests/camera.test.mjs` (6), `tests/ftpServer.test.mjs` (7). Uçtan uca 15 adım (sanal KWin + sahte CUPS +
  curl) scratchpad'deydi, repoda değil.

## Açık sorular (kodlamadan önce)
1. ~~Kamera modeli?~~ Sony (model adı netleşince ayar adımları README'ye).
2. ~~Wi‑Fi ile gelen fotoğraflar PC'de kalıcı mı?~~ Bitirirken sorulur. Kablosuz yolda kareler ister istemez diske iner (eski "fotoğraf
   saklama yok" kararıyla çelişir). Öneri: etkinlik sürerken klasörde kalır, "Etkinliği Bitir"de **sor**: sil / sakla.
3. **Ağ:** mekân Wi‑Fi'ı mı, PC hotspot'u mu, seyahat router'ı mı? (Öneri: seyahat router'ı ya da hotspot; mekân ağına güvenme.)
4. ~~Otomatik baskıda kadraj~~ Ortalı + 1 kopya.

## Gerçek kamera denemesi (2026-12-26, Sony A7 V)
- Bilgisayar ve kamera iPhone hotspot'unda (2,4 GHz), düz FTP, port 2121, pasif mod açık, Otomatik FTP Aktarımı açık.
- 2 JPEG sağlam geldi: 20,3 MB aktarımı 5,5 sn, 17,8 MB aktarımı 9,6 sn (çekimden listeye ~8 ve ~12 sn, kamera saatine göre).
- Linux'ta ufw açıksa izin gerekir: `sudo ufw allow in on wlan0 to any port 2121 proto tcp` ve `50000:50010`.
- Denenmedi: aynı kareyi yeniden gönderince baskı, Wi‑Fi kopması, seri çekim, ARW, 5 GHz, bilgisayar hotspot'u (ufw'de ayrıca 67/udp gerekir), Windows.
- **Zayıf Wi‑Fi'da görülen (18:43–18:46):** kamera ağdan düşerken veri bağlantısını hatasız kapattı; 1–2,7 MB'lık yarım JPEG'ler "tamam" sayıldı.
  Düzeltme (`ftpServer.ts`): JPEG sonunda `FF D9` yoksa 426 ve listeye girmez; 30 sn veri akmazsa bağlantı bırakılır; aynı ad
  yeniden gelirse eski yükleme iptal edilir. ARW'de yarım dosya denetimi yok. Gerçek kamerayla yeniden denenmeli.
