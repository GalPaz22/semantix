"use client";

import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import StoreBrain from "../../components/store-brain/StoreBrain";

const ADMIN_EMAIL = "galpaz2210@gmail.com";

export default function StoreBrainPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const isAdmin = session?.user?.email?.toLowerCase() === ADMIN_EMAIL;
  useEffect(() => {
    if (status === "unauthenticated") router.replace("/login");
    // Store users keep the client dashboard; the store brain is admin-only for now.
    else if (status === "authenticated" && !isAdmin) router.replace("/dashboard/client");
  }, [status, isAdmin, router]);
  if (status !== "authenticated" || !isAdmin) return <div style={{ minHeight: "100vh", background: "#f6f7f9" }} />;
  return <StoreBrain session={session} />;
}
