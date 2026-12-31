import {
  type Encoded,
  Keyed,
  type Read,
  readArray,
  readBool,
  readInt,
  readString,
} from "@/core/codeAnalysis/json";
import {
  AnalysisKey,
  AnalysisManifest,
  AnalysisReading,
  AnalysisRecipe,
  ModuleIdentity,
  ReviewHistory,
  SHA256Digest,
  SourceIdentity,
} from "@/core/codeAnalysis/models";

/**
 * The bodies a served store (`CASService`, under `/cas/v1`) and its client (`RemoteStore`)
 * exchange. Both sides decode the same types upstream; here the client's side reads what the
 * server answers and writes what it asks.
 */

const digests = readArray(SHA256Digest.decode);
const keys = readArray(AnalysisKey.decode);
const strings = readArray(readString);

/**
 * One module as the served store lists it: its manifests and its review history.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ServedModule
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ServedModule.init
 */
export interface ServedModule {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ServedModule.module */
  readonly module: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ServedModule.manifests */
  readonly manifests: readonly AnalysisManifest[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ServedModule.history */
  readonly history?: ReviewHistory | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ServedModule */
export const ServedModule = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      module: c.decode("module", SHA256Digest.decode),
      manifests: c.decode("manifests", readArray(AnalysisManifest.decode)),
      history: c.decodeIfPresent("history", ReviewHistory.decode),
    };
  }) as Read<ServedModule>,
  /**
   * The module as the server writes it: what the shell's main process hands a page, which decodes
   * it as the client decodes the server's answer.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ServedModule
   */
  encode(module: ServedModule): Encoded {
    return {
      module: module.module.encode(),
      manifests: module.manifests.map((manifest) => AnalysisManifest.encode(manifest)),
      history: module.history === undefined ? undefined : ReviewHistory.encode(module.history),
    };
  },
};

/**
 * The served store's greeting.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Hello
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Hello.init
 */
export interface Hello {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Hello.protocolVersion */
  readonly protocolVersion: number;
  /**
   * The served store's `identity()`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Hello.store
   */
  readonly store: string;
  /**
   * Minted when the server starts: a sequence number means something only within one epoch.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Hello.epoch
   */
  readonly epoch: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Hello.seq */
  readonly seq: number;
  /**
   * What the account's level gives an agent, in the server's word (`AgentToolsLevel`). Undefined
   * from a server that predates it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Hello.agentTools
   */
  readonly agentTools?: string | undefined;
  /**
   * Whether a module's own bytes are given here: false at an entrance that keeps them back, which
   * answers for them as for an object the store does not have. Undefined from a server that
   * predates it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Hello.givesModules
   */
  readonly givesModules?: boolean | undefined;
}

/**
 * The served store's list of modules.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Modules
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Modules.init
 */
export interface Modules {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Modules.modules */
  readonly modules: readonly ServedModule[];
}

/**
 * An analysis put into the store: its module and recipe, and an object put before this call.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.PutAnalysis
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.PutAnalysis.init
 */
export interface PutAnalysis {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.PutAnalysis.module */
  readonly module: ModuleIdentity;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.PutAnalysis.recipe */
  readonly recipe: AnalysisRecipe;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.PutAnalysis.artifact */
  readonly artifact: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.PutAnalysis.source */
  readonly source?: SourceIdentity | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.PutAnalysis.reading */
  readonly reading?: AnalysisReading | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.PutAnalysis.replace */
  readonly replace?: boolean | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.PutAnalysis.discardReading */
  readonly discardReading?: boolean | undefined;
}

/**
 * A revision recorded in a module's history.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.RecordRevision
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.RecordRevision.init
 */
export interface RecordRevision {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.RecordRevision.reading */
  readonly reading: AnalysisReading;
  /**
   * The code this revision published; undefined from a client of an older server.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.RecordRevision.artifact
   */
  readonly artifact?: SHA256Digest | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.RecordRevision.by */
  readonly by?: string | undefined;
}

/**
 * The analyses a reference is set to.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.SetRef
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.SetRef.init
 */
export interface SetRef {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.SetRef.analyses */
  readonly analyses: readonly AnalysisKey[];
}

/**
 * The objects asked of `POST objects/parts`. The answer is a run of frames, one per name in this
 * order: the name in hex, its length as eight big-endian bytes, then that many bytes of gzip
 * file; length 0 for an object the store does not have.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Parts
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Parts.init
 */
export interface Parts {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Parts.sha256 */
  readonly sha256: readonly SHA256Digest[];
}

/**
 * The analyses an export bundles.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Export
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Export.init
 */
export interface Export {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Export.keys */
  readonly keys: readonly AnalysisKey[];
}

/**
 * What a check of the store found.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Problems
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Problems.init
 */
export interface Problems {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Problems.problems */
  readonly problems: readonly string[];
}

/**
 * What changed since a sequence number. `resync` says the client cannot tell from the list —
 * another epoch, or further back than the server remembers — and must read every module again.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.init
 */
export interface Changes {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.store */
  readonly store: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.epoch */
  readonly epoch: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.seq */
  readonly seq: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.modules */
  readonly modules: readonly SHA256Digest[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.resync */
  readonly resync: boolean;
  /**
   * The library registry changed; undefined from a server that predates the registry.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.library
   */
  readonly library?: boolean | undefined;
  /**
   * The GUID registry changed; undefined from a server that predates it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.guids
   */
  readonly guids?: boolean | undefined;
  /**
   * The chips whose register registry changed; undefined when none did.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.registers
   */
  readonly registers?: readonly string[] | undefined;
  /**
   * The catalogue's book changed — a link, a device, a firmware: the app's catalogue reads it
   * again. A module's own change is in `modules`. Undefined when it did not, and from a server
   * that predates it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.catalogue
   */
  readonly catalogue?: boolean | undefined;
  /**
   * A confirmed translation of a description came, changed or was withdrawn: a mirror reads their
   * list again. Undefined when none did, and from a server that predates them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.translations
   */
  readonly translations?: boolean | undefined;
  /**
   * As in `Hello`: the level as it is at this request. Undefined changes nothing.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Changes.agentTools
   */
  readonly agentTools?: string | undefined;
}

/**
 * A refusal's body.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Failure
 */
export interface Failure {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Failure.error */
  readonly error: string;
  /**
   * The rights a 403 is about, by name — `cas.write` — when the refusal names them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Failure.rights
   */
  readonly rights?: readonly string[] | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol */
export const ServedStoreProtocol = {
  /**
   * Raised when an answer changes shape, never for an addition.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.version
   */
  version: 1,
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.prefix */
  prefix: "/cas/v1",
  /**
   * The most names one `objects/parts` request may carry.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Parts.limit
   */
  partsLimit: 1024,

  hello: {
    decode: ((value, path) => {
      const c = Keyed.of(value, path);
      return {
        protocolVersion: c.decode("protocol", readInt),
        store: c.decode("store", readString),
        epoch: c.decode("epoch", readString),
        seq: c.decode("seq", readInt),
        agentTools: c.decodeIfPresent("agent_tools", readString),
        givesModules: c.decodeIfPresent("gives_modules", readBool),
      };
    }) as Read<Hello>,
    encode: (hello: Hello): Encoded => ({
      protocol: hello.protocolVersion,
      store: hello.store,
      epoch: hello.epoch,
      seq: hello.seq,
      agent_tools: hello.agentTools,
      gives_modules: hello.givesModules,
    }),
  },

  modules: {
    decode: ((value, path) => ({
      modules: Keyed.of(value, path).decode("modules", readArray(ServedModule.decode)),
    })) as Read<Modules>,
  },

  putAnalysis: {
    encode: (put: PutAnalysis): Encoded => ({
      module: ModuleIdentity.encode(put.module),
      recipe: AnalysisRecipe.encode(put.recipe),
      artifact: put.artifact.encode(),
      source: put.source === undefined ? undefined : SourceIdentity.encode(put.source),
      reading: put.reading === undefined ? undefined : AnalysisReading.encode(put.reading),
      replace: put.replace,
      discard_reading: put.discardReading,
    }),
  },

  recordRevision: {
    encode: (record: RecordRevision): Encoded => ({
      reading: AnalysisReading.encode(record.reading),
      artifact: record.artifact?.encode(),
      by: record.by,
    }),
  },

  setRef: {
    encode: (ref: SetRef): Encoded => ({ analyses: ref.analyses.map((key) => key.encode()) }),
  },

  parts: {
    encode: (parts: Parts): Encoded => ({ sha256: parts.sha256.map((digest) => digest.encode()) }),
    decode: ((value, path) => ({
      sha256: Keyed.of(value, path).decode("sha256", digests),
    })) as Read<Parts>,
  },

  export: {
    encode: (body: Export): Encoded => ({ keys: body.keys.map((key) => key.encode()) }),
    decode: ((value, path) => ({
      keys: Keyed.of(value, path).decode("keys", keys),
    })) as Read<Export>,
  },

  problems: {
    decode: ((value, path) => ({
      problems: Keyed.of(value, path).decode("problems", strings),
    })) as Read<Problems>,
  },

  changes: {
    decode: ((value, path) => {
      const c = Keyed.of(value, path);
      return {
        store: c.decode("store", readString),
        epoch: c.decode("epoch", readString),
        seq: c.decode("seq", readInt),
        modules: c.decode("modules", digests),
        resync: c.decode("resync", readBool),
        library: c.decodeIfPresent("library", readBool),
        guids: c.decodeIfPresent("guids", readBool),
        registers: c.decodeIfPresent("registers", strings),
        catalogue: c.decodeIfPresent("catalogue", readBool),
        translations: c.decodeIfPresent("translations", readBool),
        agentTools: c.decodeIfPresent("agent_tools", readString),
      };
    }) as Read<Changes>,
  },

  failure: {
    decode: ((value, path) => {
      const c = Keyed.of(value, path);
      return {
        error: c.decode("error", readString),
        rights: c.decodeIfPresent("rights", strings),
      };
    }) as Read<Failure>,
  },
};
