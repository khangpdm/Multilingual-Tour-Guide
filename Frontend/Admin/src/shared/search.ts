export function searchText(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/đ/g, 'd').replace(/\s+/g, ' ').trim()
}
export function matchesSearch(query: string, ...values: unknown[]): boolean {
  const text = values.map(searchText).join(' ')
  return searchText(query).split(' ').every(word => text.includes(word))
}
