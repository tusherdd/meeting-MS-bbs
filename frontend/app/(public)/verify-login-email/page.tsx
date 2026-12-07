import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingBlock } from "@/components/ui/spinner";
import { VerifyEmail } from "@/components/auth/verify-email";
import { getMessages } from "@/messages/server";

/** v1.26 part C: the link in the mail to the new login email (public, single use). */
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).auth.verifyLoginTitle };
}

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <VerifyEmail kind="login" />
    </Suspense>
  );
}
