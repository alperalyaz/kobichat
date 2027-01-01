# KobiChat snap paketi

`bekleyen/snap-paketi` dalında durur. `main`'e alınması yeni sürüm demektir (`build-win.yml` çalışır),
bu yüzden ancak gerçek bir sürümle birlikte birleştirilir.

## Derleme ve deneme
- `npm run dist:snap` → `release-snap/linux-unpacked` (Electron 45). `.deb` ve Windows, Windows 7
  desteği için Electron 22'de kalır; `package.json`'daki sürüm değişmez.
- `.github/workflows/snap.yml` dala her push'ta paketi derler, mağazanın denetimini çalıştırır ve
  Ubuntu 24.04'te gerçek programı dener (`scripts/snap/try-linux.mjs`). Mağazaya bir şey yüklemez.

## İzinler
| İzin | Neden |
|---|---|
| network | Sunucuya bağlanmak |
| network-bind | Bu bilgisayarda sunucu çalıştırmak (TCP 3847) |
| home | İndirilen dosyaları Belgeler/kobiChat klasörüne yazmak |
| audio-playback | Bildirim sesleri |
| browser-support | Electron'un paylaşılan belleği (`allow-sandbox: false`) |

`gnome` eklentisi pencere, tema ve dosya penceresi izinlerini ekler (desktop, x11, wayland, opengl, gsettings).

## Snap'te farklı olanlar (`electron/snap.cjs`)
- Ağda bulunan sunucuya bağlanmadan önce sorulur.
- Sunucu verisi `~/snap/kobichat/common/server-data` içindedir; güncelleme ve geri alma dokunmaz.
- Otomatik açılış Ayarlar'dan kapatılır. `.deb` de kuruluysa snap kendini otomatik açtırmaz.
- Pano'daki "yerel program" kısayolu çalışmaz; snap diğer programları açamaz.
- XWayland kullanılır (`--ozone-platform=x11`).

`.deb` ile snap ayrı kimlik kullanır; ikisi birlikte açılırsa kişi listede iki kez görünür.

## Kimlik doğrulaması
Her bilgisayar bir P-256 anahtarı üretir (`electron/identity.cjs`); sunucu `clientUuid`'yi ilk
bağlantıda bu anahtarla eşleştirir (`client_keys` tablosu). `npm run test:identity` saldırı
denemelerini çalıştırır.

- 1.14.0 ve öncesi istemciler, o kişi yeni sürümle bir kez bağlanana kadar anahtarsız girebilir. Bu
  süre içinde o kişinin yerine geçilebilir.
- Anahtarı kaybolan kişi için sunucu bilgisayarında Ayarlar > Kimlik izinleri > İzin ver.
- Trafik şifreli değildir. Ağı dinleyen ya da sahte sunucu kuran biri mesajları görebilir.
- Görünen ad serbesttir; biri aynı adı seçebilir, ama eski yazışmaya erişemez.

## Durum (2027-01-01)
1.14.0, revizyon 1 yalnız `edge` kanalında, mağazada özel (Private). `kobichat` adı Canonical incelemesinde.
Yüklenen paket: GitHub çalışması 52788679239,
sha256 `e196f7dc5069d4728bb6e7c0e94a2d61209df2511784710f9c1a9e55ae4afb0d`.
Mağaza anahtarı (`SNAPCRAFT_STORE_CREDENTIALS`) 2027-01-08'de sona erer.

Yükleme yalnızca açık onayla: `scripts/snap/store-login.py` (girişi hesap sahibi yapar), sonra bu iki
değer `snap/edge-release.txt` dosyasına `run:` ve `sha256:` olarak yazılır (`snap-edge.yml` çalışır).

`try-desktop.mjs` gerçek GNOME 46 oturumunda (Wayland, sanal ekran) dener: tepsi simgesi ve menüsü, mesaj
sesi, oturum açılışında başlama, otomatik açılış kapalıyken başlamama. Revizyon 1'de simge yerine üç nokta
çıkıyordu (`launch.sh` TMPDIR ve `createTray` yeniden gönderme ile düzeldi).

Denenmedi: gerçek ekran kartı ve hoparlörü olan bir Linux bilgisayar, Ubuntu 22.04 ve diğer dağıtımlar.

Görseller: `try-linux.mjs store` + `store-compose.py` → `store-pictures/`.
