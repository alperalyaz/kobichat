"""Signs in to the Snap Store and hands a limited key straight to GitHub Actions.

Does what `snapcraft export-login` does, with the same Canonical library (craft-store), because
snapcraft itself does not run on Windows. The password is typed by the account owner, goes only to
login.ubuntu.com and is not kept. The key is never shown or written to disk: it becomes the
SNAPCRAFT_STORE_CREDENTIALS secret of the repository. It works for 7 days, for the snap kobichat and
the edge channel only.
"""

import getpass
import subprocess
import sys

import craft_store
from craft_store import endpoints, errors

SNAP = "kobichat"
CHANNELS = ["edge"]
REPO = "alperalyaz/kobichat"
SECRET = "SNAPCRAFT_STORE_CREDENTIALS"
DAYS = 7


def main() -> int:
    client = craft_store.UbuntuOneStoreClient(
        base_url="https://dashboard.snapcraft.io",
        storage_base_url="https://storage.snapcraftcontent.com",
        auth_url="https://login.ubuntu.com",
        application_name="kobichat-snap-login",
        user_agent="craft-store",
        endpoints=endpoints.U1_SNAP_STORE,
        ephemeral=True,
    )
    print("Snap Store girişi (Ubuntu One). Şifre yazarken ekranda görünmez.")
    request = {
        "ttl": DAYS * 24 * 60 * 60,
        "permissions": ["package_access", "package_push", "package_update", "package_release"],
        "channels": CHANNELS,
        "packages": [endpoints.Package(package_name=SNAP, package_type="snap")],
        "description": "kobichat edge upload",
        "email": input("E-posta: ").strip(),
        "password": getpass.getpass("Şifre: "),
    }
    try:
        try:
            key = client.login(**request)
        except errors.StoreServerError as error:
            if "twofactor-required" not in error.error_list:
                raise
            key = client.login(**request, otp=input("Doğrulama kodu: ").strip())
    except errors.CraftStoreError as error:
        print(f"Giriş yapılamadı: {error}")
        return 1
    done = subprocess.run(["gh", "secret", "set", SECRET, "-R", REPO], input=key, text=True)
    if done.returncode != 0:
        print("Giriş yapıldı ama anahtar GitHub'a kaydedilemedi.")
        return 1
    print(f"Tamam. {DAYS} gün geçerli, yalnız {SNAP} / edge yetkili anahtar GitHub'a kaydedildi.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
