// Nuqta creator marketplace, subscriptions, reviews, notifications,
// referrals and admin analytics. KV binding: ORDERS. Pi identity and Pi
// payments are verified server-side; client usernames/amounts are not trusted.
import { json, verifyPiUser, isAdmin, listAllOrders, readJson } from "./_auth.js";
import { expectedPrice, redeemCoupon, verifyPiPayment, claimPayment, releasePaymentClaim } from "./_coupons.js";

const str = (v, n) => String(v == null ? "" : v).slice(0, n).trim();
const low = (v) => str(v, 80).toLowerCase();
const now = () => new Date().toISOString();
const id = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const hash36 = (v) => { let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (const ch of String(v)) { const c = ch.charCodeAt(0);
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36); };
export const PLANS = {
  monthly: { price: 10, days: 30 },
  quarterly: { price: 25, days: 90 },
  yearly: { price: 80, days: 365 },
};
const CATS = ["social","branding","marketing","documents","career","events","planners","video","photo","service","other"];

async function scan(env, prefix, cap = 2000) {
  const out = []; let cursor;
  do {
    const page = await env.ORDERS.list({ prefix, cursor, limit: 1000 });
    for (const k of page.keys) {
      const v = await env.ORDERS.get(k.name, "json");
      if (v) out.push(v);
      if (out.length >= cap) return out;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}
async function notify(env, username, type, title, body, dedup) {
  const u = low(username); if (!u) return;
  const nid = dedup ? str(dedup, 100).replace(/[^a-z0-9:_-]/gi, "-") : id("n");
  const key = `notification:${u}:${nid}`;
  if (dedup && await env.ORDERS.get(key)) return;
  await env.ORDERS.put(key, JSON.stringify({
    id: nid, username: u, type: str(type, 40), title: str(title, 160),
    body: str(body, 500), read: false, createdAt: now(),
  }));
}
export function effectivePrice(x) {
  const sale = Number(x && x.salePrice) || 0;
  const active = sale > 0 && sale < Number(x.price) &&
    x.saleEndsAt && new Date(x.saleEndsAt) > new Date();
  return active ? Math.round(sale * 100) / 100 : Number(x.price);
}
function publicListing(x, reviews) {
  const { project, sellerUid, ...rest } = x;
  rest.effectivePrice = effectivePrice(x);
  rest.saleActive = rest.effectivePrice < Number(x.price);
  const rs = (reviews || []).filter(r => r.listingId === x.id);
  rest.rating = rs.length ? Math.round(rs.reduce((a, r) => a + r.rating, 0) / rs.length * 10) / 10 : 0;
  rest.reviewCount = rs.length;
  return rest;
}
async function referralReward(env, buyer) {
  const ref = await env.ORDERS.get(`referredby:${low(buyer.username)}`, "json");
  if (!ref || !ref.referrer || low(ref.referrer) === low(buyer.username)) return;
  const marker = `referralrewarded:${low(buyer.username)}`;
  if (await env.ORDERS.get(marker)) return;
  await env.ORDERS.put(marker, JSON.stringify({ referrer: ref.referrer, at: now() }));
  for (const [who, points] of [[ref.referrer, 50], [buyer.username, 20]]) {
    const pid = `ref-${hash36(low(buyer.username))}`;
    await env.ORDERS.put(`referralpoints:${low(who)}:${pid}`, JSON.stringify({
      id: pid, username: who, points, reason: "referred-premium-purchase", createdAt: now(),
    }));
    await notify(env, who, "referral", "Referral points added",
      `${points} thank-you points. Points have no cash or Pi value.`);
  }
}
async function syncExternalNotifications(env, user) {
  const u = low(user.username);
  const orders = await scan(env, "order:", 1000);
  for (const o of orders.filter(o => low(o.username) === u).slice(0, 50))
    await notify(env, u, "order", `Order ${o.code || ""}: ${o.status || ""}`,
      o.name || "Your Nuqta order was updated.", `order-${o.code}-${o.status}`);
  let cursor;
  do {
    const page = await env.ORDERS.list({ prefix: `teamuser:${u}:`, cursor, limit: 100 });
    for (const k of page.keys) {
      const teamId = await env.ORDERS.get(k.name);
      const team = teamId && await env.ORDERS.get(`team:${teamId}`, "json");
      if (team && low(team.owner) !== u)
        await notify(env, u, "team", "Team folder invite",
          `You were added to ${str(team.name, 80) || "a team folder"}.`, `team-${team.id}`);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
}
async function meData(env, user) {
  await syncExternalNotifications(env, user);
  const u = low(user.username);
  const [listings, purchases, sales, ledger, notifications, wishlist, follows, points, sub, profile, referred] =
    await Promise.all([
      scan(env, `listingowner:${u}:`), scan(env, `purchase:${u}:`),
      scan(env, `sale:${u}:`), scan(env, `ledger:${u}:`),
      scan(env, `notification:${u}:`), scan(env, `wishlist:${u}:`),
      scan(env, `follow:${u}:`), scan(env, `referralpoints:${u}:`),
      env.ORDERS.get(`subscription:${u}`, "json"),
      env.ORDERS.get(`profile:${u}`, "json"),
      env.ORDERS.get(`referredby:${u}`, "json"),
    ]);
  // listingowner stores ids; resolve full listings
  const myListings = [];
  for (const x of listings) {
    const l = typeof x === "string" ? await env.ORDERS.get(`listing:${x}`, "json") : x;
    if (l) myListings.push(publicListing(l));
  }
  notifications.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const code = "NQ-" + u.replace(/[^a-z0-9]/g, "").slice(0, 20).toUpperCase() +
    "-" + hash36(u).slice(0, 6).toUpperCase();
  const existingCode = await env.ORDERS.get(`referralcode:${code.toLowerCase()}`, "json");
  if (!existingCode || low(existingCode.username) !== u)
    await env.ORDERS.put(`referralcode:${code.toLowerCase()}`, JSON.stringify({ code, username: user.username }));
  return {
    ok: true, username: user.username, isAdmin: isAdmin(env, user),
    listings: myListings, purchases, sales, ledger,
    earnings: {
      gross: sales.reduce((a, x) => a + Number(x.amount || 0), 0),
      creatorShare: ledger.reduce((a, x) => a + Number(x.creatorShare || 0), 0),
      pendingPayout: ledger.filter(x => x.payoutStatus === "pending-manual")
        .reduce((a, x) => a + Number(x.creatorShare || 0), 0),
    },
    notifications: notifications.slice(0, 100),
    unread: notifications.filter(x => !x.read).length,
    wishlist: wishlist.map(x => x.listingId), follows: follows.map(x => x.seller),
    subscription: sub && new Date(sub.expiresAt) > new Date() ? sub : (sub ? { ...sub, expired: true } : null),
    profile: profile || { username: user.username, bio: "", specialty: "" },
    referral: { code, points: points.reduce((a, x) => a + Number(x.points || 0), 0),
                referredBy: referred ? referred.referrer : "" },
    plans: PLANS,
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const url = new URL(request.url), type = url.searchParams.get("type") || "listings";
  if (type === "listings") {
    const [all, reviews] = await Promise.all([scan(env, "listing:"), scan(env, "review:")]);
    return json({ ok: true, listings: all.filter(x => x.status === "approved")
      .map(x => publicListing(x, reviews))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) });
  }
  if (type === "seller") {
    const seller = low(url.searchParams.get("seller"));
    const [profile, all, reviews] = await Promise.all([
      env.ORDERS.get(`profile:${seller}`, "json"), scan(env, "listing:"), scan(env, "review:")]);
    const listings = all.filter(x => low(x.seller) === seller && x.status === "approved")
      .map(x => publicListing(x, reviews));
    const followers = (await scan(env, "follow:")).filter(x => low(x.seller) === seller).length;
    return json({ ok: true, profile: profile || { username: seller, bio: "", specialty: "" },
                  listings, followers,
                  sales: listings.reduce((a, x) => a + Number(x.sales || 0), 0) });
  }
  if (type === "reviews") {
    const listingId = str(url.searchParams.get("listingId"), 80);
    const reviews = (await scan(env, `review:${listingId}:`))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json({ ok: true, reviews });
  }
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  if (type === "me") return json(await meData(env, user));
  if (type === "admin") {
    if (!isAdmin(env, user)) return json({ error: "Admin only" }, 403);
    const [orders, listings, sales, ledger, subs, reports, reviews] = await Promise.all([
      listAllOrders(env), scan(env, "listing:"), scan(env, "sale:"),
      scan(env, "ledger:"), scan(env, "subscription:"), scan(env, "report:"), scan(env, "review:")]);
    const byStatus = {}, cats = {};
    for (const o of orders) {
      byStatus[o.status || "unknown"] = (byStatus[o.status || "unknown"] || 0) + 1;
    }
    for (const l of listings) cats[l.category || "other"] = (cats[l.category || "other"] || 0) + 1;
    const activeSubs = subs.filter(x => new Date(x.expiresAt) > new Date());
    return json({ ok: true,
      moderation: listings.filter(x => x.status === "pending").map(x => publicListing(x, reviews)),
      reports,
      analytics: {
        orders: orders.length, ordersByStatus: byStatus,
        orderRevenuePi: orders.filter(o => ["paid","in-progress","delivered"].includes(o.status))
          .reduce((a, o) => a + Number(o.amount || o.price || 0), 0),
        listings: listings.length,
        listingsByStatus: listings.reduce((a, l) => (a[l.status] = (a[l.status] || 0) + 1, a), {}),
        marketplaceSales: sales.length,
        marketplaceGrossPi: sales.reduce((a, x) => a + Number(x.amount || 0), 0),
        creatorPendingPi: ledger.filter(x => x.payoutStatus === "pending-manual")
          .reduce((a, x) => a + Number(x.creatorShare || 0), 0),
        platformSharePi: ledger.reduce((a, x) => a + Number(x.platformShare || 0), 0),
        premiumSubscribers: activeSubs.length,
        subscriptionRevenuePi: subs.reduce((a, x) => a + Number(x.totalPaid || 0), 0),
        topCategories: Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 10),
        reviews: reviews.length, reports: reports.length,
      } });
  }
  return json({ error: "unknown type" }, 400);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const parsed = await readJson(request, 1100000); if (parsed.error) return json({ error: parsed.error }, parsed.status); const body = parsed.body;
  const action = str(body && body.action, 40), u = low(user.username);

  if (action === "publish") {
    const mine = await scan(env, `listingowner:${u}:`);
    const today = now().slice(0, 10);
    let todayCount = 0;
    for (const x of mine) {
      const l = await env.ORDERS.get(`listing:${typeof x === "string" ? x : x.id}`, "json");
      if (l && String(l.createdAt).slice(0, 10) === today) todayCount++;
    }
    if (mine.length >= 50) return json({ error: "listing limit reached" }, 429);
    if (todayCount >= 5) return json({ error: "daily publish limit reached" }, 429);
    const title = str(body.title, 100), desc = str(body.description, 1200);
    const price = Math.round(Number(body.price) * 100) / 100;
    if (title.length < 3 || desc.length < 10) return json({ error: "title and description required" }, 400);
    if (!(price >= 1 && price <= 1000)) return json({ error: "price must be 1-1000 Pi" }, 400);
    const projectJson = JSON.stringify(body.project || {});
    if (projectJson.length > 700000) return json({ error: "project too large" }, 413);
    const preview = str(body.preview, 260000);
    if (preview && !/^data:image\/(png|jpeg|webp);base64,/.test(preview))
      return json({ error: "preview must be a PNG/JPEG/WebP data image" }, 400);
    const listing = {
      id: id("lst"), seller: user.username, sellerUid: user.uid, title,
      category: CATS.includes(body.category) ? body.category : "other",
      niche: str(body.niche, 60), kind: body.kind === "service" ? "service" : "template-pack",
      price, description: desc,
      license: str(body.license, 500) || "Personal and commercial use in your own projects; no resale or redistribution of the files.",
      preview, project: body.project || {}, status: "pending", sales: 0,
      createdAt: now(), updatedAt: now(),
    };
    await env.ORDERS.put(`listing:${listing.id}`, JSON.stringify(listing));
    await env.ORDERS.put(`listingowner:${u}:${listing.id}`, JSON.stringify(listing.id));
    for (const admin of String(env.ADMIN_PI_USERNAME || "Enigma8686").split(","))
      await notify(env, admin, "moderation", "Listing awaiting moderation", title);
    return json({ ok: true, listing: publicListing(listing) });
  }

  if (action === "moderate") {
    if (!isAdmin(env, user)) return json({ error: "Admin only" }, 403);
    const listing = await env.ORDERS.get(`listing:${str(body.listingId, 80)}`, "json");
    if (!listing) return json({ error: "listing not found" }, 404);
    listing.status = body.decision === "approve" ? "approved" : "rejected";
    listing.moderationNote = str(body.note, 500); listing.updatedAt = now();
    await env.ORDERS.put(`listing:${listing.id}`, JSON.stringify(listing));
    await notify(env, listing.seller, "moderation",
      `Listing ${listing.status}`, `${listing.title}. ${listing.moderationNote}`);
    return json({ ok: true, listing: publicListing(listing) });
  }

  if (action === "buy") {
    const listing = await env.ORDERS.get(`listing:${str(body.listingId, 80)}`, "json");
    if (!listing || listing.status !== "approved") return json({ error: "listing not available" }, 404);
    // Self-buy check on uid as well as username (username alone misses a
    // renamed/legacy seller record).
    if (low(listing.seller) === u ||
        (listing.sellerUid && user.uid && String(listing.sellerUid) === String(user.uid)))
      return json({ error: "you cannot buy your own listing" }, 400);
    if (await env.ORDERS.get(`purchase:${u}:${listing.id}`))
      return json({ ok: true, alreadyOwned: true, project: listing.project });
    const paymentId = str(body.paymentId, 120);
    if (!paymentId) return json({ ok: false, error: "paymentId required" }, 400);
    const listPrice = effectivePrice(listing);
    const exp = await expectedPrice(env, user, { code: body.couponCode,
      scope: "marketplace", amount: listPrice, quoteId: body.couponQuoteId, paymentId });
    if (exp.error) return json({ ok: false, error: exp.error }, exp.status || 400);
    const paidAmount = exp.price;
    const check = await verifyPiPayment(env, paymentId, user.uid, paidAmount);
    if (!check.paid) return json({ ok: false, error: "payment not verified" }, 402);
    // Claim the payment bound to this buyer+listing BEFORE granting, so
    // the same payment cannot also buy another listing / plan / premium.
    // Same-binding retries resume (crash recovery), others conflict.
    const claim = await claimPayment(env, paymentId,
      { type: "marketplace", username: u, target: listing.id });
    if (claim.error) return json({ ok: false, error: claim.error }, claim.status || 409);
    if (exp.coupon) {
      const red = await redeemCoupon(env, user, { code: body.couponCode,
        scope: "marketplace", amount: listPrice, paymentId,
        quoteId: body.couponQuoteId });
      if (red.error) {
        if (!claim.resumed) await releasePaymentClaim(env, paymentId, claim.claim);
        return json({ ok: false, error: red.error }, red.status || 400);
      }
    }
    // Deterministic sale id: a parallel duplicate of this buy overwrites
    // the same purchase/sale/ledger keys instead of double-crediting.
    const saleId = "sale" + hash36(paymentId);
    const creatorShare = Math.round(paidAmount * 0.8 * 100) / 100;
    const platformShare = Math.round((paidAmount - creatorShare) * 100) / 100;
    const purchase = { id: saleId, listingId: listing.id, title: listing.title,
      buyer: user.username, seller: listing.seller, amount: paidAmount,
      listPrice, couponCode: exp.coupon ? exp.coupon.code : "",
      paymentId, txid: check.txid, createdAt: now() };
    await env.ORDERS.put(`purchase:${u}:${listing.id}`, JSON.stringify(purchase));
    await env.ORDERS.put(`sale:${low(listing.seller)}:${saleId}`, JSON.stringify(purchase));
    await env.ORDERS.put(`ledger:${low(listing.seller)}:${saleId}`, JSON.stringify({
      id: saleId, listingId: listing.id, title: listing.title, buyer: user.username,
      amount: paidAmount, listPrice, couponCode: purchase.couponCode,
      creatorShare, platformShare,
      payoutStatus: "pending-manual", createdAt: now(),
    }));
    // Increment sales on a fresh copy so a concurrent moderation/flash-sale
    // write is not clobbered (and a just-rejected listing not resurrected).
    const fresh = await env.ORDERS.get(`listing:${listing.id}`, "json");
    if (fresh) {
      fresh.sales = Number(fresh.sales || 0) + 1; fresh.updatedAt = now();
      await env.ORDERS.put(`listing:${listing.id}`, JSON.stringify(fresh));
    }
    await notify(env, listing.seller, "sale", "New marketplace sale",
      `${listing.title} sold for ${paidAmount} Pi. Your 80% share is recorded as pending manual payout.`,
      `sale-${saleId}`);
    await notify(env, user.username, "order", "Marketplace purchase complete", listing.title,
      `purchase-${saleId}`);
    if (!claim.resumed) { // server-side analytics; clients cannot forge it
      const akey = `analytics:${now().slice(0, 10)}:marketplace_sale`;
      await env.ORDERS.put(akey, String((Number(await env.ORDERS.get(akey)) || 0) + 1));
    }
    return json({ ok: true, purchase, project: listing.project, license: listing.license });
  }

  if (action === "download") {
    const listing = await env.ORDERS.get(`listing:${str(body.listingId, 80)}`, "json");
    if (!listing) return json({ error: "listing not found" }, 404);
    const owned = low(listing.seller) === u ||
      await env.ORDERS.get(`purchase:${u}:${listing.id}`, "json");
    if (!owned) return json({ error: "purchase required" }, 403);
    return json({ ok: true, project: listing.project, license: listing.license, title: listing.title });
  }

  if (action === "review") {
    const listingId = str(body.listingId, 80);
    const listing = await env.ORDERS.get(`listing:${listingId}`, "json");
    if (!listing) return json({ error: "listing not found" }, 404);
    if (low(listing.seller) === u ||
        (listing.sellerUid && user.uid && String(listing.sellerUid) === String(user.uid)))
      return json({ error: "you cannot review your own listing" }, 400);
    if (!await env.ORDERS.get(`purchase:${u}:${listingId}`))
      return json({ error: "verified purchase required" }, 403);
    const rating = Number(body.rating);
    const comment = str(body.comment, 600);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || comment.length < 2)
      return json({ error: "rating (1-5) and comment required" }, 400);
    const prior = await env.ORDERS.get(`review:${listingId}:${u}`, "json");
    const review = { id: `${listingId}:${u}`, listingId, buyer: user.username,
                     rating, comment, verified: true,
                     createdAt: (prior && prior.createdAt) || now(), updatedAt: now() };
    await env.ORDERS.put(`review:${listingId}:${u}`, JSON.stringify(review));
    await notify(env, listing.seller, "review", "New verified review",
      `${rating}/5 on ${listing.title}: ${comment}`,
      `review-${listingId}-${u}-${now().slice(0, 10)}`);
    return json({ ok: true, review });
  }

  if (action === "report") {
    const listingId = str(body.listingId, 80);
    const listing = await env.ORDERS.get(`listing:${listingId}`, "json");
    if (!listing) return json({ error: "listing not found" }, 404);
    const report = { id: `${listingId}:${u}`, listingId, title: listing.title,
      reporter: user.username, reason: str(body.reason, 500), status: "open", createdAt: now() };
    if (!report.reason) return json({ error: "reason required" }, 400);
    await env.ORDERS.put(`report:${listingId}:${u}`, JSON.stringify(report));
    for (const admin of String(env.ADMIN_PI_USERNAME || "Enigma8686").split(","))
      await notify(env, admin, "moderation", "Listing reported", `${listing.title}: ${report.reason}`,
        `report-${listingId}-${u}-${now().slice(0, 10)}`);
    return json({ ok: true, report });
  }

  if (action === "profile") {
    const profile = { username: user.username, bio: str(body.bio, 500),
                      specialty: str(body.specialty, 120), updatedAt: now() };
    await env.ORDERS.put(`profile:${u}`, JSON.stringify(profile));
    return json({ ok: true, profile });
  }
  if (action === "follow") {
    const seller = low(body.seller);
    if (!seller || seller === u || /[^a-z0-9_.-]/.test(seller))
      return json({ error: "invalid seller" }, 400);
    const key = `follow:${u}:${seller}`;
    if (await env.ORDERS.get(key)) { await env.ORDERS.delete(key); return json({ ok: true, following: false }); }
    const sellerListings = await env.ORDERS.list({ prefix: `listingowner:${seller}:`, limit: 1 });
    if (!sellerListings.keys.length && !await env.ORDERS.get(`profile:${seller}`))
      return json({ error: "seller not found" }, 404);
    await env.ORDERS.put(key, JSON.stringify({ follower: user.username, seller, createdAt: now() }));
    await notify(env, seller, "follow", "New follower", `@${user.username} followed your seller profile.`,
      `follow-${u}-${now().slice(0, 10)}`);
    return json({ ok: true, following: true });
  }
  if (action === "wishlist") {
    const listingId = str(body.listingId, 80);
    if (!await env.ORDERS.get(`listing:${listingId}`)) return json({ error: "listing not found" }, 404);
    const key = `wishlist:${u}:${listingId}`;
    if (await env.ORDERS.get(key)) { await env.ORDERS.delete(key); return json({ ok: true, wished: false }); }
    await env.ORDERS.put(key, JSON.stringify({ listingId, username: user.username, createdAt: now() }));
    return json({ ok: true, wished: true });
  }

  if (action === "subscribe") {
    // hasOwn: PLANS["__proto__"]/["constructor"] must not resolve.
    const planName = str(body.plan, 20);
    const plan = Object.hasOwn(PLANS, planName) ? PLANS[planName] : null;
    if (!plan) return json({ error: "unknown plan" }, 400);
    const paymentId = str(body.paymentId, 120);
    if (!paymentId) return json({ ok: false, error: "paymentId required" }, 400);
    const old = await env.ORDERS.get(`subscription:${u}`, "json");
    // Idempotent retry of an already-granted subscription payment.
    if (old && old.paymentId === paymentId) return json({ ok: true, subscription: old });
    const exp = await expectedPrice(env, user, { code: body.couponCode,
      scope: "premium", amount: plan.price, quoteId: body.couponQuoteId, paymentId });
    if (exp.error) return json({ ok: false, error: exp.error }, exp.status || 400);
    const check = await verifyPiPayment(env, paymentId, user.uid, exp.price);
    if (!check.paid) return json({ ok: false, error: "payment not verified" }, 402);
    const claim = await claimPayment(env, paymentId,
      { type: "subscription", username: u, target: planName });
    if (claim.error) return json({ ok: false, error: claim.error }, claim.status || 409);
    if (exp.coupon) {
      const red = await redeemCoupon(env, user, { code: body.couponCode,
        scope: "premium", amount: plan.price, paymentId,
        quoteId: body.couponQuoteId });
      if (red.error) {
        if (!claim.resumed) await releasePaymentClaim(env, paymentId, claim.claim);
        return json({ ok: false, error: red.error }, red.status || 400);
      }
    }
    const base = old && new Date(old.expiresAt) > new Date() ? new Date(old.expiresAt) : new Date();
    const expiresAt = new Date(base.getTime() + plan.days * 86400000).toISOString();
    const sub = { username: user.username, plan: planName, price: exp.price,
      listPrice: plan.price, couponCode: exp.coupon ? exp.coupon.code : "",
      totalPaid: Number(old && old.totalPaid || 0) + exp.price,
      paymentId, txid: check.txid,
      startedAt: old && old.startedAt || now(), expiresAt, autoRenew: false, updatedAt: now() };
    await env.ORDERS.put(`subscription:${u}`, JSON.stringify(sub));
    await notify(env, user.username, "subscription", "Premium active",
      `${planName} plan active until ${expiresAt.slice(0, 10)}. No auto-renew.`,
      `sub-${hash36(paymentId)}`);
    await referralReward(env, user);
    return json({ ok: true, subscription: sub });
  }

  if (action === "referral") {
    const code = low(body.code);
    const rec = await env.ORDERS.get(`referralcode:${code}`, "json");
    if (!rec) return json({ error: "referral code not found" }, 404);
    if (low(rec.username) === u) return json({ error: "self-referral is not allowed" }, 400);
    if (await env.ORDERS.get(`referredby:${u}`)) return json({ error: "referral already recorded" }, 409);
    await env.ORDERS.put(`referredby:${u}`, JSON.stringify({ referrer: rec.username, code, createdAt: now() }));
    return json({ ok: true, referrer: rec.username });
  }

  if (action === "notificationsRead") {
    const notes = await scan(env, `notification:${u}:`);
    for (const n of notes) if (!n.read) {
      n.read = true;
      await env.ORDERS.put(`notification:${u}:${n.id}`, JSON.stringify(n));
    }
    return json({ ok: true });
  }
  if (action === "flashSale") { // admin sets/clears a time-limited sale price
    if (!isAdmin(env, user)) return json({ error: "Admin only" }, 403);
    const listing = await env.ORDERS.get(`listing:${str(body.listingId, 80)}`, "json");
    if (!listing) return json({ error: "listing not found" }, 404);
    if (body.clear) {
      listing.salePrice = 0; listing.saleEndsAt = "";
    } else {
      const salePrice = Math.round(Number(body.salePrice) * 100) / 100;
      const hours = Math.max(1, Math.min(24 * 30, Number(body.hours) || 48));
      if (!(salePrice > 0 && salePrice < Number(listing.price)))
        return json({ error: "sale price must be below the listing price" }, 400);
      listing.salePrice = salePrice;
      listing.saleEndsAt = new Date(Date.now() + hours * 3600000).toISOString();
    }
    listing.updatedAt = now();
    await env.ORDERS.put(`listing:${listing.id}`, JSON.stringify(listing));
    await notify(env, listing.seller, "sale", "Flash sale updated",
      `${listing.title}: ${listing.salePrice ? listing.salePrice + " Pi until " + listing.saleEndsAt.slice(0, 16).replace("T", " ") : "sale cleared"}.`);
    return json({ ok: true, listing: publicListing(listing) });
  }
  if (action === "payoutMark") { // admin records a manual payout already made outside the app
    if (!isAdmin(env, user)) return json({ error: "Admin only" }, 403);
    const seller = low(body.seller), saleId = str(body.saleId, 80);
    const entry = await env.ORDERS.get(`ledger:${seller}:${saleId}`, "json");
    if (!entry) return json({ error: "ledger entry not found" }, 404);
    const nextStatus = body.status === "paid-manual" ? "paid-manual" : "pending-manual";
    entry.payoutHistory = Array.isArray(entry.payoutHistory) ? entry.payoutHistory : [];
    entry.payoutHistory.push({ from: entry.payoutStatus || "", to: nextStatus,
      by: user.username, at: now(), note: str(body.note, 300),
      ref: str(body.ref || body.txid, 160),
      amount: Number(entry.creatorShare || 0) });
    entry.payoutStatus = nextStatus;
    entry.payoutNote = str(body.note, 300); entry.updatedAt = now();
    if (nextStatus === "paid-manual") {
      entry.payoutPaidAt = now(); entry.payoutPaidBy = user.username;
      if (str(body.ref || body.txid, 160)) entry.payoutRef = str(body.ref || body.txid, 160);
    }
    await env.ORDERS.put(`ledger:${seller}:${saleId}`, JSON.stringify(entry));
    await notify(env, seller, "payout", "Payout status updated",
      `${entry.title}: ${entry.payoutStatus}. ${entry.payoutNote}`);
    return json({ ok: true, entry });
  }
  return json({ error: "unknown action" }, 400);
}
