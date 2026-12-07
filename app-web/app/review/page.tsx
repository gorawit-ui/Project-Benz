import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import ReviewList from "@/components/ReviewList";
import { PageHeader, PageShell } from "@/components/ui";

export default async function ReviewPage() {
  const session = await getServerSession(authOptions);
  if (!session) {
    redirect("/login");
  }

  return (
    <PageShell wide>
      <PageHeader title="ตรวจทาน" />
      <ReviewList />
    </PageShell>
  );
}
