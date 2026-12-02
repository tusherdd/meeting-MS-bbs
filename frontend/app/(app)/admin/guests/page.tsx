import type { Metadata } from "next";
import { Suspense } from "react";
import { GuestsAdmin } from "@/components/admin/guests-admin";
import { LoadingBlock } from "@/components/ui/spinner";
import { getMessages } from "@/messages/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).admin.guests.title };
}

/** v1.24 part 3: the guest directory "অতিথি তালিকা" (ADMIN and SUPER_ADMIN; SPEC.md §6.15). */
export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <GuestsAdmin />
    </Suspense>
  );
}
