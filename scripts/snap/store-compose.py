"""Mağaza görselleri: gerçek KobiChat pencerelerini (try-linux.mjs store) bir masaüstüne dizer, masa
fotoğrafındaki yeşil ekrana yerleştirir ve başlık ekler. Çıktı 1920x1080. Pillow ve numpy ister.

Kullanım: python store-compose.py <görüntü klasörü> <sahne klasörü> [çıktı klasörü]
Sahneler: kobiPDF deposundaki scripts/snap/store-scenes.py ile üretilenler.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1920, 1080
EDGE = 20
SCREEN, TOP = 1330, 66  # monitör görüntüsünün genişliği ve üstten uzaklığı
BAR = 44  # pencere başlığının yüksekliği
# ad, sahne, pencereler (görüntü, başlık, sol, üst), Türkçe ve İngilizce satır
PICTURES = [
    ("chat", "view", [("tr-chat", "Zeynep · Muhasebe", 170, 45), ("tr-roster", "KobiChat", 1390, 110)],
     "Ofiste anında yazışın", "Instant messaging for your office"),
    ("files", "pages", [("en-files", "Sophie · Sales", 170, 45), ("en-roster", "KobiChat", 1390, 110)],
     "Dosyayı sürükleyin, gitsin", "Drag, drop, sent"),
    ("board", "edit", [("tr-board", None, None, None), ("tr-roster-open", "KobiChat", 1300, 110)],
     "Duyurular, menü ve kısayollar tek panoda", "Notices, menu and links on one shared board"),
    ("urgent", "signature", [("en-shock", None, 0, 0)],
     "Acil bildirimi herkes görsün", "Urgent notices everyone will see"),
    ("server", "search", [("tr-settings", "Ayarlar", 330, 45), ("tr-roster", "KobiChat", 1200, 110)],
     "Sunucu sizin, veriler sizde", "Your own server, your own data"),
]


def font(size: int, bold: bool) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype("segoeuib.ttf" if bold else "segoeui.ttf", size)


def window(shot: Image.Image, title: str) -> Image.Image:
    image = Image.new("RGB", (shot.width, shot.height + BAR), (236, 240, 245))
    draw = ImageDraw.Draw(image)
    draw.text((image.width / 2, BAR / 2), title, (51, 65, 85), font(21, True), "mm")
    x, y = image.width - 30, BAR / 2
    draw.line((x - 7, y - 7, x + 7, y + 7), (71, 85, 105), 2)
    draw.line((x - 7, y + 7, x + 7, y - 7), (71, 85, 105), 2)
    draw.rectangle((x - 45, y - 7, x - 31, y + 7), outline=(71, 85, 105), width=2)
    draw.line((x - 83, y + 6, x - 69, y + 6), (71, 85, 105), 2)
    image.paste(shot.convert("RGB"), (0, BAR))
    return image


def desktop(shots: Path, windows: list) -> Image.Image:
    y, x = np.mgrid[0:H, 0:W]
    mix = ((x / W + y / H) / 2)[..., None]
    wall = np.array([14, 94, 126]) * (1 - mix) + np.array([56, 46, 110]) * mix
    screen = Image.fromarray(wall.astype("uint8")).convert("RGBA")
    placed = []
    for name, title, left, top in windows:
        shot = Image.open(shots / f"{name}.png").convert("RGBA")
        if title is None and left == 0:
            return shot.convert("RGB").resize((W, H), Image.LANCZOS)
        placed.append((shot, title, left, top))
    for shot, title, left, top in placed:
        if title is None:  # pano: listenin soluna yapışır
            anchor = next(p for p in placed if p[1])
            shot = shot.crop((28, 0, shot.width, shot.height))  # soldaki saydam gölge payı
            left, top = anchor[2] - shot.width + 6, anchor[3] + BAR
            screen.alpha_composite(shot, (max(left, 0), top))
            continue
        image = window(shot, title)
        shadow = Image.new("RGBA", (W, H))
        ImageDraw.Draw(shadow).rectangle((left, top + 14, left + image.width, top + 14 + image.height), fill=(0, 0, 0, 130))
        screen.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(22)))
        screen.paste(image, (left, top))
    return screen.convert("RGB")


def frame(image: Image.Image) -> Image.Image:
    """Fotoğrafı ekran büyük görünecek ve 16:9 olacak biçimde keser."""
    quad = corners(green(np.array(image)))
    left, right = quad[[0, 3], 0].mean(), quad[[1, 2], 0].mean()
    top, bottom = quad[[0, 1], 1].mean(), quad[[2, 3], 1].mean()
    across, down = SCREEN / (right - left), SCREEN * 9 / 16 / (bottom - top)
    if not 0.88 < across / down < 1.14:
        raise ValueError("ekranın oranı 16:9'dan çok uzak")
    x = min(max((left + right) / 2 * across - W / 2, 0), image.width * across - W)
    y = min(max(top * down - TOP, 0), image.height * down - H)
    if x < 0 or y < 0:
        raise ValueError("fotoğraf bu yakınlaştırmaya yetmiyor")
    box = (x / across, y / down, (x + W) / across, (y + H) / down)
    return image.resize((W, H), Image.LANCZOS, box=box)


def green(pixels: np.ndarray) -> np.ndarray:
    r, g, b = (pixels[..., i].astype(int) for i in range(3))
    return (g > 90) & (g > r * 1.35) & (g > b * 1.35)


def corners(mask: np.ndarray) -> np.ndarray:
    """Ekranın köşeleri: sol üst, sağ üst, sağ alt, sol alt."""
    # Dağınık yeşil noktalar önce silinir.
    clean = Image.fromarray((mask * 255).astype("uint8")).filter(ImageFilter.MinFilter(9)).filter(ImageFilter.MaxFilter(9))
    y, x = np.nonzero(np.array(clean) > 0)
    if len(x) < mask.size * 0.15:
        raise ValueError("yeşil ekran bulunamadı ya da çok küçük")
    found = [np.argmin(x + y), np.argmax(x - y), np.argmax(x + y), np.argmin(x - y)]
    quad = np.array([(x[i], y[i]) for i in found], float)
    area = 0.5 * abs(np.dot(quad[:, 0], np.roll(quad[:, 1], 1)) - np.dot(quad[:, 1], np.roll(quad[:, 0], 1)))
    if not 0.93 < len(x) / area < 1.07:
        raise ValueError("yeşil alan düzgün bir dörtgen değil")
    return quad


def warp(shot: Image.Image, quad: np.ndarray) -> Image.Image:
    source = [(EDGE, EDGE), (EDGE + shot.width, EDGE), (EDGE + shot.width, EDGE + shot.height), (EDGE, EDGE + shot.height)]
    # Kenar pikselleri dışarı taşırılır, eğri ekran kenarında siyahlık kalmaz.
    shot = Image.fromarray(np.pad(np.array(shot), ((EDGE, EDGE), (EDGE, EDGE), (0, 0)), "edge"))
    rows, values = [], []
    for (x, y), (u, v) in zip(quad, source):
        rows += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        values += [u, v]
    return shot.transform((W, H), Image.PERSPECTIVE, np.linalg.solve(rows, values), Image.BICUBIC)


def headline(image: Image.Image, turkish: str, english: str) -> Image.Image:
    big, small = font(54, True), font(32, False)
    draw = ImageDraw.Draw(image)
    width = max(draw.textlength(turkish, big), draw.textlength(english, small)) + 110
    left, top = (W - width) / 2, H - 172
    layer = Image.new("RGBA", (W, H))
    box = ImageDraw.Draw(layer)
    box.rounded_rectangle((left, top, left + width, H - 28), 26, fill=(31, 41, 71, 238))
    box.rounded_rectangle((left + 24, top + 28, left + 32, H - 56), 4, fill=(214, 32, 39, 255))
    box.text((left + 58, top + 14), turkish, "white", big)
    box.text((left + 58, top + 86), english, (205, 213, 232, 255), small)
    return Image.alpha_composite(image.convert("RGBA"), layer).convert("RGB")


def main() -> int:
    shots, scenes = Path(sys.argv[1]), Path(sys.argv[2])
    out = Path(sys.argv[3]) if len(sys.argv) > 3 else Path(__file__).resolve().parents[2] / "docs" / "snap" / "store-pictures"
    out.mkdir(parents=True, exist_ok=True)
    for number, (name, scene, windows, turkish, english) in enumerate(PICTURES, 1):
        photo = frame(Image.open(scenes / f"{scene}.png").convert("RGB"))
        mask = green(np.array(photo))
        screen = warp(desktop(shots, windows), corners(mask))
        # Yeşilden biraz geniş kesilir, kenarda yeşil çizgi kalmaz.
        cut = Image.fromarray((mask * 255).astype("uint8")).filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.GaussianBlur(1))
        photo.paste(screen, (0, 0), cut)
        target = out / f"{number}-{name}.png"
        headline(photo, turkish, english).save(target, optimize=True)
        print(f"{target.name} {target.stat().st_size // 1024} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
