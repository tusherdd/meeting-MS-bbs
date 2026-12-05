import type { Metadata } from "next";
import { MobileAppDownload } from "@/components/mobile-app/mobile-app-download";
import { getMessages } from "@/messages/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).mobileApp.title };
}

/** v1.25 part 2: public download page of the Android app (SPEC.md §15). */
export default function Page() {
  return <MobileAppDownload />;
}
