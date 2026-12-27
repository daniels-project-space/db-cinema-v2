"use client";

import { Component, type ReactNode } from "react";
import { reportClientError } from "@/lib/reportClientError";

/** A crashing floating widget (chat, Gaffer) disappears instead of blanking the page. */
export class WidgetErrorBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    reportClientError("widget", error, { label: this.props.name });
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
