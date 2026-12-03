# AppSet

AppSet installs, updates, and uninstalls desktop apps in batches on macOS, Windows, and Linux. Save your picks in an `.appset` file and bring them to your next computer.

[Website](https://namangarg2075.github.io/appset/) · [Download v1.0.0](https://github.com/NamanGarg2075/appset/releases/tag/v1.0.0) · [Suggest an app](https://github.com/NamanGarg2075/appset/issues/new?template=app-request.yml)

![AppSet’s desktop library](docs/assets/appset.png)

## Install AppSet

| Platform | Download |
| --- | --- |
| Apple Silicon Mac | [AppSet-1.0.0-mac-arm64.dmg](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/AppSet-1.0.0-mac-arm64.dmg) |
| Intel Mac | [AppSet-1.0.0-mac-x64.dmg](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/AppSet-1.0.0-mac-x64.dmg) |
| Windows x64 | [AppSet-1.0.0-win-x64-Setup.exe](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/AppSet-1.0.0-win-x64-Setup.exe) |
| Windows ARM64 | [AppSet-1.0.0-win-arm64-Setup.exe](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/AppSet-1.0.0-win-arm64-Setup.exe) |
| Ubuntu x64 | [AppSet-1.0.0-linux-amd64.deb](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/AppSet-1.0.0-linux-amd64.deb) |
| Ubuntu ARM64 | [AppSet-1.0.0-linux-arm64.deb](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/AppSet-1.0.0-linux-arm64.deb) |
| Fedora x64 | [AppSet-1.0.0-linux-x86_64.rpm](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/AppSet-1.0.0-linux-x86_64.rpm) |
| Fedora ARM64 | [AppSet-1.0.0-linux-aarch64.rpm](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/AppSet-1.0.0-linux-aarch64.rpm) |

- **macOS** — Open the disk image and drag AppSet to Applications, then open it.
- **Windows** — Run Setup for your processor type, then open **AppSet** from Start.
- **Ubuntu** — In the download directory, run `sudo apt install ./AppSet-1.0.0-linux-amd64.deb` on x64 or `sudo apt install ./AppSet-1.0.0-linux-arm64.deb` on ARM64.
- **Fedora** — In the download directory, run `sudo dnf install ./AppSet-1.0.0-linux-x86_64.rpm` on x64 or `sudo dnf install ./AppSet-1.0.0-linux-aarch64.rpm` on ARM64.

Run `uname -m` inside the Linux VM to check its architecture. Choose x64 for `x86_64` or ARM64 for `aarch64`.

AppSet prepares its package manager automatically. The Ubuntu and Fedora installers pull in Flatpak, and AppSet enables Flathub for your account when it opens. On Windows, AppSet sets up WinGet if needed. On macOS, AppSet opens the official Homebrew installer if needed, and macOS may ask you to approve Homebrew or Apple’s Command Line Tools.

First-time setup needs an internet connection. If it is interrupted, use **Retry Setup** in AppSet.

Linux support was tested on Ubuntu 24.04, Ubuntu 26.04, and Fedora 44 on both x64 and ARM64. The catalog checks which builds Flathub offers for the current architecture. In the **Installed** view, use **Open** to launch an app directly. AppSet also restores per-user desktop shortcuts when the session is missing Flatpak’s launcher directory.

Release downloads use ad-hoc macOS signing and unsigned Windows binaries. Locally enforced operating-system policies may block these builds. Download hashes are available in [`SHA256SUMS.txt`](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/SHA256SUMS.txt).

## AppSet updates

AppSet checks for its own updates in the background. When a verified download is ready, choose **Restart and update**. Linux may ask for a system administrator password. On macOS, AppSet needs write access to the folder containing AppSet.app.

Install the updater-enabled 1.0.0 build once to receive later updates. The **Refresh** button continues to check the app catalog and versions of apps you manage.

## Use AppSet

1. Choose apps and select **Install**. Use **Save Setup…** to reuse the list and **Open Setup…** to import one.
2. Open **Updates** to see newer versions reported by the package manager. Updates for App Store and manually installed Mac apps come from their original source.
3. Use **Installed** to select apps for removal. AppSet asks for confirmation first.
4. Open **Activity** to review a batch, copy its log, or retry failures.

AppSet downloads catalog data from the public GitHub repository when it opens and when you select **Refresh**. It can use the last valid catalog it fetched or the bundled starter list when offline. Downloading installers still requires a connection. Setup files contain app IDs and follow a versioned format. They do not include accounts, documents, settings, or license keys.

## Contribute

Run `npm ci`, `npm test`, and `npm start` from the project directory using Node.js 24 or later. See [CONTRIBUTING.md](CONTRIBUTING.md) for catalog edits and platform builds.

AppSet is released under the [MIT License](LICENSE).
