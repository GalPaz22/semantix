// The dashboard's store agent: the same tools the MCP exposes, with the store
// snapshot already in context so it knows the whole site before the first question.
import { GoogleGenAI } from '@google/genai';
import { TOOL_LIST, runStoreTool } from './registry.js';
import { AGENT_GUIDE, SKILLS } from './skills.js';

export const AGENT_MODEL = process.env.STORE_AGENT_MODEL || 'gemini-3.8-flash';
const MAX_ROUNDS = 10;
// Vercel stops the function at 60 s: past this point the agent answers with what it has.
const TOOL_BUDGET_MS = 40000;

let ai = null;
function client() {
  const key = process.env.GOOGLE_AI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) throw new Error('GOOGLE_AI_API_KEY is not set');
  if (!ai) ai = new GoogleGenAI({ apiKey: key });
  return ai;
}

const declarations = TOOL_LIST.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.inputSchema }));

export function systemFor(dbName, snapshot) {
  return `${AGENT_GUIDE}

החנות: ${dbName}. תאריך: ${new Date().toISOString().slice(0, 10)}.
תמונת מצב של 7 הימים האחרונים בכל השכבות (כבר טעונה, אין צורך לקרוא שוב ל-store_snapshot לאותה תקופה):
${JSON.stringify(snapshot)}`;
}

export function skillPrompt(name, args) {
  const skill = SKILLS.find((s) => s.name === name);
  return skill ? skill.prompt(args || {}) : null;
}

// Yields { type: 'tool', name, args } and { type: 'text', text } events.
export async function* runStoreAgent({ db, dbName, snapshot, messages }) {
  const contents = messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const config = {
    systemInstruction: systemFor(dbName, snapshot),
    tools: [{ functionDeclarations: declarations }],
    thinkingConfig: { thinkingLevel: 'LOW' },
  };
  let wrote = false;
  const started = Date.now();
  let wrapped = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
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
    if (!calls.length) {
      if (!wrote) yield { type: 'text', text: 'לא הצלחתי להפיק תשובה. נסה לנסח מחדש.' };
      return;
    }
    if (!wrapped && Date.now() - started > TOOL_BUDGET_MS) {
      wrapped = true;
      contents.push({ role: 'user', parts: calls.map((call) => ({ functionResponse: { name: call.name, response: { error: 'Time budget reached. Do not call more tools; answer now from the data you already have, and say what you did not get to check.' } } })) });
      config.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
      continue;
    }
    const responses = [];
    for (const call of calls) {
      yield { type: 'tool', name: call.name, args: call.args || {} };
      let response;
      try { response = { result: await runStoreTool(db, call.name, call.args || {}) }; }
      catch (err) { response = { error: err.message }; }
      responses.push({ functionResponse: { name: call.name, response } });
    }
    contents.push({ role: 'user', parts: responses });
  }
  yield { type: 'text', text: '\n\n(עצרתי אחרי 10 צעדים. חדד את השאלה כדי שאמשיך.)' };
}
