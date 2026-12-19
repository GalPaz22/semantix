// The store brain's agents. Every desk runs the same loop with its own tools and
// mission; the editor-in-chief (home desk) has one extra tool, consult_desks, that
// sends questions to several desks at once and writes one answer from theirs.
// All of it must finish inside Vercel's 60 s, so every loop has a time budget.
import { GoogleGenAI } from '@google/genai';
import { TOOL_LIST, runStoreTool } from './registry.js';
import { AGENT_GUIDE, SKILLS } from './skills.js';
import { DESKS, SPECIALISTS, deskById } from './desks.js';
import { loadScreen } from './screen.js';

export const AGENT_MODEL = process.env.STORE_AGENT_MODEL || 'gemini-3.8-flash';

let ai = null;
function client() {
  const key = process.env.GOOGLE_AI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) throw new Error('GOOGLE_AI_API_KEY is not set');
  if (!ai) ai = new GoogleGenAI({ apiKey: key });
  return ai;
}

// Tools that change the store. A read-only run (an MCP token without write scope)
// takes them away from every desk, so the agents can only read and advise.
// (A function, not a constant: registry.js and this file import each other.)
export const writeTools = () => TOOL_LIST.filter((t) => t.write).map((t) => t.name);
const toolsOf = (desk, readOnly) => { if (!readOnly) return desk.tools; const w = writeTools(); return desk.tools.filter((n) => !w.includes(n)); };

const declarationsFor = (names) => TOOL_LIST.filter((t) => names.includes(t.name)).map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.inputSchema }));

const CONSULT = {
  name: 'consult_desks',
  description: `Ask one to three specialist desks a precise question each. They run in parallel on their own data and return written answers. Desks: ${SPECIALISTS.map((d) => `${d.id} = ${d.name}: ${d.tagline}`).join(' | ')}`,
  parametersJsonSchema: {
    type: 'object',
    properties: { assignments: { type: 'array', items: { type: 'object', properties: { desk: { type: 'string', enum: SPECIALISTS.map((d) => d.id) }, question: { type: 'string' } }, required: ['desk', 'question'] } } },
    required: ['assignments'],
  },
};

function frontPage(snapshot) {
  if (!snapshot) return '';
  const { kpis, data_health: health, days } = snapshot;
  return `\nעמוד ראשי של ${days} הימים האחרונים (כבר טעון, אל תקרא שוב לאותה תקופה):\n${JSON.stringify({ kpis, data_health: health && { score: health.score, grade: health.grade, checks: health.checks?.map((c) => ({ key: c.key, status: c.status, value: c.value })) } })}`;
}

export function systemFor(desk, dbName, snapshot, screen) {
  const base = `${AGENT_GUIDE}\n\nהחנות: ${dbName}. תאריך: ${new Date().toISOString().slice(0, 10)}.`;
  if (desk.orchestrator) {
    return `${base}
אתה ${desk.agent}. יש לך דסקים מתמחים: ${SPECIALISTS.map((d) => `${d.name} (${d.id})`).join(', ')}.
לשאלה רחבה או שנוגעת לכמה תחומים: קרא ל-consult_desks עם 1-3 דסקים ושאלה מדויקת לכל אחד, ואז כתוב תשובה אחת שמחברת את הממצאים לסדר עדיפויות, בלי לחזור על כל מה שכל דסק אמר. ציין בסוגריים מאיזה דסק הגיע כל ממצא, בשם העברי של הדסק (למשל: דסק עגלות), אף פעם לא במזהה האנגלי.
לשאלה פשוטה שהעמוד הראשי עונה עליה, ענה ישר בלי דסקים.${frontPage(snapshot)}`;
  }
  const own = screen && Object.keys(screen).length ? `\nהנתונים של הדסק שלך ל-7 הימים האחרונים (כבר טעונים, אל תקרא שוב לאותם כלים לאותה תקופה; השתמש בכלים רק להעמקה: מוצר מסוים, מסע של קונה, תקופה אחרת):\n${JSON.stringify(screen).slice(0, 30000)}` : '';
  return `${base}\nאתה ${desk.agent} (דסק "${desk.name}"). ${desk.mission}${frontPage(snapshot)}${own}`;
}

// One agent loop. Yields { type: 'tool' | 'text' | 'delegate' | 'desk_done', … }.
async function* loop({ db, desk, dbName, snapshot, messages, budgetMs, maxRounds, depth = 0, usersDb, by, readOnly = false, platformOk = false }) {
  const screen = desk.orchestrator ? null : await loadScreen(db, dbName, desk, 7, { usersDb }).catch(() => null);
  const contents = messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const deskTools = toolsOf(desk, readOnly).filter((n) => platformOk || !TOOL_LIST.find((t) => t.name === n)?.platform);
  const declarations = declarationsFor(deskTools);
  if (desk.orchestrator && depth === 0) declarations.push(CONSULT);
  const readOnlyNote = readOnly ? '\n\nבשיחה הזאת אין לך כלים שמשנים את החנות: אל תנסה לפעול, תאר מה היית עושה ולמה.' : '';
  const config = { systemInstruction: systemFor(desk, dbName, snapshot, screen) + readOnlyNote, tools: [{ functionDeclarations: declarations }], thinkingConfig: { thinkingLevel: 'LOW' } };
  const started = Date.now();
  let wrote = false;
  let wrapped = false;
  for (let round = 0; round < maxRounds; round++) {
    const stream = await client().models.generateContentStream({ model: AGENT_MODEL, contents, config });
    const modelParts = [];
    const calls = [];
    let text = '';
    for await (const chunk of stream) {
      for (const part of chunk.candidates?.[0]?.content?.parts || []) {
        if (part.functionCall) { calls.push(part.functionCall); modelParts.push(part); }
        else if (typeof part.text === 'string' && part.text && !part.thought) { text += part.text; wrote = true; yield { type: 'text', text: part.text }; }
        else if (part.thoughtSignature) modelParts.push(part);
      }
    }
    if (text) modelParts.unshift({ text });
    if (modelParts.length) contents.push({ role: 'model', parts: modelParts });
    if (!calls.length) { if (!wrote) yield { type: 'text', text: 'לא הצלחתי להפיק תשובה. נסה לנסח מחדש.' }; return; }
    if (!wrapped && (Date.now() - started > budgetMs || round >= maxRounds - 2)) {
      wrapped = true;
      contents.push({ role: 'user', parts: calls.map((c) => ({ functionResponse: { name: c.name, response: { error: 'Time budget reached. Do not call more tools; answer now from what you have and say what you did not get to check.' } } })) });
      config.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
      continue;
    }
    const responses = [];
    for (const call of calls) {
      if (call.name === 'consult_desks') {
        const assignments = (call.args?.assignments || []).filter((a) => deskById(a.desk) && !deskById(a.desk).orchestrator).slice(0, 3);
        for (const a of assignments) yield { type: 'delegate', desk: a.desk, question: a.question };
        const answers = await Promise.all(assignments.map(async (a) => {
          const sub = deskById(a.desk);
          let answer = '';
          const tools = [];
          try {
            for await (const ev of loop({ db, desk: sub, dbName, snapshot, messages: [{ role: 'user', content: `${a.question}\n\n(שאלה מהעורך הראשי: ענה בקצרה, עד 8 שורות, עם המספרים והמוצרים החשובים בלבד.)` }], budgetMs: 9000, maxRounds: 3, depth: depth + 1, usersDb, by: by ? `${by}>${a.desk}` : undefined, readOnly, platformOk })) {
              if (ev.type === 'text') answer += ev.text; else if (ev.type === 'tool') tools.push(ev.name);
            }
          } catch (err) { answer = `שגיאה בדסק: ${err.message}`; }
          return { desk: a.desk, name: sub.name, question: a.question, tools, answer };
        }));
        for (const a of answers) yield { type: 'desk_done', desk: a.desk, tools: a.tools, answer: a.answer };
        responses.push({ functionResponse: { name: call.name, response: { result: answers.map(({ desk, name, question, answer }) => ({ desk, name, question, answer })) } } });
        continue;
      }
      yield { type: 'tool', name: call.name, args: call.args || {} };
      // Data tools of one round run together; the slot keeps the model's order.
      responses.push((async () => {
        if (!deskTools.includes(call.name)) return { functionResponse: { name: call.name, response: { error: `${call.name} is not a tool of this desk` } } };
        try { return { functionResponse: { name: call.name, response: { result: await runStoreTool(db, call.name, call.args || {}, { usersDb, dbName, by: by || desk.id, platformOk }) } } }; }
        catch (err) { return { functionResponse: { name: call.name, response: { error: err.message } } }; }
      })());
    }
    contents.push({ role: 'user', parts: await Promise.all(responses) });
  }
  yield { type: 'text', text: '\n\n(עצרתי כאן. חדד את השאלה כדי שאמשיך.)' };
}

export async function* runDesk({ db, deskId = 'home', dbName, snapshot, messages, usersDb, by, readOnly = false, platformOk = false }) {
  const desk = deskById(deskId) || DESKS[0];
  yield* loop({ db, desk, dbName, snapshot, messages, usersDb, by, readOnly, platformOk, budgetMs: desk.orchestrator ? 26000 : 36000, maxRounds: desk.orchestrator ? 5 : 8 });
}

// The old single agent is now the home desk.
export const runStoreAgent = ({ db, dbName, snapshot, messages }) => runDesk({ db, deskId: 'home', dbName, snapshot, messages });

export function skillPrompt(name, args) {
  const skill = SKILLS.find((s) => s.name === name);
  return skill ? skill.prompt(args || {}) : null;
}
