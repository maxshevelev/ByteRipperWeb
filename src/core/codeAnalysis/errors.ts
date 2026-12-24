/**
 * What the store, the artifact reader and the module-header reader refuse, and why.
 *
 * Swift's error enums are classes here, one per enum, each case a `kind` with its payload, and
 * `message` is the enum's `description`: a refusal is shown as it is.
 */

/**
 * What the store refuses, and why: a string rather than an underlying error, since the store's
 * failures are about names, hashes and files it was asked for.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Errors.swift#CodeAnalysisError
 */
export type CodeAnalysisErrorCase =
  | { readonly kind: "invalidDigest"; readonly text: string }
  | { readonly kind: "invalidName"; readonly text: string }
  | { readonly kind: "invalidRecipe"; readonly text: string }
  | { readonly kind: "objectMissing"; readonly text: string }
  | { readonly kind: "objectCorrupt"; readonly text: string }
  /**
   * An object whose bytes match its name and do not decode as what it was read for: the object,
   * the kind, the decoder's reason.
   */
  | {
      readonly kind: "objectUnreadable";
      readonly text: string;
      readonly type: string;
      readonly reason: string;
    }
  | { readonly kind: "analysisMissing"; readonly text: string }
  | { readonly kind: "analysisMismatch"; readonly text: string }
  | { readonly kind: "bundleInvalid"; readonly text: string }
  /**
   * A file of the store a write has to know and cannot read (`Design/TOOL_CONTRACTS.md` §7.7,
   * S3): nothing was written.
   */
  | {
      readonly kind: "storeUnreadable";
      readonly file: string;
      readonly module: string | undefined;
      readonly why: string;
    }
  | { readonly kind: "io"; readonly text: string }
  /** A code index made by another version of the indexer: a server older or newer than this reader. */
  | { readonly kind: "indexVersion"; readonly found: number; readonly expected: number };

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Errors.swift#CodeAnalysisError */
export class CodeAnalysisError extends Error {
  readonly reason: CodeAnalysisErrorCase;

  constructor(reason: CodeAnalysisErrorCase) {
    super(CodeAnalysisError.description(reason));
    this.reason = reason;
    this.name = "CodeAnalysisError";
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Errors.swift#CodeAnalysisError.description */
  static description(reason: CodeAnalysisErrorCase): string {
    switch (reason.kind) {
      case "invalidDigest":
        return `${reason.text} is not a SHA-256`;
      case "invalidName":
        return `${reason.text} is not a store name`;
      case "invalidRecipe":
        return `${reason.text} is not a recipe name`;
      case "objectMissing":
        return `object ${reason.text} is missing`;
      case "objectCorrupt":
        return `object ${reason.text} does not match its hash`;
      case "objectUnreadable":
        return `object ${reason.text} cannot be read as ${reason.type}: ${reason.reason}`;
      case "analysisMissing":
        return `no analysis for ${reason.text}`;
      case "analysisMismatch":
        return reason.text;
      case "bundleInvalid":
        return `bundle: ${reason.text}`;
      case "storeUnreadable":
        return (
          reason.file +
          (reason.module === undefined ? "" : ` of module ${reason.module}`) +
          ` cannot be read: ${reason.why}`
        );
      case "io":
        return reason.text;
      case "indexVersion":
        return `the code index is version ${reason.found}, this reader reads version ${reason.expected}: update the server or the client`;
    }
  }
}

/**
 * What the typed artifact reader refuses: the manifest may name an object that is readable JSON
 * and still not an artifact this app understands, and the panel says so rather than showing
 * half of it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Errors.swift#CodeArtifactError
 */
export type CodeArtifactErrorCase =
  | { readonly kind: "unsupportedVersion"; readonly version: number }
  | { readonly kind: "invalid"; readonly text: string };

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Errors.swift#CodeArtifactError */
export class CodeArtifactError extends Error {
  readonly reason: CodeArtifactErrorCase;

  constructor(reason: CodeArtifactErrorCase) {
    super(CodeArtifactError.description(reason));
    this.reason = reason;
    this.name = "CodeArtifactError";
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Errors.swift#CodeArtifactError.description */
  static description(reason: CodeArtifactErrorCase): string {
    switch (reason.kind) {
      case "unsupportedVersion":
        return `artifact script_version ${reason.version} is not supported`;
      case "invalid":
        return `artifact: ${reason.text}`;
    }
  }
}

/**
 * What the TE/PE header reader refuses. A layout is only used to map Ghidra addresses back to
 * module bytes; a header it cannot trust gets no map rather than a guessed one.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Errors.swift#ModuleLayoutError
 */
export class ModuleLayoutError extends Error {
  readonly text: string;

  constructor(text: string) {
    super(ModuleLayoutError.description(text));
    this.text = text;
    this.name = "ModuleLayoutError";
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Errors.swift#ModuleLayoutError.description */
  static description(text: string): string {
    return `module: ${text}`;
  }
}
