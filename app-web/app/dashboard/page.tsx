import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import DashboardView from "@/components/DashboardView";
import { PageHeader, PageShell, buttonClass } from "@/components/ui";

export default async function DashboardPage() {
  const session = await getServerSession(authOptions);
  if (!session) {
    redirect("/login");
  }
  const teamKey = session.team?.key?.toUpperCase();

  return (
    <PageShell wide>
      <PageHeader
        title="ภาพรวม"
        subtitle={`ภาพรวมค่าใช้จ่ายทีม${teamKey ? ` ${teamKey}` : ""}`}
        action={
          <Link href="/" className={buttonClass("primary", "lg")}>
            + บันทึกบิล
          </Link>
        }
      />
      <DashboardView />
    </PageShell>
  );
}
