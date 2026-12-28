import { WorkflowValidationError } from "@gh-symphony/core";

export type OtlpValidationReason =
  | "credential-ownership"
  | "resource-limit"
  | "resource-attribute";

const messages: Record<OtlpValidationReason, string> = {
  "credential-ownership":
    "Exporter credential reference conflicts with agent/tracker authentication; use a distinct exporter credential name.",
  "resource-limit": "OTLP resource permits at most 16 custom attributes.",
  "resource-attribute":
    "OTLP custom resource attribute is invalid or reserved; use finite scalar values and preserve runtime identity.",
};

/** Only the schema field and validated profile ID may identify a conflict. */
export class OtlpValidationError extends WorkflowValidationError {
  constructor(
    public readonly reason: OtlpValidationReason,
    conflict?: { field: string; profile: string }
  ) {
    super(
      "workflow_validation_error",
      conflict?.field ?? "observability.otlp",
      conflict
        ? `${conflict.field} conflicts with runtime profile "${conflict.profile}". Please use a distinct exporter credential name.`
        : messages[reason]
    );
  }
}
