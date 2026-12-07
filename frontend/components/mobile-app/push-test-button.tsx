"use client";

import { useMutation } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { useToast } from "@/components/ui/toast";
import { isApiError, requestIdOf } from "@/lib/api";
import { devicesApi } from "@/lib/endpoints";
import { isInApp } from "@/lib/in-app-viewer";
import { useT } from "@/providers/locale-provider";

const noSubscribe = () => () => {};

/** True only inside the Android app; false on the server (no hydration mismatch). */
export function useInApp(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => isInApp(navigator.userAgent),
    () => false,
  );
}

/**
 * v1.26 (SPEC.md §6.5): "পরীক্ষামূলক বিজ্ঞপ্তি পাঠান" in the user menu, only inside the app.
 * POST /devices/test; the server's message (no phone registered, push off, …) is shown on failure.
 */
export function PushTestButton({ className }: { className?: string }) {
  const t = useT();
  const toast = useToast();
  const inApp = useInApp();
  const send = useMutation({
    mutationFn: devicesApi.test,
    onSuccess: () => toast.show(t.push.testSent, "success"),
    onError: (err) =>
      toast.show(isApiError(err) ? err.message : t.push.testFailed, "error", requestIdOf(err)),
  });
  if (!inApp) return null;
  return (
    <button
      type="button"
      onClick={() => send.mutate()}
      disabled={send.isPending}
      className={className}
      data-testid="push-test-button"
    >
      {send.isPending ? t.push.sending : t.push.sendTest}
    </button>
  );
}
