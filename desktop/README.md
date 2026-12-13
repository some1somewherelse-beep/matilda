# Matilda for Windows, macOS and Linux

The desktop app is the Matilda web app in its own window, built with Electron. It reads the same files, keeps books on your computer, works with no connection, and can use the Ollama app on the same computer for AI summaries without any setup.

## Install

Download the installer for your computer from the [latest release](https://github.com/some1somewherelse-beep/matilda/releases) (or from the **Desktop app** workflow run's artifacts):

| Computer | File |
| --- | --- |
| Windows | `Matilda-<version>-win-x64.exe` |
| Mac with Apple silicon (M1 and later) | `Matilda-<version>-mac-arm64.dmg` |
| Mac with Intel | `Matilda-<version>-mac-x64.dmg` |
| Linux | `Matilda-<version>-linux-x86_64.AppImage`, or the `.deb` for Ubuntu and Debian |

The installers aren't code-signed yet, so the first launch asks for a second click:

- **Windows:** on "Windows protected your PC", choose **More info**, then **Run anyway**.
- **macOS:** open the app once, then go to **System Settings → Privacy & Security** and choose **Open Anyway**.
- **Linux AppImage:** make it executable (`chmod +x Matilda-*.AppImage`) and run it.

## How it differs from the website

- **Offline by default.** Every file ships inside the app, so there is no service worker or "new version" prompt. Updating means installing the new version.
- **Books are kept separately.** The desktop app has its own library. Use sync or a backup file to move books between the website and the app.
- **Ollama works straight away.** The app passes its requests to Ollama as a local page would, so there is no `OLLAMA_ORIGINS` to set.
- **Links open in your browser** (Gemini keys, Wiktionary and so on), and the window remembers its size and place.

### Sync sign-in

The emailed sign-in link brings you back to the app through a `matilda://` link. For Supabase to allow that, add this to the project's **Authentication → URL Configuration → Redirect URLs** once:

```
matilda://app/**
```

Until it is added, the email link opens the website instead, and the desktop app stays signed out. On Linux, `matilda://` links open the app when it was installed from the `.deb`; an AppImage needs a launcher such as AppImageLauncher to register them.

## Develop

```sh
cd desktop
npm install
npm start          # builds the web app into desktop/web and opens it
npm run smoke      # opens the app and checks it works (after npm start or npm run web)
npm run pack       # an unpacked app in desktop/release, for a quick look
npm run dist       # installers for this computer in desktop/release
```

Installers for all three systems are built by the **Desktop app** GitHub Actions workflow on every change. To publish a release, push a tag such as `desktop-v1.0.0`: the workflow sets that version, builds everything and attaches the installers to a draft release for you to publish.

`main.js` is the whole app: it serves `web/` from `matilda://app/`, registers the `matilda://` link, opens other sites in the browser, keeps permissions to the ones Matilda uses, and remembers the window.
