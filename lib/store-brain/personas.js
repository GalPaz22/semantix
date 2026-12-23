// Buyer personas: the store's category groups merged into the audiences a
// marketer would name ("runners", "replacement and accessory buyers"), each with
// one sentence on who they are and one marketing action. The model only names
// and groups; every number on a persona is computed from its real orders.
// A plan is kept per store for a week in store_brain_personas, so names stay put.
import { GoogleGenAI } from '@google/genai';
import { AGENT_MODEL } from './agent.js';
import { FIXED_PERSONAS } from './garmin-personas.js';

const WEEK = 7 * 86400000;
const memory = new Map();
let ai = null;
const client = () => {
  const key = process.env.GOOGLE_AI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) throw new Error('GOOGLE_AI_API_KEY is not set');
  return (ai ||= new GoogleGenAI({ apiKey: key }));
};

const SCHEMA = {
  type: 'object',
  properties: {
    personas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' }, who: { type: 'string' }, action: { type: 'string' },
          groups: { type: 'array', items: { type: 'string' } },
        },
        required: ['name', 'who', 'action', 'groups'],
      },
    },
  },
  required: ['personas'],
};

function prompt(dbName, groups) {
  return `אתה אסטרטג שיווק של חנות אונליין (${dbName}). לפניך קבוצות של הזמנות ששולמו ב-90 הימים האחרונים, לפי הקטגוריה של המוצר העיקרי בהזמנה, עם מה שקנו ואיך קנו.

בנה מהן 5 עד 8 פרסונות של קונים: קהלים אמיתיים שמשווק היה מכיר, לפי מי הקונה ולמה הוא קונה, לא לפי שם הקטגוריה. למשל "הרצים", "מתחדשים בשעון לייפסטייל", "קוני ההחלפה והאביזרים", "מחפשי המתנה". מזג קבוצות שאותו אדם קונה (סדרות של אותו שימוש, אביזרים של אותו עולם). קבוצה מופיעה בפרסונה אחת לכל היותר. קבוצות קטנות שלא מתאימות לשום פרסונה אפשר להשאיר בחוץ.

כללי אמת:
- תאר רק מה שהנתונים מראים: מה קנו (לפי top ושמות הקבוצות) ואיך קנו (לפי המספרים). אל תמציא פרטי מוצר, מניעים או התנהגויות שאין להם בסיס בנתונים (למשל "מתלבטים לגבי צבעים", "מתייעצים עם שירות הלקוחות"), ואל תוסיף למוצר רכיבים שלא כתובים בשמו. אם לא ברור מה המוצר, תאר אותו במילים של שם המוצר.
- ערך null אומר שאין מדידה: אל תסיק ממנו כלום (למשל אל תכתוב "מחליטים מהר" כש-same_day הוא null).
- "מחליטים מהר" רק כש-same_day גבוה, "מתלבטים" רק כש-over_week גבוה יחסית לשאר, "מחפשים באתר" רק כש-searched גבוה יחסית לשאר.

- אל תייחס לקונים מצב רפואי או נפשי, אבחנה, נכות, מקצוע או שירות צבאי, גם אם המוצר מרמז עליהם. תאר את המוצר ואת דרך הקנייה בלבד.

לכל פרסונה:
- name: שם קצר ואנושי בעברית, 2 עד 4 מילים, בלי שמות מותגים אלא אם אין דרך אחרת. שם ייחודי שמבדיל את הפרסונה מהאחרות.
- who: משפט אחד: מי הם, מה הם מחפשים ואיך הם קונים (מהר או מתלבטים, מחפשים באתר, שואלים את הצ'אט, חוזרים). בלי מספרים.
- action: פעולה שיווקית אחת, קונקרטית, שמתאימה לדרך שבה הם קונים: ערוץ (רימרקטינג, מייל, קמפיין בגוגל או במטא, דף נחיתה, באנדל, הצ'אט באתר, החיפוש באתר), מה מציגים ומתי. משפט אחד או שניים. בלי מספרים ובלי הבטחות לתוצאה.
- groups: השמות המדויקים של הקבוצות שבפרסונה, כפי שהם מופיעים למטה.

הקבוצות (orders = הזמנות, share = אחוז מההזמנות, median = הזמנה חציונית בש"ח, same_day/over_week = אחוז שקנו באותו יום / אחרי יותר משבוע מהצעד הראשון, searched/chat/repeat = אחוז קונים שחיפשו / שאלו את הצ'אט / חזרו לקנות, top = המוצרים הנפוצים):
${JSON.stringify(groups)}`;
}

// Screens and agents read the saved plan only (generate false); the personas route
// generates it, because the model can take from 15 s to over a minute.
export async function personaPlan(db, dbName, groups, { now = Date.now(), force = false, generate = false } = {}) {
  if (FIXED_PERSONAS[dbName]) return { at: new Date(now), personas: FIXED_PERSONAS[dbName], fixed: true, stale: false };
  const names = new Set(groups.map((g) => g.group));
  const mainOrders = groups.slice(0, 12).reduce((s, g) => s + g.orders, 0);
  const covers = (plan) => {
    const planned = new Set(plan.personas.flatMap((p) => p.groups));
    return groups.slice(0, 12).filter((g) => planned.has(g.group) || plan.left_out?.includes(g.group)).reduce((s, g) => s + g.orders, 0) >= mainOrders * 0.9;
  };
  const col = db.collection('store_brain_personas');
  if (!force) {
    let plan = memory.get(dbName);
    if (!plan) { plan = await col.findOne({ _id: 'plan' }).catch(() => null); if (plan) memory.set(dbName, plan); }
    const fresh = plan && now - new Date(plan.at).getTime() < WEEK && covers(plan);
    if (fresh) return { ...plan, stale: false };
    if (plan && !generate) return { ...plan, stale: true };
  }
  if (!generate) { const e = new Error('no saved plan yet'); e.pending = true; throw e; }
  const res = await Promise.race([client().models.generateContent({
    model: AGENT_MODEL,
    contents: [{ role: 'user', parts: [{ text: prompt(dbName, groups) }] }],
    config: { responseMimeType: 'application/json', responseSchema: SCHEMA, thinkingConfig: { thinkingLevel: 'MINIMAL' } },
  }), new Promise((_, no) => setTimeout(() => no(new Error('model timeout')), 52000))]);
  const text = (res.candidates?.[0]?.content?.parts || []).filter((x) => typeof x.text === 'string' && !x.thought).map((x) => x.text).join('');
  const parsed = JSON.parse(text || res.text);
  const used = new Set();
  const personas = (parsed.personas || []).map((p) => ({
    name: String(p.name || '').trim(), who: String(p.who || '').trim(), action: String(p.action || '').trim(),
    groups: (p.groups || []).filter((g) => names.has(g) && !used.has(g) && used.add(g)),
  })).filter((p) => p.name && p.groups.length);
  if (!personas.length) throw new Error('no personas');
  const plan = { _id: 'plan', at: new Date(now), model: AGENT_MODEL, personas, left_out: groups.map((g) => g.group).filter((g) => !used.has(g)) };
  memory.set(dbName, plan);
  plan.stale = false;
  await col.replaceOne({ _id: 'plan' }, plan, { upsert: true }).catch(() => {});
  return plan;
}
