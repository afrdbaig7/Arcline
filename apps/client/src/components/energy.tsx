"use client";

import { useRef, useEffect } from "react";

// Orbiting light trails, projected onto the artwork's 3:2 frame.
export default function Energy({
  warm = false,
  paused = false,
}: {
  warm?: boolean;
  paused?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);
  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext("2d");
    if (!node || !ctx) return;
    let raf = 0,
      visible = false,
      last = 0;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const rgb = warm ? "255,104,74" : "194,255,74";
    const tint = (a: number) => `rgba(${rgb},${a})`;
    const tau = 2 * Math.PI;
    const speed = warm ? -1 : 1;
    function draw(time: number) {
      const c = ctx!;
      if (last) elapsed.current += Math.min(0.05, (time - last) / 1000);
      last = time;
      const t = elapsed.current;
      c.clearRect(0, 0, 1200, 800);
      c.globalCompositeOperation = "lighter";
      c.save();
      c.translate(688, 388);
      c.rotate(-0.42);
      // Fade the rear half of the rings where they pass behind the subject.
      for (let layer = 0; layer < 4; layer++) {
        const rx = 586 + layer * 18,
          ry = 257 + layer * 9 + 12 * Math.sin(t * 0.85 + layer * 0.5);
        c.beginPath();
        c.ellipse(0, 0, rx, ry, 0, 0.36, 4.52);
        c.lineWidth = 1.25;
        c.strokeStyle = tint(layer === 0 ? 0.25 : 0.11);
        c.stroke();
        const tip =
          4.55 - ((t * 0.22 * (1 + 0.09 * layer) + layer * 0.35) % 1) * 4.32;
        for (let i = 0; i < 44; i++) {
          const a = tip + i * 0.021;
          if (a > 4.52 || a < 0.36) continue;
          const intensity =
            Math.min(1, (a - 0.36) * 3, (4.52 - a) * 3) * (1 - i / 44);
          c.beginPath();
          c.ellipse(0, 0, rx, ry, 0, a, a + 0.022);
          c.strokeStyle = tint(intensity * 0.1);
          c.lineWidth = 17;
          c.stroke();
          c.strokeStyle = tint(intensity * 0.34);
          c.lineWidth = 5;
          c.stroke();
          c.strokeStyle = tint(intensity);
          c.lineWidth = 2.25;
          c.stroke();
          if (i === 0) {
            const x = rx * Math.cos(tip),
              y = ry * Math.sin(tip);
            const glow = c.createRadialGradient(x, y, 0, x, y, 18);
            glow.addColorStop(0, `rgba(255,255,237,${intensity})`);
            glow.addColorStop(0.18, tint(intensity * 0.65));
            glow.addColorStop(1, tint(0));
            c.fillStyle = glow;
            c.fillRect(x - 18, y - 18, 36, 36);
          }
        }
      }
      for (let i = 1; i <= 175; i++) {
        const a = (i * 2.39996 + speed * t * (0.12 + (i % 13) * 0.013)) % tau;
        const k = 0.72 + ((i * 73) % 113) / 185;
        const x = Math.cos(a) * 590 * k,
          y = Math.sin(a) * 276 * k;
        const sz = 0.8 + (i % 5) * 0.37;
        c.globalAlpha = 0.5 + 0.44 * Math.sin(i * 1.7 + t * 2.1);
        c.fillStyle = tint(0.9);
        c.fillRect(x, y, sz * 1.5, sz);
        if (i % 11 === 0) {
          c.fillStyle = tint(0.24);
          c.fillRect(x - 5, y + 0.6, 14, 0.8);
          c.fillRect(x + 1, y - 4, 1, 11);
        }
      }
      c.restore();
      if (visible && !paused && !reduce.matches)
        raf = requestAnimationFrame(draw);
    }
    function sync() {
      cancelAnimationFrame(raf);
      last = 0;
      if (visible) draw(performance.now());
    }
    const observer = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      sync();
    });
    observer.observe(node);
    reduce.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
      reduce.removeEventListener("change", sync);
    };
  }, [warm, paused]);
  return (
    <canvas
      aria-hidden="true"
      ref={canvas}
      width={1200}
      height={800}
      className="energy"
    />
  );
}
