export const DEFAULT_SHOP_SERVICES = [
  { id: 'haircut', name: 'Haircut', priceInr: 199, durationMin: 30 },
  { id: 'beard', name: 'Beard Trim', priceInr: 99, durationMin: 20 },
  {
    id: 'haircut-beard',
    name: 'Haircut + Beard',
    priceInr: 249,
    durationMin: 45,
  },
  { id: 'spa', name: 'Head Spa', priceInr: 299, durationMin: 30 },
  { id: 'color', name: 'Hair Color', priceInr: 499, durationMin: 60 },
  { id: 'kids', name: 'Kids Haircut', priceInr: 149, durationMin: 25 },
] as const;

export function catalogMatchesServiceSelection(
  catalog: ReadonlyArray<{ name: string; priceInr: number }>,
  serviceName: string,
  priceInr: number,
) {
  if (catalog.length > 50) return false;

  const visited = new Set<string>();
  const search = (
    catalogIndex: number,
    nameIndex: number,
    total: number,
    selectedCount: number,
  ): boolean => {
    if (total > priceInr) return false;
    if (nameIndex === serviceName.length) {
      return selectedCount > 0 && total === priceInr;
    }
    if (catalogIndex === catalog.length) return false;

    const state = `${catalogIndex}:${nameIndex}:${total}:${selectedCount}`;
    if (visited.has(state)) return false;
    visited.add(state);

    if (search(catalogIndex + 1, nameIndex, total, selectedCount)) {
      return true;
    }

    const service = catalog[catalogIndex];
    const segment = `${selectedCount > 0 ? ' + ' : ''}${service.name}`;
    return (
      total + service.priceInr <= priceInr &&
      serviceName.startsWith(segment, nameIndex) &&
      search(
        catalogIndex + 1,
        nameIndex + segment.length,
        total + service.priceInr,
        selectedCount + 1,
      )
    );
  };

  return search(0, 0, 0, 0);
}
