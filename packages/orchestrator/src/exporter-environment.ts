import {
  isAgentChildCredentialEnvironmentName,
  otlpReferenceName,
  profileAuthEnvironmentOwners,
  RESERVED_AGENT_API_KEYS,
  type WorkflowDefinition,
  type WorkflowOtlpPolicy,
} from "@gh-symphony/core";

import { OtlpValidationError } from "./otlp-validation-error.js";

function headerField(
  policy: WorkflowOtlpPolicy | null | undefined,
  name: string
): string {
  for (const signal of ["logs", "metrics"] as const) {
    const headers = policy?.[signal]?.headers;
    if (!headers) continue;
    const field = `observability.otlp.${signal}.headers`;
    const references =
      typeof headers === "string" ? [headers] : Object.values(headers);
    if (references.some((ref) => otlpReferenceName(ref, field) === name))
      return field;
  }
  return "observability.otlp.headers";
}

/** Validate name-only ownership, then return exporter references for stripping. */
export function validateExporterCredentialNames(
  workflow: Partial<
    Pick<
      WorkflowDefinition,
      | "observability"
      | "runtime"
      | "runtimeProfiles"
      | "defaultRuntimeAuthNames"
    >
  >,
  trackerSecretNames: readonly string[],
  retainedNames: ReadonlySet<string> = new Set()
): ReadonlySet<string> {
  const policy = workflow.observability?.otlp;
  const references = policy?.authReferenceNames ?? [];
  const owners = profileAuthEnvironmentOwners(workflow);
  // Retained names can outlive the header that declared them on reload.
  for (const name of references) {
    const profile = owners.get(name);
    if (profile) {
      throw new OtlpValidationError("credential-ownership", {
        field: headerField(policy, name),
        profile,
      });
    }
  }
  const names = new Set([...references, ...retainedNames]);
  const required = new Set([
    ...trackerSecretNames,
    ...RESERVED_AGENT_API_KEYS,
    ...owners.keys(),
    "SYMPHONY_ORCHESTRATOR_TOKEN",
  ]);
  for (const name of new Set([...required, ...names])) {
    if (
      (names.has(name) &&
        (required.has(name) || isAgentChildCredentialEnvironmentName(name))) ||
      (required.has(name) && isExporterCredentialName(name))
    ) {
      throw new OtlpValidationError("credential-ownership");
    }
  }
  return names;
}

function isExporterCredentialName(name: string): boolean {
  return /^OTEL_EXPORTER_OTLP_(?:(?:LOGS|METRICS|TRACES)_)?(?:HEADERS|CLIENT_KEY|CLIENT_CERTIFICATE)$/.test(
    name
  );
}

/** Apply after every project, inherited and explicit environment merge. */
export function stripExporterCredentials(
  environment: Record<string, string | undefined>,
  names: ReadonlySet<string> = new Set()
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(environment).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === "string" &&
        !names.has(entry[0]) &&
        !isExporterCredentialName(entry[0])
    )
  );
}
