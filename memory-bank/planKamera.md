# Plan: Kablosuz Kamera (Wi‑Fi FTP) + Kameradan Seçip Basma

> **Durum:** Yalnızca plan, kodlanmadı (2026-11-29). Kullanıcı "başla" demeden kodlama.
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

## Açık sorular (kodlamadan önce)
1. **Kamera modeli?** FTP aktarımı, elle tek kare gönderme ve özel tuş ataması modele bağlı.
2. **Wi‑Fi ile gelen fotoğraflar PC'de kalıcı mı?** Kablosuz yolda kareler ister istemez diske iner (eski "fotoğraf
   saklama yok" kararıyla çelişir). Öneri: etkinlik sürerken klasörde kalır, "Etkinliği Bitir"de **sor**: sil / sakla.
3. **Ağ:** mekân Wi‑Fi'ı mı, PC hotspot'u mu, seyahat router'ı mı? (Öneri: seyahat router'ı ya da hotspot; mekân ağına güvenme.)
4. **Otomatik baskıda kadraj:** ortalı varsayılan kadraj + 1 kopya uygun mu?
