"use client";

// The dashboard tab of the store brain: the same newsroom, embedded.
import StoreBrain from "./store-brain/StoreBrain";
import { fontVars } from "./store-brain/fonts";

export default function StoreBrainPanel({ session }) {
  return <StoreBrain session={session} embedded fontClass={fontVars} />;
}
