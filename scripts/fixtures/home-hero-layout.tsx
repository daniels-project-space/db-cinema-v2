import React from "react";
import { createRoot } from "react-dom/client";
import { HeroCinematic } from "../../src/components/HeroCinematic";
import { ViewfinderHUD } from "../../src/components/ViewfinderHUD";

const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");

createRoot(root).render(
  <>
    <header data-testid="fixture-header" className="relative z-50 h-[60px] bg-black lg:h-[93px]">
      <a href="/" className="p-4 text-white">DB CINEMA</a>
    </header>
    <section
      data-testid="home-hero"
      className="section-window relative isolate min-h-[clamp(24rem,68svh,38rem)] overflow-hidden sm:min-h-[max(54svh,min(56.25vw,75svh))] lg:min-h-[calc(100vh-93px)]"
    >
      <HeroCinematic
        rating={{ ratingValue: 4.73, reviewCountLabel: "1,300+" }}
        categoryCallouts={<g />}
      />
      <ViewfinderHUD />
      <div className="home-hero-brand-strip absolute inset-x-0 bottom-0 z-10 hidden pb-2 sm:block">
        <div className="marquee w-full py-1.5">Sony · Canon · ARRI</div>
      </div>
    </section>
    <section id="reviews" data-testid="fixture-reviews" className="min-h-[700px] bg-[#101014] p-8 text-white">
      <h2>Renter reviews</h2>
    </section>
  </>,
);
