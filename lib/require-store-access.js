import { getServerSession } from "next-auth/next";
import { NextResponse } from "next/server";
import { authOptions } from "../src/app/api/auth/[...nextauth]/route";
import clientPromise from "./mongodb";
import { getDashboardStoreBySession } from "./getDashboardStoreBySession.js";

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || "galpaz2210@gmail.com")
  .split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);

export function isAdminEmail(email) {
  return ADMIN_EMAILS.includes(String(email || "").toLowerCase());
}

/**
 * Signed-in user who owns `dbName` (or an admin). Returns { session } or
 * { error } where error is the response to send.
 * opts.adminOnly: only admins pass. opts.dbName omitted: any signed-in user.
 */
export async function requireStoreAccess(dbName, opts = {}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (isAdminEmail(session.user.email)) return { session, admin: true };
  if (opts.adminOnly) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  if (dbName === undefined) return { session };
  const client = await clientPromise;
  const store = await getDashboardStoreBySession(client.db("users"), session.user);
  if (!store || store.dbName !== dbName) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { session, store };
}
