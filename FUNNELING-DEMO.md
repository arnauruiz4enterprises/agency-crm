# LB Creators · Funneling isolated prototype

This branch is a **browser-local demo**, not a production-ready migration. Do not merge it into main. The production config is disabled; no Supabase client is created. No custom domain is purchased or configured. Existing CRM layout and editor are reused. All data is fictional.

## Manual acceptance test (same browser and origin)
1. Open the branch's Vercel Preview, then Posting → Funneling → Link Pages. One demo creator with Instagram and YouTube source accounts is seeded.
2. Open editor on Instagram Demo, change display name, bio and secondary buttons, and Republish. Open the generated landing in the same browser.
3. Confirm the public page shows the same links to every visitor with visible destination hostnames. Test the main and secondary buttons; the destination should be the configured example site.
4. Return to Funneling and reopen editor. Confirm visits, main clicks and the per-button distribution. Reorder buttons; the saved IDs should remain stable.
5. Open the YouTube demo landing and click independently. Analytics should use main clicks by account, not sum social clicks into the main metric.
6. Change the planned domain in the CRM. The preview URL must remain on the preview host; DNS is not connected.
7. Unpublish a page; it should become unavailable on reload.

## Limitations
LocalStorage is scoped to one browser/origin. This is not cross-device analytics; values can be edited by the browser and are not reliable business metrics. The demo disables A/B, verification, external browser forcing and all live backend connections. Custom domain root routing, actual Supabase/RLS, server-side event integrity, concurrency, OnlyFans conversion data and DNS are not tested. The production design should extend existing link_stats and account attribution, with stable button IDs, server-side validation and a staging database. Main-click counts are not subscriber conversions.
