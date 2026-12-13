# Matilda for Android and iOS

The phone and tablet apps are the same web app in `src/`, wrapped with [Capacitor](https://capacitorjs.com). Every feature added to the website ships in the apps on the next build, with no separate code to keep in step.

## Get the Android app

Every push to `main` that touches the app builds an installable APK. Open the latest **Mobile apps** run under the repository's Actions tab and download `matilda-android`. Unzip it, copy `matilda.apk` to your phone and open it (Android asks once to allow installs from that app).

Push a tag such as `mobile-v1.0.0` and the APK is also attached to a GitHub release, which is an easier link to share.

## Build it yourself

You need Node 24 or later. For Android, also [Android Studio](https://developer.android.com/studio) (it brings the SDK and Java 21). For iOS, a Mac with a recent Xcode.

```sh
npm install              # in the repository root, once
cd mobile
npm install
npm run android          # builds the web app, copies it in, opens Android Studio
npm run ios              # same, opens Xcode
npm run apk              # Android only: a debug APK in android/app/build/outputs/apk/debug/
```

Press Run in Android Studio or Xcode to put the app on a connected phone or an emulator. Installing on an iPhone needs an Apple ID in Xcode (free for your own phone, a paid developer account for the App Store or TestFlight).

After changing the web code, `npm run sync` rebuilds it and copies it into both apps.

To change the icon or splash screen, replace the images in `assets/` and run `npm run assets`.

## What's different in the apps

- **Saving files.** Backups, quote exports and revision notes open the share sheet, so you can save them to Files, Drive or email them. A web view can't download files the way a browser does.
- **Back button (Android).** Closes the open panel or dialog, then leaves the book, then puts the app away from the library.
- **Works offline from the first launch.** The app carries its own files, so it needs no service worker.
- **Sync sign-in.** The sign-in email opens the app directly through the `app.matilda.reader://auth` link. For this to work, add that address under **Authentication → URL Configuration → Redirect URLs** in the Supabase project. Until it's added, the link opens the website instead and you're signed in there, not in the app.

## Not in the apps yet

- Opening a book from another app (the website's share target and file handler are browser-only). Use the import button instead.
- The on-device AI model needs WebGPU, which phone web views don't have yet. Gemini, Claude and Ollama work.
