export function summarize(rows) {
  const terms = new Map();
  let total = 0, complex = 0;
  for (const row of rows) {
    const query = row.query.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!query) continue;
    total += row.count;
    complex += row.complex;
    const term = terms.get(query) || { query, count: 0, complex: 0 };
    term.count += row.count;
    term.complex += row.complex;
    terms.set(query, term);
  }
  return { total, complex, unique: terms.size, top: [...terms.values()].sort((a,b) => b.count - a.count).slice(0, 25) };
}

export async function carmellaReport(client, days) {
  const db = client.db('carmella');
  const window = { $gte: new Date(Date.now() - days * 86400000), $lte: new Date() };
  const [rows, misses] = await Promise.all([
    db.collection('queries').aggregate([
      { $match: { timestamp: window, query: { $type: 'string' } } },
      { $group: {
        _id: { query: '$query', arm: '$ab_tests.semantix_takeover' },
        count: { $sum: 1 }, complex: { $sum: { $cond: [{ $in: ['$isComplex', [true, 'true']] }, 1, 0] } }
      } },
      { $project: { _id: 0, query: '$_id.query', arm: '$_id.arm', count: 1, complex: 1 } }
    ], { maxTimeMS: 15000 }).toArray(),
    db.collection('zero_searches').find({ last_seen: window, query: { $type: 'string' } },
      { projection: { _id: 0, query: 1, last_seen: 1 }, maxTimeMS: 5000 }).sort({ last_seen: -1 }).limit(10).toArray()
  ]);
  const arms = ['native', 'semantix'].map(key => summarize(rows.filter(r => r.arm === key)));
  return { ...summarize(rows), arms, misses };
}
