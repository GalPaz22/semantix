"use client";

import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import StoreBrain from "../../components/store-brain/StoreBrain";

export default function StoreBrainPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  useEffect(() => { if (status === "unauthenticated") router.replace("/login"); }, [status, router]);
  if (status !== "authenticated") return <div style={{ minHeight: "100vh", background: "#f6f7f9" }} />;
  return <StoreBrain session={session} />;
}
