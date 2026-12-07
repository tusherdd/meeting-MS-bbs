"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert, ErrorAlert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { authApi } from "@/lib/endpoints";
import { DEFAULT_AFTER_LOGIN } from "@/lib/safe-next";
import { type ChangePasswordForm as Values } from "@/lib/schemas";
import { useSchemas } from "@/lib/hooks/use-schemas";
import { requiredFields } from "@/lib/required-fields";
import { useT } from "@/providers/locale-provider";
import { useAuth, useCurrentUser } from "@/providers/auth-provider";
import { PasswordInput } from "./password-input";
import { PasswordRules } from "./password-rules";

/**
 * /change-password: forced after first login (mustChangePassword, SUPER_ADMIN only) and voluntary.
 * `embedded`: the same form as a section of the profile's "লগইন ও নিরাপত্তা" card (no page heading,
 * no redirect afterwards; v1.26 part C).
 */
export function ChangePasswordForm({ embedded = false }: { embedded?: boolean }) {
  const { changePasswordSchema } = useSchemas();
  const t = useT();
  const user = useCurrentUser();
  const { reload } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const schema = useMemo(
    () => changePasswordSchema(user.loginEmail),
    [changePasswordSchema, user.loginEmail],
  );
  const req = requiredFields(schema);

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" },
  });
  const password = useWatch({ control: form.control, name: "newPassword" });
  const { errors } = form.formState;

  const change = useMutation({
    mutationFn: authApi.changePassword,
    onSuccess: async (res) => {
      // The backend set fresh cookies; reload /auth/me so mustChangePassword becomes false.
      toast.show(res.message || t.auth.changed);
      form.reset();
      await reload();
      if (!embedded) router.replace(DEFAULT_AFTER_LOGIN);
    },
  });

  const idp = embedded ? "profile-" : "";
  const formNode = (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit((v) =>
        change.mutate({ currentPassword: v.currentPassword, newPassword: v.newPassword }),
      )}
    >
      {change.isError && <ErrorAlert error={change.error} />}
      <PasswordInput
        id={`${idp}currentPassword`}
        label={t.auth.currentPassword}
        autoComplete="current-password"
        required={req.currentPassword}
        error={errors.currentPassword?.message}
        {...form.register("currentPassword")}
      />
      <PasswordInput
        id={`${idp}newPassword`}
        label={t.auth.newPassword}
        autoComplete="new-password"
        required={req.newPassword}
        error={errors.newPassword?.message}
        {...form.register("newPassword")}
      />
      <PasswordRules password={password} email={user.loginEmail} />
      <PasswordInput
        id={`${idp}confirmPassword`}
        label={t.auth.confirmPassword}
        autoComplete="new-password"
        required={req.confirmPassword}
        error={errors.confirmPassword?.message}
        {...form.register("confirmPassword")}
      />
      <Button
        type="submit"
        className="w-full"
        loading={change.isPending}
        loadingText={t.auth.saving}
      >
        {t.auth.changeButton}
      </Button>
    </form>
  );

  if (embedded) {
    // v1.26 part C: a section of the "লগইন ও নিরাপত্তা" card on /profile (LoginSecurityCard).
    return (
      <section aria-labelledby="profile-password-title" className="space-y-3">
        <h3 id="profile-password-title" className="font-semibold text-slate-900">
          {t.profile.passwordTitle}
        </h3>
        <p className="text-sm text-slate-600">{t.profile.passwordHint}</p>
        <div className="max-w-lg">{formNode}</div>
      </section>
    );
  }

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">{t.auth.changeTitle}</h1>
      {user.mustChangePassword && <Alert tone="warning">{t.auth.changeForcedNotice}</Alert>}
      <Card>
        <CardBody>{formNode}</CardBody>
      </Card>
    </div>
  );
}
