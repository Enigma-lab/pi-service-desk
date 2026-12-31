# Nuqta Service Desk

Digital micro-services store paid in Pi, built for Pi Browser and the Pi Next Hackathon.

## Features
- Services: short translation, social post writing, proofreading, product description, formal letter/email, mini CV, Pi app listing translation, merchant mini-page copy, weekly content bundle.
- Instant templates (CV, formal letter, product description, social post, greeting) with preview; paid templates unlock only after server payment completion succeeds. Free daily template remains free.
- Delivery is inside the app, on the buyer's Orders page, by default. No external delivery routes or redirects. Optional contact field only if essential to clarify delivery (minimal data).
- Loyalty points are a thank-you badge only: non-transferable, no cash or Pi value, never convertible.
- Service voting, trust/refund page, one free revision, refund if not delivered.
- UI in 20 languages with RTL support (Arabic, Urdu, Persian), auto-detect, persisted choice, Intl number/date formatting. Service/template text localized in English, Arabic, French and Spanish with English fallback.
- Warm, lovable design with mascot Nuqta, large readable fonts, responsive formatting, light/dark themes, bottom navigation.

## Pi compliance
- Follow Pi Network Mainnet listing requirements: fully functional professional UI, developer KYC completed before listing, Pi Authentication only (no email/password or third-party login), Pi-only transactions (no fiat, other tokens, external payment or exchange links), no external redirects, minimal data collection.
- The deploy domain must be `nuqta-service-desk.pages.dev` — it must not start with "pi". Do not use Pi Network's logo, branding or colors in a way that implies affiliation; this is an independent community service.
- Real payments require an approved incoming multisig app wallet: apply for/connect it in Pi Developer Console and wait for Pi Core Team approval before accepting real Pi payments. Outgoing payments/refunds from the app wallet may require separate approval.
- Developer KYC must be completed by the developer before submitting for Mainnet listing.

## Pi payments
- Client uses Pi SDK (`Pi.init`, `Pi.authenticate` with username+payments, `Pi.createPayment`).
- Server approval/completion run in Cloudflare Pages Functions:
  - `functions/api/payments/approve.js`
  - `functions/api/payments/complete.js`
- Mohamed personally sets the Pi app API key as Cloudflare secret environment variable `PI_API_KEY` in Cloudflare Pages settings. Never commit, share, or send it in chat.
- Optional order storage: bind a Cloudflare KV namespace as `ORDERS`; `functions/api/orders.js` stores paid order JSON there. Without the binding it returns 501 and orders remain on the buyer's device.

## Deploy
Deploy the folder to Cloudflare Pages as project `nuqta-service-desk` (no build command, output root), giving `nuqta-service-desk.pages.dev`. Add the `PI_API_KEY` secret (set by Mohamed) and optional `ORDERS` KV binding in Pages settings, then register the public URL in Pi Developer Console and verify ownership.

## Safety
Never ask users for recovery phrase or password. No KYC accounts, followers or fake engagement. Independent community service; no profit promised.

## Seller dashboard
- Sign in with Pi as the admin username to see the seller dashboard in Orders/More.
- Server verifies identity via Pi `GET /v2/me` with the access token; client username is never trusted.
- Admin allowlist: env `ADMIN_PI_USERNAME` (comma-separated), default `Enigma8686`. Set it in Cloudflare Pages variables to change admins.
- Endpoints: `GET/POST /api/orders` (customer, own orders only), `GET/POST /api/admin/orders` (admin only, 401 without token, 403 non-admin).
- Orders are marked paid only after server-side Pi payment verification (completed + transaction verified + amount/user match).
