# PMS Mobile

The React Native / Expo client lives in this folder and connects exclusively to the remote PMS REST API (`EXPO_PUBLIC_API_BASE_URL`, configured to `http://192.168.0.175:8080` in `mobile/.env`).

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
