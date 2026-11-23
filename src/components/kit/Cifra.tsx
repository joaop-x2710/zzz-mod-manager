import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { hash, reducedMotion } from "./sinal";

// Letters decode left to right. The real letter holds its space (visibility hidden), the random glyph floats on top.
// Ported from cifra() of the v2 prototype and site-novo Cifra.tsx; styles in base.css (.cifra).
const POOL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#%&*+=/<>";

let canvas: CanvasRenderingContext2D | null = null;
const advance = (font: string, glyph: string): number => {
  canvas ??= document.createElement("canvas").getContext("2d");
  if (!canvas) return 0;
  canvas.font = font;
  return canvas.measureText(glyph).width;
};

export function Cifra({ text, dur = 400 }: { text: string; dur?: number }) {
  const root = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const layer = root.current?.lastElementChild;
    if (!layer) return;
    const letters = Array.from(layer.querySelectorAll<HTMLElement>(".l"));
    const done = () => letters.forEach((l) => l.removeAttribute("data-s"));
    if (reducedMotion()) return done();

    letters.forEach((l) => l.setAttribute("data-s", ""));
    const style = getComputedStyle(layer);
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const spacing = parseFloat(style.letterSpacing) || 0;
    const step = dur / letters.length;
    let raf = 0;
    let t0 = -1;
    let last = -1;
    const frame = (now: number) => {
      if (t0 < 0) t0 = now;
      const upto = Math.floor((now - t0) / step);
      const tick = Math.floor(now / (1000 / 30));
      letters.forEach((l, k) => {
        if (k < upto) return l.removeAttribute("data-s");
        if (tick === last) return;
        const o = l.lastElementChild as HTMLElement;
        const glyph = POOL[Math.floor(hash(k * 31.7 + tick * 1.618) * POOL.length)];
        o.textContent = glyph;
        // A wide random glyph is squeezed to the real letter's width so the word never reflows or overlaps.
        const room = advance(font, l.firstChild?.textContent ?? "") + spacing;
        const need = advance(font, glyph) + spacing;
        o.style.scale = need > room + 0.01 ? `${Math.max(0.05, room / need)} 1` : "";
      });
      last = tick;
      if (upto < letters.length) raf = requestAnimationFrame(frame);
      else done();
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      done();
    };
  }, [text, dur]);

  return (
    <span ref={root} className="cifra">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {text.split(/(\s+)/).map((w, i) =>
          /^\s*$/.test(w) ? (
            w
          ) : (
            <span key={i} className="w">
              {Array.from(w).map((c, j) => (
                <span key={j} className="l">
                  {c}
                  <span className="o" />
                </span>
              ))}
            </span>
          ),
        )}
      </span>
    </span>
  );
}

/** Dev self-check (no test runner in this repo): call from the console, throws on failure. Ends with the real text. */
export async function cifraSelfCheck(): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  const r = createRoot(host);
  r.render(<Cifra text="Replace mods" dur={100} />);
  await new Promise((res) => setTimeout(res, 400));
  const scrambled = host.querySelectorAll("[data-s]").length;
  const real = host.querySelector(".sr-only")?.textContent;
  r.unmount();
  host.remove();
  if (scrambled) throw new Error("cifra: scrambled letters left after the animation");
  if (real !== "Replace mods") throw new Error("cifra: real text missing");
}
