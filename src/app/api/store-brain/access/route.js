// What the signed-in user may open in the store brain: their store, its workspace
// policy (analytics-only stores, locked chatbot) and optional features.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import clientPromise from '/lib/mongodb';
import { getDashboardStoreBySession } from '/lib/getDashboardStoreBySession';
import { ADMIN_EMAIL } from '/lib/store-brain/access';
import { customerDashboardAccess } from '/lib/customer-dashboard-access';
import { profilesEnabled } from '/lib/dashboard-profiles';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email?.toLowerCase();
  if (!email) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const isAdmin = email === ADMIN_EMAIL;
  const asked = new URL(request.url).searchParams.get('dbName');
  const usersDb = (await clientPromise).db('users');
  const dbName = isAdmin && asked && /^[\w-]{1,64}$/.test(asked) ? asked : (await getDashboardStoreBySession(usersDb, session.user).catch(() => null))?.dbName;
  if (!dbName) return Response.json({ error: isAdmin ? 'Missing dbName' : 'No store is assigned to this account' }, { status: isAdmin ? 400 : 403 });
  // The admin sees every tool; a store user gets the same policy as the old client dashboard.
  const access = isAdmin ? { mode: 'standard' } : customerDashboardAccess(dbName);
  return Response.json({
    dbName, isAdmin, access,
    features: { profiles: profilesEnabled(dbName), journeys: dbName === 'garmin' },
  }, { headers: { 'cache-control': 'private, no-store' } });
}
