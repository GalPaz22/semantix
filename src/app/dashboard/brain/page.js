"use client";

import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import StoreBrain from "../../components/store-brain/StoreBrain";
import { fontVars } from "../../components/store-brain/fonts";

export default function StoreBrainPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  useEffect(() => { if (status === "unauthenticated") router.replace("/login"); }, [status, router]);
  if (status !== "authenticated") return <div style={{ minHeight: "100vh", background: "#12110f" }} />;
  return <StoreBrain session={session} fontClass={fontVars} />;
}
