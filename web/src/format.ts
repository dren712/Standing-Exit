export const usd = (n: number, digits = 2): string =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export const signedUsd = (n: number): string => `${n < 0 ? "−" : "+"}${usd(Math.abs(n))}`;

export const pct = (fraction: number, digits = 2): string =>
  `${fraction < 0 ? "−" : "+"}${Math.abs(fraction * 100).toFixed(digits)}%`;

export const clock = (secs: number): string =>
  new Date(secs * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function duration(secs: number): string {
  if (secs >= 172_800) return `${Math.round(secs / 86_400)} days`;
  const m = Math.max(0, Math.round(secs / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const tone = (n: number): string => (n < 0 ? "bad" : "good");
