
type BilliMood = "idle" | "scan" | "success" | "confused" | "hello";

// Round-07 Billi poses (public/ui/billi, 320px WebP).
const BILLI_SRC: Record<BilliMood, string> = {
  idle: "/ui/billi/billi-idle.webp",
  scan: "/ui/billi/billi-reading.webp",
  success: "/ui/billi/billi-success.webp",
  confused: "/ui/billi/billi-confused.webp",
  hello: "/ui/billi/billi-hello.webp",
};
type BilliSize = "sm" | "md" | "lg";

const SIZE_CLASS: Record<BilliSize, string> = {
  sm: "w-16",
  md: "w-24",
  lg: "w-36",
};

/**
 * A deliberately small, contextual delight — Billi appears at moments where
 * the system is doing work or celebrating a completed task, never as a
 * floating distraction over a form. CSS handles the lightweight motion so no
 * WebGL, video download, or timer-driven React state is needed.
 */
export default function BilliMascot({
  mood = "idle",
  size = "md",
  className = "",
  speech,
  decorative = false,
}: {
  mood?: BilliMood;
  size?: BilliSize;
  className?: string;
  speech?: string;
  /** Use when the surrounding control already supplies the accessible name. */
  decorative?: boolean;
}) {
  const description =
    mood === "scan" ? "น้องบิลลี่กำลังอ่านเอกสาร" : mood === "success" ? "น้องบิลลี่ยินดีด้วย" : mood === "confused" ? "น้องบิลลี่สงสัย" : "น้องบิลลี่";

  return (
    <div
      className={`billi-mascot billi-mascot--${mood} ${SIZE_CLASS[size]} ${className}`}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": description })}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={BILLI_SRC[mood]} alt="" width={320} height={320} className="h-auto w-full" />
      {speech && <span className="billi-mascot__speech">{speech}</span>}
      {mood === "success" && <SuccessSparks />}
    </div>
  );
}

/** Five sparks flying out from the centre once (800ms) — the Round-07 success motion. */
function SuccessSparks() {
  return (
    <span className="billi-sparks" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} viewBox="0 0 24 24" className={`billi-spark billi-spark--${i}`}>
          <path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" fill="currentColor" />
        </svg>
      ))}
    </span>
  );
}
