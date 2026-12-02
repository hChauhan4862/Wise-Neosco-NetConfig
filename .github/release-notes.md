**Web app:** https://hchauhan4862.github.io/wise-neosco-netconfig/ (Chrome or Edge for the USB/serial console)

### macOS
The app is not signed with an Apple Developer certificate. The first time:
1. Open the `.dmg` and drag **Wise Neosco NetConfig** to Applications.
2. Right-click the app → **Open** → **Open**.
   If macOS says the app “is damaged”, run once in Terminal:
   `xattr -cr "/Applications/Wise Neosco NetConfig.app"`

The Catalyst 1300 USB-C console works with the driver built into macOS. Older Cisco mini-USB consoles and some USB-serial cables need the vendor's driver.

### Windows
Download the `.msi` (or the `-setup.exe`) and run it. The app is not code-signed, so Windows SmartScreen may warn the first time: click **More info** → **Run anyway**.
Cisco USB consoles need the Cisco USB console driver on Windows; USB-serial cables need their vendor's driver (FTDI, Prolific, Silicon Labs…).

### Linux
- `.AppImage`: `chmod +x` it and run it.
- `.deb` (Debian, Ubuntu): `sudo apt install ./<file>.deb`
- `.rpm` (Fedora, RHEL): `sudo dnf install ./<file>.rpm`

For the serial console, add yourself to the `dialout` group once (`sudo usermod -aG dialout $USER`, then log out and in).
