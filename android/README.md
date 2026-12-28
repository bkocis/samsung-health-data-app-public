# Stride for Android

Stride bundles the local dashboard: daily, weekly and monthly totals, a yearly activity calendar, and ride routes and speed charts when the source includes them. No health data is embedded in the APK. The optional OpenStreetMap street tiles disclose the visible map area, not the route itself.

## Direct Samsung Health sync

Use Samsung Health 6.30.2 or later and Android 10 or later. This personal test build uses the [Samsung Health Data SDK](https://developer.samsung.com/health/data/overview.html) directly; Health Connect is not needed.

1. In Samsung Health open **Settings → About Samsung Health** and quickly tap the version line at least ten times. In **Developer mode (Samsung Health Data SDK)** enable **Developer Mode for Data Read**. Read-only access does not need an access code. See [Samsung’s instructions](https://developer.samsung.com/health/data/guide/developer-mode.html).
2. In Stride tap **Health sync** and allow steps and exercise. Exercise location is optional and needed to read GPS routes when available. Stride does not request write access.
3. Leave **Hourly** on for approximately hourly background checks (Android can delay them). Stride also checks on open and supports manual refresh. Foreground checks cover 28 calendar days, scheduled checks cover 3. Rides use Munich start dates, Samsung's distance, and the recorded route and speed samples when supplied by the SDK. Imported history remains on the phone. To backfill history separately, tap **Import history** and select a private copy of `dashboard/data.json`.

## Build and install

Download SDK 1.1.0 from Samsung under its license and extract the ZIP into `android/app/libs/`. The library should be at `android/app/libs/1.1.0/libs/samsung-health-data-api-1.1.0.aar`. Do not commit or redistribute it. Use Android SDK platform 36, build-tools 36, and a Gradle-compatible JDK. Set `JAVA_HOME` and `ANDROID_HOME` for your machine. From `android/`:

```sh
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

For the debug app on a connected device, you can seed its private history directly from the project root instead of making a shared phone copy:

```sh
adb shell -T 'run-as local.stride mkdir -p files'
adb shell -T 'run-as local.stride sh -c "cat > files/seed.json"' < dashboard/data.json
```
