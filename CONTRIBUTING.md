# Contributing to AppSet

## Add an app

Edit [catalog/v1.json](catalog/v1.json) and open a pull request. Add an entry with a unique lowercase `id`, a display `name`, a short `mark`, a supported `color`, a `category`, and a short `summary`. Supply at least one verified package ID in `mac` (a Homebrew Cask token), `windows` (a WinGet community package ID) or `linux` (a Flathub application ID). Check the package manager’s search or show command before submitting. Keep existing IDs stable so saved profiles remain portable.

Run `node --test test/catalog.test.js` from the project root with Node.js 24 or later to check the catalog without installing Electron. The test reads the file as published, including whitespace, against the 256 KiB limit. An error at `apps[3].mac` points to the fourth entry’s Homebrew token. This check validates the format only. Verify package availability separately.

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

### Windows Setup signing

The **Build and sign Windows Setup** workflow builds and smoke-tests the installer from the existing `v1.0.0` tag. With signing disabled, the unsigned installer is available as a CI artifact for testing.

After SignPath approves the project, configure a production policy with manual approval and GitHub Actions origin verification. Use [the Setup artifact configuration](.github/signpath/setup-v1.xml) to sign the outer installer with Authenticode. Configure the repository variables `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_SIGNING_POLICY_SLUG`, and `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG`. Store the submitter token as the GitHub Actions secret `SIGNPATH_API_TOKEN`. See [SignPath’s GitHub Actions guide](https://docs.signpath.io/trusted-build-systems/github).

Dispatch from `main` for `v1.0.0` with signing enabled. After approval, the workflow verifies the timestamped SignPath Foundation signature and tests installation and launch on Windows. It then replaces the installer and updates the SHA-256 manifest on the existing release.

### Linux packages

Run `npm run dist:linux -- --x64` or `npm run dist:linux -- --arm64` on Linux to build the corresponding `.deb` and `.rpm`. Install the `.deb` on Ubuntu or the `.rpm` on Fedora using the system package installer. Both packages declare Flatpak as a dependency. AppSet enables the Flathub remote for the signed-in user at first launch.

AppSet manages per-user Flatpaks and displays recognized system-wide copies. Saved setups use the same app IDs across platforms. To add Linux support to a catalog entry, set `linux` to its verified Flathub application ID.

The **Linux packages** workflow builds x64 and ARM64 installers on native runners and checks automatic Flathub setup before testing the Flatpak lifecycle in Ubuntu and Fedora with a fixture repository.


### Publishing AppSet updates

Increase the internal revision in [src/build-info.json](src/build-info.json) whenever you publish a new set of AppSet binaries. The revision increases even when the public version and release tag stay the same.

Build and test all eight platform installers from the same revision. Publish the installers and checksums before updating the feed. Once the final assets appear on the public release, run `node scripts/update-manifest.cjs` from the project directory, commit `updates/v1.json`, and push it to `main`. The script reads the GitHub release digests. AppSet checks the platform, revision, size, and SHA-256 before using an installer.
