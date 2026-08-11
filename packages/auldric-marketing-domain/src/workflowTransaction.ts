import type * as Effect from "effect/Effect";

import type {
  MarketingCanonicalDefinitionReference,
  MarketingCanonicalRevisionReference,
  MarketingCanonicalSchemaReference,
  MarketingSourceLineageReference,
} from "./canonical.ts";
import type { MarketingCanonicalValidationError } from "./canonicalErrors.ts";
import type { MarketingArtifactId } from "./identity.ts";
import {
  validateMarketingWorkflowArtifactPayload,
  type MarketingArtifactContentReadinessState,
  type MarketingArtifactFreshnessState,
  type MarketingArtifactReviewState,
  type MarketingWorkflowArtifactPayload,
} from "./workflowArtifact.ts";
import type { MarketingArtifactSourceFloor, MarketingSourceCapability } from "./workflowCatalog.ts";

export interface MarketingWorkflowTransactionSourceRead {
  readonly source: MarketingSourceLineageReference;
  readonly acceptedKinds: ReadonlyArray<MarketingSourceCapability>;
  readonly freshnessPolicy: MarketingArtifactSourceFloor["freshnessPolicy"];
}

export interface MarketingWorkflowTransactionChildRead {
  readonly stepDefinitionKey: string;
  readonly artifact: {
    readonly artifactId: MarketingArtifactId;
    readonly revision: MarketingCanonicalRevisionReference;
  };
  readonly claimedAxes: {
    readonly contentReadiness: Exclude<MarketingArtifactContentReadinessState, "missing">;
    readonly freshness: MarketingArtifactFreshnessState;
    readonly review: MarketingArtifactReviewState;
  };
}

/**
 * A future canonical-store extension constructs this after pure payload validation. Mutable source,
 * child-head, and review checks are deliberately absent from this public preparation contract.
 */
export interface MarketingWorkflowTransactionValidationRequest {
  readonly format: "auldric-marketing-workflow-transaction-validation-v1";
  readonly transactionRequirement: "same-begin-immediate-as-canonical-write";
  readonly artifactDefinition: MarketingCanonicalDefinitionReference;
  readonly artifactSchema: MarketingCanonicalSchemaReference;
  readonly registryBodySha256: string;
  readonly sourceFloor: MarketingArtifactSourceFloor;
  readonly sourceReads: ReadonlyArray<MarketingWorkflowTransactionSourceRead>;
  readonly childReads: ReadonlyArray<MarketingWorkflowTransactionChildRead>;
  readonly payload: MarketingWorkflowArtifactPayload;
}

export interface MarketingWorkflowResolvedSourceReference {
  readonly source: MarketingSourceLineageReference;
}

export interface MarketingWorkflowResolvedChildReference {
  readonly stepDefinitionKey: string;
  readonly artifact: {
    readonly artifactId: MarketingArtifactId;
    readonly revision: MarketingCanonicalRevisionReference;
  };
}

export interface MarketingWorkflowTransactionValidationReceipt<
  ResolvedSource extends MarketingWorkflowResolvedSourceReference,
  ResolvedChild extends MarketingWorkflowResolvedChildReference,
> {
  readonly format: "auldric-marketing-workflow-transaction-validation-receipt-v1";
  readonly transactionRequirement: "same-begin-immediate-as-canonical-write";
  readonly registryBodySha256: string;
  /** Bound to #9's exact `MarketingSourceObservation` when the store extension is reviewed. */
  readonly sources: ReadonlyArray<ResolvedSource>;
  /** Bound to the store's exact current-head and #11 accepted-review read in that extension. */
  readonly children: ReadonlyArray<ResolvedChild>;
}

/**
 * `TransactionCapability` must be an unforgeable module-private value owned by the canonical store.
 * This package supplies no capability constructor and no permissive adapter. The store must invoke
 * this method inside the same `BEGIN IMMEDIATE` that writes the artifact revision and rollup facts.
 */
export interface MarketingWorkflowTransactionValidationAdapter<
  TransactionCapability,
  ResolvedSource extends MarketingWorkflowResolvedSourceReference,
  ResolvedChild extends MarketingWorkflowResolvedChildReference,
> {
  readonly validateInsideImmediateTransaction: (
    capability: TransactionCapability,
    request: MarketingWorkflowTransactionValidationRequest,
  ) => Effect.Effect<
    MarketingWorkflowTransactionValidationReceipt<ResolvedSource, ResolvedChild>,
    MarketingCanonicalValidationError
  >;
}

const sourceReferenceText = (reference: MarketingSourceLineageReference): string =>
  `${reference.sourceId}/${reference.revision.revisionId}@${reference.revision.version}`;

const deepFreeze = <T>(value: T): T => {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Readonly<Record<string, unknown>>)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
};

const cloneFrozen = <T>(value: T): T => deepFreeze(structuredClone(value));

export const prepareMarketingWorkflowTransactionValidation = (
  input: unknown,
  context: {
    readonly canonicalSourceLineage: ReadonlyArray<MarketingSourceLineageReference>;
    readonly artifactDefinition: MarketingCanonicalDefinitionReference;
    readonly artifactSchema: MarketingCanonicalSchemaReference;
  },
):
  | { readonly valid: true; readonly request: MarketingWorkflowTransactionValidationRequest }
  | { readonly valid: false; readonly reasons: ReadonlyArray<string> } => {
  const validation = validateMarketingWorkflowArtifactPayload(input, {
    canonicalSourceLineage: context.canonicalSourceLineage,
    expectedDefinition: context.artifactDefinition,
    expectedSchema: context.artifactSchema,
  });
  if (!validation.valid) {
    return { valid: false, reasons: validation.issues.map(({ message }) => message) };
  }
  const { payload, definition, snapshot } = validation;
  const sourceByReference = new Map(
    context.canonicalSourceLineage.map((source) => [sourceReferenceText(source), source]),
  );
  const childReads: MarketingWorkflowTransactionChildRead[] =
    payload.stepArtifactRollup?.entries.flatMap((entry) =>
      entry.artifact === undefined || entry.contentReadiness === "missing"
        ? []
        : [
            {
              stepDefinitionKey: entry.stepDefinitionKey,
              artifact: entry.artifact,
              claimedAxes: {
                contentReadiness: entry.contentReadiness,
                freshness: entry.freshness,
                review: entry.review,
              },
            },
          ],
    ) ?? [];
  return {
    valid: true,
    request: cloneFrozen({
      format: "auldric-marketing-workflow-transaction-validation-v1",
      transactionRequirement: "same-begin-immediate-as-canonical-write",
      artifactDefinition: definition.definition,
      artifactSchema: definition.schema,
      registryBodySha256: snapshot.bodySha256,
      sourceFloor: definition.sourceFloor,
      sourceReads: [...sourceByReference.values()].map((source) => ({
        source,
        acceptedKinds: definition.sourceFloor.acceptedSourceKinds,
        freshnessPolicy: definition.sourceFloor.freshnessPolicy,
      })),
      childReads,
      payload,
    }),
  };
};
