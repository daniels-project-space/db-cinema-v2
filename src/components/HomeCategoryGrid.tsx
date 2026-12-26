"use client";

import Link from "next/link";
import { Reveal } from "@/components/Reveal";
import { IconArrowRight } from "@/components/icons";
import { CategoryIcon } from "@/components/CategoryIcon";
import { selectHomeGearCategory } from "@/lib/homeGearSearchEvents";

type Category = { name: string; count: number };

const card = "group flex h-full min-h-[7.5rem] w-full flex-col justify-between gap-4 rounded-2xl border p-4 text-left transition-colors duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-300 sm:min-h-[8.5rem] sm:p-5";

export function HomeCategoryGrid({ categories }: { categories: Category[] }) {
  const total = categories.reduce((sum, category) => sum + category.count, 0);
  return (
    <section className="section-glass px-4 py-10 sm:px-6 sm:py-14">
      <div className="mx-auto max-w-7xl">
        <Reveal>
          <div className="hud-label !text-accent-400/90">The catalogue</div>
          <h2 className="mt-2 font-display text-3xl font-bold text-white sm:text-4xl">
            Every department, <span className="serif-accent gradient-text text-[1.06em]">covered</span>
          </h2>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-white/50">
            Cinema camera, lens, lighting, audio and drone hire — delivered across London or collected in central London.
          </p>
        </Reveal>
        <ul data-testid="home-category-cards" className="mt-6 grid grid-cols-2 gap-3 sm:mt-8 md:grid-cols-3 lg:grid-cols-4">
          {categories.map((category, index) => (
            <li key={category.name}>
              <Reveal delay={Math.min(index, 8) * 50} className="h-full">
                <button
                  type="button"
                  data-testid="home-category-select"
                  data-category={category.name}
                  aria-label={`Show ${category.count} ${category.name.toLowerCase()} listings on this page`}
                  onClick={event => selectHomeGearCategory(category.name, event.detail === 0)}
                  className={`${card} border-white/10 bg-[#0c0c0f] hover:border-accent-400/45 hover:bg-[#121216]`}
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-accent-400/20 bg-accent-500/10 text-accent-300 transition-colors group-hover:border-accent-300/45 group-hover:text-accent-200 sm:h-12 sm:w-12">
                    <CategoryIcon name={category.name} className="h-7 w-7 sm:h-8 sm:w-8" />
                  </span>
                  <span className="flex w-full items-end justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate font-display text-base font-semibold text-white sm:text-lg">{category.name}</span>
                      <span className="mt-0.5 block font-mono text-xs text-white/45">{category.count} items</span>
                    </span>
                    <IconArrowRight className="h-4 w-4 shrink-0 text-white/30 transition-all group-hover:translate-x-1 group-hover:text-accent-300" />
                  </span>
                </button>
              </Reveal>
            </li>
          ))}
          <li>
            <Reveal delay={Math.min(categories.length, 9) * 50} className="h-full">
              <Link href="/gear" className={`${card} border-dashed border-accent-400/35 bg-accent-500/[0.05] hover:border-accent-300/70 hover:bg-accent-500/[0.09]`}>
                <span className="font-display text-base font-semibold text-white sm:text-lg">View everything</span>
                <span className="flex w-full items-center justify-between gap-2 font-mono text-xs text-accent-300">
                  {total} items
                  <IconArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
                </span>
              </Link>
            </Reveal>
          </li>
        </ul>
      </div>
    </section>
  );
}
