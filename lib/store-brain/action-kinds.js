// What an agent may propose (see actions.js). No imports, so the registry can
// describe the kinds without loading the code that runs them.
export const ACTION_KINDS = {
  meta_pause: { title: 'השהיית קמפיין במטא', connection: 'meta', needs: ['object_id'] },
  meta_resume: { title: 'הפעלת קמפיין במטא', connection: 'meta', needs: ['object_id'] },
  meta_budget: { title: 'שינוי תקציב יומי במטא', connection: 'meta', needs: ['object_id', 'daily_budget'] },
  meta_audience: { title: 'קהל מותאם במטא מפרסונה', connection: 'meta', needs: ['persona'] },
  flashy_flow: { title: 'הפעלת אוטומציה ב-Flashy לפרסונה', connection: 'flashy', needs: ['persona', 'event_name'] },
  flashy_test: { title: 'הודעת בדיקה מ-Flashy', connection: 'flashy', needs: ['channel', 'text'] },
};
