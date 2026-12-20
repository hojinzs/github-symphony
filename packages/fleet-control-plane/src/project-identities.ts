import {
  projectIdentityRequestSchema,
  type ProjectIdentityRequest,
  type ProjectIdentityResponse,
} from "@gh-symphony/management-protocol";
import { FleetError, type AgentCredential } from "./enrollment.js";
import type { ObservationService } from "./observations.js";
import type { SessionService } from "./sessions.js";

/** Authenticated allocation; the trusted allocator alone is not an agent API. */
export function createProjectIdentityService(
  observations: ObservationService,
  sessions: SessionService
) {
  return {
    identify(
      identity: AgentCredential,
      input: ProjectIdentityRequest
    ): ProjectIdentityResponse {
      const request = projectIdentityRequestSchema.parse(input);
      if (identity.environmentId !== request.environmentId)
        throw new FleetError(
          "unauthenticated",
          "Allocation environment mismatch"
        );
      const ids = observations.identifyProjects(
        request.environmentId,
        request.localProjectIds,
        () =>
          sessions.authenticateSession({
            ...identity,
            sessionId: request.sessionId,
          })
      );
      return {
        protocolVersion: request.protocolVersion,
        environmentId: request.environmentId,
        sessionId: request.sessionId,
        requestId: request.requestId,
        projects: request.localProjectIds.map((localProjectId, i) => ({
          projectId: ids[i],
          environmentId: request.environmentId,
          localProjectId,
        })),
      };
    },
  };
}
