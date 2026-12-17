import type { Metadata } from "next";
import { VerifyShell } from "@/components/shells/ClientShells";

export const metadata: Metadata = { robots: { index: false, follow: false } };
export default function Page() { return <VerifyShell />; }
