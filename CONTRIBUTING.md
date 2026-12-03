# Contributing to AppSet

## Add an app

Edit [catalog/v1.json](catalog/v1.json) and open a pull request. Add an entry with a unique lowercase `id`, a display `name`, a short `mark`, a supported `color`, a `category`, and a short `summary`. Supply at least one verified package ID in `mac` (a Homebrew Cask token) or `windows` (a WinGet community package ID). Check the package manager’s search or show command before submitting. Keep existing IDs stable so saved profiles remain portable.

AppSet 1.0 uses the bundled definitions for starter apps and reads additional entries from the catalog on the default branch. Remote entries can reference package IDs. macOS recognizes remote additions as installed through Homebrew receipts. Entries merged to the default branch appear after launch or refresh once GitHub’s cache updates.

## Test changes

```sh
npm ci
npm test
npm start
```

Test UI changes on your platform. Include the OS version, architecture, relevant package manager version, and a redacted Activity log when filing an installation issue.

## Build and release

Build both architectures from the release commit.

```sh
npm run dist:mac -- --arm64 --x64
npm run dist:win -- --x64 --arm64
npm run dist:win:installer -- --x64 --arm64
```

Build the DMGs using macOS. Verify the built app and ZIP contents, generate SHA-256 hashes, and attach the packages and `SHA256SUMS.txt` to a draft GitHub release. Publish the release after verifying its assets. The website is plain HTML and CSS in `docs/` and deploys from `main`.

The **Build and attach Windows setup** workflow builds an x64 and ARM64 installer from an existing release tag, tests installation and launch on Windows, and updates the release checksums.
