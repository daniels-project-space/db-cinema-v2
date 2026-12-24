"use client";

import { useEffect } from "react";

export function ReviewsAnchor() {
  useEffect(() => {
    let frame = 0;
    const stop = () => { if (frame) window.cancelAnimationFrame(frame); frame = 0; };
    const seek = () => {
      stop();
      if (window.location.hash !== "#reviews") return;
      const deadline = performance.now() + 5000;
      const attempt = () => {
        frame = 0;
        if (window.location.hash !== "#reviews" || performance.now() > deadline) return;
        const target = document.getElementById("reviews");
        if (target && document.body.style.overflow !== "hidden") {
          target.scrollIntoView({ block: "start", behavior: "instant" });
          return;
        }
        frame = window.requestAnimationFrame(attempt);
      };
      frame = window.requestAnimationFrame(attempt);
    };
    window.addEventListener("hashchange", seek);
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("pointerdown", stop, { passive: true });
    window.addEventListener("keydown", stop);
    seek();
    return () => {
      stop();
      window.removeEventListener("hashchange", seek);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("pointerdown", stop);
      window.removeEventListener("keydown", stop);
    };
  }, []);
  return null;
}
