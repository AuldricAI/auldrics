import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  MarketingCanonicalFactKey,
  MarketingCanonicalRegistryKey,
  MarketingCanonicalVersion,
  type MarketingCanonicalProjectionFact,
  type MarketingCanonicalSchemaReference,
  type MarketingRegisteredRendererReference,
} from "./canonical.ts";
import { MarketingCanonicalValidationError } from "./canonicalErrors.ts";
import {
  type MarketingCanonicalRegistry,
  type MarketingCanonicalRegistryDefinitionContext,
  type MarketingCanonicalRegistryRendererContext,
  type MarketingCanonicalRegistryWriteContext,
} from "./canonicalStore.ts";
import {
  assessMarketingArtifactReadiness,
  type MarketingArtifactDefinitionSnapshot,
  MarketingArtifactProjectionPayload,
  type MarketingWorkflowArtifactPayload,
  validateMarketingArtifactProjectionPayload,
  validateMarketingWorkflowArtifactPayload,
} from "./workflowArtifact.ts";
import {
  MARKETING_WORKFLOW_CATALOG_VERSION,
  type MarketingArtifactDefinition,
  type MarketingArtifactFamily,
  marketingParentArtifactDefinitions,
  marketingStepArtifactDefinitions,
} from "./workflowCatalog.ts";

export interface MarketingWorkflowRegistryVerificationContext {
  readonly write: MarketingCanonicalRegistryWriteContext;
  readonly payload: MarketingWorkflowArtifactPayload;
  readonly definition: MarketingArtifactDefinitionSnapshot;
}

export interface MarketingWorkflowRegistryConfig {
  /** Issue #9 supplies this receipt/source verifier. There is intentionally no permissive default. */
  readonly verifySourceCoverage: (
    context: MarketingWorkflowRegistryVerificationContext,
  ) => Effect.Effect<void, MarketingCanonicalValidationError>;
  /** Issue #11 supplies this review verifier. It must reject unproved accepted-review signals. */
  readonly verifyReviewSignals: (
    context: MarketingWorkflowRegistryVerificationContext,
  ) => Effect.Effect<void, MarketingCanonicalValidationError>;
  /** The #19 server composition proves every rollup target is the matching current child revision. */
  readonly verifyChildRollup: (
    context: MarketingWorkflowRegistryVerificationContext,
  ) => Effect.Effect<void, MarketingCanonicalValidationError>;
}

export interface MarketingCanonicalRegistryHandler {
  readonly handles: (context: MarketingCanonicalRegistryWriteContext) => boolean;
  readonly validatePayload: MarketingCanonicalRegistry["validatePayload"];
  readonly projectFacts: MarketingCanonicalRegistry["projectFacts"];
  readonly validateDefinition: MarketingCanonicalRegistry["validateDefinition"];
  readonly validateRenderer: MarketingCanonicalRegistry["validateRenderer"];
}

const allArtifactDefinitions: ReadonlyArray<MarketingArtifactDefinition> = [
  ...marketingParentArtifactDefinitions,
  ...marketingStepArtifactDefinitions,
];

const sameReference = (
  left: MarketingCanonicalSchemaReference,
  right: MarketingCanonicalSchemaReference,
): boolean => left.key === right.key && left.version === right.version;

const referenceText = (reference: MarketingCanonicalSchemaReference): string =>
  `${reference.key}@${reference.version}`;

const projectionSchemaReference = (
  family: MarketingArtifactFamily,
): MarketingCanonicalSchemaReference => ({
  key: MarketingCanonicalRegistryKey.make(`marketing/projection/${family}`),
  version: MarketingCanonicalVersion.make(MARKETING_WORKFLOW_CATALOG_VERSION),
});

export const marketingArtifactProjectionSchemaReference = projectionSchemaReference;

const definitionForReference = (
  context: MarketingCanonicalRegistryWriteContext,
): MarketingArtifactDefinition | undefined => {
  if (context.definition === undefined) return undefined;
  return allArtifactDefinitions.find(
    ({ definition }) =>
      definition.key === context.definition?.key &&
      definition.version === context.definition.version,
  );
};

const rendererFamily = (
  reference: MarketingRegisteredRendererReference,
): MarketingArtifactFamily | undefined =>
  allArtifactDefinitions.find(({ renderer }) => sameReference(renderer, reference))?.family;

const invalid = (
  reason: ConstructorParameters<typeof MarketingCanonicalValidationError>[0]["reason"],
  reference: string,
): MarketingCanonicalValidationError =>
  new MarketingCanonicalValidationError({ reason, reference });

const decodeProjection = Schema.decodeUnknownOption(MarketingArtifactProjectionPayload, {
  onExcessProperty: "error",
});

const isWorkflowSchemaKey = (key: string): boolean =>
  key.startsWith("marketing/artifact/") || key.startsWith("marketing/projection/");

const validationReference = (
  issues: ReadonlyArray<{ readonly code: string; readonly path: string }>,
): string =>
  issues
    .map(({ code, path }) => `${path}:${code}`)
    .join(",")
    .slice(0, 1_000);

export const makeMarketingWorkflowRegistryHandler = (
  config: MarketingWorkflowRegistryConfig,
): MarketingCanonicalRegistryHandler => {
  const handles = (context: MarketingCanonicalRegistryWriteContext): boolean =>
    isWorkflowSchemaKey(context.schema.key) ||
    (context.definition !== undefined && context.definition.key.startsWith("marketing/artifact/"));

  const validatePayload: MarketingCanonicalRegistry["validatePayload"] = (context, input) => {
    if (context.object.kind === "artifact") {
      const definition = definitionForReference(context);
      if (definition === undefined) {
        return Effect.fail(
          invalid(
            context.definition === undefined
              ? "definition_reference_incompatible"
              : "definition_reference_unregistered",
            context.definition === undefined
              ? "missing-artifact-definition"
              : referenceText(context.definition),
          ),
        );
      }
      if (!sameReference(context.schema, definition.schema)) {
        return Effect.fail(invalid("schema_reference_incompatible", referenceText(context.schema)));
      }
      const validation = validateMarketingWorkflowArtifactPayload(input, {
        canonicalSourceLineage: context.sourceLineage,
        expectedSchema: context.schema,
        expectedDefinition: definition.definition,
      });
      if (!validation.valid) {
        return Effect.fail(
          invalid("payload_schema_invalid", validationReference(validation.issues)),
        );
      }
      const verificationContext: MarketingWorkflowRegistryVerificationContext = {
        write: context,
        payload: validation.payload,
        definition: validation.definition,
      };
      return Effect.suspend(() => config.verifySourceCoverage(verificationContext)).pipe(
        Effect.andThen(Effect.suspend(() => config.verifyReviewSignals(verificationContext))),
        Effect.andThen(Effect.suspend(() => config.verifyChildRollup(verificationContext))),
        Effect.as(validation.payload),
      );
    }
    if (context.object.kind === "saved-output" && context.projection !== undefined) {
      const family = rendererFamily(context.projection.renderer);
      if (family === undefined) {
        return Effect.fail(
          invalid("renderer_reference_unregistered", referenceText(context.projection.renderer)),
        );
      }
      const expectedSchema = projectionSchemaReference(family);
      if (!sameReference(context.schema, expectedSchema)) {
        return Effect.fail(invalid("schema_reference_incompatible", referenceText(context.schema)));
      }
      const decoded = decodeProjection(input);
      if (Option.isNone(decoded)) {
        return Effect.fail(invalid("payload_schema_invalid", referenceText(context.schema)));
      }
      if (
        !sameReference(decoded.value.view.renderer, context.projection.renderer) ||
        decoded.value.view.family !== family
      ) {
        return Effect.fail(
          invalid("renderer_reference_incompatible", referenceText(context.projection.renderer)),
        );
      }
      return Effect.succeed(decoded.value);
    }
    return Effect.fail(invalid("schema_reference_incompatible", referenceText(context.schema)));
  };

  const projectFacts: MarketingCanonicalRegistry["projectFacts"] = (context, input) => {
    if (context.object.kind === "artifact") {
      const validation = validateMarketingWorkflowArtifactPayload(input, {
        canonicalSourceLineage: context.sourceLineage,
        expectedSchema: context.schema,
        ...(context.definition === undefined ? {} : { expectedDefinition: context.definition }),
      });
      if (!validation.valid) {
        return Effect.fail(
          invalid("projection_fact_invalid", validationReference(validation.issues)),
        );
      }
      const readiness = assessMarketingArtifactReadiness(validation.payload, {
        canonicalSourceLineage: context.sourceLineage,
        expectedSchema: context.schema,
        ...(context.definition === undefined ? {} : { expectedDefinition: context.definition }),
      });
      const facts: MarketingCanonicalProjectionFact[] = [
        {
          key: MarketingCanonicalFactKey.make("marketing/artifact-definition"),
          value: {
            key: validation.definition.key,
            version: validation.definition.version,
            family: validation.definition.family,
            workflowKey: validation.definition.workflowKey,
            stageKey: validation.definition.stageKey,
          },
        },
        {
          key: MarketingCanonicalFactKey.make("marketing/artifact-readiness"),
          value: {
            status: readiness.status,
            reasons: readiness.reasons,
            acceptedSourceCount: readiness.acceptedSourceCount,
            currentSourceCount: readiness.currentSourceCount,
            requiredChildCount: readiness.requiredChildCount,
            presentRequiredChildCount: readiness.presentRequiredChildCount,
            acceptedReviewCount: readiness.acceptedReviewCount,
          },
        },
        {
          key: MarketingCanonicalFactKey.make("marketing/source-coverage"),
          value: {
            acceptedSourceCount: readiness.acceptedSourceCount,
            currentSourceCount: readiness.currentSourceCount,
            missingRequirementCount: validation.payload.sourceCoverage.missingRequirements.length,
          },
        },
        {
          key: MarketingCanonicalFactKey.make("marketing/review-reference-count"),
          value: { count: context.reviewReferences.length },
        },
      ];
      if (validation.definition.kind === "parent") {
        facts.push({
          key: MarketingCanonicalFactKey.make("marketing/step-artifact-rollup"),
          value: {
            requiredChildCount: readiness.requiredChildCount,
            presentRequiredChildCount: readiness.presentRequiredChildCount,
            acceptedReviewCount: readiness.acceptedReviewCount,
            complete: readiness.requiredChildCount === readiness.presentRequiredChildCount,
          },
        });
      }
      return Effect.succeed(facts);
    }
    const decoded = decodeProjection(input);
    if (Option.isNone(decoded)) {
      return Effect.fail(invalid("projection_fact_invalid", referenceText(context.schema)));
    }
    return Effect.succeed([
      {
        key: MarketingCanonicalFactKey.make("marketing/registered-projection"),
        value: {
          artifactDefinitionKey: decoded.value.view.artifactDefinitionKey,
          definitionVersion: decoded.value.view.definitionVersion,
          rendererKey: decoded.value.view.renderer.key,
          rendererVersion: decoded.value.view.renderer.version,
        },
      },
    ]);
  };

  const validateDefinition: MarketingCanonicalRegistry["validateDefinition"] = (context) => {
    const definition = definitionForReference(context);
    if (definition === undefined) {
      return Effect.fail(
        invalid("definition_reference_unregistered", referenceText(context.definition)),
      );
    }
    if (!sameReference(context.schema, definition.schema)) {
      return Effect.fail(
        invalid("definition_reference_incompatible", referenceText(context.definition)),
      );
    }
    return Effect.void;
  };

  const validateRenderer: MarketingCanonicalRegistry["validateRenderer"] = (context) => {
    if (context.source.object.kind !== "artifact") {
      return Effect.fail(
        invalid("renderer_reference_incompatible", referenceText(context.projection.renderer)),
      );
    }
    const family = rendererFamily(context.projection.renderer);
    if (family === undefined) {
      return Effect.fail(
        invalid("renderer_reference_unregistered", referenceText(context.projection.renderer)),
      );
    }
    if (!sameReference(context.schema, projectionSchemaReference(family))) {
      return Effect.fail(invalid("schema_reference_incompatible", referenceText(context.schema)));
    }
    const validation = validateMarketingArtifactProjectionPayload(
      context.payload,
      context.source.payload,
    );
    if (!validation.valid) {
      return Effect.fail(
        invalid("renderer_reference_incompatible", validationReference(validation.issues)),
      );
    }
    return Effect.void;
  };

  return { handles, validatePayload, projectFacts, validateDefinition, validateRenderer };
};

export const extendMarketingCanonicalRegistryWithWorkflowCatalog = (
  base: MarketingCanonicalRegistry,
  config: MarketingWorkflowRegistryConfig,
): MarketingCanonicalRegistry => {
  const workflow = makeMarketingWorkflowRegistryHandler(config);
  return {
    validatePayload: (context, payload) =>
      workflow.handles(context)
        ? workflow.validatePayload(context, payload)
        : base.validatePayload(context, payload),
    projectFacts: (context, payload) =>
      workflow.handles(context)
        ? workflow.projectFacts(context, payload)
        : base.projectFacts(context, payload),
    validateDefinition: (context: MarketingCanonicalRegistryDefinitionContext) =>
      workflow.handles(context)
        ? workflow.validateDefinition(context)
        : base.validateDefinition(context),
    validateRenderer: (context: MarketingCanonicalRegistryRendererContext) =>
      workflow.handles(context)
        ? workflow.validateRenderer(context)
        : base.validateRenderer(context),
  };
};
