import { redirect } from "next/navigation";
import { requireMaster } from "@/lib/auth";
import BasBulkSend from "@/components/BasBulkSend";

export const dynamic = "force-dynamic";

/** Bulk send of the BAS documents request to the clients a master admin queued. Master admins only. */
export default async function BasBulkPage() {
  const me = await requireMaster();
  if (!me) redirect("/");
  return <main className="wrap" style={{ paddingBlock: 20 }}><BasBulkSend /></main>;
}
