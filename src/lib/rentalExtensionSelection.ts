export type ExtensionItem = { index: number; listingId: string; qty: number; end: number; returnTime: string | null };

type ExtensionItemSelection = { index?: unknown; listingId?: unknown; qty?: unknown; end?: unknown; returnTime?: unknown };

export function matchesExtensionItems(currentItems: readonly ExtensionItem[], indexes: readonly number[], expectedItems: readonly ExtensionItemSelection[]) {
  return expectedItems.length > 0 && expectedItems.length === indexes.length &&
    new Set(expectedItems.map(item => item?.index)).size === expectedItems.length &&
    expectedItems.every(item => currentItems.some(current =>
      current.index === item?.index && indexes.includes(current.index) && current.listingId === item.listingId &&
      current.qty === item.qty && current.end === item.end && current.returnTime === item.returnTime));
}
