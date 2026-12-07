import Link from "next/link";
import { ILLUSTRATION, buttonClass } from "@/components/ui";

/** 404 for any unknown URL (design 95). */
export default function NotFound() {
  return (
    <div className="px-4 py-5 md:px-8">
      <section className="mx-auto my-[clamp(16px,7vh,64px)] flex w-full max-w-[520px] flex-col items-center gap-3 rounded-[22px] bg-[var(--surface)] px-4 py-6 text-center md:px-8">
        {/* eslint-disable-next-line @next/next/no-img-element -- static illustration */}
        <img src={ILLUSTRATION.notFound} alt="" width={190} height={164} className="h-[164px] w-[190px] object-contain" />
        <h1 className="text-[34px] font-bold leading-tight text-[var(--ink)]">ไม่พบหน้านี้</h1>
        <p className="text-[15px] text-[var(--ink)]">ลิงก์อาจพิมพ์ผิด หรือหน้านี้ถูกย้ายแล้ว</p>
        <Link href="/" className={buttonClass("primary", "lg", "mt-1 w-full max-w-[320px]")}>
          กลับไปหน้าบันทึกบิล
        </Link>
      </section>
    </div>
  );
}
