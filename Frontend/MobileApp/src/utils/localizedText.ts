type LocalizedText = Record<string, string | null | undefined> | string | null | undefined;

export function getLocalizedText(value: LocalizedText, language: string): string {
  if (typeof value === 'string') return value.trim();
  if (!value) return '';
  const locales = [language, language.split('-')[0], 'en', 'vi', ...Object.keys(value)];
  for (const locale of new Set(locales)) {
    const text = value[locale];
    if (typeof text === 'string' && text.trim()) return text.trim();
  }
  return '';
}
