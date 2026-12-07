"use client";

import { signIn, useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { BlurFade } from "@/components/magic";
import { ILLUSTRATION, Notice, buttonClass } from "@/components/ui";

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginPageContent />
    </Suspense>
  );
}

/**
 * `?error=` values that mean an existing session ran out rather than a
 * refused sign-in: next-auth's SessionRequired, and the token-refresh failure
 * lib/auth.ts records. Shown as the "sign in again" state (design 97).
 */
const SESSION_EXPIRED_ERRORS = new Set(["SessionRequired", "RefreshAccessTokenError"]);

function LoginPageContent() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const error = searchParams.get("error");
  const sessionExpired = error !== null && SESSION_EXPIRED_ERRORS.has(error);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    if (status === "authenticated" && session) {
      router.replace("/");
    }
  }, [status, session, router]);

  return (
    // The root layout reserves 5rem under <main> for the mobile tab bar,
    // which isn't rendered while signed out; subtract it so the card sits
    // in the visual middle of the screen.
    <div className="mx-auto grid min-h-[calc(100dvh-5rem)] w-full max-w-[490px] content-center gap-3.5 p-[22px] md:min-h-[100dvh] md:max-w-[1100px] md:grid-cols-[1.1fr_0.9fr] md:items-center md:gap-6">
      <div className="overflow-hidden rounded-[24px] bg-[#E1EFE8]">
        {/* Two crops of the same scene: wide for the desktop column, closer
            for the phone where it sits above the sign-in group. */}
        <picture>
          <source media="(min-width: 1024px)" srcSet="/ui/login/login-hero-desktop.webp" />
          <img
            src="/ui/login/login-hero-mobile.webp"
            alt="ทีมงานและบิลลี่กำลังถ่ายรูปใบเสร็จ"
            width={1170}
            height={900}
            fetchPriority="high"
            className="block aspect-[12/10] max-h-[46dvh] w-full object-cover md:aspect-[4/3] md:max-h-[60dvh]"
          />
        </picture>
      </div>

      <BlurFade as="section" className="grid gap-3.5 rounded-[22px] bg-[var(--surface)] p-4">
        {sessionExpired ? (
          <div className="grid justify-items-center gap-2 pt-1 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element -- static illustration */}
            <img src={ILLUSTRATION.session} alt="" width={112} height={112} className="h-28 w-28 object-contain" />
            <h1 className="text-[22px] font-bold leading-snug text-[var(--ink)]">ต้องเข้าสู่ระบบอีกครั้ง</h1>
            <p className="text-[15px] text-[var(--ink)]">เพื่อความปลอดภัย ระบบออกจากบัญชีอัตโนมัติ เข้าสู่ระบบอีกครั้งเพื่อทำงานต่อ</p>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element -- tiny static logo */}
            <img src="/ui/tdfb-logo.png" alt="โลโก้ TDFB" width={46} height={46} className="h-[46px] w-[46px] shrink-0 rounded-[10px]" />
            <h1 className="text-[27px] font-bold leading-tight text-[var(--ink)]">TDFB Expense</h1>
          </div>
        )}

        {error && !sessionExpired && (
          <Notice tone="error" role="alert">
            {error === "AccessDenied"
              ? "บัญชีนี้ยังไม่มีสิทธิ์ใช้งาน — ใช้อีเมล @tdfb.co ที่อยู่ในทีม หรือติดต่อเบนซ์"
              : "เข้าสู่ระบบไม่สำเร็จ ลองใหม่อีกครั้ง"}
          </Notice>
        )}

        <button
          type="button"
          onClick={() => {
            setSigningIn(true);
            signIn("google", { callbackUrl: "/" });
          }}
          disabled={signingIn}
          className={buttonClass("primary", "lg", "w-full active:scale-[0.97] disabled:active:scale-100")}
        >
          {signingIn ? (
            <>
              <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
              กำลังพาไปหน้า Google...
            </>
          ) : (
            "เข้าสู่ระบบด้วย Google"
          )}
        </button>

        <p className="text-center text-[13px] text-[var(--muted)]">ใช้ได้เฉพาะอีเมล @tdfb.co</p>
      </BlurFade>
    </div>
  );
}
