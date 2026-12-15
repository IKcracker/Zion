import { Card, CardContent, CardHeader, CardTitle } from "@zion/ui/components/card";
import { Field, Input } from "@zion/ui/components/form";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { updateProfile } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { AppFrame } from "@/components/app-frame";
import { ListSkeleton, PageHeader } from "@/components/page";
import { getMe } from "@/lib/data";

export const metadata: Metadata = { title: "Account" };

export default function AccountPage() {
  return (
    <AppFrame>
      <PageHeader title="Account settings" />
      <Suspense fallback={<ListSkeleton rows={3} />}>
        <Account />
      </Suspense>
    </AppFrame>
  );
}

async function Account() {
  const { profile } = await getMe();
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
        </CardHeader>
        <CardContent>
          <ActionForm action={updateProfile} submitLabel="Save profile">
            <Field label="Email" htmlFor="email" hint="Your sign-in address.">
              <Input id="email" value={profile.email} disabled readOnly />
            </Field>
            <Field label="Full name" htmlFor="fullName">
              <Input
                id="fullName"
                name="fullName"
                defaultValue={profile.fullName ?? ""}
                maxLength={120}
              />
            </Field>
          </ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Security</CardTitle>
        </CardHeader>
        <CardContent>
          <Link className="text-sm text-primary hover:underline" href="/account/password">
            Change password
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
