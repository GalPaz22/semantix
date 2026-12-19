// Everything an agent can change, by area. No imports, so the registry and the UI
// can describe the kinds without loading the code that runs them (see actions.js).
//
// area = the autonomy switch the store sets per area (autonomy.js): auto (the agent
// does it and reports), approve (it waits for a person), off. connection = an
// outside account the kind needs (Meta, Flashy); the rest act on Semantix itself.
export const AREAS = {
  search: { title: 'תוצאות חיפוש', detail: 'נעיצה, הסתרה, הורדה ושיוך קטגוריה לחיפוש. נכנס לתוקף תוך 15 שניות בכל המנועים.', default: 'auto' },
  collection: { title: 'איסוף נתונים', detail: 'כללי המעקב של ה-CDN: קליקים, הוספה לעגלה, קליקים בתוצאות של האתר.', default: 'auto' },
  storefront: { title: 'תצוגת החיפוש באתר', detail: 'טקסטים, placeholder מתחלף ומסך אין-תוצאות שה-CDN מציג.', default: 'approve' },
  rollout: { title: 'חלוקת תנועה', detail: 'כמה גולשים מקבלים את חיפוש Semantix ולא את חיפוש האתר.', default: 'approve' },
  messaging_draft: { title: 'טיוטות דיוור', detail: 'כתיבת ניוזלטר או SMS כטיוטה ושליחת בדיקה לנמען הבדיקה בלבד.', default: 'auto' },
  messaging_send: { title: 'שליחה ללקוחות', detail: 'תזמון ניוזלטר לרשימה, אוטומציה ב-Flashy לפרסונה.', default: 'approve' },
  ads: { title: 'קמפיינים במטא', detail: 'השהיה, הפעלה, תקציב וקהלים מותאמים.', default: 'approve' },
  data_quality: { title: 'איכות הקטלוג', detail: 'קטגוריות, סוג מוצר והסתרה של מוצרים במונגו. כל ערך קודם נשמר לביטול.', default: 'auto' },
  cdn: { title: 'מטמון ה-CDN', detail: 'ניקוי מטמון ההגדרות של החנות כדי ששינוי ייכנס מיד.', default: 'auto' },
  // Platform areas: shared by every store, so one policy (users.store_brain_autonomy
  // _id '__platform__') decides them, and their ledger is users.store_brain_actions.
  infra: { title: 'שרתים ו-CDN (כל החנויות)', detail: 'פריסה, הפעלה מחדש וחזרה לאחור ב-Render, הרצת משימות, וחזרה לגרסה קודמת של worker ב-Cloudflare. פריסה שנכשלת בבדיקת בריאות חוזרת לאחור לבד.', default: 'auto', platform: true },
};
export const PLATFORM = '__platform__';

export const ACTION_KINDS = {
  // Search results (control_plane.rules, read by every search engine within 15 s).
  search_pin: { area: 'search', title: 'נעיצת מוצרים בראש החיפוש', needs: ['queries', 'product_ids'], undo: true },
  search_hide: { area: 'search', title: 'הסתרת מוצרים מהחיפוש', needs: ['product_ids'], undo: true },
  search_demote: { area: 'search', title: 'הורדת מוצרים לסוף התוצאות', needs: ['queries', 'product_ids'], undo: true },
  search_category: { area: 'search', title: 'הצגת קטגוריה בחיפוש', needs: ['queries', 'categories'], undo: true },
  // CDN site config (users.credentials.siteConfig, read on every page load).
  tracking_rule: { area: 'collection', title: 'שינוי כלל איסוף ב-CDN', needs: ['path', 'value'], undo: true },
  storefront_setting: { area: 'storefront', title: 'שינוי תצוגת החיפוש ב-CDN', needs: ['path', 'value'], undo: true },
  rollout_split: { area: 'rollout', title: 'שינוי חלוקת התנועה', needs: ['percent'], undo: true },
  // Semantix messaging (dashboard-server /m/admin campaigns).
  campaign_draft: { area: 'messaging_draft', title: 'טיוטת דיוור', needs: ['channel', 'name'] },
  campaign_test: { area: 'messaging_draft', title: 'שליחת בדיקה של דיוור', needs: ['campaign_id'] },
  campaign_schedule: { area: 'messaging_send', title: 'תזמון דיוור ללקוחות', needs: ['campaign_id'], undo: true },
  // Outside accounts.
  meta_pause: { area: 'ads', title: 'השהיית קמפיין במטא', connection: 'meta', needs: ['object_id'], undo: true },
  meta_resume: { area: 'ads', title: 'הפעלת קמפיין במטא', connection: 'meta', needs: ['object_id'], undo: true },
  meta_budget: { area: 'ads', title: 'שינוי תקציב יומי במטא', connection: 'meta', needs: ['object_id', 'daily_budget'] },
  meta_audience: { area: 'ads', title: 'קהל מותאם במטא מפרסונה', connection: 'meta', needs: ['persona'] },
  flashy_flow: { area: 'messaging_send', title: 'הפעלת אוטומציה ב-Flashy לפרסונה', connection: 'flashy', needs: ['persona', 'event_name'] },
  flashy_test: { area: 'messaging_draft', title: 'הודעת בדיקה מ-Flashy', connection: 'flashy', needs: ['channel', 'text'] },
  // Catalog (store products in Mongo).
  catalog_field: { area: 'data_quality', title: 'תיקון שדה במוצרים', needs: ['product_ids', 'field', 'value'], undo: true },
  cdn_purge: { area: 'cdn', title: 'ניקוי מטמון הגדרות החנות', needs: [] },
  // Platform (Render services, Cloudflare workers).
  render_deploy: { area: 'infra', platform: true, title: 'פריסה ב-Render', needs: ['service'], undo: true },
  render_restart: { area: 'infra', platform: true, title: 'הפעלה מחדש של שירות ב-Render', needs: ['service'] },
  render_rollback: { area: 'infra', platform: true, title: 'חזרה לפריסה קודמת ב-Render', needs: ['service'], undo: true },
  render_job: { area: 'infra', platform: true, title: 'הרצת משימה ב-Render', needs: ['service'] },
  plugin_release: { area: 'infra', platform: true, title: 'עדכון תוסף באתר מרחוק', needs: ['target_store', 'plugin', 'version'], undo: true },
  cdn_rollback: { area: 'infra', platform: true, title: 'חזרה לגרסה קודמת של worker ב-Cloudflare', needs: ['worker'], undo: true },
};

// The parts of siteConfig an agent may write, by area. Any other path is refused,
// so selectors that hide parts of the store, keys and domains stay manual.
export const SITE_CONFIG_PATHS = {
  collection: [
    'clickTracking.enabled', 'clickTracking.trackNativeClicks', 'clickTracking.universalMode', 'clickTracking.universalLinkSelector',
    'clickTracking.addToCartSelector', 'clickTracking.dedupeWindowMs', 'clickTracking.cartInterceptor.enabled',
  ],
  storefront: ['texts.*', 'placeholderRotate.*', 'zero.*', 'autocompleteFooter.*', 'aiBadge.enabled', 'aiBadge.text'],
};
