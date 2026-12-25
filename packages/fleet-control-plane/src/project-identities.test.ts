import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  LIMITS,
  projectIdentityRequestSchema,
  projectIdentityResponseSchema,
} from "@gh-symphony/management-protocol";
import { openFleetStore } from "./store.js";
import { createEnrollmentService } from "./enrollment.js";
import { createSessionService, SESSION_LIFETIME_MS } from "./sessions.js";
import { createObservationService } from "./observations.js";
import { createProjectIdentityService } from "./project-identities.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
it("fences allocation by authenticated session and preserves scoped mappings", async () => {
  const root = realpathSync(
    mkdtempSync(join(tmpdir(), "identity-allocation-"))
  );
  roots.push(root);
  const store = openFleetStore(root);
  let now = new Date();
  const enrollment = createEnrollmentService(store, {
    now: () => now,
    invalidateManagementAccess: (db, env) => {
      sessions.invalidate(db, env);
      return undefined;
    },
  });
  const observations = createObservationService(store, {
    now: () => now,
    invalidateProject: () => undefined,
  });
  const sessions = createSessionService(store, enrollment, {
    now: () => now,
    receiveObservation: observations.receiveObservation,
  });
  const service = createProjectIdentityService(observations, sessions);
  async function enroll() {
    const token = await enrollment.createEnvironment({ name: "Host" });
    const identity = await enrollment.enroll({
      protocolVersion: 1,
      requestId: randomUUID(),
      token: token.token,
    });
    const open = () =>
      sessions.openSession(identity, {
        protocolVersion: 1,
        requestId: randomUUID(),
        environmentId: identity.environmentId,
        agentId: identity.agentId,
        agentVersion: "test",
        host: { hostname: "host", os: "linux" },
      });
    return { identity, open, session: await open() };
  }
  try {
    const a = await enroll();
    const b = await enroll();
    // Construct only the strict wire envelope, without session response fields.
    const request = {
      protocolVersion: 1 as const,
      requestId: randomUUID(),
      environmentId: a.identity.environmentId,
      sessionId: a.session.sessionId,
      localProjectIds: ["same"],
    };
    const first = service.identify(a.identity, request);
    expect(service.identify(a.identity, request)).toEqual(first);
    expect(
      service.identify(b.identity, {
        ...request,
        environmentId: b.identity.environmentId,
        sessionId: b.session.sessionId,
      }).projects[0].projectId
    ).not.toBe(first.projects[0].projectId);
    expect(() => service.identify(b.identity, request)).toThrow();
    expect(() =>
      service.identify({ ...a.identity, credential: "invalid" }, request)
    ).toThrow();
    expect(() =>
      service.identify(a.identity, { ...request, sessionId: randomUUID() })
    ).toThrow();
    expect(
      store.database.prepare("SELECT count(*) n FROM observed_projects").get()!
        .n
    ).toBe(2);
    expect(
      (await enrollment.listEnvironments()).every(
        (e) => e.connection === "awaiting-signal"
      )
    ).toBe(true);
    now = new Date(now.getTime() + SESSION_LIFETIME_MS);
    expect(() => service.identify(a.identity, request)).toThrow();
    const next = await a.open();
    expect(
      service.identify(a.identity, { ...request, sessionId: next.sessionId })
        .projects
    ).toEqual(first.projects);
    expect(() => service.identify(a.identity, request)).toThrow();
    await enrollment.revoke(a.identity.environmentId);
    expect(() =>
      service.identify(a.identity, { ...request, sessionId: next.sessionId })
    ).toThrow();
  } finally {
    store.close();
  }
});
it("validates bounded unique allocation wire identities", () => {
  const envelope = {
    protocolVersion: 1,
    environmentId: randomUUID(),
    sessionId: randomUUID(),
    requestId: randomUUID(),
  };
  const parse = (localProjectIds: unknown) =>
    projectIdentityRequestSchema.parse({ ...envelope, localProjectIds });
  expect(parse([]).localProjectIds).toEqual([]);
  expect(
    parse(
      Array.from({ length: LIMITS.managedProjectsPerAgent }, (_, i) =>
        String(i)
      )
    ).localProjectIds
  ).toHaveLength(100);
  for (const ids of [
    ["x", "x"],
    [" "],
    ["é".repeat(2049)],
    Array.from({ length: 101 }, (_, i) => String(i)),
  ])
    expect(() => parse(ids)).toThrow();
  expect(() =>
    projectIdentityRequestSchema.parse({
      ...envelope,
      localProjectIds: [],
      projectId: randomUUID(),
    })
  ).toThrow();
  const project = {
    projectId: randomUUID(),
    environmentId: envelope.environmentId,
    localProjectId: "x",
  };
  expect(
    projectIdentityResponseSchema.parse({ ...envelope, projects: [project] })
      .projects
  ).toEqual([project]);
  expect(() =>
    projectIdentityResponseSchema.parse({
      ...envelope,
      projects: [{ ...project, environmentId: randomUUID() }],
    })
  ).toThrow();
  expect(() =>
    projectIdentityResponseSchema.parse({
      ...envelope,
      projects: [project, project],
    })
  ).toThrow();
});
