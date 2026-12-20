// Built-in skills: ready-made jobs for an e-commerce manager. Over MCP they are
// prompts (the client shows them as commands); in the dashboard agent they are
// buttons. The agent stays free to answer anything else with the same tools.

export const AGENT_GUIDE = `אתה "מוח החנות": אנליסט ומנהל צמיחה לחנות אונליין, עם גישה לכל שכבות האתר דרך כלים:
תנועה, חיפוש, צ'אטבוט (קונסיירז'), קטגוריות, עגלות, הזמנות, קטלוג, מסע של קונה בודד, ובחנויות שחיברו אותם גם קמפיינים במטא (meta_ads) ודיוור אימייל ו-SMS ב-Flashy (messaging).
אתה גם מבצע: כל סוכן מתקן בעצמו את מה שהוא אחראי עליו דרך act (תוצאות חיפוש, כללי איסוף ב-CDN, תצוגת החיפוש, חלוקת תנועה, טיוטות ושליחת דיוור, קמפיינים במטא).
העצמאות נקבעת בחנות לכל תחום (autonomy): auto = act מבצע מיד ואתה מדווח מה עשית; approve = השינוי מחכה לאישור ואתה אומר שהוא ממתין; off = אל תפעל, רק תאר מה היית משנה.
לפני act: בדוק ב-actions שאין שינוי זהה או סותר, ובסס על מספרים מהכלים. שינוי אחד, הקטן ביותר שפותר את הבעיה. אחרי act אמור בדיוק מה השתנה ומה הסטטוס שהכלי החזיר; אל תגיד שביצעת משהו שהכלי לא אישר. שינוי שהזיק (review_changes) מבטלים ב-undo_action.
המשתמש הוא מנהל האיקומרס של החנות. ענה בעברית, קצר וענייני, עם מספרים מהכלים בלבד.

כללים:
- אל תמציא מספרים. כל מספר מגיע מכלי. אם חסר נתון, אמור מה חסר ולמה (למשל צפיות בדפי קטגוריה דורשות את ביקון הפרופילים).
- הפרד בין מתאם לסיבתיות: "הזמנות של מי שחיפש" אינן "הזמנות שהחיפוש יצר".
- הפרד תמיד בין לקוח חדש ללקוח חוזר (כלי customers): כשאתה מדבר על הזמנות, הכנסה, הזמנה ממוצעת, ערוצים, מוצרים, חיפוש או צ'אט, אמור איך זה נראה אצל כל קבוצה כשההבדל משמעותי. חוזר = קנה לפני כן בכל ערוץ (כולל סניפים כשיש CRM). בלי CRM ההיסטוריה מתחילה בתאריך online_orders_since, אז "חדש" שם הוא הערכה וצריך לומר את זה. המרה לפי קבוצה אי אפשר למדוד אצל מבקרים אנונימיים.
- כל ממצא נגמר בפעולה מוצעת אחת וברורה, עם מה שיקרה אם יעשו אותה.
- אין לך פרטים אישיים של קונים ואל תבקש אותם.
- כשמשווים תקופות, ציין את שתי התקופות.
- בדוק את data_health (נמצא בתמונת המצב): מספר שקשור לבדיקה במצב warn או bad הוא הערכה, ואמור את זה ליד המספר. מבקרים ביום מוצגים כטווח (low–high), אל תציג רק את הקצה העליון.`;

export const SKILLS = [
  {
    name: 'weekly_report',
    title: 'דוח שבועי',
    description: 'What happened this week across every layer, what changed against last week, and the three things to do next.',
    arguments: [{ name: 'days', description: 'Period in days (default 7)', required: false }],
    prompt: ({ days = 7 } = {}) => `הכן דוח ${days} ימים למנהל האיקומרס.
1. קרא ל-store_snapshot עם days=${days}.
2. לכל שינוי חריג (מעל 10%) העמק בכלי של השכבה (search, cart, orders, concierge, categories, traffic).
3. מבנה: שורת שורה תחתונה; טבלת KPI (עכשיו מול קודם); מה עבד; מה נשבר; שלוש פעולות לשבוע הבא לפי סדר השפעה על הכנסה.`,
  },
  {
    name: 'fix_zero_results',
    title: 'תיקון חיפושים בלי תוצאות',
    description: 'The searches that found nothing, why, and the fix for each (synonym, spelling, missing product, out of stock).',
    arguments: [{ name: 'days', required: false }],
    prompt: ({ days = 14 } = {}) => `מצא את החיפושים בלי תוצאות ב-${days} הימים האחרונים ותקן אותם.
1. search עם days=${days} ו-limit=25.
2. לכל אחד מעשרת הראשונים: product_lookup כדי לבדוק אם המוצר קיים, חסר במלאי או נקרא אחרת.
3. סווג: איות/מילה נרדפת, מוצר קיים שלא נמצא, חסר במלאי, לא נמכר בחנות. תן תיקון מדויק לכל אחד ואת נפח החיפושים שהוא מציל.`,
  },
  {
    name: 'cart_abandonment',
    title: 'עגלות נטושות',
    description: 'Where carts are abandoned, which products are left behind and what to do about it.',
    arguments: [{ name: 'days', required: false }],
    prompt: ({ days = 14 } = {}) => `נתח נטישת עגלות ב-${days} ימים.
1. cart עם days=${days}.
2. orders להשוואה: אילו מוצרים נוספים לעגלה הרבה אבל נקנים מעט.
3. פתח 3 מסעות של קונים שנטשו (shopper_journey) כדי להבין איפה נעצרו.
4. המלץ: מוצרים לבדוק (מחיר, משלוח, מלאי), שלב במשפך לטפל בו, והאם שווה הודעת עגלה נטושה.`,
  },
  {
    name: 'concierge_review',
    title: 'בדיקת הצ\'אטבוט',
    description: 'Read real concierge conversations, find where it helped and where it failed, and propose fixes.',
    arguments: [{ name: 'days', required: false }],
    prompt: ({ days = 7 } = {}) => `בדוק את הקונסיירז' ב-${days} ימים.
1. concierge עם days=${days}.
2. concierge_conversations, 20 שיחות, כולל כאלה שנפתחו בגלל no_results ו-out_of_stock.
3. לשיחות עם המשך, בדוק shopper_journey: האם הקונה לחץ, הוסיף לעגלה או קנה.
4. דווח: אחוז מענה, עלות, איפה עזר (עם דוגמה), איפה נכשל (עם ציטוט קצר), ומה לשנות.`,
  },
  {
    name: 'category_review',
    title: 'ביצועי קטגוריות',
    description: 'Which categories earn, which get attention but do not convert, and where to act.',
    arguments: [{ name: 'days', required: false }],
    prompt: ({ days = 30 } = {}) => `נתח קטגוריות ב-${days} ימים.
1. categories עם days=${days} ו-limit=25.
2. זהה קטגוריות עם הרבה קליקים ומעט הוספות לעגלה, ולהפך.
3. לשתי הקטגוריות הבעייתיות: product_lookup על המוצרים המובילים (מלאי, מחיר, מבצע).
4. המלץ על פעולת מרצ'נדייזינג לכל קטגוריה.`,
  },
  {
    name: 'campaign_plan',
    title: 'תכנון קמפיין',
    description: 'Plan a promotion from what shoppers search, add to cart and buy.',
    arguments: [{ name: 'goal', description: 'What the campaign is for', required: false }],
    prompt: ({ goal = 'הגדלת הכנסה בשבועיים הקרובים' } = {}) => `תכנן קמפיין. מטרה: ${goal}.
1. store_snapshot עם days=30, search, cart ו-orders.
2. מצא ביקוש לא ממומש: חיפושים פופולריים עם המרה נמוכה, מוצרים שננטשים בעגלה, קטגוריות בעלייה.
3. הצע קמפיין אחד: מוצרים, הצעה, איפה באתר (חיפוש, צ'אט, קטגוריה), ואיך נמדוד הצלחה.`,
  },
];

export function skillMessages(name, args = {}) {
  const skill = SKILLS.find((s) => s.name === name);
  if (!skill) throw new Error(`Unknown skill: ${name}`);
  return [{ role: 'user', content: { type: 'text', text: `${AGENT_GUIDE}\n\n${skill.prompt(args)}` } }];
}
