# AppSet

AppSet installs, updates, and uninstalls desktop apps in batches on macOS and Windows. Save your picks in an `.appset` file and bring them to your next computer.

[Website](https://namangarg2075.github.io/appset/) · [Download v1.0.0](https://github.com/NamanGarg2075/appset/releases/tag/v1.0.0) · [Suggest an app](https://github.com/NamanGarg2075/appset/issues/new?template=app-request.yml)

![AppSet’s desktop library](docs/assets/appset.png)

## Install AppSet

| Platform | Build | Requirement |
| --- | --- | --- |
| Apple Silicon Mac | `mac-arm64.dmg` | [Homebrew](https://brew.sh/) |
| Intel Mac | `mac-x64.dmg` | [Homebrew](https://brew.sh/) |
| Windows x64 and ARM64 | [`AppSet-1.0.0-Setup.exe`](https://github.com/NamanGarg2075/appset/releases/download/v1.0.0/AppSet-1.0.0-Setup.exe) | [Microsoft App Installer and WinGet](https://learn.microsoft.com/windows/package-manager/winget/#install-winget) |

On macOS, open the disk image and drag AppSet to Applications. On Windows, run Setup, then open **AppSet** from Start. The installer selects the architecture automatically. Portable Windows ZIPs are also available on the release page.

Release downloads use ad-hoc macOS signing and unsigned Windows binaries. Locally enforced operating-system policies may block these builds. Download hashes are available in `SHA256SUMS.txt` on the release page.

## Use AppSet

1. Choose apps and select **Install**. Use **Save Setup…** to reuse the list and **Open Setup…** to import one.
2. Open **Updates** to see newer versions reported by the package manager. Updates for App Store and manually installed Mac apps come from their original source.
3. Use **Installed** to select apps for removal. AppSet asks for confirmation first.
4. Open **Activity** to review a batch, copy its log, or retry failures.

AppSet downloads catalog data from the public GitHub repository when it opens and when you select **Refresh**. It can use the last valid catalog it fetched or the bundled starter list when offline. Downloading installers still requires a connection. Setup files contain app IDs and follow a versioned format. They do not include accounts, documents, settings, or license keys.

## Contribute

Run `npm ci`, `npm test`, and `npm start` from the project directory using Node.js 24 or later. See [CONTRIBUTING.md](CONTRIBUTING.md) for catalog edits and platform builds.

AppSet is released under the [MIT License](LICENSE).
