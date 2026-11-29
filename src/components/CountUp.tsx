"use client";

import { useEffect, useRef, useState } from "react";

/** Number that counts up from 0 when it scrolls into view. */
export function CountUp({
  value,
  decimals = 0,
  suffix = "",
  duration = 1400,
  className = "",
}: {
  value: number;
  decimals?: number;
  suffix?: string;
  duration?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setDisplay(value);
      return;
    }
    let raf = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        setDisplay(0);
        const t0 = performance.now();
        const tick = (now: number) => {
          const p = Math.max(0, Math.min(1, (now - t0) / duration));
          const eased = 1 - Math.pow(1 - p, 4);
          setDisplay(value * eased);
          if (p < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      { rootMargin: "0px 0px -40px 0px" },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value, duration]);

  const numberFormat = new Intl.NumberFormat("en-GB", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  return (
    <>
      <span className="sr-only">{numberFormat.format(value)}{suffix}</span>
      <span ref={ref} aria-hidden="true" className={`tabular-nums ${className}`}>
        {numberFormat.format(display)}{suffix}
      </span>
    </>
  );
}
