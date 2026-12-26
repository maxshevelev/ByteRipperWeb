import {
  type Encoded,
  Keyed,
  type Read,
  readArray,
  readBool,
  readJSON,
  readRaw,
  readString,
} from "@/core/codeAnalysis/json";

/**
 * How a PPI or protocol is taken.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.Kind
 */
export type InterfaceKind = "ppi" | "protocol";

/**
 * How an install is made: `install`, `reinstall` (replaces one installed before), or `handoff` —
 * a list handed over without a service call.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.Method
 */
export type InterfaceMethod = "install" | "reinstall" | "handoff";

/**
 * One PPI or protocol a module installs, locates or is notified of.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.init
 */
export interface ModuleInterface {
  /**
   * The GUID in its canonical form, upper case.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.guid
   */
  readonly guid: string;
  /**
   * Its name as the code and the GUID table know it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.name
   */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.kind */
  readonly kind: InterfaceKind;
  /**
   * Where the module supplies the GUID or its descriptor.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.address
   */
  readonly address: string;
  /**
   * When it happens: `always`, or the condition in the review's words.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.condition
   */
  readonly condition: string;
  /**
   * Why the module needs it and what it gives. Required: an entry without it is refused.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.purpose
   */
  readonly purpose: string;
  /**
   * For an install; undefined reads as `install`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.method
   */
  readonly method?: InterfaceMethod | undefined;
  /**
   * For a lookup: whether the module stops or fails without it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.required
   */
  readonly required?: boolean | undefined;
  /**
   * For a notification: the entry of the function called.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.Interface.callback
   */
  readonly callback?: string | undefined;
}

const readInterface: Read<ModuleInterface> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    guid: c.decode("guid", readString),
    name: c.decode("name", readString),
    kind: c.decode("kind", readRaw<InterfaceKind>(["ppi", "protocol"])),
    address: c.decode("address", readString),
    condition: c.decode("condition", readString),
    purpose: c.decode("purpose", readString),
    method: c.decodeIfPresent(
      "method",
      readRaw<InterfaceMethod>(["install", "reinstall", "handoff"])
    ),
    required: c.decodeIfPresent("required", readBool),
    callback: c.decodeIfPresent("callback", readString),
  };
};

const encodeInterface = (entry: ModuleInterface): Encoded => ({
  guid: entry.guid,
  name: entry.name,
  kind: entry.kind,
  address: entry.address,
  condition: entry.condition,
  purpose: entry.purpose,
  method: entry.method,
  required: entry.required,
  callback: entry.callback,
});

/**
 * What a module does with the PPIs and protocols of its phase, as its review read it from the
 * code: what it installs, what it looks up beyond its dependency expression, and what it asks to
 * be told about. Each list is undefined while the review has not gone through it, and an empty
 * list is an answer: the module does none of that.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.init
 */
export interface ModuleInterfaces {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.installs */
  readonly installs?: readonly ModuleInterface[] | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.locates */
  readonly locates?: readonly ModuleInterface[] | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.notifies */
  readonly notifies?: readonly ModuleInterface[] | undefined;
}

const interfaces = readArray(readInterface);

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces */
export const ModuleInterfaces = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      installs: c.decodeIfPresent("installs", interfaces),
      locates: c.decodeIfPresent("locates", interfaces),
      notifies: c.decodeIfPresent("notifies", interfaces),
    };
  }) as Read<ModuleInterfaces>,

  encode(record: ModuleInterfaces): Encoded {
    return {
      installs: record.installs?.map(encodeInterface),
      locates: record.locates?.map(encodeInterface),
      notifies: record.notifies?.map(encodeInterface),
    };
  },

  /**
   * Whether the review has answered all three.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.isComplete
   */
  isComplete(record: ModuleInterfaces): boolean {
    return (
      record.installs !== undefined && record.locates !== undefined && record.notifies !== undefined
    );
  },

  /**
   * The lists still unanswered, by their field names, in this order.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.unanswered
   */
  unanswered(record: ModuleInterfaces): string[] {
    return (["installs", "locates", "notifies"] as const).filter(
      (field) => record[field] === undefined
    );
  },

  /**
   * The record a review document carries, when it carries a readable one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleInterfaces.swift#ModuleInterfaces.of
   */
  of(reviewDocument: Uint8Array): ModuleInterfaces | undefined {
    try {
      const object = readJSON(reviewDocument);
      const c = Keyed.of(object, "$");
      return c.decodeIfPresent("interfaces", ModuleInterfaces.decode);
    } catch {
      return undefined;
    }
  },
};
