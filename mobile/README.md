# PMS Mobile

The React Native / Expo client lives in this folder and connects to the PMS REST API at `EXPO_PUBLIC_API_BASE_URL`.

## Architecture (`src/`)

- `src/config/` — environment parsing (`env.ts`) and remote REST endpoint paths (`endpoints.ts`)
- `src/services/` — Axios HTTP client (`api/axios-client.ts`), domain API services (`api/*.service.ts`), file transfers (`files/file-transfer.ts`), and SecureStore session persistence (`storage/session-storage.ts`)
- `src/domain/` — pure TypeScript models, contract decoders, error types, and business rules
- `src/state/` — React session lifecycle (`session.tsx`) and protected read hook (`useProtectedRead.ts`)
- `src/components/` — reusable UI primitives (`reusable/`) and domain-specific views (`features/`)
- `src/theme/` — color tokens, typography, and motion helpers
- `src/app/` — thin Expo Router screens and layouts

## Environment Setup

```sh
npm ci
```

Configure `mobile/.env`:

```env
EXPO_PUBLIC_API_BASE_URL=http://192.168.0.175:8080
EXPO_PUBLIC_ALLOW_LAN_HTTP=1
```

- Use HTTPS in `EXPO_PUBLIC_API_BASE_URL` and set `EXPO_PUBLIC_ALLOW_LAN_HTTP=0` for production builds.
- `app.config.js` automatically configures iOS App Transport Security (`NSAppTransportSecurity`) for private IPv4 LAN hosts when `EXPO_PUBLIC_ALLOW_LAN_HTTP=1`.

### Native iOS QA

The checked-in Xcode QA target defaults to `http://45.118.160.203:8081` for its embedded bundle. An explicit `EXPO_PUBLIC_API_BASE_URL` takes precedence. The iOS QA configuration allows HTTP for the configured origin, including its port. The matching native exception lives in `ios/PMS/Info.plist`.

For an iOS QA build that generates its native project from Expo config, set `PMS_IOS_VARIANT=qa` and `EXPO_PUBLIC_PMS_QA_HTTP_ORIGIN=http://45.118.160.203:8081` before generating the project and bundling the app. The IP-based transport exception requires iOS 17 or later.

## Development & Verification

```sh
npm start
npm run ios
npm run android
npm run web
```

Run checks from `mobile/`:

```sh
npm test
npm run typecheck
npm run lint
```
