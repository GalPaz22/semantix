"use client";

// The dashboard tab of the store brain: the same newsroom, embedded.
import StoreBrain from "./store-brain/StoreBrain";

export default function StoreBrainPanel({ session }) {
  return <StoreBrain session={session} embedded />;
}
