// Signal: 0.4s power-on (opacity 0 to 1 with two flickers) plus two thin slices in --signal.
// Ported from sinal()/fatiar() of the v2 prototype. Styles live in base.css (.sinal-fx).

export const hash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

const DURATION = 400;
const FLICKER: [number, number][] = [[0, 0], [50, 1], [110, 0.15], [190, 1], [250, 0.25], [320, 1]];

// Two slices at random bands, shifted in x. q in (0, 1] is the intensity; q <= 0 clears them.
function fatiar(fx: HTMLElement, q: number, tick: number, reach: number) {
  if (q <= 0) {
    fx.removeAttribute("data-fatia");
    return;
  }
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const band = Math.max(2, rem * 0.3);
  const h = fx.offsetHeight || band;
  const bands = Math.max(1, Math.floor(h / band));
  for (const i of [1, 2]) {
    const on = hash(i * 17.3 + tick * 1.31) < 0.7 * q;
    const b = Math.floor(hash(i * 5.7 + tick * 0.73) * bands);
    fx.style.setProperty(`--f${i}-y`, `${((b * band) / h) * 100}%`);
    fx.style.setProperty(`--f${i}-h`, on ? `${(band / h) * 100}%` : "0%");
    fx.style.setProperty(`--f${i}-x`, `${(hash(b + tick) - 0.5) * 2 * reach * q}px`);
  }
  fx.setAttribute("data-fatia", "");
}

// A new call on the same element settles the previous one first.
const running = new WeakMap<HTMLElement, () => void>();

export function playSinal(el: HTMLElement): Promise<void> {
  running.get(el)?.();
  if (reducedMotion()) return Promise.resolve();

  const fx = document.createElement("div");
  fx.className = "sinal-fx";
  const prevPosition = el.style.position;
  if (getComputedStyle(el).position === "static") el.style.position = "relative";
  el.append(fx);
  el.style.opacity = "0";

  return new Promise((resolve) => {
    let raf = 0;
    let t0 = -1;
    let last = -1;
    const settle = () => {
      cancelAnimationFrame(raf);
      el.style.opacity = "";
      el.style.position = prevPosition;
      fx.remove();
      running.delete(el);
      resolve();
    };
    running.set(el, settle);
    const frame = (now: number) => {
      if (t0 < 0) t0 = now;
      const t = now - t0;
      if (t >= DURATION) return settle();
      el.style.opacity = String(FLICKER.filter(([at]) => t >= at).pop()?.[1] ?? 0);
      const tick = Math.floor(now / (1000 / 18));
      if (tick !== last) {
        last = tick;
        fatiar(fx, 1 - t / DURATION, tick, 12);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  });
}

/** Dev self-check (no test runner in this repo): call from the console, throws on failure. */
export async function sinalSelfCheck(): Promise<void> {
  const fail = (msg: string): never => {
    throw new Error(`sinal: ${msg}`);
  };
  const el = document.createElement("div");
  document.body.append(el);
  const mq = window.matchMedia;
  window.matchMedia = ((q: string) => ({ ...mq(q), matches: true })) as typeof window.matchMedia;
  try {
    const t = performance.now();
    await playSinal(el);
    if (performance.now() - t > 50) fail("reduced motion must resolve at once");
    if (el.querySelector(".sinal-fx") || el.style.opacity !== "") fail("reduced motion must leave no residue");
  } finally {
    window.matchMedia = mq;
  }
  await playSinal(el);
  if (el.querySelector(".sinal-fx") || el.style.opacity !== "") fail("normal run must clean up");
  el.remove();
}
