import {
  COMMAND_STATES,
  ERROR_CODES,
  LIMITS,
  LOG_STREAMS,
  OPERATOR_ACTOR,
  PROTOCOL_VERSION,
} from "./constants.js";
import type * as C from "./contracts.js";
import {
  array,
  boolean,
  enumeration,
  fail,
  integer,
  literal,
  object,
  optional,
  refine,
  schema,
  text,
  union,
  utf8Bytes,
  type Schema,
} from "./validation.js";

export const uuidSchema = refine(
  text,
  (v) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  "expected opaque UUID"
);
export const timestampSchema = refine(
  text,
  (v) => {
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z$/.exec(v);
    if (!match || !Number.isFinite(Date.parse(v))) return false;
    return new Date(v).toISOString().slice(0, 19) === match[1];
  },
  "expected valid UTC RFC3339 timestamp"
);
export const jsonValueSchema: Schema<C.JsonValue> = schema((value, path) => {
  function visit(v: unknown, depth: number): C.JsonValue {
    if (depth > 64) fail(path, "JSON nesting exceeds 64 levels");
    if (v === null || typeof v === "boolean" || typeof v === "string") return v;
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (Array.isArray(v))
      return Array.from(v, (item) => visit(item, depth + 1));
    if (
      typeof v === "object" &&
      v !== null &&
      Object.getPrototypeOf(v) === Object.prototype
    ) {
      return Object.fromEntries(
        Object.entries(v).map(([key, item]) => [key, visit(item, depth + 1)])
      );
    }
    return fail(path, "expected finite JSON data");
  }
  return visit(value, 0);
});
export const diagnosticSchema: Schema<C.Diagnostic> = object({
  code: enumeration(ERROR_CODES),
  message: text,
});
export const errorResponseSchema: Schema<C.ErrorResponse> = object({
  error: object({
    code: enumeration(ERROR_CODES),
    message: text,
    requestId: uuidSchema,
  }),
});
export const projectIdentitySchema: Schema<C.ProjectIdentity> = object({
  projectId: uuidSchema,
  environmentId: uuidSchema,
  localProjectId: text,
});
const base = {
  protocolVersion: literal(PROTOCOL_VERSION),
  requestId: uuidSchema,
};
const envelope = { ...base, environmentId: uuidSchema, sessionId: uuidSchema };
export const agentEnvelopeSchema: Schema<C.AgentEnvelope> = object(envelope);
const allocationLocalId = refine(
  text,
  (id) => Boolean(id.trim()) && utf8Bytes(id) <= 4096,
  "expected bounded nonblank local project ID"
);
export const projectIdentityRequestSchema: Schema<C.ProjectIdentityRequest> =
  object({
    ...envelope,
    localProjectIds: refine(
      array(allocationLocalId, LIMITS.managedProjectsPerAgent),
      (ids) => new Set(ids).size === ids.length,
      "duplicate local project IDs"
    ),
  });
export const projectIdentityResponseSchema: Schema<C.ProjectIdentityResponse> =
  refine(
    object({
      ...envelope,
      projects: array(projectIdentitySchema, LIMITS.managedProjectsPerAgent),
    }),
    (response) =>
      response.projects.every(
        (p) =>
          p.environmentId === response.environmentId &&
          Boolean(p.localProjectId.trim()) &&
          utf8Bytes(p.localProjectId) <= 4096
      ) &&
      new Set(response.projects.map((p) => p.projectId)).size ===
        response.projects.length &&
      new Set(response.projects.map((p) => p.localProjectId)).size ===
        response.projects.length,
    "invalid allocation identities"
  );

const host = object({
  hostname: text,
  os: enumeration(["linux", "darwin"] as const),
});
export const enrollmentRequestSchema: Schema<C.EnrollmentRequest> = object({
  ...base,
  token: text,
});
export const enrollmentResponseSchema: Schema<C.EnrollmentResponse> = object({
  ...base,
  environmentId: uuidSchema,
  agentId: uuidSchema,
  credential: text,
});
export const sessionRequestSchema: Schema<C.SessionRequest> = object({
  ...base,
  environmentId: uuidSchema,
  agentId: uuidSchema,
  agentVersion: text,
  capabilities: optional(object({ setAutostart: optional(boolean) })),
  host,
});
export const sessionResponseSchema: Schema<C.SessionResponse> = object({
  ...envelope,
  expiresAt: timestampSchema,
});
export const acknowledgmentSchema: Schema<C.Acknowledgment> = object({
  ...envelope,
  receivedAt: timestampSchema,
});
export const processObservationSchema: Schema<C.ProcessObservation> =
  union<C.ProcessObservation>(
    object({
      state: literal("running"),
      observedAt: timestampSchema,
      identity: text,
      pid: integer(1),
    }),
    object({ state: literal("stopped"), observedAt: timestampSchema }),
    object({
      state: literal("unknown"),
      observedAt: timestampSchema,
      diagnostic: diagnosticSchema,
    })
  );
export const projectValidationSchema: Schema<C.ProjectValidation> =
  union<C.ProjectValidation>(
    object({ state: literal("valid") }),
    object({ state: literal("invalid"), diagnostic: diagnosticSchema })
  );
export const runSummarySchema: Schema<C.RunSummary> = object({
  runId: text,
  status: text,
  startedAt: timestampSchema,
  updatedAt: timestampSchema,
});
const runs = array(runSummarySchema, LIMITS.runSummariesPerProject);
const origin = enumeration([
  "control-plane",
  "agent-cli",
  "local-cli",
  "reconciler",
]);
const startCause = enumeration([
  "operator",
  "control_plane",
  "agent_cli",
  "boot_recovery",
  "crash_recovery",
]);
const exitSummary = {
  reason: enumeration([
    "operator_stop",
    "signal",
    "lease_lost",
    "fatal_startup",
    "fatal_runtime",
    "completed",
  ]),
  exitedAt: timestampSchema,
  signal: optional(text),
};
const supervisionFields = {
  desired: enumeration(["unset", "running", "stopped"]),
  desiredSetAt: timestampSchema,
  desiredSetBy: origin,
  state: enumeration([
    "idle",
    "starting",
    "running",
    "stopping",
    "stopped",
    "backoff",
    "crash_loop",
    "blocked_config",
  ]),
  lastStartCause: optional(startCause),
};
export const supervisionObservationSchema: Schema<C.SupervisionObservation> =
  object({
    ...supervisionFields,
    restartsInWindow: integer(0),
    lastExit: optional(object(exitSummary)),
  });

// Local disk records carry instance details that must stay off the wire.
const processFields = {
  pid: integer(1),
  processIdentity: schema((value, path) =>
    value === null ? null : text.parse(value, path)
  ),
};
export const startRecordSchema = object({
  version: literal(1),
  instanceId: uuidSchema,
  ...processFields,
  startedAt: timestampSchema,
  startCause,
  cliVersion: text,
});
export const stopIntentSchema = object({
  version: literal(1),
  requestId: optional(uuidSchema),
  requestedAt: timestampSchema,
  requestedBy: enumeration(["local-cli", "agent"]),
  commandId: optional(uuidSchema),
  target: object({ ...processFields, instanceId: optional(uuidSchema) }),
  force: boolean,
  signaledAt: optional(timestampSchema),
});
export const exitRecordSchema = object({
  version: literal(1),
  instanceId: optional(uuidSchema),
  ...exitSummary,
  diagnostic: optional(object({ code: text })),
});
export const projectSupervisionSchema = object({
  ...supervisionFields,
  restartWindow: object({ startedAt: timestampSchema, count: integer(0) }),
  lastExit: optional(exitRecordSchema),
});
export const projectObservationSchema: Schema<C.ProjectObservation> = object({
  projectId: uuidSchema,
  localProjectId: text,
  displayName: text,
  canonicalPath: refine(
    text,
    (v) => v.startsWith("/"),
    "expected Linux/macOS absolute folder"
  ),
  cliVersion: text,
  validation: projectValidationSchema,
  process: processObservationSchema,
  supervision: optional(supervisionObservationSchema),
  observedAt: timestampSchema,
  snapshot: optional(jsonValueSchema),
  snapshotObservedAt: optional(timestampSchema),
  snapshotError: optional(diagnosticSchema),
  runs,
});
const inventory = refine(
  object({
    revisionId: uuidSchema,
    pageIndex: integer(0, 99),
    pageCount: integer(1, 100),
    projects: array(projectObservationSchema, LIMITS.managedProjectsPerAgent),
  }),
  (v) =>
    v.pageIndex < v.pageCount &&
    new Set(v.projects.map((p) => p.projectId)).size === v.projects.length &&
    new Set(v.projects.map((p) => p.localProjectId)).size === v.projects.length,
  "invalid inventory page or duplicate project identity"
);
export const observationRequestSchema: Schema<C.ObservationRequest> = schema(
  (input, path) => {
    // Measure before traversal; rejects cycles/non-JSON without echoing contents.
    let encoded: string | undefined;
    try {
      encoded = JSON.stringify(input);
    } catch {
      fail(path, "body is not JSON");
    }
    if (
      encoded === undefined ||
      utf8Bytes(encoded) > LIMITS.observationBodyBytes
    )
      fail(path, "observation body exceeds limit or is missing");
    return object({
      ...envelope,
      sequence: integer(0),
      observedAt: timestampSchema,
      inventory,
    }).parse(input, path);
  }
);
/** HTTP consumers use this before parsing so whitespace also counts toward 4 MiB. */
export function parseObservationBody(body: string): C.ObservationRequest {
  if (utf8Bytes(body) > LIMITS.observationBodyBytes)
    fail("$", "observation body exceeds limit");
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    fail("$", "malformed JSON body");
  }
  return observationRequestSchema.parse(value);
}

/** Pre-extension v1 peers reject unknown keys. Project only validated messages. */
export function legacySessionRequest(
  input: C.SessionRequest
): C.SessionRequest {
  const request = sessionRequestSchema.parse(input);
  delete request.capabilities;
  return request;
}
export function legacyObservationRequest(
  input: C.ObservationRequest
): C.ObservationRequest {
  const request = observationRequestSchema.parse(input);
  for (const project of request.inventory.projects) delete project.supervision;
  return request;
}

function positiveLifetime(v: {
  submittedAt: string;
  expiresAt: string;
}): boolean {
  return Date.parse(v.submittedAt) < Date.parse(v.expiresAt);
}

const processOperation = { operation: enumeration(["start", "stop"]) };
const autostart = { operation: literal("set-autostart"), enabled: boolean };
const command = {
  commandId: uuidSchema,
  projectId: uuidSchema,
  environmentId: uuidSchema,
  localProjectId: text,
  sessionId: uuidSchema,
  origin: optional(origin),
  actor: literal(OPERATOR_ACTOR),
  idempotencyKey: text,
  submittedAt: timestampSchema,
  expiresAt: timestampSchema,
};
export const lifecycleCommandSchema: Schema<C.LifecycleCommand> = refine(
  union<C.LifecycleCommand>(
    object({ ...command, ...processOperation }),
    object({ ...command, ...autostart })
  ),
  positiveLifetime,
  "expiry must follow submission"
);
const record = {
  ...command,
  state: enumeration(COMMAND_STATES),
  claimedAt: optional(timestampSchema),
  owner: optional(object({ agentId: uuidSchema, sessionId: uuidSchema })),
  completedAt: optional(timestampSchema),
  evidence: optional(jsonValueSchema),
  diagnostic: optional(diagnosticSchema),
  closure: optional(
    object({
      closedAt: timestampSchema,
      actor: literal(OPERATOR_ACTOR),
      reason: text,
    })
  ),
};
export const commandRecordSchema: Schema<C.CommandRecord> = refine(
  union<C.CommandRecord>(
    object({ ...record, ...processOperation }),
    object({ ...record, ...autostart })
  ),
  (v) => {
    const claimed = !["accepted", "expired"].includes(v.state);
    return (
      positiveLifetime(v) &&
      (v.claimedAt === undefined ||
        (Date.parse(v.claimedAt) >= Date.parse(v.submittedAt) &&
          Date.parse(v.claimedAt) <= Date.parse(v.expiresAt))) &&
      (v.completedAt === undefined ||
        (v.claimedAt !== undefined &&
          Date.parse(v.completedAt) >= Date.parse(v.claimedAt))) &&
      (!["succeeded", "failed"].includes(v.state) ||
        v.evidence !== undefined) &&
      claimed === (v.claimedAt !== undefined && v.owner !== undefined) &&
      (claimed || (v.claimedAt === undefined && v.owner === undefined)) &&
      ["succeeded", "failed"].includes(v.state) ===
        (v.completedAt !== undefined) &&
      (v.closure === undefined || v.state === "unknown")
    );
  },
  "command state contradicts claim, completion or unresolved closure"
);
export const claimRequestSchema: Schema<C.ClaimRequest> = object({
  ...envelope,
  commandId: uuidSchema,
});
const claimResponse: Schema<C.ClaimResponse> = refine(
  object({ ...envelope, command: commandRecordSchema }),
  (v) =>
    v.environmentId === v.command.environmentId &&
    v.command.owner?.sessionId === v.sessionId,
  "claim environment or owning session mismatch"
);
export const readSelectionSchema: Schema<C.ReadSelection> =
  union<C.ReadSelection>(
    object({
      kind: literal("runs"),
      limit: integer(1, LIMITS.runSummariesPerProject),
      cursor: optional(text),
    }),
    object({ kind: literal("run-detail"), runId: text }),
    object({
      kind: literal("log-chunk"),
      runId: text,
      stream: enumeration(LOG_STREAMS),
      cursor: optional(text),
      maxBytes: integer(1, LIMITS.logChunkBytes),
    })
  );
export const readRequestSchema: Schema<C.ReadRequest> = refine(
  object({
    readId: uuidSchema,
    projectId: uuidSchema,
    localProjectId: text,
    sessionId: uuidSchema,
    submittedAt: timestampSchema,
    expiresAt: timestampSchema,
    selection: readSelectionSchema,
  }),
  positiveLifetime,
  "expiry must follow submission"
);
export const readPayloadSchema: Schema<C.ReadPayload> = union<C.ReadPayload>(
  object({ kind: literal("runs"), runs, nextCursor: optional(text) }),
  object({ kind: literal("run-detail"), runId: text, detail: jsonValueSchema }),
  object({
    kind: literal("log-chunk"),
    runId: text,
    stream: enumeration(LOG_STREAMS),
    text: refine(
      schema<string>((v, p) =>
        typeof v === "string" ? v : fail(p, "expected log text")
      ),
      (v) => utf8Bytes(v) <= LIMITS.logChunkBytes,
      "log exceeds byte limit"
    ),
    cursor: text,
    reset: boolean,
    eof: boolean,
  })
);
export const readResultSchema: Schema<C.ReadResult> = union<C.ReadResult>(
  object({ readId: uuidSchema, state: literal("pending") }),
  object({
    readId: uuidSchema,
    state: literal("completed"),
    completedAt: timestampSchema,
    payload: readPayloadSchema,
  }),
  object({
    readId: uuidSchema,
    state: enumeration(["expired", "unavailable"] as const),
    diagnostic: diagnosticSchema,
  })
);
export const pollRequestSchema = agentEnvelopeSchema;
const pollResponse: Schema<C.PollResponse> = refine(
  object({
    ...envelope,
    commands: array(lifecycleCommandSchema, LIMITS.activeCommandsPerAgent),
    reads: array(readRequestSchema, LIMITS.pendingReadsPerAgent),
  }),
  (v) =>
    v.commands.every(
      (c) => c.environmentId === v.environmentId && c.sessionId === v.sessionId
    ) &&
    v.reads.every((r) => r.sessionId === v.sessionId) &&
    new Set(v.commands.map((c) => c.projectId)).size === v.commands.length &&
    new Set(v.reads.map((r) => r.projectId)).size === v.reads.length,
  "poll targets another environment/session or repeats a project slot"
);
export const agentResultSchema: Schema<C.AgentResult> = union<C.AgentResult>(
  object({
    kind: literal("command"),
    commandId: uuidSchema,
    state: enumeration(["succeeded", "failed", "unknown"] as const),
    observedAt: timestampSchema,
    evidence: jsonValueSchema,
    diagnostic: optional(diagnosticSchema),
  }),
  object({
    kind: literal("read"),
    result: refine(
      readResultSchema,
      (v) => v.state !== "pending",
      "cannot publish pending read"
    ),
  }) as Schema<C.AgentResult>
);
export const resultRequestSchema: Schema<C.ResultRequest> = object({
  ...envelope,
  result: agentResultSchema,
});

export const createEnvironmentRequestSchema: Schema<C.CreateEnvironmentRequest> =
  object({ name: text });
export const enrollmentTokenResponseSchema: Schema<C.EnrollmentTokenResponse> =
  object({
    environmentId: uuidSchema,
    token: text,
    expiresAt: timestampSchema,
  });
export const environmentRecordSchema: Schema<C.EnvironmentRecord> = refine(
  object({
    environmentId: uuidSchema,
    name: text,
    enrollment: enumeration(["pending", "enrolled", "revoked"] as const),
    connection: enumeration(["awaiting-signal", "online", "offline"] as const),
    lastContactAt: optional(timestampSchema),
    agentVersion: optional(text),
    host: optional(host),
  }),
  (v) =>
    (v.enrollment !== "revoked" || v.connection === "offline") &&
    (v.connection !== "online" ||
      (v.enrollment === "enrolled" && v.lastContactAt !== undefined)),
  "revoked requires offline; online requires enrolled agent and authenticated contact"
);
export const submitCommandRequestSchema = object(processOperation);
/** Use capabilities from the authenticated target session, never the operator payload. */
export function commandSchemasForSession(
  capabilities: C.SessionRequest["capabilities"]
) {
  const supported = capabilities?.setAutostart === true;
  const allowed = (command: C.LifecycleCommand) =>
    supported ||
    (command.operation !== "set-autostart" && command.origin === undefined);
  const message = "session does not support supervision fields";
  return {
    submitCommandRequestSchema: supported
      ? union<C.SubmitCommandRequest>(
          object(processOperation),
          object(autostart)
        )
      : submitCommandRequestSchema,
    pollResponseSchema: refine(
      pollResponse,
      (v) => v.commands.every(allowed),
      message
    ),
    claimResponseSchema: refine(
      claimResponse,
      (v) => allowed(v.command),
      message
    ),
  };
}
export const { pollResponseSchema, claimResponseSchema } =
  commandSchemasForSession(undefined);
export const submitCommandResponseSchema: Schema<C.SubmitCommandResponse> =
  object({ commandId: uuidSchema, state: literal("accepted") });
export const closeUnresolvedRequestSchema: Schema<C.CloseUnresolvedRequest> =
  object({ acknowledged: literal(true), reason: text });
const paging = {
  limit: integer(1, LIMITS.maximumPageSize),
  cursor: optional(text),
};
export const pageRequestSchema: Schema<C.PageRequest> = object(paging);
export const projectFilterSchema: Schema<C.ProjectFilter> = object({
  ...paging,
  environmentId: optional(uuidSchema),
  process: optional(enumeration(["running", "stopped", "unknown"] as const)),
  connection: optional(enumeration(["online", "offline"] as const)),
});
export const aggregateProjectSchema: Schema<C.AggregateProject> = refine(
  object({
    projectId: uuidSchema,
    environmentId: uuidSchema,
    localProjectId: text,
    managed: boolean,
    connection: enumeration(["online", "offline"] as const),
    lastReceivedAt: timestampSchema,
    observation: projectObservationSchema,
    fresh: optional(boolean),
    snapshotStale: optional(boolean),
    warnings: optional(
      array(
        object({
          state: enumeration(["identical", "unverified"] as const),
          projectIds: array(uuidSchema, LIMITS.maximumPageSize),
        }),
        2
      )
    ),
  }),
  (v) =>
    v.projectId === v.observation.projectId &&
    v.localProjectId === v.observation.localProjectId,
  "aggregate and observation identity mismatch"
);
export function pageSchema<T>(item: Schema<T>): Schema<C.Page<T>> {
  return object({
    items: array(item, LIMITS.maximumPageSize),
    nextCursor: optional(text),
  });
}

export const submitReadResponseSchema: Schema<C.SubmitReadResponse> = object({
  readId: uuidSchema,
});
