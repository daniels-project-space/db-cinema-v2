"use client";

import dynamic from "next/dynamic";
import { WidgetErrorBoundary } from "@/components/WidgetErrorBoundary";
// Side effect: capture beforeinstallprompt before the lazy chat loads.
import "@/lib/pwaInstallPrompt";

// Chat, Gaffer and voice are client-only and load after hydration, so their
// code stays out of every route's first-load bundle.
const BotBubble = dynamic(() => import("@/components/BotBubble").then(m => m.BotBubble), { ssr: false });
const GafferDock = dynamic(() => import("@/components/gaffer/GafferDock").then(m => m.GafferDock), { ssr: false });
const MicPermission = dynamic(() => import("@/components/gaffer/MicPermission").then(m => m.MicPermission), { ssr: false });

export function DeferredSiteWidgets() {
  return (
    <>
      <WidgetErrorBoundary name="BotBubble"><BotBubble /></WidgetErrorBoundary>
      <WidgetErrorBoundary name="GafferDock"><GafferDock /></WidgetErrorBoundary>
      <WidgetErrorBoundary name="MicPermission"><MicPermission /></WidgetErrorBoundary>
    </>
  );
}
