// Who may see which store: the admin any store, everyone else only the store
// their own user record is assigned to (never a store named by the browser).
import clientPromise from '../mongodb.js';
import { getDashboardStoreBySession } from '../getDashboardStoreBySession.js';
import { customerDashboardAccess, ANALYTICS_ONLY_MESSAGE } from '../customer-dashboard-access.js';

export const ADMIN_EMAIL = 'galpaz2210@gmail.com';
export const BRAIN_OPEN_TO_STORES = false;
export const isAdminSession = (session) => session?.user?.email?.toLowerCase() === ADMIN_EMAIL;

export async function resolveBrainStore(session, requestedDb) {
  const email = session?.user?.email?.toLowerCase();
  if (!email) return { error: 'Unauthorized', status: 401 };
  const client = await clientPromise;
  const usersDb = client.db('users');
  if (email === ADMIN_EMAIL) {
    const own = await getDashboardStoreBySession(usersDb, session.user).catch(() => null);
    const dbName = (typeof requestedDb === 'string' && requestedDb.trim()) || own?.dbName;
    if (!dbName || !/^[\w-]{1,64}$/.test(dbName)) return { error: 'Missing dbName', status: 400 };
    return { client, usersDb, dbName, isAdmin: true, email };
  }
  // The store brain is admin-only for now; store users keep the client dashboard.
  if (!BRAIN_OPEN_TO_STORES) return { error: 'Admin only', status: 403 };
  const store = await getDashboardStoreBySession(usersDb, session.user);
  if (!store?.dbName) return { error: 'No store is assigned to this account', status: 403 };
  // Stores running a search experiment see its analytics only, here as in the client dashboard.
  if (customerDashboardAccess(store.dbName).mode === 'analytics-only') return { error: ANALYTICS_ONLY_MESSAGE, status: 423 };
  return { client, usersDb, dbName: store.dbName, isAdmin: false, email };
}
