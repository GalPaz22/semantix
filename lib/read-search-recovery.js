import { getSearchRecoverySnapshot } from './dashboard-search-recovery.js';

export const RECOVERY_ID = 'search-recovery-2026-12-24';

// dbName is the store resolved by the authenticated dashboard route. Keep the
// previous dated card available if this optional snapshot is unavailable.
export async function readSearchRecovery(client, dbName) {
  const previous = getSearchRecoverySnapshot(dbName);
  if (!previous) return null;
  try {
    const saved = await client.db(dbName).collection('dashboard_snapshots').findOne(
      { _id: RECOVERY_ID, 'report.dbName': dbName },
      { projection: { _id: 0, report: 1 }, maxTimeMS: 3000 },
    );
    const report = saved?.report;
    if (report?.dbName !== dbName || report.currency !== previous.currency ||
        report.comparison !== previous.comparison || report.incrementalRevenue !== null ||
        !(Date.parse(report.window?.observedUntil) > Date.parse(previous.window.observedUntil)) ||
        !['amount', 'orders', 'queryCount', 'matchedOrderLines'].every(key =>
          Number.isFinite(report[key]) && report[key] >= 0 &&
          Number.isFinite(report.attributed?.[key]) && report[key] <= report.attributed[key]) ||
        (previous.evidence && (!Array.isArray(report.evidence) || !report.breakdown || !report.nativeCheck?.checkedAt))) {
      return previous;
    }
    return report;
  } catch {
    console.warn('[dashboard] Search recovery snapshot unavailable for', dbName);
    return previous;
  }
}
