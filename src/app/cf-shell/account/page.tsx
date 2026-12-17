import type { Metadata } from "next";
import { AccountShell } from "@/components/shells/ClientShells";

export const dynamic = "force-static";
export const metadata: Metadata = { robots: { index: false, follow: false } };
export default function Page() { return <AccountShell />; }
