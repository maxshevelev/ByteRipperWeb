/**
 * A module's dependency expression as the code panel shows it: what must all hold for the
 * dispatcher to start the module, each interface by its name and GUID, a choice as a group of its
 * own. The UEFI tool reads it from the module's firmware file; the code panel only draws it, so
 * neither has to know the other's types.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DependencyOutline.swift#DependencyOutline
 */
export interface DependencyOutline {
  /**
   * What must all hold, in the expression's order. Empty when the file has no expression.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DependencyOutline.swift#DependencyOutline.conditions
   */
  readonly conditions: readonly DependencyOutlineCondition[];
  /**
   * `BEFORE`, `AFTER` or `SOR` ahead of the expression, as the format spells it; nothing when
   * there is none.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DependencyOutline.swift#DependencyOutline.prefix
   */
  readonly prefix?: string | undefined;
  /**
   * The expression is there but does not read: its conditions are not known.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DependencyOutline.swift#DependencyOutline.unreadable
   */
  readonly unreadable?: boolean | undefined;
}

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DependencyOutline.swift#DependencyOutline.Condition */
export type DependencyOutlineCondition =
  /** A PPI or protocol that must be installed: its GUID, and its name where the catalogue has one. */
  | { readonly kind: "interface"; readonly guid: string; readonly name?: string | undefined }
  | { readonly kind: "not"; readonly operand: DependencyOutlineCondition }
  /** Every one of these holds. */
  | { readonly kind: "allOf"; readonly list: readonly DependencyOutlineCondition[] }
  /** One of these, at least, holds. */
  | { readonly kind: "anyOf"; readonly list: readonly DependencyOutlineCondition[] }
  | { readonly kind: "always" }
  | { readonly kind: "never" };

export const DependencyOutline = {
  /**
   * A file with no expression.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DependencyOutline.swift#DependencyOutline.none
   */
  none: { conditions: [] } as DependencyOutline,

  /**
   * Whether there is nothing to show under the heading.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DependencyOutline.swift#DependencyOutline.isEmpty
   */
  isEmpty(outline: DependencyOutline): boolean {
    return (
      outline.conditions.length === 0 && outline.prefix === undefined && outline.unreadable !== true
    );
  },

  /**
   * The expression with each interface under the name `name` gives its GUID, where it gives one
   * — the GUID registry's.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#DependencyOutline.named
   */
  named(outline: DependencyOutline, name: (guid: string) => string | undefined): DependencyOutline {
    const renamed = (condition: DependencyOutlineCondition): DependencyOutlineCondition => {
      switch (condition.kind) {
        case "interface":
          return {
            kind: "interface",
            guid: condition.guid,
            name: name(condition.guid) ?? condition.name,
          };
        case "not":
          return { kind: "not", operand: renamed(condition.operand) };
        case "allOf":
        case "anyOf":
          return { kind: condition.kind, list: condition.list.map(renamed) };
        default:
          return condition;
      }
    };
    return { ...outline, conditions: outline.conditions.map(renamed) };
  },
};
