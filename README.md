# Nuqta Service Desk

Digital micro-services store paid in Pi, built for Pi Browser and the Pi Next Hackathon.

## Features
- Design Studio: 127 original design services/template packs (61 core + 66 niche packs across 22 niches: real estate, restaurant/cafe, salon/beauty, fitness, education, kids, wedding, Ramadan/Eid, charity, crypto community, e-commerce, fashion, travel, medical/clinic, lawyer, coaching, podcast, gaming, music, automotive, cleaning/home services, photography) across social media, branding, marketing, presentations/documents, career, events, planners/printables, video and photo. Search plus category/niche/style/format/price/delivery filters, popularity/price/fastest sorting, favorites, bundle builder (3+ items 10% off, 5+ 15%, 8+ 20%), and a design brief form (size, style, palette, font mood, language, quantity, rush +50%, editable source +25%). Preview cards are original generated CSS/SVG palettes/shapes; no external images, no copied templates/assets, no design-platform affiliation or trademark in the UI. Research note only: catalog scope was informed by commonly demanded design work categories popularized by tools such as Canva.
- Design editor (original Nuqta Design Studio): canvas editor with 635 generated editable templates (5 layout variants of each of 127 catalog items; premium unlocks for 15 Pi, entitlement stored in KV after server payment verification and restored on sign-in via `functions/api/entitlements.js`), template search plus category/niche/style/format/free-premium filters, favorites, recently used, duplicate-as-new-page, lazy batch rendering, preset/custom sizes, multi-page designs (add/duplicate/delete/reorder), text editing (system font stacks, size via resize, bold/italic, color, alignment, line height, letter spacing, shadow/outline/glow effects), shapes, frames/grids/tables/charts, Unicode stickers, solid/gradient/pattern backgrounds, own-image/logo upload (client-side), image fit/filters (brightness/contrast/saturation/blur), approximate plain-background color-key cleanup (not AI), opacity/rotation/flip/duplicate/delete/lock/layers, drag + resize handle, undo/redo, zoom/grid/snap, brand kit (colors/font/logo save + apply), smart resize scaling elements to preset formats, local save/autosave + server KV project save for signed-in Pi users (`functions/api/projects.js`, own projects only), PNG export, print/PDF view, project JSON copy/import, and a local content-planner scheduled-post list (does not auto-publish).
- Services: short translation, social post writing, proofreading, product description, formal letter/email, mini CV, Pi app listing translation, merchant mini-page copy, weekly content bundle.
- Instant templates (CV, formal letter, product description, social post, greeting) with preview; paid templates unlock only after server payment completion succeeds. Free daily template remains free.
- Delivery is inside the app, on the buyer's Orders page, by default. No external delivery routes or redirects. Optional contact field only if essential to clarify delivery (minimal data).
- Loyalty points are a thank-you badge only: non-transferable, no cash or Pi value, never convertible.
- Service voting, trust/refund page, one free revision, refund if not delivered.
- UI in 20 languages with RTL support (Arabic, Urdu, Persian), auto-detect, persisted choice, Intl number/date formatting. Design names/descriptions and service/template text localized in English, Arabic, French and Spanish with English fallback.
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

## Design Studio phase 3
- Video studio: design pages become scenes with per-scene duration/transition (fade/slide/zoom), generated WebAudio tone music or uploaded audio, preview play/pause/seek, WebM export via canvas `captureStream` + `MediaRecorder` where supported (honest fallback message otherwise).
- Docs & whiteboard: document blocks (heading/paragraph/checklist/table/image) with PNG/print-PDF/JSON export; whiteboard sticky notes (drag, recolor), connectors, free-draw strokes, PNG/JSON export. Stored locally.
- One-page website builder: hero/features/gallery/pricing/FAQ/contact sections, palette/font themes, sandboxed preview, standalone HTML file download. Export only — no hosting claim; contact rendered as text/mailto/tel, external URLs stripped.
- Share & comments: `functions/api/share.js`. Signed-in Pi user creates a read-only view link; raw 32-byte token shown once, KV stores only its SHA-256 hash (`share:{hash}`) plus owner index. Expiry 1–90 days, owner revoke deletes shared copy, view counter, comments require server-verified Pi identity (username + text + date only, 500 chars, max 200).
- Writing assistant: rule-based headline/caption/product/CTA templates in English/Arabic with tone options, honestly not AI; insert into design or copy.
- Library growth: 635 editable templates (5 layout variants x 127 catalog items), 200 icons, 124 stickers, 100 backgrounds.
- Research note only: feature scope was informed by studying what popular design platforms do; all templates, elements and code are original Nuqta material, with no third-party platform name, logo, templates or assets in the UI.

## Design Studio phase 4
- Asset library: `functions/api/studio.js`. Signed-in Pi users upload images/logos (png/jpeg/webp/gif) and fonts (woff2/woff/ttf/otf), type-checked and size-capped (about 700KB each, 50 assets), stored in KV under the verified owner only; list/insert/delete in the editor. Fonts load client-side via FontFace and can be applied to selected text.
- Version history: named versions saved locally and (when signed in) on the server; autosave snapshots on device (throttled, max 20); restore/duplicate/delete.
- Bulk create: paste CSV/TSV, `{{name}}`/`{{price}}`/`{{date}}` placeholders in current-page text generate up to 100 pages; export all pages as a store-only ZIP of PNGs written locally (no external library).
- Print studio: business card/flyer/poster/menu/sticker/t-shirt mockup previews with bleed/safe guides, RGB→CMYK shift warning, print-size PNG export, print PDF view, and ordering a print-ready design service via the existing Pi order flow. No physical printing/shipping claim.
- Accessibility/quality checker: WCAG contrast ratio vs background, tiny text, safe-margin overflow, leftover placeholders, basic English/Arabic spelling hints with fix suggestions.
- Translate design: dictionary-based common marketing phrases across all 20 UI languages, replacing text elements in place and preserving layout; limited vocabulary, honestly labeled.
- Team folders (async, not real-time): owner invites Pi usernames as viewer/commenter/editor; roles enforced server-side in `studio.js` (viewer cannot comment/save, commenter cannot save, editor can save/comment, owner manages members). Shared projects + comments stored in KV.
- Content planner upgrade: month calendar view, design snapshot attached to entries, caption/hashtags, CSV and ICS calendar export with 1-hour reminder, upcoming-reminders list. Still no auto-publish.
- Library growth: 635 editable templates (5 layout variants x 127 catalog items), 200 icons, 124 stickers, 100 backgrounds.
