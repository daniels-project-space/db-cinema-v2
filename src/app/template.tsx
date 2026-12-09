"use client";

import { usePathname } from "next/navigation";

export default function Template({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  // The homepage film has its own entrance. Let the poster and links paint with the shell.
  if (pathname === "/") return children;

  return (
    <>
      <div className="letterbox-bar top" aria-hidden />
      <div className="letterbox-bar bottom" aria-hidden />
      <div className="page-in">{children}</div>
    </>
  );
}
