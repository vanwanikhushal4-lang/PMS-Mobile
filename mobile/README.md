# PMS Mobile

The React Native client lives in this folder. The [migration plan](../docs/mobile-migration.md) tracks feature coverage and explains how to generate the legacy route inventory from an SCM source checkout.

The [backend API contract](../docs/backend-api-requirements.md) lists the endpoints, payloads, roles, uploads, pagination and error behavior. Use the [Java backend setup](../backend/mobile-auth/README.md) to run the full seeded service locally.

## Web development preview

```sh
npm ci
EXPO_PUBLIC_SCM_FRONTEND_PREVIEW=1 npm run web
```

Web development preview opens a sample account automatically and displays a sample-data banner. It uses client memory and resets on reload. Projects, bookmarks, project creation, document review, kickoff scheduling and file selection, task assignment, work logs, dates, and publishing can be inspected in the browser.

Native builds sign in through `EXPO_PUBLIC_SCM_AUTH_URL`. Use the HTTPS API base ending in `/mobile/v1/auth/` or the Java loopback fixture for a simulator run.

For the new iPhone login API, set `EXPO_PUBLIC_SCM_IOS_AUTH_URL` to the HTTPS base ending in `/api/mobile/auth/` before building. iPhone sends JSON to `login` and uses the returned bearer token with `me` to check the session and load Profile. This setting takes precedence over the shared web login option on iPhone. The app uses the server's permission codes for native features. The deployment tested on 3 December 2026 provides sign-in and Profile, and still needs scoped Projects and My work routes, MFA, recovery, and token revocation. Sign out clears the iPhone's stored session in this mode.

To build PMS QA against the live LAN server over HTTP, use these settings from `mobile/` before running the iOS prebuild and building the Xcode scheme.

```sh
export PMS_IOS_VARIANT=qa
export EXPO_PUBLIC_SCM_IOS_LAN_HTTP=1
export EXPO_PUBLIC_SCM_IOS_AUTH_URL=http://192.168.0.175:8080/api/mobile/auth/
npx expo prebuild --platform ios
```

The QA configuration adds a transport exception for the configured private IPv4 address. Allow local-network access if iOS prompts on a physical device. The LAN session lasts while the app is running. Regular builds use HTTPS.

## Integrated development

```sh
npm ci
npm run ios -- --port 8082
```

Use `npm run android -- --localhost --port 8082` for an Android emulator. On iOS, `npm run ios` compiles and installs the PMS Xcode target. On the iOS Simulator, the connection check defaults to the local SCM webapp at `http://127.0.0.1:8080/SCM/`. On the Android emulator it defaults to the host alias at `http://10.0.2.2:8080/SCM/`. The Java app must be running on the Mac to check either address.

## Build PMS in Xcode

The checked-in workspace at `ios/PMS.xcworkspace` uses the PMS QA bundle identifier for the seeded service. Install its dependencies with `pod install --project-directory=ios`. To regenerate the normal PMS configuration, leave `PMS_IOS_VARIANT` unset and use the commands below.

With Xcode and CocoaPods installed, run these commands from `mobile/` to generate and open the native workspace:

```sh
npm ci
npx expo prebuild --platform ios
open ios/PMS.xcworkspace
```

Select the **PMS** scheme. Select an iOS 26 simulator to see the system Liquid Glass tabs and controls. For a physical iPhone, select an Apple development team in Signing & Capabilities and set `EXPO_PUBLIC_SCM_AUTH_URL` to the reachable HTTPS mobile API before building. A Release build includes its own JavaScript bundle and launches independently.

For a standalone simulator build against the seeded Java service, start the service as described in the [backend setup](../backend/mobile-auth/README.md#reproduce-the-java-staging-checks) and run:

```sh
export PMS_IOS_VARIANT=qa
export EXPO_PUBLIC_SCM_FIXTURE=1
export EXPO_PUBLIC_SCM_AUTH_URL=http://127.0.0.1:8091/scm-auth-qa/mobile/v1/auth/
npx expo prebuild --platform ios
xcodebuild -workspace ios/PMS.xcworkspace -scheme PMS -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath ../.qa/pms-ios-build build
```

This build uses the separate `com.velox.scm.mobile.qa` bundle and appears as **PMS QA**. Install it with `xcrun simctl install <simulator-id> ../.qa/pms-ios-build/Build/Products/Release-iphonesimulator/PMS.app`. To return to a production configuration, unset the three QA variables and regenerate the iOS workspace before building.

From the repository root, run the kickoff UI test with XcodeGen installed and the seeded Java service running:

```sh
bash tools/test_pms_ios.sh <iOS-26-simulator-id> \
  .qa/pms-ios-build/Build/Products/Release-iphonesimulator/PMS.app \
  <path-to-a-sample-agenda.pdf>
```

The test installs PMS QA, copies the supplied sample PDF into its simulator Documents folder, and opens the system file picker during the kickoff flow. The Xcode result bundle includes screenshots.

Verified manually on iPhone 17 Pro / iOS 26.5 using the standalone Release app and seeded Java service: sign-in, native tabs, kickoff participant selection, PDF selection in Files, meeting creation, and downloading the agenda into the native share sheet. The automated XCTest run still needs a complete pass through Files; its last run timed out while reading that process's accessibility hierarchy.

For a shared test environment, set `EXPO_PUBLIC_SCM_URL` to the HTTPS application URL. This value is bundled into the app. Keep secrets out of all `EXPO_PUBLIC_` variables.

```sh
npm test
npm run lint
npm run typecheck
npx expo export --platform ios --platform android
```

The public connection check does not ask for credentials or write to the SCM database. See [account and session parity](../docs/auth-parity.md) for the status of native sign-in and the Java integration.

## Try the local sign-in flow

Start the isolated test service from the repository root with `node tools/scm_auth_fixture.mjs`. Then run this command from `mobile/`:

```sh
EXPO_PUBLIC_SCM_FIXTURE=1 EXPO_PUBLIC_SCM_AUTH_URL=http://127.0.0.1:8084/mobile/v1/auth/ npm run ios -- --port 8085
```

On the web, use `npm run web` in place of `npm run ios`; on an Android emulator use `npm run android` and `10.0.2.2` for the authentication host. Neither the fixture nor this HTTP setting is used for production. The fixture never contacts the SCM database or delivers SMS or email, and its data resets when it stops. Use **synthetic test data only**:

| Field | Value |
| --- | --- |
| Company code | `QA-OPS` |
| Usernames | `local` (password), `sms` (SMS challenge), `totp` (authenticator challenge), `enroll` (first authenticator setup) |
| Password | `SCM-qa-only-2026` |
| Simulated code for all challenges and recovery | `246810` |

For an integrated build, set `EXPO_PUBLIC_SCM_AUTH_URL` to the approved HTTPS mobile auth base ending in `/mobile/v1/auth/`. Keep all secrets out of Expo public configuration. The legacy Java sign-in endpoint is not the mobile auth base.

To preview populated incident counts and activity, use the [isolated Java service](../backend/mobile-auth/README.md#reproduce-the-java-staging-checks). The Java fixture seeds two companies and several requester accounts.
