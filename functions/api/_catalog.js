// Server-side price catalog. Client prices are never trusted for paid orders.
export const SERVICE_PRICES={"translation": 10, "post": 8, "proof": 8, "product": 12, "letter": 10, "cv": 20, "listing": 25, "merchant": 50, "bundle": 80};
export const DESIGN_PRICES={"animated-logo": 25, "automotive-brand-kit": 35, "automotive-promo-kit": 19, "automotive-social-pack": 14, "baby-shower": 10, "bg-cleanup": 8, "birthday-invite": 10, "brand-kit": 60, "brochure": 20, "budget-tracker": 12, "business-card": 10, "calendar-design": 15, "certificate": 10, "charity-brand-kit": 37, "charity-promo-kit": 15, "charity-social-pack": 16, "coaching-brand-kit": 39, "coaching-promo-kit": 17, "coaching-social-pack": 12, "course-slides": 30, "cover-letter-design": 10, "crypto-community-brand-kit": 39, "crypto-community-promo-kit": 17, "crypto-community-social-pack": 12, "cv-design": 15, "daily-planner": 12, "ebook-design": 35, "ecommerce-brand-kit": 35, "ecommerce-promo-kit": 19, "ecommerce-social-pack": 14, "education-brand-kit": 35, "education-promo-kit": 19, "education-social-pack": 14, "email-header": 8, "fashion-brand-kit": 37, "fashion-promo-kit": 15, "fashion-social-pack": 16, "fb-cover": 8, "fitness-brand-kit": 39, "fitness-promo-kit": 17, "fitness-social-pack": 12, "flyer": 10, "gaming-brand-kit": 37, "gaming-promo-kit": 15, "gaming-social-pack": 16, "graduation-invite": 10, "habit-tracker": 8, "home-services-brand-kit": 37, "home-services-promo-kit": 15, "home-services-social-pack": 16, "ig-carousel": 14, "ig-post": 8, "ig-story": 8, "infographic": 15, "invoice-design": 8, "kids-brand-kit": 37, "kids-promo-kit": 15, "kids-social-pack": 16, "lawyer-brand-kit": 37, "lawyer-promo-kit": 15, "lawyer-social-pack": 16, "lead-magnet": 15, "letterhead": 8, "linkedin-banner": 8, "linkedin-kit": 15, "logo-concepts": 30, "lower-third": 12, "meal-planner": 12, "media-kit": 25, "medical-brand-kit": 35, "medical-promo-kit": 19, "medical-social-pack": 14, "menu": 18, "music-brand-kit": 39, "music-promo-kit": 17, "music-social-pack": 12, "packaging-label": 18, "photo-collage": 10, "photography-brand-kit": 39, "photography-promo-kit": 17, "photography-social-pack": 12, "pinterest-pin": 8, "pitch-deck": 40, "podcast-brand-kit": 35, "podcast-promo-kit": 19, "podcast-social-pack": 14, "portfolio-design": 30, "portrait-retouch": 10, "poster": 12, "price-list": 10, "product-ad": 12, "product-enhance": 12, "proposal-design": 25, "ramadan-eid-brand-kit": 35, "ramadan-eid-promo-kit": 19, "ramadan-eid-social-pack": 14, "real-estate-brand-kit": 39, "real-estate-promo-kit": 17, "real-estate-social-pack": 12, "realestate-listing": 14, "reels-cover": 6, "report-design": 25, "restaurant-brand-kit": 35, "restaurant-promo": 12, "restaurant-promo-kit": 19, "restaurant-social-pack": 14, "sale-campaign": 20, "salon-brand-kit": 37, "salon-promo": 12, "salon-promo-kit": 15, "salon-social-pack": 16, "save-the-date": 8, "subtitle-style": 10, "tiktok-cover": 6, "travel-brand-kit": 39, "travel-promo-kit": 17, "travel-social-pack": 12, "video-intro": 20, "video-outro": 15, "wedding-brand-kit": 39, "wedding-invite": 15, "wedding-promo-kit": 17, "wedding-social-pack": 12, "weekly-planner": 12, "worksheet": 10, "yt-banner": 12, "yt-thumb": 10};
export function orderListPrice(body){
 const service=String(body?.service||"");
 let base;
 if(service in SERVICE_PRICES)base=SERVICE_PRICES[service];
 else if(service.startsWith("design-")&&service!=="design-bundle")base=DESIGN_PRICES[service.slice(7)];
 else if(service==="design-bundle"){
  const items=[...new Set(Array.isArray(body.bundleItems)?body.bundleItems.map(String):[])];
  if(!items.length||items.length>30||items.some(id=>!(id in DESIGN_PRICES)))return null;
  const sub=items.reduce((a,id)=>a+DESIGN_PRICES[id],0);
  const rate=items.length>=8?.2:items.length>=5?.15:items.length>=3?.1:0;
  base=Math.round(sub*(1-rate));
 } else return null;
 if(service.startsWith("design-")){
  const qty=Number(body.quantity??1);
  if(![1,2,3,5,10].includes(qty))return null;
  let total=base*qty;
  if(body.rush===true)total*=1.5;
  if(body.sourceFile===true)total*=1.25;
  return Math.max(1,Math.round(total));
 }
 return base;
}
