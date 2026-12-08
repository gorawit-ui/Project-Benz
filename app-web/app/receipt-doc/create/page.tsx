import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import ReceiptDocForm from "@/components/ReceiptDocForm";
import { PageHeader, PageShell } from "@/components/ui";

export default async function CreateReceiptDocPage() {
  const session = await getServerSession(authOptions);
  if (!session) {
    redirect("/login");
  }

  return (
    <PageShell wide>
      <PageHeader title="เอกสารรับเงิน" subtitle="สร้าง PDF สำหรับบิลเงินสดหรือบิลที่ต้องใช้หลักฐานเพิ่ม" />
      <ReceiptDocForm defaultPayeeName={session.user?.name ?? ""} />
    </PageShell>
  );
}
