"use client";
import { motion } from "motion/react";

/** A short fade between pages. Opacity only, so diagrams measure correctly. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <motion.div className="h-full" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }}>{children}</motion.div>;
}
