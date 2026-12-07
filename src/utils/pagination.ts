/** Splits a list into pages. A page past the end shows the last page (e.g. after a filter). */
export function paginate<T>(items: T[], page: number, pageSize: number) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const firstIndex = (currentPage - 1) * pageSize;
  const pageItems = items.slice(firstIndex, firstIndex + pageSize);
  return { pageItems, currentPage, totalPages, firstIndex, total: items.length };
}
