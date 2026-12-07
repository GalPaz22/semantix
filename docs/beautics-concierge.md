# Beautics concierge management

Open **צ׳אטבוט → שיחות לקוחות** for saved shopper conversations, or
**צ׳אטבוט → הוראות לקונסיירז׳** to edit the shopper bot's instructions.
The existing tenant-studio search-management assistant remains a separate tab.

## Release

Deploy all three repositories from main:

- `semantix`: customer dashboard and authenticated optimizer proxy.
- `tenant-studio`: store-scoped analytics, history/settings and management chat behind customer-service authentication.
- `dashboard-server`: reads saved instructions on each shopper message and records full transcripts.

Deploy Studio and the search server before the frontend. No database migration is required. Use the existing shared MongoDB and matching `STUDIO_CUSTOMER_API_TOKEN` on Studio and the frontend. Set `STUDIO_SERVICE_URL` on the frontend; no separate optimizer is required.

## Settings and history

- Instructions extend the existing base prompt and Beautics-specific guidance.
  Store background and an optional advanced base-prompt override are also editable.
- Saves update matching store accounts in a transaction with an audit record.
  A revision prevents overwriting changes saved by another editor.
  Clearing the advanced override restores the default prompt, including legacy fields.
- Activation is preserved: saving instructions never enables another store or API key.
  The search server bypasses its store-config cache for these prompt fields on each turn.
- History comes from the authenticated store's `concierge_conversations` collection.
  Search, date/content filters and 25-row pagination are supported. Transcript text
  is complete; raw model/tool payloads, costs and session identifiers stay internal.
- An October 19, 2026 read-only check found **869 Beautics conversation records,
  zero with saved message text**. These historical records appear as activity
  metadata. Their missing messages cannot be recovered by this feature. Full
  transcripts require new conversations after the updated search server is deployed.

## Dashboard performance

The analytics overview includes **ביצועי הקונסיירז׳** for
`woo-beautics-shop-co-il`. The authenticated dashboard response adds live,
aggregate-only data from that store's MongoDB, using the report's exact date
window (7/30/90 days). Other stores are unaffected; Studio requires no change.

`session_id` is a persistent browser ID in this store. Visits are reconstructed
with gaps of more than 30 minutes between observed searches, clicks, successful
carts, checkout events, activations and recorded conversation turns. Multiple
activations count once per visit. Only actions after its first activation count;
each stage is independent. Cart counts require `woocommerce_add_to_cart`, and
purchases require `checkout_completed` from `woocommerce_order_completed` with
a deduplicated order ID. Only `vis-` browser IDs participate in attribution.

The cards show gross recorded order amounts after activation, visits, recorded
cart/purchase rates and visits with dialogue. Amounts include the entire paid
order in the same visit, not just recommended items, without refund adjustment.
Each order ID counts once. Amounts are summed in integer minor units and grouped
by currency without currency conversion. Orders missing a valid nonnegative
amount or currency are excluded from the sum with explicit coverage; if all
amounts are missing the card shows unavailable instead of zero.
They describe subsequent activity in the same visit, including products outside
the chat. They do not claim direct chat clicks, confirmed reading or causal lift.
Identity coverage is available under **איך נספרים הביקורים**. Missing, failed or
truncated sources display an unavailable state instead of zero. No paid orders
in the window yields an unavailable purchase rate. Results are cached for up to
60 seconds, with bounded reads and no messages or shopper identifiers returned.

## Conversation follow-up and corrections

The conversations tab shows click, cart and purchase counts **only for products
presented in that conversation before the action** in each list row. These match
exact product IDs; orders require at least one matching line item. They describe
product matches, not clicks originating inside the chat window. Direct chat clicks
are shown separately only when the conversation contains explicit `product_click`
feedback. Without that evidence, the click origin is unknown. Other products and
actions with insufficient matching evidence appear under **פעילות נוספת באותו ביקור**
and do not increase the recommendation counters. Missing product IDs, presentation
timestamps or saved transcript evidence show unavailable recommendation counts.
The frontend proxy enriches
Studio history using only the authenticated store database; no Studio change or
database migration is needed for this addition. Clicks come from `product_clicks`,
carts from `cart`, and completed orders from `checkout_events`. WooCommerce carts
and orders require the confirmed server sources described above. Other stores
show recorded `add_to_cart` and `checkout_completed` events with an order ID.

Actions after conversation activation belong to the most recently active
conversation in the visit, including when another conversation is outside the
current list page. Searches, turns, clicks, carts and checkouts bridge visit gaps;
more than 30 minutes without activity ends attribution. Orders are deduplicated
by order ID. The timeline displays at most 100 actions; recommendation counts
include all matching loaded actions. Missing identity, unavailable reads and truncated sources are explicit,
and missing stage collections show unavailable counts. The reads are scoped by
session, projected, time-limited and capped at 20,000 rows per source. This is
subsequent store activity, not direct chat interaction or causal conversion.

**תיקון השיחה** and **תיקון התשובה הזו** open a dialog with the transcript and
recommended products. A correction can target one turn or the entire conversation.
`PUT concierge/conversations/:id/correction` saves the latest correction on the
store's conversation record as `dashboard_correction`, together with a sanitized
server-generated snapshot of its context, editor and timestamp. Context hashes,
correction revisions and an atomic update protect against stale writes. The
browser cannot supply or replace the saved context. Corrections are review notes;
they do not automatically change live concierge instructions or original replies.

UI fixture: start Next on port 3111 and run
`node scripts/verify-concierge-review-ui.mjs`. It mocks all session/dashboard APIs,
verifies stages, per-answer correction, failed-save draft retention, persistence,
Escape handling and mobile dialog layout, without writing to production.

## Validation

Frontend: `npm run test:optimizer` and `npm run build`.
Studio: `npm test`.
Search server: `node --test concierge-settings.test.mjs tenants/beautics/concierge.test.mjs`.
The settings/history APIs were also verified against Beautics in read-only mode;
no production prompt edits or test conversations were created.
