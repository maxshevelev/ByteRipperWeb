import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import { GuidRegistry, GuidSource } from "@/core/codeAnalysis/guidRegistry";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import type { ModuleInterfaces } from "@/core/codeAnalysis/moduleInterfaces";
import { encodeUtf8 } from "@/core/text/utf";
import { DependencyOutline } from "@/tools/dependencyOutline";
import {
  CodeStyledText,
  type InterfacesCondition,
  type InterfacesGroup,
} from "@/ui/code/codeInterfacesOutline";
import { navigatorTabs } from "@/ui/code/codeNavigatorLists";
import { CodePaneController } from "@/ui/code/codePaneController";

/** The navigator's Interfaces tab: the review's record, the dependency expression, their places. */

const manifest = (interfaces?: ModuleInterfaces): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
  ...(interfaces === undefined ? {} : { reading: { project: "p", rev: 2, interfaces } }),
});

const ARTIFACT = {
  script_version: 2,
  ghidra: "12.1.2",
  program: { image_base: "0x0" },
  functions: [
    {
      entry: "0x220",
      name: "FUN_00000220",
      instructions: [
        { address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" },
        { address: "0x221", bytes: "57", mnemonic: "PUSH", text: "PUSH EDI" },
      ],
    },
    {
      entry: "0x355",
      name: "entry",
      c: "return 0;",
      instructions: [{ address: "0x355", bytes: "C3", mnemonic: "RET", text: "RET" }],
    },
  ],
};

const pane = (interfaces?: ModuleInterfaces, json: unknown = ARTIFACT) =>
  new CodePaneController(
    manifest(interfaces),
    CodeModel.withModuleBytes(CodeArtifact.fromData(JSON.stringify(json)), teModule()),
    { selectRange: () => undefined }
  );

const registryOf = (entries: Record<string, [string, string]>) =>
  GuidRegistry.make(
    Object.fromEntries(
      Object.entries(entries).map(([guid, [name, file]]) => [
        guid,
        { name, kind: "ppi" as const, source: GuidSource.edk2("t", file), version: 1, at: "" },
      ])
    )
  );

/** A condition's line as the tab writes it, indented by its level. */
function conditionLines(conditions: readonly InterfacesCondition[], level: number): string[] {
  return conditions.flatMap((condition) => [
    `${"  ".repeat(level)}${CodeStyledText.string(condition.text)}`,
    ...conditionLines(condition.children, level + 1),
  ]);
}

/**
 * The tab's lines as it first draws them: the kinds open, an interface closed, the expression
 * open whole — upstream's `linesForTests` over the outline as `show` leaves it.
 */
function lines(groups: readonly InterfacesGroup[]): string[] {
  return groups.flatMap((group) => [
    group.title,
    ...(group.conditions !== undefined
      ? conditionLines(group.conditions, 1)
      : (group.entries ?? []).map((entry) => `  ${entry.interface.name}`)),
  ]);
}

const READ_ONLY_VARIABLE = "0AE8CE5D-E448-4437-A8D7-EBF5F194F731";

describe("the navigator's Interfaces tab", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheInterfacesTabListsTheRecordAndOpensItsPlaces
  it("lists the record and opens its places", () => {
    const view = pane({
      installs: [],
      locates: [
        {
          guid: READ_ONLY_VARIABLE,
          name: "EFI_PEI_READ_ONLY_VARIABLE2_PPI",
          kind: "ppi",
          address: "0x221",
          condition: "only on S3 resume",
          purpose: "Reads the setup variables.",
          required: true,
        },
      ],
    });
    const tabs = navigatorTabs(undefined).map((tab) => (tab.kind === "list" ? tab.list : tab.kind));
    expect(tabs.indexOf("interfaces")).toBe(4);

    view.showInterfacesTab(true);
    expect(view.showsInterfacesTab).toBe(true);
    const groups = view.interfaceGroups();
    expect(lines(groups)).toEqual([
      "Installs",
      "Locates",
      "  EFI_PEI_READ_ONLY_VARIABLE2_PPI",
      "Notified of",
    ]);
    const entry = groups[1]?.entries?.[0];
    expect(entry?.details.map((detail) => CodeStyledText.string(detail.text))).toEqual([
      "Reads the setup variables.",
      "When: only on S3 resume",
      `PPI ${READ_ONLY_VARIABLE}`,
      "At: FUN_00000220 + 0x1",
    ]);
    const at = entry?.details.find((detail) => detail.address !== undefined)?.address;
    expect(at?.value).toBe(0x221n);
    if (at !== undefined) view.openInterfaceAddress(at);
    expect(view.state.function).toBe(0);
    expect(view.selectedInstruction?.address.value).toBe(0x221n);

    // Another list chosen puts the lists back.
    view.showInterfacesTab(false);
    view.selectList("strings");
    expect(view.showsInterfacesTab).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheInterfacesTabShowsTheDependencyExpression
  it("shows the dependency expression", () => {
    const view = pane();
    view.showInterfacesTab(true);
    expect(lines(view.interfaceGroups())[0]).toBe("Installs");

    const a = "11111111-1111-1111-1111-111111111111";
    const b = "22222222-2222-2222-2222-222222222222";
    const c = "33333333-3333-3333-3333-333333333333";
    const d = "44444444-4444-4444-4444-444444444444";
    view.dependencies = {
      conditions: [
        { kind: "interface", guid: a, name: "gEfiPeiMemoryDiscoveredPpiGuid" },
        {
          kind: "anyOf",
          list: [
            { kind: "interface", guid: b, name: "gEfiPeiReadOnlyVariable2PpiGuid" },
            {
              kind: "allOf",
              list: [
                { kind: "interface", guid: c },
                {
                  kind: "not",
                  operand: {
                    kind: "interface",
                    guid: d,
                    name: "gEfiPeiBootInRecoveryModePpiGuid",
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    const groups = view.interfaceGroups();
    expect(lines(groups).slice(0, 8)).toEqual([
      "Dependency expression",
      "  gEfiPeiMemoryDiscoveredPpiGuid",
      "  One of",
      "    gEfiPeiReadOnlyVariable2PpiGuid",
      "    All of",
      `      ${c}`,
      "      NOT gEfiPeiBootInRecoveryModePpiGuid",
      "Installs",
    ]);
    expect(groups[0]?.symbol).toBe("flowchart");
    expect(groups[0]?.conditions?.[0]?.guid).toBe(a);

    // The GUID registry names a GUID over the catalogue, and one the catalogue lacks.
    view.guidRegistry = registryOf({
      [a]: ["gEfiPeiMemoryDiscoveredPpiGuid", "MdePkg/MdePkg.dec:1"],
      [c]: ["gAmdFactoryResetPpiGuid", "x.dec:1"],
    });
    expect(lines(view.interfaceGroups())[5]).toBe("      gAmdFactoryResetPpiGuid");

    view.dependencies = DependencyOutline.none;
    expect(lines(view.interfaceGroups()).slice(0, 2)).toEqual([
      "Dependency expression",
      "Installs",
    ]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testADependencyGUIDOpensToWhatItIsAndWhereTheCodeUsesIt
  it("opens a dependency's GUID to what it is and where the code uses it", () => {
    const unused = "22222222-2222-2222-2222-222222222222";
    const view = pane({
      installs: [],
      locates: [
        {
          guid: READ_ONLY_VARIABLE,
          name: "gEfiPeiReadOnlyVariable2PpiGuid",
          kind: "ppi",
          address: "0x221",
          condition: "always",
          purpose: "Reads the setup variables.",
          required: true,
        },
      ],
      notifies: [],
    });
    view.showInterfacesTab(true);
    view.guidRegistry = registryOf({
      [READ_ONLY_VARIABLE]: ["gEfiPeiReadOnlyVariable2PpiGuid", "MdePkg/MdePkg.dec:512"],
    });
    view.dependencies = {
      conditions: [
        { kind: "interface", guid: READ_ONLY_VARIABLE },
        { kind: "interface", guid: unused },
      ],
    };
    const conditions = view.interfaceGroups()[0]?.conditions ?? [];
    expect(conditions.map((condition) => CodeStyledText.string(condition.text))).toEqual([
      "gEfiPeiReadOnlyVariable2PpiGuid",
      unused,
    ]);
    const used = conditions[0]?.details ?? [];
    expect(used.slice(0, 3).map((detail) => CodeStyledText.string(detail.text))).toEqual([
      `PPI ${READ_ONLY_VARIABLE}`,
      "Declared in: MdePkg/MdePkg.dec",
      "Locates: Reads the setup variables.",
    ]);
    expect(CodeStyledText.string(used[3]?.text ?? []).startsWith("At: ")).toBe(true);
    expect(used[3]?.address?.equals(new CodeAddress(0x221n))).toBe(true);
    expect(
      (conditions[1]?.details ?? []).map((detail) => CodeStyledText.string(detail.text)).at(-1)
    ).toBe("The module's code does not use it: only the dispatcher checks it.");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testARecordedInterfaceReadsUnderTheRegistrysName
  it("names a recorded interface as the registry does", () => {
    const guid = "9C98130A-8921-45EB-86F3-16041C6BB7AD";
    const view = pane({
      installs: [
        {
          guid,
          name: "AMD_PSP_FTPM_PPI",
          kind: "ppi",
          address: "0x1000",
          condition: "always",
          purpose: "test",
        },
      ],
      locates: [],
      notifies: [],
    });
    view.showInterfacesTab(true);
    expect(lines(view.interfaceGroups())).toContain("  AMD_PSP_FTPM_PPI");
    expect(view.interfaceGroups()[0]?.symbol).toBe("installs");
    view.guidRegistry = GuidRegistry.make({
      [guid]: {
        name: "gAmdPspFtpmFactoryResetPpiGuid",
        kind: "ppi",
        source: GuidSource.review(SHA256Digest.of(encodeUtf8("m")), "0x1"),
        version: 1,
        at: "",
      },
    });
    const named = lines(view.interfaceGroups());
    expect(named).toContain("  gAmdPspFtpmFactoryResetPpiGuid");
    expect(named).not.toContain("  AMD_PSP_FTPM_PPI");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAnInterfacesPlaceSelectsItsCallInTheC
  it("opens an interface's place to its call, selected in the C", () => {
    const c =
      "void Caller(void)\n{\n  Setup();\n  /* install the list; it holds {the descriptors} */\n  Status = (**(code **)(*PeiServices + 0x18))\n                    (PeiServices,&mPpiList);\n}\n";
    const install =
      "Status = (**(code **)(*PeiServices + 0x18))\n                    (PeiServices,&mPpiList);";
    const list = c.indexOf("mPpiList");
    const json = {
      script_version: 5,
      ghidra: "12.1.2",
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x220",
          name: "Caller",
          c,
          c_spans: [[list, "mPpiList".length, "global", "0x400"]],
          instructions: [
            { address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" },
            {
              address: "0x221",
              bytes: "68",
              mnemonic: "PUSH",
              text: "PUSH 0x400",
              references: [{ from: "0x221", to: "0x400", type: "DATA" }],
            },
            {
              address: "0x222",
              bytes: "FF",
              mnemonic: "CALL",
              text: "CALL dword ptr [EAX + 0x18]",
            },
          ],
        },
        {
          entry: "0x355",
          name: "Setup",
          c: "void Setup(void)\n{\n}\n",
          instructions: [{ address: "0x355", bytes: "C3", mnemonic: "RET", text: "RET" }],
        },
      ],
    };
    const installed = {
      guid: READ_ONLY_VARIABLE,
      name: "EFI_PEI_READ_ONLY_VARIABLE2_PPI",
      kind: "ppi" as const,
      address: "0x222",
      condition: "always",
      purpose: "Gives the store to the modules after it.",
    };
    const view = pane({ installs: [installed] }, json);
    view.showDecompiledC(false);
    view.selectFunction(1);

    // The instruction that hands the descriptor over: the call through the services table that
    // takes it has no place of its own in the C, and the descriptor's name finds it.
    view.openInterfaceAddress(new CodeAddress(0x221n));
    expect(view.showsC).toBe(true);
    expect(view.selectedFunction?.name).toBe("Caller");
    expect(view.selectedInstruction?.address.value).toBe(0x221n);
    const selected = view.cSelection;
    expect(selected?.length).toBe(install.length);
    expect(c.slice(selected?.start, (selected?.start ?? 0) + (selected?.length ?? 0))).toBe(
      install
    );

    // A review that recorded the descriptor itself: its place is the instruction that hands it
    // over, shown as a link and opened as the call.
    expect(view.interfaceInstruction(new CodeAddress(0x400n)).value).toBe(0x221n);
    view.cSelection = undefined;
    view.openInterfaceAddress(new CodeAddress(0x400n));
    expect(view.selectedInstruction?.address.value).toBe(0x221n);
    expect((view.cSelection as { length: number } | undefined)?.length).toBe(install.length);
    const byDescriptor = pane({ installs: [{ ...installed, address: "0x400" }] }, json);
    const details = byDescriptor.interfaceGroups()[0]?.entries?.[0]?.details ?? [];
    expect(details.map((detail) => CodeStyledText.string(detail.text))).toContain(
      "At: Caller + 0x1"
    );

    view.openInterfaceAddress(new CodeAddress(0x355n));
    expect(view.selectedFunction?.name).toBe("Setup");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testALaterRevisionIsDrawnInTheSamePane
  it("draws a later revision in the same pane: only the data changes", () => {
    const view = pane();
    view.dependencies = {
      conditions: [
        {
          kind: "interface",
          guid: "F894643D-C449-42D1-8EA8-85BDD8C65BDE",
          name: "gEfiPeiMemoryDiscoveredPpiGuid",
        },
      ],
    };
    view.showInterfacesTab(true);
    const showsC = view.showsC;
    const renamed = {
      ...ARTIFACT,
      functions: [{ ...ARTIFACT.functions[0], name: "ReadCpuId" }, ARTIFACT.functions[1]],
    };
    view.adoptReading(
      { ...manifest(), reading: { project: "p", rev: 2 } },
      CodeModel.withModuleBytes(CodeArtifact.fromData(JSON.stringify(renamed)), teModule())
    );

    // The tab in front stays, with the dependency expression first.
    expect(view.showsInterfacesTab).toBe(true);
    expect(view.shownSegment).toBe(view.segmentOf({ kind: "interfaces" }));
    expect(lines(view.interfaceGroups())[0]).toBe("Dependency expression");
    expect(view.showsC).toBe(showsC);
    // The header names the new revision, and the code is the new artifact's.
    expect(view.manifest.reading?.rev).toBe(2);
    expect(view.model.functions.map((fn) => fn.name)).toEqual(["ReadCpuId", "entry"]);
  });
});
