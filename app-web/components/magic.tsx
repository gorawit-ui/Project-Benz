"use client";

/**
 * Small motion touches modelled on Magic UI (magicui.design, MIT) —
 * Number Ticker, Animated Circular Progress, Border Beam, Animated Shiny
 * Text, Blur Fade, Dot Pattern, Pulsating Button and Confetti — rewritten
 * here with plain CSS/canvas so the app gains no animation dependency.
 *
 * Every effect only moves transform/opacity/filter (or a canvas), never
 * changes layout, and switches off for people who ask their OS for reduced
 * motion: numbers jump straight to their value, rings and beams stand still,
 * confetti is skipped. The CSS lives in app/globals.css under "Magic UI".
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Counts from the previous value to `value` (from 0 on first show). The
 * text always ends on exactly `format(value)`, so what's read or copied is
 * the real amount.
 */
export function NumberTicker({
  value,
  format,
  durationMs = 900,
  className = "",
}: {
  value: number;
  format: (n: number) => string;
  durationMs?: number;
  className?: string;
}) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? value : 0));
  const fromRef = useRef(shown);

  useEffect(() => {
    const from = fromRef.current;
    if (prefersReducedMotion() || from === value || typeof requestAnimationFrame === "undefined") {
      fromRef.current = value;
      setShown(value);
      return;
    }
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / durationMs);
      const next = t >= 1 ? value : from + (value - from) * easeOutCubic(t);
      fromRef.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, durationMs]);

  return <span className={`tabular-nums ${className}`}>{format(shown)}</span>;
}

/** A ring that fills to `percent` (capped at 100) with its label in the middle. */
export function ProgressRing({
  percent,
  size = 76,
  stroke = 8,
  color,
  label,
  children,
}: {
  percent: number;
  size?: number;
  stroke?: number;
  color: string;
  label: string;
  children?: ReactNode;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const target = Math.max(0, Math.min(percent, 100));
  // Starts empty and fills on the next frame so the stroke transition runs.
  const [filled, setFilled] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setFilled(target));
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#e4ebe7" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - filled / 100)}
          className="mu-ring-arc"
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
        {children}
      </div>
    </div>
  );
}

/** A light travelling around the border of its (position: relative) parent. */
export function BorderBeam({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`mu-border-beam ${className}`} />;
}

/** Text with a soft light sweeping across it — for "working on it" lines. */
export function ShinyText({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`mu-shiny-text ${className}`}>{children}</span>;
}

/** Fades/blurs its content in; `index` staggers a list (capped so long lists don't wait). */
export function BlurFade({
  children,
  index = 0,
  className = "",
  as: Tag = "div",
}: {
  children: ReactNode;
  index?: number;
  className?: string;
  as?: "div" | "section" | "li";
}) {
  const style = { "--mu-delay": `${Math.min(index, 8) * 60}ms` } as CSSProperties;
  return (
    <Tag className={`mu-blur-fade ${className}`} style={style}>
      {children}
    </Tag>
  );
}

/** Faint dot grid that fades out downwards; place inside a `relative isolate` parent. */
export function DotPattern({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`mu-dot-pattern ${className}`} />;
}

const CONFETTI_COLORS = ["#176b52", "#52a486", "#9fd3bd", "#f2c14e", "#f08a5d", "#7fb7e6"];

/** One celebratory burst on mount (about 1.8 s), then the canvas removes itself. */
export function ConfettiBurst() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || prefersReducedMotion()) {
      setDone(true);
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setDone(true);
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const originX = width / 2;
    const originY = height * 0.4;
    const pieces = Array.from({ length: 90 }, () => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9;
      const speed = 7 + Math.random() * 8;
      return {
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 5 + Math.random() * 5,
        rotation: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.3,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
      };
    });

    const total = 1800;
    const started = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const elapsed = now - started;
      ctx.clearRect(0, 0, width, height);
      const alpha = elapsed > total - 600 ? Math.max(0, (total - elapsed) / 600) : 1;
      for (const p of pieces) {
        p.vx *= 0.985;
        p.vy = p.vy * 0.985 + 0.28;
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.spin;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        ctx.restore();
      }
      if (elapsed < total) frame = requestAnimationFrame(draw);
      else setDone(true);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  if (done) return null;
  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60] h-full w-full" />;
}
