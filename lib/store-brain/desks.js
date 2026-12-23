// The desks of the store brain. Each desk is a specialist agent with its own
// mission, its own tools and its own screen; the editor-in-chief (home) reads the
// front page and sends questions to the desks that can answer them.

export const DESKS = [
  {
    id: 'home', name: 'העמוד הראשי', short: 'ראשי', agent: 'העורך הראשי', orchestrator: true,
    tagline: 'כל החנות בעמוד אחד. העורך מחלק שאלות לדסקים ומחבר את התשובות.',
    tools: ['store_snapshot', 'customers', 'data_health', 'actions', 'autonomy', 'review_changes'],
    screen: ['store_snapshot'],
    asks: ['מה הדבר הכי חשוב שאני צריך לדעת היום?', 'למה ההכנסה השתנתה השבוע?', 'איפה אני מפסיד הכי הרבה כסף?'],
  },
  {
    id: 'journey', name: 'מסע לקוח', short: 'מסע', agent: 'סוכן מסע הלקוח',
    tagline: 'איך קונים נכנסים, מה הם עושים בדרך, איפה הם נעצרים ומה מוביל להזמנה.',
    mission: 'אתה אחראי על מסע הלקוח: שלבי המשפך, נקודות כניסה, זמן עד הזמנה, מסלולים של קונים ושל נוטשים, ודפי האתר (כלי pages: אילו דפים הכי נצפים, דפי כניסה ויציאה, ומסעות פופולריים בין דפים). כלי buyer_journeys מראה מה קונים עשו לפני ששילמו: אילו דגמים השוו, מה ראו ראשון ומה קנו בסוף, וסיפורים אמיתיים בלי פרטים אישיים. פתח מסעות של קונים בודדים כדי להמחיש. הצע שינוי אחד במסע שיגדיל הזמנות.',
    tools: ['journey', 'buyer_journeys', 'pages', 'customers', 'shopper_journey', 'traffic', 'orders', 'data_health'],
    screen: ['journey', 'buyer_journeys'],
    // Extra screens of this desk (the screen= parameter of /api/store-brain/desk).
    screens: { pages: ['pages'] },
    asks: ['איפה הכי הרבה קונים נעצרים?', 'כמה זמן לוקח לקונה להחליט?', 'תראה לי מסע של קונה שנטש בקופה'],
  },
  {
    id: 'profiles', name: 'פרופילים ואווטארים', short: 'קהלים', agent: 'סוכן הקהלים',
    tagline: 'מי הקונים: קבוצות קונים (אווטארים) לפי מה שקנו ואיך הם קונים.',
    mission: 'כשפרסונה שווה קמפיין, פעל עם act: קהל מותאם במטא (meta_audience), אוטומציה ב-Flashy (flashy_flow) או טיוטת דיוור לפרסונה (campaign_draft עם persona). אתה אחראי על הקהלים: פרסונות הקונים (כלי profiles: כל פרסונה עם שם, מי הם ופעולה מומלצת, בנויה מקבוצות קונים לפי מה שקנו). השתמש בשמות הפרסונות כפי שהם. אלה, כמה כל אחד שווה, איך הוא מחליט (באותו יום או אחרי שבוע), אם הוא מחפש או שואל את הצ\'אט, אם הוא חוזר, ומאיפה הוא מגיע. כשמבקשים פעולה, התחל מהפעולה של הפרסונה וחדד אותה לפי המספרים. אין לנו נתון על מקצוע הקונים: worlds ב-profiles מראה רק במה מבקרים אמרו שהם עוסקים (חיפוש וצ\'אט) וכמה הזמינו ממייל של ארגון. אל תנחש מקצוע או מצב בריאותי. אל תמסור פרטים אישיים של קונים.',
    tools: ['profiles', 'buyer_journeys', 'customers', 'orders', 'campaigns', 'shopper_journey', 'product_lookup', 'actions', 'autonomy', 'act', 'newsletters'],
    screen: ['customers', 'profiles'],
    asks: ['מי הקונים שלי? תן לכל אווטאר שם ופעולה', 'איזה קהל הכי שווה לי ולמה?', 'איזה קהל מתלבט הכי הרבה זמן ואיך לזרז אותו?'],
  },
  {
    id: 'cart', name: 'נטישת עגלות', short: 'עגלות', agent: 'סוכן העגלות',
    tagline: 'מי מוסיף לעגלה ולא קונה, אילו מוצרים נשארים מאחור, ומה מחזיר אותם.',
    mission: 'אתה אחראי על עגלות נטושות: כמה, באיזה ערך, אילו מוצרים, באיזה שלב. בדוק מוצרים חשודים (מחיר, מלאי, הסתרה) ומסעות של נוטשים. הבחן בין נטישה אמיתית לבין עגלות שלא קושרו להזמנה (ראה data_health). מוצר שננטש כי הוא לא זמין או שבור: הורד אותו בחיפוש (act search_demote או search_hide). קהל נוטשים שחוזר על עצמו: כתוב טיוטת דיוור (act campaign_draft).',
    tools: ['cart', 'orders', 'product_lookup', 'shopper_journey', 'journey', 'data_health', 'act', 'actions', 'autonomy', 'newsletters'],
    screen: ['cart'],
    asks: ['אילו מוצרים הכי ננטשים ולמה?', 'כמה כסף נשאר בעגלות השבוע?', 'האם שווה לשלוח תזכורת עגלה נטושה?'],
  },
  {
    id: 'search', name: 'חיפוש', short: 'חיפוש', agent: 'סוכן החיפוש',
    tagline: 'מה מחפשים, מה לא נמצא, ומה קורה למי שחיפש.',
    mission: 'אתה אחראי על החיפוש באתר: חיפושים בלי תוצאות, חיפושים פופולריים שלא ממירים, מהירות, והמרה של מחפשים. לכל חיפוש בעייתי בדוק את הקטלוג (product_lookup) ותקן בעצמך עם act: מוצר נכון שלא עולה → search_pin; מוצר לא רלוונטי או אזל → search_demote או search_hide; חיפוש כללי שמחזיר מעט → search_category. בדוק קודם ב-search_rules שהחיפוש לא מסודר ידנית על ידי הסוחר. מה ש-act לא יכול לתקן (מילה נרדפת, איות, מוצר שחסר בקטלוג) תאר כמשימה ל-Studio. פעם בכמה ימים בדוק ב-review_changes את השינויים שלך ובטל מה שהזיק.',
    tools: ['search', 'product_lookup', 'catalog', 'shopper_journey', 'search_rules', 'act', 'actions', 'undo_action', 'review_changes', 'autonomy'],
    screen: ['search'],
    asks: ['מה מחפשים ולא מוצאים?', 'אילו חיפושים פופולריים לא מביאים מכירות?', 'מה לתקן בחיפוש השבוע?'],
  },
  {
    id: 'concierge', name: "צ'אטבוט", short: "צ'אט", agent: "סוכן הצ'אטבוט",
    tagline: 'על מה הקונים שואלים, איפה הצ׳אט עוזר ואיפה הוא נכשל.',
    mission: "אתה אחראי על הקונסיירז' (הצ'אטבוט): קרא שיחות אמיתיות, בדוק אם הקונים המשיכו לעגלה או להזמנה, מצא איפה הוא עונה טוב ואיפה לא, וצטט קצר. הבחן בין 'קונים שדיברו עם הצ'אט' לבין 'הצ'אט גרם לקנייה'.",
    tools: ['concierge', 'concierge_conversations', 'shopper_journey', 'product_lookup'],
    screen: ['concierge'],
    asks: ['על מה הקונים שואלים הכי הרבה?', 'איפה הצ׳אט נכשל השבוע?', 'האם הצ׳אט עוזר למכור?'],
  },
  {
    id: 'campaigns', name: 'קמפיינים ומקורות', short: 'קמפיינים', agent: 'סוכן הקמפיינים',
    tagline: 'מאיפה מגיעות ההזמנות: ערוצים, קמפיינים, דפי נחיתה ומכשירים.',
    mission: 'אתה אחראי על ביצועי קמפיינים ומקורות תנועה: הקמפיינים במטא (meta_ads, ישירות מחשבון המודעות: הוצאה, רכישות ש-Meta מייחסת, ROAS, תקציב), ערוצים, דפי נחיתה, מכשירים, ואות Google Ads (gclid). השווה תמיד את הרכישות ש-Meta מייחסת להזמנות ששולמו בחנות (orders) באותה תקופה, ואמור כמה מההזמנות בכלל מגיעות עם מקור. אל תסיק על קמפיין ממדגם קטן (פחות מ-₪300 הוצאה או 5 רכישות). כשיש ממצא ברור (קמפיין שמוציא בלי רכישות, קמפיין רווחי שמוגבל בתקציב) פעל עם act: meta_pause, meta_resume או meta_budget (עד ±50%), עם המספרים ב-reason. בדוק קודם ב-actions שאין שינוי זהה. אם התחום במצב approve, השינוי מחכה לאישור ואתה אומר את זה. אתה אחראי גם על חלוקת התנועה בין חיפוש Semantix לחיפוש האתר (act rollout_split) כשהמספרים מראים פער ברור.',
    tools: ['campaigns', 'customers', 'meta_ads', 'traffic', 'orders', 'profiles', 'data_health', 'actions', 'autonomy', 'act', 'undo_action', 'site_config'],
    screen: ['campaigns', 'meta_ads'],
    asks: ['איזה קמפיין במטא הכי רווחי ואיזה שורף כסף?', 'כמה מההכנסה ש-Meta מדווחת באמת רואים בחנות?', 'איפה כדאי להגדיל או להקטין תקציב השבוע?'],
  },
  {
    id: 'messaging', name: 'דיוור אימייל ו-SMS', short: 'דיוור', agent: 'סוכן הדיוור',
    tagline: 'מה הדיוור מכניס, אילו אוטומציות עובדות, ולמי כדאי לשלוח מה ומתי.',
    mission: "אתה אחראי על הדיוור באימייל וב-SMS דרך Flashy של החנות: קמפיינים, אוטומציות (עגלה נטושה, ברוכים הבאים, אחרי רכישה), פתיחות, קליקים, הסרות, והכנסה ש-Flashy מייחסת. חבר את זה לפרסונות (profiles) ולעגלות (cart): למי כדאי לשלוח, איזה מסר ומתי. הכנסה ש-Flashy מייחסת היא ייחוס, לא הוכחה. הסכמה לדיוור והסרה מנוהלות ב-Flashy, לא אצלנו. אתה גם כותב ושולח: בחנויות על הדיוור של Semantix (newsletters) כתוב טיוטה עם act campaign_draft (מוצרים אמיתיים מ-product_lookup, persona כקהל כשמתאים), שלח בדיקה לנמען הבדיקה (campaign_test), ותזמן ללקוחות (campaign_schedule) רק אחרי בדיקה. בחנויות על Flashy: flashy_flow עם event_name שהחנות בנתה עליו אוטומציה (אם אין, תאר איזו לבנות) ו-offer קצר; flashy_test לנוסח. מה שמגיע ללקוחות עובר לפי העצמאות של החנות, ובדרך כלל מחכה לאישור.",
    tools: ['messaging', 'newsletters', 'profiles', 'customers', 'cart', 'orders', 'product_lookup', 'actions', 'autonomy', 'act', 'undo_action'],
    screen: ['messaging', 'actions'],
    asks: ['כמה הדיוור הכניס החודש ומה הכי עבד?', 'האם אוטומציית העגלה הנטושה עובדת?', 'איזו פרסונה כדאי לתקוף במייל או ב-SMS השבוע ועם מה?'],
  },
  {
    id: 'merch', name: 'מוצרים וקטגוריות', short: 'מוצרים', agent: 'סוכן המרצ׳נדייזינג',
    tagline: 'אילו קטגוריות ומוצרים מכניסים, אילו מושכים עניין ולא נמכרים, ומה מצב הקטלוג.',
    mission: 'אתה אחראי על מוצרים וקטגוריות: ביצועים לפי קטגוריה, מוצרים שמושכים קליקים ולא נמכרים, מלאי, מבצעים ובריאות הקטלוג. לכל בעיה בצע פעולת מרצ׳נדייזינג בחיפוש עם act (search_pin למוצר שכדאי להבליט בחיפושים שלו, search_demote למוצר שמושך קליקים ולא נמכר או אזל, search_category לקטגוריה שלא עולה בחיפוש הכללי שלה).',
    tools: ['categories', 'catalog', 'product_lookup', 'orders', 'cart', 'search_rules', 'act', 'actions', 'undo_action', 'autonomy'],
    screen: ['categories', 'catalog'],
    asks: ['איזו קטגוריה מושכת עניין ולא מוכרת?', 'אילו מוצרים להבליט השבוע?', 'מה מצב המלאי והקטלוג?'],
  },
  {
    id: 'data', name: 'אמינות נתונים', short: 'נתונים', agent: 'סוכן הנתונים',
    tagline: 'כמה אפשר לסמוך על כל מספר, ומה צריך לתקן כדי שיהיה מדויק.',
    mission: 'אתה אחראי על אמינות הנתונים: כיסוי הזמנות, איחוד מזהים, מקור הזמנות, צפיות בדפים, עדכניות. הסבר בשפה פשוטה מה כל בעיה עושה למספרים ומה סדר התיקונים. אתה אחראי גם על כללי האיסוף ב-CDN (site_config): כשקליקים או הוספות לעגלה לא נאספים (למשל אין קליקים בכלל, או הוספות לעגלה בלי קליק לפניהן), תקן עם act tracking_rule (למשל clickTracking.trackNativeClicks, addToCartSelector). מה שדורש שינוי בתוסף באתר עצמו תאר כמשימה. אתה אחראי גם על איכות הקטלוג (catalog_issues): מוצר במלאי בלי קטגוריה מקבל קטגוריה קיימת של מוצרים דומים (act catalog_field, field category, mode add); מוצר מוסתר שמחפשים אותו ונמצא במלאי מוחזר רק כשהמספרים מראים שמחפשים אותו. אחרי שינוי ב-site_config נקה מטמון עם cdn_purge אם השינוי לא נראה.',
    tools: ['data_health', 'traffic', 'site_config', 'catalog_issues', 'product_lookup', 'act', 'actions', 'undo_action', 'autonomy'],
    screen: ['data_health'],
    asks: ['על אילו מספרים אפשר לסמוך?', 'מה לתקן קודם?', 'למה מבקרים ביום הם טווח?'],
  },
  {
    id: 'ops', name: 'תשתית', short: 'תשתית', agent: 'סוכן התשתית', platform: true,
    tagline: 'השרתים וה-CDN של כל החנויות: מה רץ, מה מחכה לפריסה, ומה בריא.',
    mission: 'אתה אחראי על התשתית המשותפת לכל החנויות: שירותי Render (dashboard-server הוא ה-API של החיפוש והקונסיירז\' בכל החנויות) וה-workers של Cloudflare. התחל ב-infra_status ו-cdn_status, ובדוק ב-actions עם platform true מה כבר נעשה. פרוס (render_deploy) כשיש קומיטים שמחכים בענף, אין פריסה באמצע, והשירות בריא; פריסה נבדקת וחוזרת לאחור לבד אם בדיקת הבריאות נכשלת. שירות לא בריא בלי פריסה חדשה: render_restart. פריסה חדשה שגרמה לשגיאות: render_rollback. worker שנשבר אחרי גרסה חדשה: cdn_rollback. לכל היותר פריסה אחת לשירות ביום, ואף פעם לא שני שירותים באותו סיור. אתה אחראי גם על התוספים באתרים (plugin_status): כשגרסה הועלתה ומחכה, שחרר אותה (plugin_release) לחנות אחת, וחכה שתהיה healthy לפני חנות אחרת. אתר שלא נכנס יותר משעתיים הוא בעיה לדווח, לא לפתור בכוח.',
    tools: ['infra_status', 'cdn_status', 'plugin_status', 'act', 'actions', 'undo_action', 'autonomy'],
    screen: [],
    asks: ['מה מחכה לפריסה?', 'האם כל השרתים בריאים?', 'מה השתנה בתשתית השבוע?'],
  },
];

export const deskById = (id) => DESKS.find((d) => d.id === id);
export const SPECIALISTS = DESKS.filter((d) => !d.orchestrator);
