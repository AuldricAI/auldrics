// @effect-diagnostics nodeBuiltinImport:off - resolves the dedicated Auldric filesystem boundary before any Marketing database opens.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";

const STATE_ROOT_MARKER = ".auldric-marketing-state-root";
const STATE_ROOT_MARKER_CONTENT = "auldric-marketing-state-root:v1\n";

export class AuldricMarketingStateRootInvalidError extends Schema.TaggedErrorClass<AuldricMarketingStateRootInvalidError>()(
  "AuldricMarketingStateRootInvalidError",
  {},
) {
  override get message(): string {
    return "The Auldric Marketing state root is invalid.";
  }
}

export class AuldricMarketingStateRootUnavailableError extends Schema.TaggedErrorClass<AuldricMarketingStateRootUnavailableError>()(
  "AuldricMarketingStateRootUnavailableError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The Auldric Marketing state root is unavailable.";
  }
}

export type AuldricMarketingStateRootError =
  | AuldricMarketingStateRootInvalidError
  | AuldricMarketingStateRootUnavailableError;

export class AuldricMarketingStateRoot extends Context.Service<
  AuldricMarketingStateRoot,
  {
    /** Stable fallback is diagnostic only; consumers must use `resolve` before opening state. */
    readonly requestedPath: string;
    readonly resolve: Effect.Effect<string, AuldricMarketingStateRootError>;
  }
>()("t3/auth/AuldricMarketingStateRoot") {}

function requestedStateRoot(config: ServerConfig.ServerConfig["Service"]): string {
  const configured = process.env.AULDRIC_MARKETING_STATE_ROOT?.trim();
  const requestedPath = NodePath.resolve(
    configured && configured.length > 0
      ? configured
      : NodePath.join(config.baseDir, "auldric-marketing"),
  );
  if (
    requestedPath === NodePath.resolve(config.stateDir) ||
    requestedPath === NodePath.resolve(config.dbPath) ||
    NodePath.extname(requestedPath) === ".sqlite"
  ) {
    throw new AuldricMarketingStateRootInvalidError({});
  }
  return requestedPath;
}

function prepareStateRoot(config: ServerConfig.ServerConfig["Service"]): string {
  const requestedPath = requestedStateRoot(config);
  const rootExisted = NodeFS.existsSync(requestedPath);
  NodeFS.mkdirSync(requestedPath, { recursive: true, mode: 0o700 });
  const stateRoot = NodeFS.realpathSync(requestedPath);
  const canonicalT3StateDir = NodeFS.existsSync(config.stateDir)
    ? NodeFS.realpathSync(config.stateDir)
    : NodePath.resolve(config.stateDir);
  if (
    stateRoot === canonicalT3StateDir ||
    stateRoot.startsWith(`${canonicalT3StateDir}${NodePath.sep}`)
  ) {
    throw new AuldricMarketingStateRootInvalidError({});
  }

  const markerPath = NodePath.join(stateRoot, STATE_ROOT_MARKER);
  if (!rootExisted) {
    NodeFS.writeFileSync(markerPath, STATE_ROOT_MARKER_CONTENT, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    NodeFS.chmodSync(stateRoot, 0o700);
  } else if (NodeFS.existsSync(markerPath)) {
    if (
      NodeFS.lstatSync(markerPath).isSymbolicLink() ||
      NodeFS.readFileSync(markerPath, "utf8") !== STATE_ROOT_MARKER_CONTENT
    ) {
      throw new AuldricMarketingStateRootInvalidError({});
    }
    NodeFS.chmodSync(stateRoot, 0o700);
  }
  return stateRoot;
}

const mapRootCause = (cause: unknown): AuldricMarketingStateRootError =>
  Schema.is(AuldricMarketingStateRootInvalidError)(cause)
    ? cause
    : new AuldricMarketingStateRootUnavailableError({ cause });

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fallbackPath = NodePath.resolve(config.baseDir, "auldric-marketing-disabled");
  const prepared = yield* Effect.try({
    try: () => prepareStateRoot(config),
    catch: mapRootCause,
  }).pipe(Effect.result);
  return AuldricMarketingStateRoot.of({
    requestedPath: Result.isSuccess(prepared) ? prepared.success : fallbackPath,
    resolve: Result.isSuccess(prepared)
      ? Effect.succeed(prepared.success)
      : Effect.fail(prepared.failure),
  });
});

export const layer = Layer.effect(AuldricMarketingStateRoot, make);
