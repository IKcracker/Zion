import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input } from "@zion/ui/components/form";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { updateProfile } from "@/app/actions";
import { deleteMyAccount, requestAccountExport } from "@/app/commercial-actions";
import { ActionForm } from "@/components/action-form";
import { AppFrame } from "@/components/app-frame";
import { ExportList } from "@/components/exports";
import { ListSkeleton, PageHeader } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getMe } from "@/lib/data";
import type { DataExport } from "@/lib/types";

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
  const [{ profile, organisations }, exports] = await Promise.all([
    getMe(),
    apiGet<DataExport[]>(`/data-exports${qs({ scope: "account" })}`),
  ]);
  const building = exports.some((e) => e.status === "queued" || e.status === "running");
  const owned = organisations.filter((o) => o.role === "owner");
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
      <Card>
        <CardHeader>
          <CardTitle>Your data</CardTitle>
          <CardDescription>
            A compressed JSON file of your profile, your AI conversations and the records you
            created or that are recorded against your account. A whole organisation is exported by
            an owner from its settings. Each file is kept for 7 days.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <ExportList exports={exports} />
          {!building && (
            <ActionForm
              action={requestAccountExport}
              submitLabel="Request export"
              variant="outline"
            />
          )}
        </CardContent>
      </Card>
      <Card className="border-destructive/30">
        <CardHeader>
          <CardTitle>Delete account</CardTitle>
          <CardDescription>
            Removes your sign-in, profile and memberships immediately. Records you created in an
            organisation stay with that organisation, without your name. An organisation&apos;s last
            owner must transfer ownership or delete the organisation first.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {owned.length > 0 && (
            <p className="mb-4 text-sm text-muted-foreground">
              You own: {owned.map((o) => o.name).join(", ")}.
            </p>
          )}
          <ActionForm
            action={deleteMyAccount}
            submitLabel="Delete my account"
            variant="destructive"
            confirm="Delete your account permanently? This cannot be undone."
          >
            <Field label="Type your email address to confirm" htmlFor="confirmEmail">
              <Input
                id="confirmEmail"
                name="confirmEmail"
                type="email"
                required
                autoComplete="off"
              />
            </Field>
          </ActionForm>
        </CardContent>
      </Card>
    </div>
  );
}
