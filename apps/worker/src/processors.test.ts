import type { Job } from "bullmq";
import { describe, expect, it } from "vitest";
import { dispatch, registry } from "./processors";

const job = (name: string) => ({ id: "1", name, data: {} }) as unknown as Job;

describe("dispatch", () => {
  const process = dispatch(registry.maintenance!);

  it("routes jobs to their handler", async () => {
    await expect(process(job("maintenance.ping"))).resolves.toMatchObject({ jobId: "1" });
  });

  it("fails unknown jobs as unrecoverable", async () => {
    await expect(process(job("maintenance.unknown"))).rejects.toThrow(/No handler registered/);
  });
});
