import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ApiError, apiGet } from "./api";
import type { Attention, Me, Organisation } from "./types";

export const getMe = cache(() => apiGet<Me>("/me"));

/** Resolves a workspace slug to an organisation the caller belongs to; anything else is a 404. */
export const getWorkspace = cache(async (slug: string): Promise<Organisation> => {
  const me = await getMe();
  const summary = me.organisations.find((org) => org.slug === slug);
  if (!summary) notFound();
  return apiGet<Organisation & { role: Organisation["role"] }>(`/organisations/${summary.id}`);
});

/** Counts of what waits for a person; shared by the navigation badges and the dashboard. */
export const getAttention = cache((organisationId: string) =>
  apiGet<Attention>(`/organisations/${organisationId}/attention`),
);

/** Maps API 404s to the not-found UI; other errors propagate to the nearest error boundary. */
export async function orNotFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
}
