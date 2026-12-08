"use client";

/**
 * The first screen after login (Round-07 screen 05/82): a mint intro block
 * "เริ่มจากใบเสร็จ" and a white group with ถ่ายรูปใบเสร็จ / แนบไฟล์ /
 * กรอกข้อมูลเอง. Picking a file here hands it to the parent (CaptureFlow),
 * which switches to ExpenseForm — OCR runs there (ExpenseForm triggers it
 * automatically for an `initialFile`), so this component owns capture only,
 * not any OCR/form logic.
 */
import { useRef, useState } from "react";
import { Group, Icon, Notice, PageShell, buttonClass } from "./ui";
import { BlurFade } from "./magic";
import { MAX_BATCH_FILES, getBatchFileCountError } from "@/lib/batchFileLimit";

export default function CaptureStep({
  onFileSelected,
  onSkip,
}: {
  onFileSelected: (files: File[]) => void;
  onSkip: () => void;
}) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    const countError = getBatchFileCountError(files.length);
    if (countError) {
      setError(countError);
      return;
    }
    setError(null);
    onFileSelected(files);
  }

  return (
    <PageShell wide>
      <div className="grid min-w-0 items-start gap-3 md:grid-cols-[1.2fr_1fr] md:items-stretch md:pt-2">
        <BlurFade>
          <Group tone="mint" className="grid gap-2.5 !bg-[#DBEEE5] !p-[19px] md:h-full md:min-h-[270px] md:content-center md:!p-[27px]">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-[var(--brand)] text-white" aria-hidden="true">
              <Icon name="camera" size={25} />
            </span>
            <h1 className="text-[32px] font-bold leading-[1.2] text-[var(--ink)] md:text-[40px]">
              <span className="block">เริ่มจาก</span>
              <span className="block">ใบเสร็จ</span>
            </h1>
            <p className="text-[13px] text-[var(--muted)]">ถ่ายรูปหรือแนบไฟล์ แล้วตรวจข้อมูลก่อนบันทึก</p>
          </Group>
        </BlurFade>

        <BlurFade index={1} className="md:self-start">
          <Group className="grid gap-4 md:mt-4">
            {error && (
              <Notice tone="error" role="alert">
                {error}
              </Notice>
            )}

            {/* Phones: the 54px round camera button with its label beside it;
                desktop: a full-width primary button. Same control either way. */}
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="group flex min-h-[58px] items-center gap-3 justify-self-start rounded-[14px] pr-2 text-[15px] font-bold text-[var(--brand-deep)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)] active:scale-[.97] md:min-h-[52px] md:w-full md:justify-center md:justify-self-stretch md:bg-[var(--brand)] md:px-4 md:text-white md:hover:bg-[var(--brand-deep)]"
            >
              <span className="grid h-[54px] w-[54px] shrink-0 place-items-center rounded-full bg-[var(--brand)] text-white shadow-[0_5px_12px_#17473735] group-hover:bg-[var(--brand-deep)] md:h-auto md:w-auto md:bg-transparent md:shadow-none md:group-hover:bg-transparent">
                <Icon name="camera" size={24} className="md:!h-5 md:!w-5" />
              </span>
              ถ่ายรูปใบเสร็จ
            </button>

            <button type="button" onClick={() => fileInputRef.current?.click()} className={buttonClass("secondary", "lg", "w-full")}>
              <Icon name="attach" size={20} />
              แนบไฟล์
            </button>

            {/* Rear-camera-first on mobile: accept + capture opens the camera directly. */}
            <input
              ref={cameraInputRef}
              type="file"
              multiple
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleChange}
            />
            {/* Regular file/photo picker — also supports PDF, no capture attribute. */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,application/pdf"
              className="hidden"
              onChange={handleChange}
            />

            <p className="text-center text-[13px] text-[var(--muted)]">
              แนบไฟล์ได้สูงสุด {MAX_BATCH_FILES} ไฟล์ต่อครั้ง · JPG / PNG / PDF
            </p>

            <button type="button" onClick={onSkip} className={buttonClass("ghost", "md", "w-full")}>
              <Icon name="edit" size={19} />
              กรอกข้อมูลเอง (ไม่มีรูป)
            </button>
          </Group>
        </BlurFade>
      </div>
    </PageShell>
  );
}
