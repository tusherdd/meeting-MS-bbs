"use client";

import { ChangePasswordForm } from "@/components/auth/change-password-form";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import type { Profile } from "@/lib/types";
import { useT } from "@/providers/locale-provider";
import { LoginEmailSection } from "./login-email-section";

/**
 * v1.26 part C: one card "লগইন ও নিরাপত্তা" with two sections — login email change (verification
 * link to the new address, no admin approval) and the voluntary password change.
 */
export function LoginSecurityCard({ profile }: { profile: Profile }) {
  const t = useT();
  return (
    <Card>
      <CardHeader title={t.profile.securityTitle} />
      <CardBody className="space-y-6" data-testid="login-security-card">
        <LoginEmailSection profile={profile} />
        <div className="border-t border-slate-100 pt-6">
          <ChangePasswordForm embedded />
        </div>
      </CardBody>
    </Card>
  );
}
