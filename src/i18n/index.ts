import en from "./en.json";
type Dict = Record<string, string>;
export function t(key: keyof typeof en | string, vars?: Record<string, string | number>): string {
  const raw = (en as Dict)[key] ?? String(key);
  return vars ? raw.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`)) : raw;
}
