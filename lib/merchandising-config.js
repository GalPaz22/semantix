export const merchandisingTerm = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();

export const merchandisingProductLimit = rule => rule?.ruleId ? 50 : 20;

export function normalizeMerchandisingRules(input) {
  if (!Array.isArray(input) || input.length > 100) throw new Error('אפשר לשמור עד 100 כללי סידור');
  const termsSeen = new Set(), ruleIds = new Set();
  return input.map(rule => {
    if (!rule || typeof rule.query !== 'string' || rule.query.length > 2000) throw new Error('לכל כלל נדרש ביטוי חיפוש תקין');
    const terms = [...new Set(rule.query.split(',').map(merchandisingTerm).filter(Boolean))];
    if (!terms.length || terms.length > 20 || terms.some(term => term.length > 200)) throw new Error('יש להוסיף עד 20 ביטויים לכל כלל, עד 200 תווים לביטוי');
    const ruleId = rule.ruleId;
    if (ruleId != null && (typeof ruleId !== 'string' || !/^[a-f\d]{24}$/i.test(ruleId))) throw new Error('מזהה הכלל אינו תקין');
    if (ruleId && ruleIds.has(ruleId)) throw new Error('אותו כלל מופיע יותר מפעם אחת');
    if (ruleId) ruleIds.add(ruleId);
    for (const term of terms) {
      const key = `${ruleId ? 'exact' : 'contains'}:${term}`;
      if (termsSeen.has(key)) throw new Error(`הביטוי ״${term}״ כבר מופיע בכלל אחר`);
      termsSeen.add(key);
    }
    if (!Array.isArray(rule.productIds) || rule.productIds.length > merchandisingProductLimit(rule) || rule.productIds.some(id => typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id))) throw new Error(`יש לבחור עד ${merchandisingProductLimit(rule)} מוצרים מהקטלוג לכל כלל`);
    if (typeof rule.enabled !== 'boolean') throw new Error('נדרש מצב הפעלה מפורש לכל כלל');
    const excluded = rule.excludedProductIds || [];
    if (!Array.isArray(excluded) || excluded.length > 100 || excluded.some(id => typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) || excluded.length && !ruleId) throw new Error('הסתרה משאילתה דורשת כלל מדויק ומוצרים מהחנות');
    return { ...(excluded.length ? {excludedProductIds:[...new Set(excluded.map(id=>id.toLowerCase()))]} : {}), query: terms.join(', '), productIds: [...new Set(rule.productIds.map(id => id.toLowerCase()))], enabled: rule.enabled, ...(ruleId ? { ruleId, matchType: 'exact' } : {}) };
  });
}
