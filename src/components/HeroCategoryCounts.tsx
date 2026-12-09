export type HeroCategory = { name: string; count: number };

// Positions in the opening shot's 1600×900 viewbox. Keep labels and counts
// aligned even when the counts arrive separately from the opening film.
export const HERO_GEAR_CALLOUTS = [
  { cat: "Cameras", unit: "bodies", dot: [540, 250], label: [150, 150], from: [170, 162] },
  { cat: "Lenses", unit: "lenses", dot: [250, 560], label: [110, 628], from: [140, 616] },
  { cat: "Lighting", unit: "fixtures", dot: [955, 135], label: [1235, 250], from: [1225, 262] },
  { cat: "Audio", unit: "kits", dot: [1455, 420], label: [1245, 662], from: [1270, 650] },
] as const;

export function heroCalloutLabelStyle(index: number) {
  return {
    opacity: "var(--hero-callout-opacity)",
    transform: "var(--hero-callout-transform)",
    transition: "opacity .65s cubic-bezier(0.16,1,0.3,1), transform .65s cubic-bezier(0.16,1,0.3,1)",
    transitionDelay: `${index * 0.13 + 0.16}s`,
  };
}

export function HeroCategoryCounts({ categories }: { categories: HeroCategory[] }) {
  const countBy = new Map(categories.map(category => [category.name, category.count]));
  return HERO_GEAR_CALLOUTS.map(({ cat, label: [x, y], unit }, index) => {
    const count = countBy.get(cat);
    if (count === undefined || count <= 0) return null;
    return (
      <g key={cat} filter="url(#hudShadow)" style={heroCalloutLabelStyle(index)}>
        <text x={x} y={y + 33} fill="currentColor" fontSize={14} letterSpacing={1} style={{ fontFamily: "var(--font-mono, monospace)" }}>
          {count}+ {unit}
        </text>
      </g>
    );
  });
}
