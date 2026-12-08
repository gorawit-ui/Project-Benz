/**
 * Shared building blocks for the Direction A+B design (Round-07, see
 * design/redesign/handoff). Pages compose these rather than restyling
 * from scratch, so shapes stay consistent: groups are borderless white
 * blocks with 22px corners, actions 14px, status blocks 6px; every target
 * is at least 44px (primary actions 52px).
 */
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { CATEGORY_GROUPS, DOC_TYPE_ICONS, SYSTEM_ICONS, categoryGroupFor, type SystemIconName } from "@/lib/uiIcons";

// ---------------------------------------------------------------- layout

export function PageShell({ className = "", wide = false, ...props }: HTMLAttributes<HTMLDivElement> & { wide?: boolean }) {
  return (
    <div
      className={`mx-auto w-full ${wide ? "max-w-[1280px]" : "max-w-3xl"} px-4 py-5 sm:px-5 md:px-8 md:py-8 ${className}`}
      {...props}
    />
  );
}

/** Page title block: 34–42px heading, optional subtitle and a trailing action. */
export function PageHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-5 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[34px] font-bold leading-tight text-[var(--ink)] md:text-[42px]">{title}</h1>
        {subtitle && <p className="mt-1 text-[13px] text-[var(--muted)]">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/** A borderless group of related content (the A+B "กลุ่มข้อมูล"). */
export function Group({
  className = "",
  tone = "white",
  ...props
}: HTMLAttributes<HTMLDivElement> & { tone?: "white" | "mint" | "subtle" }) {
  const tones = { white: "bg-[var(--surface)]", mint: "bg-[var(--mint)]", subtle: "bg-[var(--surface-subtle)]" };
  return <div className={`min-w-0 rounded-[22px] p-4 ${tones[tone]} ${className}`} {...props} />;
}

/** Kept for existing callers: same look as Group. */
export function Surface({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return <Group className={className} {...props} />;
}

/** Group heading with an optional step number marker ("1 ประเภทเงินและหมวดหมู่"). */
export function GroupTitle({ number, title, description, action }: { number?: string; title: ReactNode; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2.5">
        {number && (
          <span className="grid h-[27px] w-[27px] shrink-0 place-items-center rounded-lg bg-[var(--mint)] text-[13px] font-bold text-[var(--brand-deep)]">
            {number}
          </span>
        )}
        <div className="min-w-0">
          <h2 className="text-[19px] font-bold leading-snug text-[var(--ink)]">{title}</h2>
          {description && <p className="text-[13px] text-[var(--muted)]">{description}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

/** Older numbered heading API, now drawn with GroupTitle. */
export function SectionHeading({ number, title, description }: { number: string; title: string; description?: string }) {
  return <GroupTitle number={number} title={title} description={description} />;
}

// ---------------------------------------------------------------- form rows

/** Input classes for a value that sits on the right of a FieldRow. */
export const rowInputClass =
  "block w-full min-w-0 min-h-11 rounded-[10px] border border-transparent bg-transparent px-2 py-2 text-right text-[16px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:bg-[var(--mint)] focus:outline-none aria-[invalid=true]:bg-[var(--pink)]";

/** Input classes for a stand-alone boxed field (filters, dialogs). */
export const boxInputClass =
  "block w-full min-w-0 min-h-11 rounded-[12px] border border-[var(--field-line)] bg-white px-3 py-2 text-[16px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/30";

/**
 * The A+B form row: label on the left (13px bold), value on the right,
 * a 1px divider underneath. `stacked` puts the value on its own line
 * (multi-line text). `error` turns the row pink with a red message.
 */
export function FieldRow({
  label,
  htmlFor,
  labelId,
  children,
  error,
  hint,
  stacked = false,
  required = false,
  className = "",
}: {
  label: ReactNode;
  htmlFor?: string;
  labelId?: string;
  children: ReactNode;
  error?: ReactNode;
  hint?: ReactNode;
  stacked?: boolean;
  required?: boolean;
  className?: string;
}) {
  return (
    <div className={`border-b border-[var(--line)] py-1.5 last:border-b-0 ${error ? "bg-[var(--pink)] -mx-2 rounded-[10px] px-2" : ""} ${className}`}>
      <div className={stacked ? "grid gap-1" : "flex min-h-[46px] items-center justify-between gap-3"}>
        <label htmlFor={htmlFor} id={labelId} className={`text-[13px] font-bold text-[var(--ink)] ${stacked ? "pt-1.5" : "max-w-[46%] shrink-0"}`}>
          {label}
          {required && <span className="text-[var(--danger)]"> *</span>}
        </label>
        <div className={stacked ? "min-w-0" : "flex min-w-0 flex-1 items-center justify-end gap-2"}>{children}</div>
      </div>
      {hint && !error && <p className="pb-1 text-[13px] text-[var(--muted)]">{hint}</p>}
      {error && (
        <p className="flex items-center gap-1.5 pb-1 text-[13px] font-bold text-[var(--danger)]">
          <Icon name="warning" size={15} />
          {error}
        </p>
      )}
    </div>
  );
}

/** Two-option switch (e.g. เงินสดย่อย / เงินทดรองจ่าย). Buttons are 44px tall. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  labelledBy,
  disabled,
}: {
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  labelledBy?: string;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-labelledby={labelledBy} className="grid auto-cols-fr grid-flow-col gap-1 rounded-[14px] bg-[#E3EAEE] p-1">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`min-h-11 rounded-[11px] px-3 text-[15px] font-bold transition-colors duration-150 disabled:cursor-not-allowed ${
              active ? "bg-white text-[var(--brand-deep)] shadow-sm" : "text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- actions

type ButtonVariant = "primary" | "secondary" | "ghost" | "outline" | "danger" | "quietDanger";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-[var(--brand)] text-white hover:bg-[var(--brand-deep)]",
  secondary: "bg-[var(--mint)] text-[var(--brand-deep)] hover:bg-[#D5EBDF]",
  ghost: "bg-transparent text-[var(--brand-deep)] hover:bg-[var(--mint)]",
  // Raised white key: visible border with a thicker bottom edge, so file
  // pickers (ถ่ายรูป / แนบไฟล์) read as pressable; it sinks when pressed.
  outline:
    "border border-[#BFCFC7] border-b-[3px] border-b-[#9FB6AA] bg-white text-[var(--brand-deep)] shadow-[0_2px_6px_rgb(23_43_41/8%)] hover:border-[var(--brand)] hover:border-b-[var(--brand-deep)] hover:bg-[#F5FBF8] active:translate-y-[2px] active:border-b active:shadow-none",
  danger: "bg-[var(--danger)] text-white hover:bg-[#74262B]",
  quietDanger: "bg-[var(--pink)] text-[var(--danger)] hover:bg-[#F3D9DC]",
};

export function buttonClass(variant: ButtonVariant = "primary", size: "md" | "lg" = "md", extra = "") {
  return `inline-flex ${size === "lg" ? "min-h-[52px]" : "min-h-11"} min-w-11 items-center justify-center gap-2 rounded-[14px] px-4 py-2 text-[15px] font-bold leading-snug no-underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-[#E3EAE7] disabled:text-[#485650] ${BUTTON_VARIANTS[variant]} ${extra}`;
}

export function ActionButton({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "md" | "lg" }) {
  return <button className={buttonClass(variant, size, className)} {...props} />;
}

/** Square 44px icon button; `label` becomes its accessible name. */
export function IconButton({
  icon,
  label,
  variant = "ghost",
  className = "",
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & { icon: SystemIconName; label: string; variant?: ButtonVariant }) {
  return (
    <button type="button" aria-label={label} title={label} className={buttonClass(variant, "md", `h-11 w-11 !px-0 ${className}`)} {...props}>
      <Icon name={icon} size={20} />
    </button>
  );
}

// ---------------------------------------------------------------- icons

/** A Round-07 system icon (24×24, stroke = currentColor). Decorative unless `title` is given. */
export function Icon({ name, size = 20, title, className = "" }: { name: SystemIconName; size?: number; title?: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      dangerouslySetInnerHTML={{ __html: SYSTEM_ICONS[name] }}
    />
  );
}

/** Coloured round badge for an Odoo category (25–31px). */
export function CategoryIcon({ category, size = 28, className = "" }: { category: string | null | undefined; size?: number; className?: string }) {
  const group = CATEGORY_GROUPS[categoryGroupFor(category)];
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full text-[var(--ink)] ${className}`}
      style={{ width: size, height: size, background: group.color }}
      title={group.title}
    >
      <svg
        viewBox="0 0 24 24"
        width={Math.round(size * 0.6)}
        height={Math.round(size * 0.6)}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        dangerouslySetInnerHTML={{ __html: group.icon }}
      />
    </span>
  );
}

/** Splits an Odoo category such as "[EXP00000000030] ค่าอาหาร" into its name and code. */
export function splitCategory(category: string | null | undefined): { name: string; code: string } {
  const value = (category ?? "").trim();
  const code = /^\[([^\]]*)\]/.exec(value)?.[1] ?? "";
  const name = value.replace(/^\[[^\]]*\]\s*/, "").trim() || value;
  return { name, code };
}

/** Category as the design shows it: round icon, name in bold, code underneath. */
export function CategoryLabel({ category, size = 28, className = "" }: { category: string | null | undefined; size?: number; className?: string }) {
  const { name, code } = splitCategory(category);
  if (!name) return <span className={`text-[var(--muted)] ${className}`}>—</span>;
  return (
    <span className={`flex min-w-0 items-center gap-2 ${className}`}>
      <CategoryIcon category={category} size={size} />
      <span className="min-w-0">
        <span className="block font-bold leading-snug text-[var(--ink)]">{name}</span>
        {code && <span className="block text-[13px] font-normal tabular-nums text-[var(--muted)]">{code}</span>}
      </span>
    </span>
  );
}

/** 18–19px icon for a document type (ใบเสร็จรับเงิน, ใบกำกับภาษี …). */
export function DocTypeIcon({ type, size = 19, className = "" }: { type: string | null | undefined; size?: number; className?: string }) {
  const markup = DOC_TYPE_ICONS[(type ?? "").trim()];
  if (!markup) return null;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}

/** Kept for existing callers. */
export function NavIcon({ children }: { children: ReactNode }) {
  return <span className="flex h-5 w-5 items-center justify-center" aria-hidden="true">{children}</span>;
}

// ---------------------------------------------------------------- status and messages

const STATUS_STYLE: Record<string, { className: string; icon: SystemIconName }> = {
  รอตรวจ: { className: "bg-[var(--pending-fill)] text-[var(--ink)]", icon: "clock" },
  ตรวจแล้ว: { className: "bg-[var(--info)] text-white", icon: "check" },
  นับเข้าระบบ: { className: "bg-[var(--done)] text-white", icon: "check" },
  ต้องแก้ไข: { className: "bg-[var(--danger)] text-white", icon: "edit" },
  ยกเลิก: { className: "bg-[var(--gray)] text-white", icon: "close" },
};

/** Solid status block (6px corners, 13px bold). Unknown statuses render gray. */
export function StatusBadge({ status, className = "" }: { status: string; className?: string }) {
  const style = STATUS_STYLE[status] ?? STATUS_STYLE["ยกเลิก"];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 py-[5px] text-[13px] font-bold leading-none ${style.className} ${className}`}>
      <Icon name={style.icon} size={14} />
      {status}
    </span>
  );
}

/** Red "อาจซ้ำกับ …" block used on possible duplicates. */
export function DuplicateBadge({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--danger)] px-2 py-[5px] text-[13px] font-bold leading-tight text-white ${className}`}>
      <Icon name="warning" size={14} />
      {children}
    </span>
  );
}

type NoticeTone = "success" | "info" | "warn" | "error";
const NOTICE_TONE: Record<NoticeTone, { className: string; icon: SystemIconName }> = {
  success: { className: "bg-[var(--mint)] text-[var(--done)]", icon: "check" },
  info: { className: "bg-[var(--blue)] text-[#164160]", icon: "search" },
  warn: { className: "bg-[var(--yellow)] text-[var(--warn)]", icon: "warning" },
  error: { className: "bg-[var(--pink)] text-[var(--danger)]", icon: "warning" },
};

/** Message box (14px corners). `illustration` sits at the end, sized to fit. */
export function Notice({
  tone = "info",
  title,
  children,
  illustration,
  action,
  role,
  className = "",
}: {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  illustration?: string;
  action?: ReactNode;
  role?: "alert" | "status";
  className?: string;
}) {
  const style = NOTICE_TONE[tone];
  return (
    <div role={role} className={`flex items-start gap-2.5 rounded-[14px] px-3 py-2.5 text-[13px] leading-relaxed ${style.className} ${className}`}>
      <Icon name={style.icon} size={17} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-bold">{title}</p>}
        {children && <div className={title ? "mt-0.5" : "font-bold"}>{children}</div>}
        {action && <div className="mt-2">{action}</div>}
      </div>
      {illustration && (
        // eslint-disable-next-line @next/next/no-img-element -- small static decoration
        <img src={illustration} alt="" className="h-16 w-auto shrink-0 self-end" />
      )}
    </div>
  );
}

/** Centered empty / error state with a situation illustration. */
export function EmptyState({
  illustration,
  title,
  description,
  action,
  className = "",
}: {
  illustration: string;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col items-center px-4 py-8 text-center ${className}`}>
      {/* width/height reserve the space before the image loads (most are 4:3), so the page doesn't jump. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- static illustration */}
      <img src={illustration} alt="" width={640} height={480} className="h-auto w-[200px] max-w-full" />
      <p className="mt-3 text-[18px] font-bold text-[var(--ink)]">{title}</p>
      {description && <p className="mt-1 max-w-sm text-[13px] text-[var(--muted)]">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const ILLUSTRATION = {
  emptyMonth: "/ui/illustrations/empty-month.webp",
  emptyNeedsFix: "/ui/illustrations/empty-needs-fix.webp",
  emptyReviewDone: "/ui/illustrations/empty-review-done.webp",
  emptySearch: "/ui/illustrations/empty-search.webp",
  errorGeneral: "/ui/illustrations/error-general.webp",
  duplicate: "/ui/illustrations/illus-duplicate.webp",
  noReceipt: "/ui/illustrations/illus-no-receipt.webp",
  notFound: "/ui/illustrations/illus-not-found.webp",
  offline: "/ui/illustrations/illus-offline.webp",
  overLimit: "/ui/illustrations/illus-over-limit.webp",
  session: "/ui/illustrations/illus-session.webp",
  spotAdvance: "/ui/illustrations/spot-advance.webp",
  spotPettyCash: "/ui/illustrations/spot-petty-cash.webp",
} as const;

/** Flat placeholder block for loading states (A+B skeletons don't shimmer). */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`rounded-[10px] bg-[#E3EAEE] ${className}`} />;
}
