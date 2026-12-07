"use client";

/**
 * Two-step capture flow for the "/" page: CaptureStep (just the two big
 * buttons) first, then ExpenseForm once a file is picked — or immediately
 * if the user chooses "กรอกข้อมูลเอง (ไม่มีรูป)". NavBar stays mounted above
 * this in app/layout.tsx regardless of which step is showing.
 */
import { useState } from "react";
import CaptureStep from "./CaptureStep";
import ExpenseForm from "./ExpenseForm";
import BatchExpenseForm from "./BatchExpenseForm";
import { Icon, PageHeader, PageShell, buttonClass } from "./ui";

export default function CaptureFlow({ recordedByName }: { recordedByName: string }) {
  const [step, setStep] = useState<"capture" | "form">("capture");
  const [initialFiles, setInitialFiles] = useState<File[]>([]);

  function backToCapture() {
    setInitialFiles([]);
    setStep("capture");
  }

  if (step === "capture") {
    return (
      <CaptureStep
        onFileSelected={(files) => {
          setInitialFiles(files);
          setStep("form");
        }}
        onSkip={() => {
          setInitialFiles([]);
          setStep("form");
        }}
      />
    );
  }

  if (initialFiles.length > 1) {
    return <BatchExpenseForm files={initialFiles} />;
  }

  return (
    <PageShell wide>
      <PageHeader
        title="บันทึกบิล"
        subtitle={recordedByName ? `บันทึกโดย ${recordedByName}` : undefined}
        action={
          <button type="button" onClick={backToCapture} className={buttonClass("ghost", "md", "-mr-2")}>
            <Icon name="refresh" size={18} />
            เริ่มใหม่
          </button>
        }
      />
      <ExpenseForm recordedByName={recordedByName} initialFile={initialFiles[0] ?? null} onNextBill={backToCapture} />
    </PageShell>
  );
}
