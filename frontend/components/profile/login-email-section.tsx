"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { PasswordInput } from "@/components/auth/password-input";
import { Alert, ErrorAlert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { profileApi, queryKeys } from "@/lib/endpoints";
import { useSchemas } from "@/lib/hooks/use-schemas";
import { requiredFields } from "@/lib/required-fields";
import { type LoginEmailRequestValues } from "@/lib/schemas";
import type { Profile } from "@/lib/types";
import { useT } from "@/providers/locale-provider";

/**
 * v1.26 part C: change my login email — new address + current password → verification link to
 * the new address (no admin approval). While pending: "আবার পাঠান" and "বাতিল".
 */
export function LoginEmailSection({ profile }: { profile: Profile }) {
  const { loginEmailRequestSchema } = useSchemas();
  const req = requiredFields(loginEmailRequestSchema);
  const t = useT();
  const queryClient = useQueryClient();
  const toast = useToast();
  const form = useForm<LoginEmailRequestValues>({
    resolver: zodResolver(loginEmailRequestSchema),
    defaultValues: { newEmail: "", currentPassword: "" },
  });
  const { errors } = form.formState;
  const pending = profile.pendingLoginEmail;

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.profile });
  const request = useMutation({
    mutationFn: (v: LoginEmailRequestValues) =>
      profileApi.requestLoginEmail({
        newEmail: v.newEmail.trim().toLowerCase(),
        currentPassword: v.currentPassword,
      }),
    onSuccess: async (res) => {
      toast.show(res.message);
      form.reset();
      await refresh();
    },
  });
  const resend = useMutation({
    mutationFn: profileApi.resendLoginEmail,
    onSuccess: (res) => toast.show(res.message),
  });
  const cancel = useMutation({
    mutationFn: profileApi.cancelLoginEmail,
    onSuccess: async (res) => {
      toast.show(res.message);
      await refresh();
    },
  });

  return (
    <section
      aria-labelledby="login-email-title"
      className="space-y-4"
      data-testid="login-email-section"
    >
      <h3 id="login-email-title" className="font-semibold text-slate-900">
        {t.profile.loginEmailSectionTitle}
      </h3>
      <dl className="text-sm">
        <dt className="text-slate-600">{t.profile.loginEmailCurrent}</dt>
        <dd className="font-medium break-all text-slate-900" data-testid="login-email-current">
          {profile.loginEmail}
        </dd>
      </dl>

      {pending && (
        <Alert tone="warning" title={t.profile.loginEmailPending(pending)}>
          <p>{t.profile.loginEmailPendingHint}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={resend.isPending}
              loadingText={t.common.working}
              disabled={cancel.isPending}
              onClick={() => resend.mutate()}
            >
              {t.profile.loginEmailResend}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={cancel.isPending}
              loadingText={t.common.working}
              disabled={resend.isPending}
              onClick={() => cancel.mutate()}
            >
              {t.profile.loginEmailCancel}
            </Button>
          </div>
        </Alert>
      )}
      {resend.isError && <ErrorAlert error={resend.error} />}
      {cancel.isError && <ErrorAlert error={cancel.error} />}

      <form
        noValidate
        data-testid="login-email-form"
        className="max-w-lg space-y-4"
        onSubmit={form.handleSubmit((v) => request.mutate(v))}
      >
        {request.isError && <ErrorAlert error={request.error} />}
        <Input
          id="login-email-new"
          type="email"
          autoComplete="email"
          label={t.profile.loginEmailRequest}
          required={req.newEmail}
          hint={pending ? t.profile.loginEmailReplaceHint : t.profile.loginEmailHint}
          error={errors.newEmail?.message}
          {...form.register("newEmail")}
        />
        <PasswordInput
          id="login-email-current-password"
          label={t.auth.currentPassword}
          autoComplete="current-password"
          required={req.currentPassword}
          error={errors.currentPassword?.message}
          {...form.register("currentPassword")}
        />
        <Button
          type="submit"
          className="w-full sm:w-auto"
          loading={request.isPending}
          loadingText={t.profile.emailSending}
        >
          {t.profile.loginEmailSubmit}
        </Button>
      </form>
    </section>
  );
}
