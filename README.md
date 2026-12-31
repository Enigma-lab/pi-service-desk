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

## Design Studio phase 5 — creator marketplace
- `functions/api/marketplace.js`: signed-in Pi creators publish original template packs/design services (title/category/niche/price Pi/preview snapshot/project snapshot/license) into an admin moderation queue; only approved listings are public. Buyers pay in Pi through the existing payment flow; the server verifies payment amount/user/status, rejects payment reuse and self-purchase, grants the project copy entitlement, and records the sale plus an 80/20 creator/platform ledger entry with payout status `pending-manual` (no automatic outgoing wallet payment; admin can mark a manual payout already made).
- Verified reviews only after purchase entitlement (one per buyer/listing), listing reports, publish rate limits (5/day, 50 total), size caps and server-side identity checks.
- Seller profiles, follow seller, wishlist/favorites, marketplace search/category filter/sort (new/price/rating/sales), lazy grid rendering.
- Premium subscription plans as one-time Pi payments with server-verified expiry entitlement: monthly 10 Pi/30 days, quarterly 25 Pi/90 days, yearly 80 Pi/365 days; no auto-renew. Existing 15 Pi premium unlock still restores; subscription also activates premium in `entitlements.js`.
- Notifications center per Pi username (orders synced from order records, sales, reviews, moderation, team invites synced from team folders, follows, payouts, subscriptions, referrals), mark-all-read.
- Referral code/link (`?ref=CODE`): points only after a referred user's verified premium purchase (50 referrer / 20 buyer), anti-self-referral, disclosed as no cash/Pi value.
- Admin analytics for Enigma8686 from real KV aggregates: orders by status and revenue Pi, marketplace listings/sales/gross, creator pending payout, platform share, premium subscribers and subscription revenue, top categories, reviews/reports. No fake numbers.
- Library growth: 762 editable templates (6 layout variants x 127 catalog items), 240 icons, 144 stickers, 120 backgrounds.
- Limitations: payouts are manual/pending (no outgoing wallet automation), moderation is manual, marketplace project copies are snapshots at publish time, notifications sync on sign-in/marketplace load rather than push, referral points cannot be withdrawn, and subscription access requires Pi sign-in to restore.

## Design Studio phase 6 — PWA, learning, packs, recommendations, coupons, search
- PWA: `manifest.webmanifest` (standalone, 192/512/maskable icons generated from the original Nuqta icon, screenshots), `sw.js` service worker, `offline.html`. The worker precaches only the app shell (index/privacy/terms/offline/manifest/icons); `/api/*` and the Pi SDK (`sdk.minepi.com`) are network-only and never cached, POSTs are never intercepted, navigations are network-first with cached-shell/offline fallback, same-origin static assets are cache-first with background refresh. Install prompt (`beforeinstallprompt`) plus iOS Add-to-Home-Screen guidance; update prompt posts `SKIP_WAITING` and reloads.
- Onboarding & tutorials: first-visit tour banner, 6-step guided tour with spotlight overlay (replayable from More), 12 short lessons (editor, templates, brand kit, packs, resize, video, orders, marketplace, premium, coupons, share, safety) with locally saved progress, and a searchable 16-question help center in English/Arabic.
- Curated packs: 24 human-structured niche packs (restaurant to local shop), each applying six coordinated editable pages (cover, offer, prices, story, reviews, contact) with pack preview thumbnails; 12 free, 12 premium (included with Premium).
- Recommendations: home design recommendations scored from local favorites/bundle/recent templates plus the existing demand label, and marketplace recommendations from real ratings/sales aggregates; every card states why it is shown. No fake popularity.
- Coupons & campaigns: `functions/api/coupons.js` + shared `functions/api/_coupons.js`. Admin creates percent/fixed Pi codes with scope (all/premium/marketplace/services), minimum amount, expiry, max uses and optional public campaign listing. Validation reserves a 15-minute quote (reused per user/code so coupon-box + checkout never double-reserve); redemption is server-verified against the discounted Pi payment, one per account, payment-ID anti-reuse. Integrated into marketplace buy, premium subscription, editor-premium entitlement and service orders; the client `payFor` wrapper quotes at checkout and charges the discounted amount. Flash sales: admin sets/clears a sale price + duration per listing (`flashSale` action); public listings expose `effectivePrice`/`saleActive`, cards show countdown, server charges the sale price only while active, creator 80/20 split is on the amount actually paid.
- Search upgrade: English/Arabic synonym expansion, Arabic normalization (diacritics, ة/ه, ى/ي, hamza forms), simple Levenshtein typo tolerance, relevance sorting, recent-search chips per context, marketplace max-price/min-rating/free-premium filters.
- Performance: single-file app kept (526KB index) because GitHub push + Cloudflare static serving make splitting riskier than the gain at this size; instead batched grids (existing), lazy pack/lesson/FAQ rendering via IntersectionObserver + first-screen-show, lazy/async marketplace preview images, and in-browser image compression (max 1600px, JPEG 0.82) before editor insert/replace. A performance note in More shows measured app size and library counts.
- Library growth: 889 editable templates (7 layout variants x 127 catalog items; 592 free / 297 premium), 280 icons, 164 stickers, 140 backgrounds.
- Limitations: offline mode covers the shell/lessons/local drafts only — Pi sign-in, payments, orders, marketplace and coupon validation need a connection and Pi Browser. Coupon quotes hold a use for 15 minutes; KV eventual consistency means campaign counters are best-effort under heavy parallel load. Recommendations are local-signal based, not a server profile. New UI strings are Arabic + English; other 18 languages fall back to English for phase 6 keys.

## Phase 7 (2027-01-01)
- Near-real-time collaboration (`functions/api/collab.js`): rooms from the current design, invite Pi usernames as viewer/commenter/editor, presence heartbeat + polling every 4s (honestly not websocket), cursor/selection indicators over the editor canvas, activity feed with comments, version-checked saves returning 409 with keep-mine / take-theirs / merge-pages choices. Roles enforced server-side.
- Forms & surveys (`functions/api/forms.js`): text/choice/rating/date fields, required flags, share link (token hashed in KV), anonymous toggle or Pi-required answers, honeypot + minimum-fill-time + per-IP-hash hourly rate limit + response cap, results with choice/rating charts and CSV export, close/delete.
- Email builder: subject/preheader/headline/body/CTA/color, mobile/desktop preview in a sandboxed iframe, inline-CSS responsive HTML export (download/copy), common spam-word checker; no sending.
- Infographic studio: CSV/TSV paste (label,value), bar/line/pie/donut SVG charts with editable colors/labels/title, insert into design, PNG/SVG export.
- Presentation mode: fullscreen slideshow of design pages, presenter notes (local), timer, keyboard/touch navigation, audience read-only share link via existing share API.
- Mockup studio: original SVG phone/laptop/t-shirt/mug/book/business-card mockups placing the current design, PNG export.
- Media library: 60 original generated SVG scenes (12 niches x 5 variants), searchable, lazy-batched, insert as editable image.
- Image effects on selected image: duotone, pixelate, halftone, sketch, vignette, grain, sharpen, blur, background blur (center-ellipse composite), magic eraser approximate nearby-pixel radial fill (honestly not AI).
- Library growth: 1016 editable templates (8 layout variants x 127 catalog items), 300 icons, 174 stickers, 150 backgrounds, 60 media scenes.
- Limitations: collaboration is polling (seconds-level, KV eventual consistency, presence writes on heartbeat); forms responses are capped and rate counters best-effort; email is export-only; mockup perspective is flat placement, not true 3D warp; media scenes are generated SVG, not stock photos; effects are simple canvas pixel operations and eraser quality depends on background uniformity. New UI strings Arabic + English, other 18 languages English fallback.

## Phase 8 (2027-01-01) — quality, localization, import/export
- Localization: phase 2-7 UI strings (336 keys) translated into all 20 languages (previously Arabic/English + English fallback); dictionary parity across 20 languages, placeholders preserved, RTL for ar/ur/fa. Phase 8 strings are Arabic + English with English fallback for the other 18.
- Command palette (Ctrl/Cmd+K): search actions, screens, templates, design services, services and packs; arrow-key navigation, Enter to run, Esc to close, ARIA combobox/listbox, focus returns to the opener. Keyboard shortcuts: undo/redo, duplicate, delete, arrow-key nudge (Shift x10), save, export PNG, ? for help. Focus-visible outlines and reduced-motion support.
- Import: SVG with local sanitization (scripts, foreignObject, event handlers, javascript:/external hrefs and external CSS url() removed; only #fragment and data:image references kept), project JSON, images via file/drag-and-drop/paste, PPTX basic import (own ZIP reader with DecompressionStream deflate-raw; slide text from a:t nodes and ppt/media images become editable pages). PDF page import honestly unsupported (no bundled PDF engine; export pages as PNG first).
- Export: PPTX (store-only ZIP + OOXML: presentation, master, layout, theme, slides with text/shapes/images), DOCX for the document (headings, checklists, tables), XLSX/CSV for table data, SVG for the current design page, video MP4 only where MediaRecorder supports it else WebM.
- Recovery & data: recovery autosave snapshot (throttled) plus session-alive flag detects unclean shutdown and offers restore/discard; storage usage meter (localStorage bytes + navigator.storage estimate); clear app cache (Cache Storage) and clear local psd-* data with confirmation; export/import all local data as a JSON backup.
- Template quality: 24 more curated packs (48 total, six coordinated pages each) with preview zoom; template detail modal with zoom preview and similar templates; detail buttons added to template cards.
- Library growth: 1143 editable templates (9 layout variants x 127 catalog items), 320 icons, 184 stickers, 160 backgrounds, 60 media scenes.
- Limitations: PPTX import/export is basic OOXML (no animations, complex layouts approximate, fonts fall back); DOCX images are placeholders; XLSX uses inline strings; SVG export approximates shapes/effects; MP4 depends on browser recorder; recovery autosave is device-local and throttled; backup contains local data only, not server orders/assets.

## Phase 9 (2027-01-01) — Pi Network ecosystem refocus
- Pi-first Pioneer dashboard on Home: Pi Browser detection (`Pi.nativeFeaturesList` + UA), sign-in/username, payment readiness, orders/projects/marketplace/premium summary, daily template streak, incomplete-payment recovery status, KYC/Mainnet Checklist education (Nuqta cannot see/change KYC, checklist, wallet or balance), App Invite Rewards and community staking education with no reward/return guarantees.
- Pi SDK integrations, guarded: `Pi.authenticate(["username","payments"], onIncompletePaymentFound)` with server completion of incomplete payments; existing `Pi.createPayment` server approve/complete; `Pi.openShareDialog` when available with clipboard fallback; `Pi.Ads` interstitial/rewarded only with explicit consent, frequency caps (3 rewarded + 2 interstitial/day), `ad_network` native-feature check, and rewarded Premium (24h) granted only after server verification of `adId` via `GET https://api.minepi.com/v2/ads_network/status/{adId}` (`mediator_ack_status === "granted"`, one redemption per adId) in `functions/api/pi.js`. No reward is granted on the client result alone; production ad revenue/adId requires Pi Developer Ad Network approval.
- Pi ecosystem kits (original, nominative text only, independent disclaimer): merchant shop kit, community post/event, app listing kit, hackathon pitch, Pioneer profile card, commerce price list/menu, "Pi accepted here" sign, payment QR poster. QR poster takes only the user's own public wallet address (format-checked, verify warning, no custody, never a passphrase) and renders the QR locally.
- Out-of-ecosystem flows reframed: website builder, email builder, content planner, forms and share tools are labeled advanced export-only tools inside the app (download files only; no external redirection, no email sending, no hosting, no non-Pi payments). Planner channels are Pi Community / Pi Merchant / Pi App / Nuqta Marketplace. Only external script remains the Pi SDK; no external analytics/ads, no email/password login.
- Directory readiness: `LISTING-DRAFT.md` with updated description, quality checklist, screenshot/demo refresh plan, and engagement loops (daily template, streak, challenges, invite/staking education).
- Sandbox/Testnet toggle: developer-only (admin username or `?dev=1`), stored locally, reloads with `Pi.init({sandbox:true})`, persistent Testnet banner; off by default for Mainnet.
- Privacy-minimal aggregate analytics (`functions/api/pi.js`): opt-in consent only, allowlisted events (app_open, template_apply, order_paid, marketplace_sale), daily counters in KV with no username/uid/IP/design content; admin-only aggregate view on the dashboard.
- Limitations: ad availability/revenue depends on Pi Browser version and Ad Network approval; share dialog depends on SDK support; analytics counters are best-effort under KV eventual consistency; Phase 9 strings are Arabic + English with English fallback for the other 18 languages (dictionary parity kept).

## Performance (Pi Browser)
- English/Arabic dictionaries stay inline; the other 18 languages load on
  demand from `/js/i18n/<lang>.js` (21–41KB each) and are cached by the
  service worker after first use. UI falls back to English until a pack loads.
- Pi SDK loads with `defer` (+ preconnect); phase 3/4/5 tool initialization
  runs at idle time (max 900ms delay).
- `_headers` sets revalidation for HTML/service worker, day/week caching with
  stale-while-revalidate for language packs/assets, and `no-store` for `/api/*`.

## Security hardening (2027-01-01)
- Pi identity verified server-side via `/v2/me` (uid + username required); access tokens never stored/logged.
- Payment approve/complete require Pi auth and payment ownership; orders use a server-side price catalog (`functions/api/_catalog.js`), verify completed payment amount/user, claim each payment for one purpose (reuse rejected), and paid orders are immutable. Admin cannot mark unverified orders paid/delivered.
- Request-size limits, best-effort KV rate limits, generic errors, no CORS allowance, `no-store`/`nosniff` API headers, CSP/security headers in `_headers`.
- Attack tests: `node tests/security.test.mjs` (mock KV/Pi).
- Remaining: KV rate-limit/claim counters are best-effort under eventual consistency and parallel races; a Durable Object/transactional store would be needed for strict atomicity.
