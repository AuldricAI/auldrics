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

const isAuldricMarketingStateRootInvalidError = Schema.is(AuldricMarketingStateRootInvalidError);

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

function canonicalPathWithoutCreating(path: string): string {
  const missingSegments: Array<string> = [];
  let existingPath = path;
  while (!NodeFS.existsSync(existingPath)) {
    const parent = NodePath.dirname(existingPath);
    if (parent === existingPath) return NodePath.resolve(path);
    missingSegments.unshift(NodePath.basename(existingPath));
    existingPath = parent;
  }
  return NodePath.resolve(NodeFS.realpathSync(existingPath), ...missingSegments);
}

function pathsOverlap(left: string, right: string): boolean {
  const contains = (parent: string, candidate: string) => {
    const relative = NodePath.relative(parent, candidate);
    return (
      relative === "" ||
      (relative !== ".." &&
        !relative.startsWith(`..${NodePath.sep}`) &&
        !NodePath.isAbsolute(relative))
    );
  };
  return contains(left, right) || contains(right, left);
}

function assertStateRootDisjoint(
  config: ServerConfig.ServerConfig["Service"],
  stateRoot: string,
): void {
  const canonicalStateRoot = canonicalPathWithoutCreating(stateRoot);
  const canonicalT3StateDir = canonicalPathWithoutCreating(config.stateDir);
  const canonicalT3Database = canonicalPathWithoutCreating(config.dbPath);
  if (
    pathsOverlap(canonicalStateRoot, canonicalT3StateDir) ||
    pathsOverlap(canonicalStateRoot, canonicalT3Database)
  ) {
    throw new AuldricMarketingStateRootInvalidError({});
  }
}

function prepareStateRoot(
  config: ServerConfig.ServerConfig["Service"],
  requestedPath: string,
): string {
  assertStateRootDisjoint(config, requestedPath);
  const rootExisted = NodeFS.existsSync(requestedPath);
  NodeFS.mkdirSync(requestedPath, { recursive: true, mode: 0o700 });
  const stateRoot = NodeFS.realpathSync(requestedPath);
  assertStateRootDisjoint(config, stateRoot);

  const markerPath = NodePath.join(stateRoot, STATE_ROOT_MARKER);
  const markerStat = NodeFS.lstatSync(markerPath, { throwIfNoEntry: false });
  if (!rootExisted) {
    NodeFS.writeFileSync(markerPath, STATE_ROOT_MARKER_CONTENT, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    NodeFS.chmodSync(stateRoot, 0o700);
  } else if (markerStat !== undefined) {
    if (
      markerStat.isSymbolicLink() ||
      !markerStat.isFile() ||
      NodeFS.readFileSync(markerPath, "utf8") !== STATE_ROOT_MARKER_CONTENT
    ) {
      throw new AuldricMarketingStateRootInvalidError({});
    }
    NodeFS.chmodSync(stateRoot, 0o700);
  }
  return stateRoot;
}

const mapRootCause = (cause: unknown): AuldricMarketingStateRootError =>
  isAuldricMarketingStateRootInvalidError(cause)
    ? cause
    : new AuldricMarketingStateRootUnavailableError({ cause });

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fallbackPath = NodePath.resolve(config.baseDir, "auldric-marketing-disabled");
  const requested = yield* Effect.try({
    try: () => requestedStateRoot(config),
    catch: mapRootCause,
  }).pipe(Effect.result);
  return AuldricMarketingStateRoot.of({
    requestedPath: Result.isSuccess(requested) ? requested.success : fallbackPath,
    resolve: Result.isSuccess(requested)
      ? Effect.try({
          try: () => prepareStateRoot(config, requested.success),
          catch: mapRootCause,
        })
      : Effect.fail(requested.failure),
  });
});

export const layer = Layer.effect(AuldricMarketingStateRoot, make);
