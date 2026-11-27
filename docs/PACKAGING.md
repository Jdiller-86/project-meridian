# Packaging Project Meridian

Build the web app once from the repository root. Each native wrapper below consumes the same directory. Keep the wrappers outside the pnpm workspace so desktop and mobile tooling stays optional.

## Current desktop releases

Push a verified commit and a new `vMAJOR.MINOR.PATCH` tag. The release workflow builds the web app, Windows executables, Linux archives and Fedora RPMs for x64 and arm64. It checks the asset checksums and plays the packaged Linux x64 game before publishing. The **Verify Windows release** workflow takes the published tag and plays the Windows x64 build in Edge.

The shipped desktop launcher is in `packaging/desktop`. The Tauri and Capacitor instructions below describe alternative wrappers.

## Static web and PWA

The verification build used Node.js 22.14.0 and pnpm 9.15.9.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
test -f apps/web/dist/index.html
test -f apps/web/dist/sw.js
test -f apps/web/dist/manifest.webmanifest
pnpm --filter @meridian/web preview --host 127.0.0.1 --port 5198 --strictPort
```

Open [the local preview](http://127.0.0.1:5198/). For deployment, publish **the contents of `apps/web/dist/`** at the root of an HTTPS origin. Asset URLs, manifest scope and the service worker use root-relative paths. Deploy a complete build atomically. Serve `sw.js` and `index.html` with revalidation so returning players can discover updates. Reserve immutable cache headers for filenames containing a content hash.

For an offline smoke test, load the game online and wait for an active service worker that controls the page. Disconnect, reload, open the Tech Tree and Codex, save, end a turn and load the save. IndexedDB saves belong to the current origin and browser profile.

## Tauri 2 desktop

The verification host used Fedora 44, Rust and Cargo 1.100.0, and WebKitGTK 2.54.2. Install these build prerequisites inside a Fedora build environment.

```sh
dnf install cargo gcc gcc-c++ gtk3-devel webkit2gtk4.1-devel librsvg2-devel openssl-devel patchelf rpm-build nodejs npm
```

Run the package-manager command as the build environment administrator. Other Linux distributions have their own development package names. Run the following from the repository root with a new wrapper directory. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) · [Tauri project setup](https://v2.tauri.app/start/create-project/)

```sh
web_dist="$(pwd)/apps/web/dist"
desktop_dir="$(mktemp -d)"
cd "$desktop_dir"
npm init -y
npm install --save-dev --save-exact @tauri-apps/cli@2.12.6
npx tauri init --ci --app-name "Project Meridian" --window-title "Project Meridian" \
  --frontend-dist ../www --before-build-command "" --before-dev-command ""
cp -a "$web_dist" www
node --input-type=commonjs - <<'JS'
const fs = require('node:fs');
const file = 'src-tauri/tauri.conf.json';
const config = JSON.parse(fs.readFileSync(file));
config.identifier = 'io.projectmeridian.game';
config.version = '1.0.0';
Object.assign(config.app.windows[0], { width: 1280, height: 800 });
fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
JS
npx tauri icon www/icons/meridian-512.png
CARGO_BUILD_JOBS=2 npx tauri build --bundles deb
ls src-tauri/target/release/bundle/deb/*.deb
```

The installer embeds the game files. The `.deb` targets the architecture of the build host and declares its WebKitGTK runtime dependencies. Keep the generated wrapper and its npm and Cargo lockfiles to reproduce later releases.

## Capacitor mobile

Run the following from the repository root with Node.js 22, npm and a fresh wrapper directory. The Android build uses JDK 21.0.9, Android SDK Platform 36, Build Tools 35.0.0 and 36.0.0, and the generated Gradle 8.14.3 wrapper. Point `ANDROID_HOME` at the SDK and accept the applicable Android SDK licenses for your build machine. [Capacitor setup](https://capacitorjs.com/docs/getting-started) · [Android development](https://capacitorjs.com/docs/android)

```sh
web_dist="$(pwd)/apps/web/dist"
mobile_dir="$(mktemp -d)"
cd "$mobile_dir"
npm init -y
npm install --save-exact @capacitor/core@8.6.3 @capacitor/cli@8.6.3 \
  @capacitor/android@8.6.3 @capacitor/ios@8.6.3
npx cap init "Project Meridian" io.projectmeridian.game --web-dir www
cp -a "$web_dist" www
npx cap add android
npx cap add ios
npx cap sync
cd android
./gradlew --no-daemon --max-workers=2 assembleDebug
ls app/build/outputs/apk/debug/app-debug.apk
./gradlew --no-daemon --max-workers=2 bundleRelease
ls app/build/outputs/bundle/release/app-release.aab
```

Install the debug APK on a USB-debuggable Android device with `adb install -r app/build/outputs/apk/debug/app-debug.apk`. The generated release bundle is unsigned. Configure your own upload key and release signing settings before submitting it to Google Play. On subsequent builds refresh the contents of `www/` and run `npx cap sync` from the wrapper root before Gradle or Xcode.

For v1.0, all 355 files from the production web build matched byte-for-byte in the debug APK, unsigned release AAB, and synced iOS project. The iOS project was generated and synced on Linux. Building and signing the iOS application requires macOS, Xcode and an Apple development team. Open the synced wrapper with `npx cap open ios` on that machine. [Capacitor iOS development](https://capacitorjs.com/docs/ios)
