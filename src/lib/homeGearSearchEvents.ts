export const HOME_GEAR_CATEGORY_EVENT = "dbc:home-gear-category-select";

export function selectHomeGearCategory(category: string, focusSearch = false) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(HOME_GEAR_CATEGORY_EVENT, { detail: { category, focusSearch } }));
  }
}
