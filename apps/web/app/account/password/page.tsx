import { Card, CardContent, CardHeader, CardTitle } from "@zion/ui/components/card";
import { Field, Input } from "@zion/ui/components/form";
import type { Metadata } from "next";
import { updatePassword } from "@/app/(auth)/actions";
import { ActionForm } from "@/components/action-form";
import { AppFrame } from "@/components/app-frame";

export const metadata: Metadata = { title: "Change password" };

/** Also the landing page of password-reset e-mails (via /auth/callback). */
export default function PasswordPage() {
  return (
    <AppFrame>
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <CardTitle>Choose a new password</CardTitle>
        </CardHeader>
        <CardContent>
          <ActionForm action={updatePassword} submitLabel="Update password" resetOnSuccess>
            <Field label="New password" htmlFor="password" hint="At least 8 characters.">
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
              />
            </Field>
            <Field label="Confirm password" htmlFor="confirm">
              <Input
                id="confirm"
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
              />
            </Field>
          </ActionForm>
        </CardContent>
      </Card>
    </AppFrame>
  );
}
