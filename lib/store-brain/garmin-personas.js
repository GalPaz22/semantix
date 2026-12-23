// Garmin's buyer avatars. Fixed groups instead of the model's weekly grouping, so an avatar means the same thing
// every time it is opened. The texts say only what the orders show (checked 23.12.2026 on 3,288 paid orders); every
// figure on the card is computed live. No text claims an occupation or a medical condition: we do not know them.
export const FAMILIES = { plan: 'תוכניות NeuroBrave', watch: 'שעונים וציוד' };

export const GARMIN_PERSONAS = [
  {
    name: 'תוכנית עם שעון ריצה', family: 'plan', groups: ['NeuroBrave עם Forerunner'],
    who: 'בוחרים תוכנית טיפולים שמגיעה עם Forerunner, רובם את ה-Forerunner 970. נכנסים ישר לדף NeuroBrave, כמעט לא מחפשים באתר, ומשווים דגמים בתוך הדף.',
    action: 'טבלת השוואה קצרה בראש דף NeuroBrave: מה מקבלים בכל רמת תוכנית ועם איזה שעון.',
  },
  {
    name: 'תוכנית עם שעון ליומיום', family: 'plan', groups: ['NeuroBrave עם Venu', 'NeuroBrave עם vívoactive', 'NeuroBrave עם Lily'],
    who: 'בוחרים תוכנית עם שעון ליומיום, Venu או vívoactive. רובם לוקחים תוכנית בסיסית, עם או בלי קליניקה.',
    action: 'להציג ליד התוכנית הבסיסית מה מוסיפה הקליניקה ומה הפרש המחיר, לפני ההוספה לעגלה.',
  },
  {
    name: 'תוכנית עם fēnix', family: 'plan', groups: ['NeuroBrave עם fēnix'],
    who: 'בוחרים תוכנית מתקדמת או מורחבת עם שעון fēnix. זו הקבוצה עם ההכנסה הגבוהה ביותר, ורובם חוזרים לאתר לפני שהם משלמים.',
    action: 'תזכורת למי שראה תוכנית עם fēnix ויצא בלי לקנות, עם הדגם שבו צפה וקישור ישיר לקופה.',
  },
  {
    name: 'תוכנית עם שעון טקטי', family: 'plan', groups: ['NeuroBrave עם tactix', 'NeuroBrave עם Instinct'],
    who: 'בוחרים תוכנית עם שעון קשוח: tactix בתוכנית המלאה או Instinct בתוכנית הבסיסית.',
    action: 'סינון "שעון טקטי" בדף NeuroBrave, שמציג את tactix ו-Instinct זה ליד זה.',
  },
  {
    name: 'תוכנית בלי שעון', family: 'plan', groups: ['NeuroBrave ללא סנסור', 'NeuroBrave אחר'],
    who: 'רובם קונים את החבילה שמיועדת למי שכבר יש לו סנסור. מקצתם בוחרים תוכנית עם צמיד או רצועת דופק במקום שעון.',
    action: 'להבליט את החבילה בראש דף NeuroBrave ובמייל למי שכבר קנה תוכנית עם שעון.',
  },
  {
    name: 'הרצים', family: 'watch', groups: ['GARMIN Forerunner', 'ציוד טריאתלון', 'רצועות דופק גרמין'],
    who: 'קונים שעוני Forerunner ורצועות דופק. מחפשים באתר הרבה יותר מקוני התוכניות, ומגיעים גם מגוגל ממומן.',
    action: 'להציע רצועת דופק בעגלה למי שמוסיף Forerunner.',
  },
  {
    name: 'סגנון ויומיום', family: 'watch', groups: ['GARMIN Venu', 'GARMIN Vivoactive', 'GARMIN Lily'],
    who: 'קונים Venu, vívoactive או Lily לשימוש יומיומי.',
    action: 'קמפיין גוגל לדפי הדגמים, עם השוואה בין Venu ל-vívoactive בדף עצמו.',
  },
  {
    name: 'שטח ואתגר', family: 'watch', groups: ['GARMIN Instinct', 'GARMIN Fenix', 'GARMIN Tactix', 'GARMIN ENDURO', 'GARMIN Quatix', 'GARMIN Descent', 'GARMIN MARQ', 'Inreach'],
    who: 'קונים Instinct או fēnix, ומקצתם tactix ודגמי קצה. מחפשים באתר ושואלים את הצ\'אט יותר מקוני התוכניות.',
    action: 'לפתוח את הצ\'אט בדפי Instinct ו-fēnix עם השוואה בין שני הדגמים.',
  },
  {
    name: 'מעקב בריאות', family: 'watch', groups: ['צמידי בריאות– ™CIRQA', '™CIRQA', 'מוצרי בריאות חכמים - ™INDEX', 'מד לחץ דם', 'Tanita', 'צמידי כושר - Vivo Smart', 'רצועות לצמידי בריאות'],
    who: 'קונים צמיד Cirqa, משקל INDEX או מד לחץ דם.',
    action: 'לחבר את Cirqa ואת משקל INDEX לחבילה אחת בדפי שני המוצרים.',
  },
  {
    name: 'אביזרים והחלפה', family: 'watch', groups: ['אביזרים לשעוני GARMIN', 'רצועות לשעון גרמין', 'Quickfit 26'],
    who: 'קונים מטען, רצועה או שירות איסוף לשעון שכבר יש להם. הזמנות קטנות, שמתחילות בדף מוצר או קטגוריה.',
    action: 'להציע רצועה מתאימה כשמוסיפים מטען לעגלה, לפי דגם השעון.',
  },
  {
    name: 'רוכבי אופניים', family: 'watch', groups: ['מחשבון אופניים', 'Tacx', 'Varia™', 'מדי וואטים', 'אביזרים לאופניים'],
    who: 'קונים מחשבון Edge, מוצרי Tacx ורדאר Varia.',
    action: 'להציג את רדאר Varia ואת מד הדופק בדפי מחשבוני Edge.',
  },
];
export const FIXED_PERSONAS = { garmin: GARMIN_PERSONAS };
