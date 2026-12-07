import { afterEach, describe, expect, it } from "vitest";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import type { FirmwareAnalysis } from "@/firmware/me/models/firmwareAnalysis";
import type { MFSStateBasis, MFSStateEFS } from "@/firmware/me/models/firmwareFacts";
import type {
  HardwareBinding,
  ManufacturingBasis,
  ManufacturingLock,
} from "@/firmware/me/models/manufacturingFacts";
import {
  buildSummary,
  COMING_SOON,
  isEmphasized,
  type MEASummaryRow,
  type MEASummaryValue,
  PENDING,
  shown,
  summaryValueText,
  verdict,
} from "@/tools/me/meaSummary";
import {
  analysisWith,
  bootFixture,
  chipsetInitFixture,
  manifestFixture,
  mfsVolumeFixture,
  versionWith,
} from "@/tools/meaTesting";
import { NOTHING_PENDING } from "@/tools/mePending";

/** Ported from upstream's `MEASummaryTests`. */

const tableRows = (a: FirmwareAnalysis): readonly MEASummaryRow[] => buildSummary(a)[0]?.rows ?? [];
const value = (label: string, rows: readonly MEASummaryRow[]): MEASummaryValue | undefined =>
  rows.find((row) => row.label === label)?.value;
const tone = (label: string, rows: readonly MEASummaryRow[]) =>
  rows.find((row) => row.label === label)?.tone;
/** The row as one line, as a copy of it reads. */
const text = (label: string, rows: readonly MEASummaryRow[]) => {
  const one = value(label, rows);
  return one === undefined ? undefined : summaryValueText(one);
};
/** Whether the row's value is drawn bold as well as coloured. */
const emphasis = (label: string, rows: readonly MEASummaryRow[]) => {
  const row = rows.find((one) => one.label === label);
  return row === undefined ? undefined : isEmphasized(row);
};
const identified = (overrides: Partial<FirmwareAnalysis> = {}) =>
  analysisWith({ manifest: manifestFixture(), ...overrides });
const manifestOn = (year: number, month: number, day: number, productionReady?: boolean) => ({
  ...manifestFixture(),
  year,
  month,
  day,
  productionReady,
});

describe("the primary table, filled in", () => {
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testAnIdentifiedImageReadsInLedgerOrder
  it("reads an identified image in ledger order", () => {
    const rows = tableRows(
      identified({
        manifest: manifestOn(2018, 5, 6, true),
        securityVersion: "1",
        arbSvn: 2,
        vcn: 7,
        nvmCompatibility: 2,
        sku: "Consumer H",
        mfsState: "initialized",
        mfsVolume: mfsVolumeFixture({ name: "CNP/CMP-H", steppings: "BA" }),
        chipsetInit: chipsetInitFixture([{ name: "CNP/CMP-H", steppings: "BA" }]),
        bootPartitions: [bootFixture(true)],
        firmwareSizeBytes: 0x27_c000,
        fwUpdateSupport: "no",
        version: versionWith(15, 40, 37, 3121, [1, 4, 0, 14]),
      })
    );
    expect(rows.map((row) => row.label)).toEqual([
      "Family",
      "Version",
      "Release",
      "Type",
      "SKU",
      "Chipset",
      "NVM Compatibility",
      "TCB Security Version Number",
      "ARB Security Version Number",
      "Version Control Number",
      "Production Ready",
      "OEM Signing / Unlock",
      "FWUpdate Support",
      "Date",
      "File System State",
      // Our three rows, between the file system state they are read beside and the size: a
      // CSME 15 image with a manifest that carries none of the three facts answers each of them
      // honestly — a promise for the Manufacturing row, and the two Boot Guard facts as "this
      // image has none".
      "EOM on First Boot",
      "Boot Guard",
      "OEM Public Key Hash",
      "Size",
      "Flash Image Tool",
      "Manifest Extension Utility",
    ]);
    expect(value("EOM on First Boot", rows)).toEqual(COMING_SOON);
    expect(value("Boot Guard", rows)).toEqual(shown("No profile record in this image"));
    expect(value("OEM Public Key Hash", rows)).toEqual(shown("No key material in this image"));
    expect(value("NVM Compatibility", rows)).toEqual(shown("SPI"));
    expect(value("Manifest Extension Utility", rows)).toEqual(shown("1.4.0.0014"));
    expect(value("Family", rows)).toEqual(shown("CSME"));
    expect(value("Version", rows)).toEqual(shown("15.40.37.3121"));
    expect(value("Release", rows)).toEqual(shown("Production"));
    expect(value("Type", rows)).toEqual(COMING_SOON);
    expect(value("SKU", rows)).toEqual(shown("Consumer H"));
    expect(value("Chipset", rows)).toEqual(shown("CNP/CMP-H B,A"));
    expect(value("TCB Security Version Number", rows)).toEqual(shown("1"));
    expect(value("ARB Security Version Number", rows)).toEqual(shown("2"));
    expect(value("Version Control Number", rows)).toEqual(shown("7"));
    expect(value("Production Ready", rows)).toEqual(shown("Yes"));
    expect(value("OEM Signing / Unlock", rows)).toEqual(COMING_SOON);
    expect(value("FWUpdate Support", rows)).toEqual(shown("No"));
    expect(value("Date", rows)).toEqual(shown("2018-05-06"));
    expect(value("File System State", rows)).toEqual(shown("Initialized"));
    expect(value("Size", rows)).toEqual(shown("0x27C000 (2605056 bytes)"));
    expect(value("Flash Image Tool", rows)).toEqual(shown("12.0.3.1091"));
    expect(value("Chipset Stepping", rows)).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTypeRowReflectsClassifierAxis
  it("shows the classifier's word on its axis, and a promise off it", () => {
    const typeRow = (type: FirmwareAnalysis["type"]) =>
      value("Type", tableRows(identified({ type })));
    expect(typeRow("extracted")).toEqual(shown("Extracted"));
    expect(typeRow("stock")).toEqual(shown("Stock"));
    expect(typeRow("update")).toEqual(shown("Update"));
    expect(typeRow("region")).toEqual(COMING_SOON);
    expect(typeRow("unknown")).toEqual(COMING_SOON);
    expect(value("Type", tableRows(analysisWith({ type: "extracted" })))).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testOEMConfigurationRowSaysYesOrNo
  it("says Yes or No for OEM Signing / Unlock, only for the OEM families", () => {
    expect(value("OEM Signing / Unlock", tableRows(identified({ oemCustomized: true })))).toEqual(
      shown("Yes")
    );
    // What made the Yes is said in brackets.
    const why = tableRows(
      identified({ oemCustomized: true, oemCustomizationEvidence: ["oem.key", "UTOK"] })
    );
    expect(value("OEM Signing / Unlock", why)).toEqual(verdict("Yes", "oem.key, UTOK"));
    expect(text("OEM Signing / Unlock", why)).toBe("Yes (oem.key, UTOK)");
    // Not upstream's name: Full Info's OEM Configuration is the FITC partition.
    expect(value("OEM Configuration", why)).toBeUndefined();
    expect(value("OEM Signing / Unlock", tableRows(identified({ oemCustomized: false })))).toEqual(
      shown("No")
    );
    expect(value("OEM Signing / Unlock", tableRows(identified()))).toEqual(COMING_SOON);
    expect(
      value(
        "OEM Signing / Unlock",
        tableRows(identified({ family: "me", variant: "ME", oemCustomized: true }))
      )
    ).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testFlashImageToolRowShowsNAWithoutARealFIT
  it("reads the Flash Image Tool as N/A on a boot table with no real FIT", () => {
    expect(
      value("Flash Image Tool", tableRows(identified({ bootPartitions: [bootFixture(false)] })))
    ).toEqual(shown("N/A"));
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testFlashImageToolRowReadsNonIFWIFPTHeaderFIT
  it("reads a non-IFWI image's $FPT header FIT", () => {
    expect(
      value(
        "Flash Image Tool",
        tableRows(identified({ fptHeaderFIT: { major: 11, minor: 0, hotfix: 10, build: 1002 } }))
      )
    ).toEqual(shown("11.0.10.1002"));
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testFlashImageToolRowAbsentOnNonIFWIWithoutFIT
  it("has no Flash Image Tool row on a non-IFWI image without a FIT", () => {
    expect(value("Flash Image Tool", tableRows(identified()))).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testFileSystemStateCarriesItsStatusTone
  it("colours the File System State by its status", () => {
    const state = (mfsState: FirmwareAnalysis["mfsState"]) => tableRows(identified({ mfsState }));
    expect(value("File System State", state("unconfigured"))).toEqual(shown("Unconfigured"));
    expect(tone("File System State", state("unconfigured"))).toBe("good");
    expect(value("File System State", state("configured"))).toEqual(shown("Configured"));
    expect(tone("File System State", state("configured"))).toBe("good");
    expect(value("File System State", state("initialized"))).toEqual(shown("Initialized"));
    expect(tone("File System State", state("initialized"))).toBe("caution");
    expect(value("File System State", state("error"))).toEqual(shown("Error"));
    expect(tone("File System State", state("error"))).toBe("bad");
    expect(tone("Family", state("configured"))).toBe("standard");
  });

  // The Summary states what the File System State rests on in brackets on its own row — one
  // line, in the same words as Full Info — and a state an unread EFS left unknown is not said.
  // The case is a dump whose EFS system page was erased: the FITC alone says only that it is configured.
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheStateCarriesWhatItRestsOn
  it("carries what the File System State rests on in brackets on its own row", () => {
    const basis = (efs: MFSStateEFS): MFSStateBasis => ({
      reservedFiles: { kind: "notRead" },
      efs,
      configuration: ["FITC"],
      decidedBy: "configuration",
    });
    const unread = basis({ kind: "unreadable", offset: 0x267000 });
    const rows = tableRows(identified({ mfsState: "configured", mfsStateBasis: unread }));
    expect(value("File System State", rows)).toEqual({
      kind: "verdict",
      text: "Undetermined",
      evidence: "configuration: FITC; EFS: unreadable",
    });
    expect(text("File System State", rows)).toBe(
      "Undetermined (configuration: FITC; EFS: unreadable)"
    );
    // An unknown state has no state's colour.
    expect(tone("File System State", rows)).toBe("standard");
    // The basis is in the brackets now.
    expect(value("State basis", rows)).toBeUndefined();

    const settled = tableRows(
      identified({ mfsState: "configured", mfsStateBasis: basis({ kind: "noFileContent" }) })
    );
    expect(value("File System State", settled)).toEqual({
      kind: "verdict",
      text: "Configured",
      evidence: "configuration: FITC",
    });
    expect(tone("File System State", settled)).toBe("good");
  });

  // A value drawn in colour is drawn bold with it: the weight and the colour
  // answer the same question, so the panel's rows and the picture taken of them
  // ask `isEmphasized` rather than each setting a weight of its own.
  it("emphasizes the value of a row that carries a tone", () => {
    const state = (mfsState: FirmwareAnalysis["mfsState"]) => tableRows(identified({ mfsState }));
    expect(emphasis("File System State", state("initialized"))).toBe(true);
    expect(emphasis("File System State", state("error"))).toBe(true);
    expect(emphasis("Family", state("configured"))).toBe(false);
    // A promise is never emphasized, whatever tone its row carries: there is no
    // fact behind it yet to draw attention to.
    expect(isEmphasized({ label: "File System State", value: COMING_SOON, tone: "caution" })).toBe(
      false
    );
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testChipsetRowsWhenThereAreLettersOrNot
  it("chooses the chipset row upstream's way", () => {
    const bare = identified({
      mfsVolume: mfsVolumeFixture({ name: "CNP/CMP-H", steppings: "" }),
      chipsetInit: chipsetInitFixture([{ name: "CNP/CMP-H", steppings: "" }]),
    });
    expect(value("Chipset", tableRows(bare))).toEqual(shown("CNP/CMP-H"));

    // Every chipset the tables named, one per line — upstream's own total cell.
    const several = identified({
      chipsetInit: chipsetInitFixture([
        { name: "SPT/KBP-LP", steppings: "C" },
        { name: "SPT-H", steppings: "BA" },
      ]),
    });
    expect(value("Chipset", tableRows(several))).toEqual(shown("SPT/KBP-LP C\nSPT-H B,A"));

    const stepped = tableRows(identified({ chipsetStepping: "BA" }));
    expect(value("Chipset Stepping", stepped)).toEqual(shown("B, A"));
    expect(value("Chipset", stepped)).toBeUndefined();

    const neither = tableRows(identified());
    expect(value("Chipset", neither)).toEqual(shown("Unknown"));
    expect(value("Chipset Stepping", neither)).toBeUndefined();

    const unnamed = tableRows(analysisWith({ chipsetStepping: "B" }));
    expect(value("Chipset", unnamed)).toBeUndefined();
    expect(value("Chipset Stepping", unnamed)).toBeUndefined();

    // A CSME 15/16 image: the tables came from the FTPR `intl.cfg`, so the MFS
    // volume holds none and the row reads the image's own aggregate.
    const fromFTPR = identified({
      mfsVolume: mfsVolumeFixture(),
      chipsetInit: chipsetInitFixture([{ name: "ADP-LP", steppings: "A" }]),
    });
    expect(value("Chipset", tableRows(fromFTPR))).toEqual(shown("ADP-LP A"));

    const pchc = tableRows(
      identified({
        family: "pchc",
        variant: "PCHC",
        mfsVolume: mfsVolumeFixture({ name: "CNP/CMP-H", steppings: "BA" }),
        chipsetInit: chipsetInitFixture([{ name: "CNP/CMP-H", steppings: "BA" }]),
      })
    );
    expect(value("Chipset", pchc)).toBeUndefined();
    expect(value("Chipset Stepping", pchc)).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testSizeRowPrefersTheFirmwaresOwnEnd
  it("prefers the firmware's own end for the Size", () => {
    expect(value("Size", tableRows(identified({ firmwareSizeBytes: 0x27_c000 })))).toEqual(
      shown("0x27C000 (2605056 bytes)")
    );
    expect(value("Size", tableRows(identified()))).toEqual(shown("0x200000 (2097152 bytes)"));
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testNVMCompatibilityRowOnlyWhenAMediumIsNamed
  it("names the storage medium only when there is one", () => {
    const nvm = (raw: number | undefined) =>
      value("NVM Compatibility", tableRows(identified({ nvmCompatibility: raw })));
    expect(nvm(1)).toEqual(shown("UFS"));
    expect(nvm(2)).toEqual(shown("SPI"));
    expect(nvm(3)).toEqual(shown("Unknown (3)"));
    expect(nvm(0)).toBeUndefined();
    expect(nvm(undefined)).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testManifestExtensionUtilityRowOnlyForARealMEUStamp
  it("shows the MEU stamp only for a manifest MEU actually built", () => {
    const meu = (major: number | undefined) =>
      value(
        "Manifest Extension Utility",
        tableRows(
          identified({
            version: versionWith(
              15,
              40,
              37,
              3121,
              major === undefined ? undefined : [major, 4, 0, 14]
            ),
          })
        )
      );
    expect(meu(1)).toEqual(shown("1.4.0.0014"));
    expect(meu(0)).toBeUndefined();
    expect(meu(0xffff)).toBeUndefined();
    expect(meu(undefined)).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheME7RowsAreME7s
  it("gives ME 7 its own rows", () => {
    const me7 = { family: "me", variant: "ME", version: versionWith(7, 1, 40, 1214) } as const;
    const seven = tableRows(
      identified({
        ...me7,
        patsburgSupport: true,
        downgradeBlacklist: {
          sevenZero: { minor: 0, hotfix: 10, build: 1200 },
          sevenOne: undefined,
        },
      })
    );
    expect(value("Patsburg Support", seven)).toEqual(shown("Yes"));
    expect(value("Downgrade Blacklist 7.0", seven)).toEqual(shown("<= 7.0.10.1200"));
    expect(value("Downgrade Blacklist 7.1", seven)).toEqual(shown("Empty"));

    const unread = tableRows(identified(me7));
    expect(value("Patsburg Support", unread)).toEqual(COMING_SOON);
    expect(value("Downgrade Blacklist 7.0", unread)).toEqual(shown("Empty"));

    const eight = tableRows(
      identified({
        family: "me",
        variant: "ME",
        version: versionWith(8, 1, 40, 1214),
        patsburgSupport: true,
      })
    );
    expect(value("Patsburg Support", eight)).toBeUndefined();
    expect(value("Downgrade Blacklist 7.0", eight)).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testChipsetSupportRowNamesThePlatformWhenThereIsOne
  it("closes the table with the platform, when the engine named one", () => {
    const rows = tableRows(identified({ platform: "ADP/RPP" }));
    expect(value("Chipset Support", rows)).toEqual(shown("ADP/RPP"));
    expect(rows.at(-1)?.label).toBe("Chipset Support");
    expect(value("Chipset Support", tableRows(identified()))).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheSecurityRowsFollowTheFamilyAndMajor
  it("follows the family and major for the security rows", () => {
    const labels = (family: FirmwareAnalysis["family"], major: number) =>
      tableRows(
        identified({
          family,
          variant: family.toUpperCase(),
          securityVersion: "0",
          arbSvn: 0,
          vcn: 0,
          version: versionWith(major, 0, 0, 1),
        })
      ).map((row) => row.label);

    const seven = labels("me", 7);
    expect(seven).not.toContain("TCB Security Version Number");
    expect(seven).not.toContain("ARB Security Version Number");
    expect(seven).not.toContain("Version Control Number");
    expect(seven).not.toContain("Production Ready");

    const eight = labels("me", 8);
    expect(eight).toContain("TCB Security Version Number");
    expect(eight).toContain("Version Control Number");
    expect(eight).toContain("Production Ready");
    expect(eight).not.toContain("ARB Security Version Number");

    const twelve = labels("csme", 12);
    for (const label of [
      "TCB Security Version Number",
      "ARB Security Version Number",
      "Version Control Number",
      "Production Ready",
    ]) {
      expect(twelve).toContain(label);
    }

    const eleven = labels("csme", 11);
    expect(eleven).toContain("TCB Security Version Number");
    expect(eleven).not.toContain("ARB Security Version Number");
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheCSME11RowsAreCSME11sAlone
  it("gives CSME 11 alone its power-down and workstation rows", () => {
    const eleven = versionWith(11, 8, 92, 4222);
    const rows = tableRows(
      identified({ version: eleven, powerDownMitigation: "no", workstationSupport: false })
    );
    expect(value("Power Down Mitigation", rows)).toEqual(shown("No"));
    expect(value("Workstation Support", rows)).toEqual(shown("No"));
    expect(
      value(
        "Power Down Mitigation",
        tableRows(identified({ version: eleven, powerDownMitigation: "unknown2" }))
      )
    ).toEqual(shown("Unknown 2"));
    const silent = tableRows(identified({ version: eleven }));
    expect(value("Power Down Mitigation", silent)).toEqual(COMING_SOON);
    expect(value("Workstation Support", silent)).toEqual(COMING_SOON);
    const twelve = tableRows(
      identified({
        version: versionWith(12, 0, 3, 1091),
        powerDownMitigation: "no",
        workstationSupport: true,
      })
    );
    expect(value("Power Down Mitigation", twelve)).toBeUndefined();
    expect(value("Workstation Support", twelve)).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testEngineeringSuffixOnRelease
  it("says Engineering on the Release row for an engineering build", () => {
    expect(
      value("Release", tableRows(analysisWith({ version: versionWith(12, 0, 3, 7000) })))
    ).toEqual(shown("Production, Engineering"));
  });
});

describe("what is promised and what is kept off the table", () => {
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testIdentifiedWithoutFactsPromisesEveryPendingRow
  it("promises every pending row on an identified image with few facts", () => {
    const rows = tableRows(
      identified({ manifest: { ...manifestFixture(), productionReady: undefined } })
    );
    const labels = rows.map((row) => row.label);
    for (const label of [
      "Type",
      "SKU",
      "TCB Security Version Number",
      "ARB Security Version Number",
      "Version Control Number",
      "Production Ready",
      "OEM Signing / Unlock",
      "FWUpdate Support",
      "Date",
      "File System State",
    ]) {
      expect(labels).toContain(label);
    }
    for (const label of [
      "SKU",
      "TCB Security Version Number",
      "ARB Security Version Number",
      "Version Control Number",
      "Production Ready",
      "File System State",
    ]) {
      expect(value(label, rows)).toEqual(COMING_SOON);
    }
    expect(value("Date", rows)).toEqual(shown("2021-03-24"));
    expect(value("Chipset", rows)).toEqual(shown("Unknown"));
    expect(value("Flash Image Tool", rows)).toBeUndefined();
    expect(value("Family", rows)).toEqual(shown("CSME"));
    expect(value("Size", rows)).toEqual(shown("0x200000 (2097152 bytes)"));
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testUnidentifiedImageShowsOnlyRealRows
  it("shows an unidentified file only what the engine could honestly say", () => {
    const rows = tableRows(analysisWith());
    expect(rows.map((row) => row.label)).toEqual(["Family", "Version", "Release", "Size"]);
    expect(rows.every((row) => row.value.kind === "value")).toBe(true);
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testFWUpdateSupportRowReadsAllThreeAnswers
  it("reads all three FWUpdate answers", () => {
    const row = (support: FirmwareAnalysis["fwUpdateSupport"], major = 12) =>
      value(
        "FWUpdate Support",
        tableRows(identified({ version: versionWith(major, 0, 3, 1091), fwUpdateSupport: support }))
      );
    expect(row("yes")).toEqual(shown("Yes"));
    expect(row("no")).toEqual(shown("No"));
    expect(row("impossible")).toEqual(shown("Impossible"));
    expect(row(undefined)).toEqual(COMING_SOON);
    expect(row("no", 11)).toBeUndefined();
  });
});

describe("the independent firmware's own tables", () => {
  const host = (independentFirmware: readonly FirmwareAnalysis[], major = 12) =>
    identified({ version: versionWith(major, 0, 3, 1091), independentFirmware });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testThePMCBlockReadsAsTheConsolePrintsIt
  it("reads the CSME 12 dump's PMC as the console prints it", () => {
    const pmc = analysisWith({
      family: "pmc",
      variant: "PMCCNP",
      version: versionWith(300, 2, 11, 1012),
      sku: "H",
      platform: "CNP",
      chipsetStepping: "B",
      securityVersion: "1",
      arbSvn: 1,
      vcn: 0,
      manifest: manifestOn(2018, 3, 8, false),
      sizeBytes: 0x1_4000,
    });
    const blocks = buildSummary(host([pmc]));
    expect(blocks).toHaveLength(2);
    const block = blocks[1];
    expect(block?.title).toBe("Power Management Controller");
    expect(block?.rows.map((row) => row.label)).toEqual([
      "Family",
      "Version",
      "Release",
      "Type",
      "Chipset SKU",
      "Chipset Stepping",
      "TCB Security Version Number",
      "ARB Security Version Number",
      "Version Control Number",
      "Production Ready",
      "Date",
      "Size",
      "Chipset Support",
    ]);
    expect(block?.rows.map((row) => row.value)).toEqual(
      [
        "PMC",
        "300.2.11.1012",
        "Production",
        "Independent",
        "H",
        "B",
        "1",
        "1",
        "0",
        "No",
        "2018-03-08",
        "0x14000 (81920 bytes)",
        "CNP",
      ].map(shown)
    );
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testThePCHCAndPHYBlocksKeepTheirOwnRowSets
  it("keeps the PCHC's and the PHY's own row sets", () => {
    const firmware = (
      family: FirmwareAnalysis["family"],
      variant: string,
      sku: string,
      meu: boolean
    ) =>
      analysisWith({
        family,
        variant,
        version: versionWith(15, 0, 0, 1020, meu ? [15, 0, 30, 1659] : undefined),
        sku,
        platform: "TGP",
        securityVersion: "0",
        arbSvn: 0,
        vcn: 0,
        manifest: manifestOn(2021, 3, 5, true),
        sizeBytes: 0x1000,
      });
    const blocks = buildSummary(
      identified({
        independentFirmware: [
          firmware("pchc", "PCHCTGP", "", true),
          firmware("phy", "PHYNTGP", "N", false),
        ],
      })
    );
    expect(blocks).toHaveLength(3);
    expect(blocks[1]?.title).toBe("Platform Controller Hub Configuration");
    expect(blocks[1]?.rows.map((row) => row.label)).toEqual([
      "Family",
      "Version",
      "Release",
      "Type",
      "TCB Security Version Number",
      "ARB Security Version Number",
      "Version Control Number",
      "Production Ready",
      "Date",
      "Size",
      "Manifest Extension Utility",
      "Chipset Support",
    ]);
    expect(value("Manifest Extension Utility", blocks[1]?.rows ?? [])).toEqual(
      shown("15.0.30.1659")
    );

    const phy = blocks[2]?.rows ?? [];
    expect(blocks[2]?.title).toBe("USB Type C Physical");
    expect(value("SKU", phy)).toEqual(shown("N"));
    expect(value("Chipset SKU", phy)).toBeUndefined();
    expect(value("Chipset Stepping", phy)).toBeUndefined();
    expect(value("Manifest Extension Utility", phy)).toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheChipsetRowsOfAPMCFollowItsPlatform
  it("follows a PMC's platform for its chipset rows", () => {
    const rows = (platform: string, stepping: string | undefined, hostMajor = 12) =>
      buildSummary(
        host(
          [
            analysisWith({
              family: "pmc",
              variant: "PMCDG2",
              version: versionWith(4, 2, 0, 1000),
              sku: "H",
              platform,
              chipsetStepping: stepping,
              manifest: manifestOn(2021, 3, 5, true),
              sizeBytes: 0x1000,
            }),
          ],
          hostMajor
        )
      )[1]?.rows ?? [];

    const discrete = rows("DG2", "A");
    expect(value("Chipset Stepping", discrete)).toBeUndefined();
    expect(value("Chipset SKU", discrete)).toEqual(shown("H"));

    const olderHost = rows("DG2", "A", 11);
    expect(value("Chipset SKU", olderHost)).toBeUndefined();
    expect(value("Chipset Stepping", olderHost)).toBeUndefined();

    const unread = rows("TGP", undefined);
    expect(value("Chipset Stepping", unread)).toEqual(shown("Unknown"));
    expect(value("Chipset SKU", unread)).toEqual(shown("H"));
  });
});

describe("the messages block", () => {
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testIssuesBecomeAMessagesBlockAfterTheTable
  it("follows the tables", () => {
    const blocks = buildSummary(
      analysisWith({
        issues: [
          { id: 1, severity: "error", message: "checksum mismatch" },
          { id: 2, severity: "note", message: "odd padding" },
        ],
      })
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.title).toBeUndefined();
    expect(blocks[1]?.title).toBe("Messages");
    expect(blocks[1]?.rows.map((row) => row.label)).toEqual(["Error", "Note"]);
    expect(blocks[1]?.rows.map((row) => row.value)).toEqual([
      shown("checksum mismatch"),
      shown("odd padding"),
    ]);
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testNoIssuesNoMessagesBlock
  it("is no block at all when there are no issues", () => {
    expect(buildSummary(analysisWith())).toHaveLength(1);
  });
});

describe("an independent firmware stored twice", () => {
  const pmc = (redundantCopies: readonly string[] | undefined) =>
    analysisWith({
      family: "pmc",
      variant: "PMCTGP",
      version: versionWith(150, 1, 10, 1048),
      release: "production",
      sku: "LP",
      platform: "TGP",
      chipsetStepping: "B",
      manifest: manifestOn(2020, 6, 1, true),
      sizeBytes: 0x4_0000,
      redundantCopies,
    });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testARedundantCopyIsARowNotASecondTable
  it("says where its copy is in a row, not a second table", () => {
    const twice = buildSummary(
      identified({ version: versionWith(15, 0, 30, 1659), independentFirmware: [pmc(["Boot 2"])] })
    );
    expect(twice).toHaveLength(2);
    const rows = twice[1]?.rows ?? [];
    expect(rows.at(-1)?.label).toBe("Redundant Copy");
    expect(JSON.stringify(value("Redundant Copy", rows))).toContain("Boot 2");

    const once = buildSummary(
      identified({ version: versionWith(15, 0, 30, 1659), independentFirmware: [pmc(undefined)] })
    );
    expect(value("Redundant Copy", once[1]?.rows ?? [])).toBeUndefined();
  });
});

/**
 * The panel shows an analysis the moment it has one and reads it again when its
 * databases arrive, so a row that depends on them says so until then.
 */
describe("what is not known yet", () => {
  const efs = { files: [] } as unknown as FirmwareAnalysis["efsVolume"];
  const rows = (
    overrides: Partial<FirmwareAnalysis>,
    pending: Parameters<typeof buildSummary>[1] = NOTHING_PENDING
  ) => buildSummary(identified(overrides), pending);

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testFileSystemStateOfAnEFSVolumeWaitsForTheFileTable
  it("gives an EFS volume's File System State no value while the file table is not read", () => {
    const block = rows(
      { mfsState: "configured", efsVolume: efs },
      { fileTable: true, huffman: false }
    );
    expect(value("File System State", block[0]?.rows ?? [])).toEqual(PENDING);
    // And the value the reading gives, once there is one.
    expect(
      value("File System State", rows({ mfsState: "initialized", efsVolume: efs })[0]?.rows ?? [])
    ).toEqual(shown("Initialized"));
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testFileSystemStateWithoutAnEFSVolumeDoesNotWait
  it("leaves a File System State that does not wait on the file table as it is", () => {
    const block = rows({ mfsState: "configured" }, { fileTable: true, huffman: false });
    expect(value("File System State", block[0]?.rows ?? [])).toEqual(shown("Configured"));
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testMessagesSayTheModuleChecksAreToCome
  it("says the module checks are still to come, beside the messages already known", () => {
    const block = rows({}, { fileTable: false, huffman: true });
    const messages = block.find((one) => one.title === "Messages");
    expect(messages?.rows.at(-1)?.value).toEqual(PENDING);
    expect(rows({}).find((one) => one.title === "Messages")).toBeUndefined();
  });
});

describe("our three rows (End of Manufacturing, Boot Guard, OEM key hash)", () => {
  afterEach(() => forgetCatalogues());

  /** What the Manufacturing verdict was read from, with what a test leaves out absent. */
  const manufacturing = (basis: Partial<ManufacturingBasis>): ManufacturingBasis => ({
    flag: undefined,
    flexible: undefined,
    page: undefined,
    descriptorOpen: undefined,
    liveFilesResolved: false,
    ...basis,
  });
  const csme = (
    major: number,
    minor: number,
    hotfix: number,
    build: number,
    overrides: Partial<FirmwareAnalysis> = {}
  ) =>
    identified({ family: "csme", version: versionWith(major, minor, hotfix, build), ...overrides });
  const verdictOf = (text: string, evidence: string): MEASummaryValue => ({
    kind: "verdict",
    text,
    evidence,
  });

  // The RPMC row: whether the platform binds its SPI part to the chipset — one byte the tool
  // keeps in `bup_sku/hw_binding`, which its own help names the FPF hardware and RPMC / RPMB
  // binding. Read for the generations whose tool has the setting, and saying so where the image
  // does not carry the file.
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheRPMCBindingIsARow
  it("gives the RPMC binding a row", () => {
    const rows = (binding: HardwareBinding | undefined, major: number) =>
      tableRows(csme(major, 0, 1, 100, { hardwareBinding: binding }));
    expect(value("RPMC Hardware Binding", rows({ kind: "enabled" }, 15))).toEqual(shown("Enabled"));
    expect(value("RPMC Hardware Binding", rows({ kind: "disabled" }, 15))).toEqual(
      shown("Disabled")
    );
    expect(value("RPMC Hardware Binding", rows({ kind: "other", byte: 0x02 }, 16))).toEqual(
      shown("Unexpected value 0x02")
    );
    expect(value("RPMC Hardware Binding", rows({ kind: "notInImage" }, 16))).toEqual(
      shown("Not recorded in this image")
    );
    // The two settled states read as a bench needs them: Disabled — the part is not bound — is
    // green, and Enabled is the caution the File System State draws for Initialized. A byte the
    // tool does not name and an absence are ordinary values.
    expect(tone("RPMC Hardware Binding", rows({ kind: "disabled" }, 15))).toBe("good");
    expect(tone("RPMC Hardware Binding", rows({ kind: "enabled" }, 15))).toBe("caution");
    expect(tone("RPMC Hardware Binding", rows({ kind: "other", byte: 0x02 }, 16))).toBe("standard");
    expect(tone("RPMC Hardware Binding", rows({ kind: "notInImage" }, 16))).toBe("standard");
    // CSME 12 has no such setting: no row, rather than one that can only say the image does not
    // carry it.
    expect(value("RPMC Hardware Binding", rows({ kind: "notInImage" }, 12))).toBeUndefined();
    expect(value("RPMC Hardware Binding", rows(undefined, 15))).toBeUndefined();
  });

  // The binding's file is found through `FileTable.dat`: until the reading with it lands, "not
  // recorded in this image" is an answer the reading has not checked for, and the row says it is
  // still loading. A binding the image did show is a value already, and the absence is the
  // answer once the table is in.
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheRPMCBindingWaitsForTheFileTable
  it("makes the RPMC binding wait for the file table", () => {
    const absent = csme(15, 0, 1, 100, { hardwareBinding: { kind: "notInImage" } });
    const waiting = buildSummary(absent, { fileTable: true, huffman: false })[0]?.rows ?? [];
    expect(value("RPMC Hardware Binding", waiting)).toEqual(PENDING);
    expect(tone("RPMC Hardware Binding", waiting)).toBe("standard");
    expect(value("RPMC Hardware Binding", tableRows(absent))).toEqual(
      shown("Not recorded in this image")
    );

    const enabled = { ...absent, hardwareBinding: { kind: "enabled" } as const };
    const carried = buildSummary(enabled, { fileTable: true, huffman: false })[0]?.rows ?? [];
    expect(value("RPMC Hardware Binding", carried)).toEqual(shown("Enabled"));
  });

  // The four dumps whose answers are known, as the rows read them: the factory dump that closed
  // Manufacturing already, the same image built with MFIT's flag set, the one built without it,
  // and the pair of Boot Guard facts under them.
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheBenchRowsReadTheFourKnownDumps
  it("reads the four known dumps", () => {
    const protectedDump = csme(16, 1, 25, 1991, {
      manufacturingState: "willClose",
      manufacturingBasis: manufacturing({
        flag: true,
        flexible: 0,
        page: "imageConfiguration",
        descriptorOpen: false,
        liveFilesResolved: true,
      }),
      bootGuardProfile: "5",
    });
    const protectedKey = {
      ...protectedDump,
      oemPublicKeyHash: { kind: "hash", hex: "05".repeat(48) } as const,
    };
    const rows = tableRows(protectedKey);
    expect(value("EOM on First Boot", rows)).toEqual(
      verdictOf("Will close on the EOM flag", "EOM: on, descriptor: locked")
    );
    // It will close: the tone the File System State draws for Initialized.
    expect(tone("EOM on First Boot", rows)).toBe("caution");
    expect(value("Boot Guard", rows)).toEqual(shown("5 - FVME"));
    // A profile the boot chain is committed to: the caution the File System State draws for
    // Initialized.
    expect(tone("Boot Guard", rows)).toBe("caution");
    expect(value("OEM Public Key Hash", rows)).toEqual(
      shown(Array.from({ length: 48 }, () => "05").join(" "))
    );
    // One line for a copy: the verdict, then what it was read from in brackets — and only the
    // verdict is emphasised.
    expect(text("EOM on First Boot", rows)).toBe(
      "Will close on the EOM flag (EOM: on, descriptor: locked)"
    );
    expect(emphasis("EOM on First Boot", rows)).toBe(true);
    expect(value("Flexible EOM Settings", rows)).toBeUndefined();
    expect(protectedDump.manufacturingBasis?.flexible).toBe(0);
    expect(value("Manufacturing basis", rows)).toBeUndefined();

    const willClose = csme(16, 1, 25, 1991, {
      manufacturingState: "willClose",
      manufacturingBasis: manufacturing({
        flag: true,
        flexible: 0,
        page: "imageConfiguration",
        descriptorOpen: false,
        liveFilesResolved: false,
      }),
      bootGuardProfile: "0",
    });
    expect(value("EOM on First Boot", tableRows(willClose))).toEqual(
      verdictOf("Will close on the EOM flag", "EOM: on, descriptor: locked")
    );
    expect(tone("EOM on First Boot", tableRows(willClose))).toBe("caution");
    // Profile 0 verifies nothing: the one green profile.
    expect(tone("Boot Guard", tableRows(willClose))).toBe("good");

    const willNotClose = csme(16, 1, 25, 1991, {
      manufacturingState: "willNotClose",
      manufacturingBasis: manufacturing({
        flag: false,
        flexible: 0,
        page: "imageConfiguration",
        descriptorOpen: true,
        liveFilesResolved: false,
      }),
    });
    expect(value("EOM on First Boot", tableRows(willNotClose))).toEqual(
      verdictOf("Will not close", "EOM: off, descriptor: open")
    );
    expect(text("EOM on First Boot", tableRows(willNotClose))).toBe(
      "Will not close (EOM: off, descriptor: open)"
    );
    expect(tone("EOM on First Boot", tableRows(willNotClose))).toBe("good");
  });

  // Manufacturing Lock: the board's own record (`manuf_lock`), beside the image's verdict.
  // Locked is the committed state — the caution the File System State draws for Initialized —
  // and Not locked the board that has not been through End of Manufacturing. The record exists
  // only on a file system whose files carry File IDs; while the table that names them is on the
  // way, the row says it is loading.
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheManufacturingLockIsTheBoardsOwnRecord
  it("reads the Manufacturing Lock from the board's own record", () => {
    const volume = (ftbl: boolean) => ({ ...mfsVolumeFixture(), usesFTBL: ftbl });
    const rows = (lock: ManufacturingLock | undefined, ftbl = true) =>
      tableRows(
        identified({
          mfsVolume: volume(ftbl),
          manufacturingBasis: manufacturing({ liveFilesResolved: true }),
          manufacturingLock: lock,
        })
      );
    expect(value("Manufacturing Lock", rows({ kind: "locked" }))).toEqual(shown("Locked"));
    expect(tone("Manufacturing Lock", rows({ kind: "locked" }))).toBe("caution");
    expect(value("Manufacturing Lock", rows({ kind: "open" }))).toEqual(shown("Not locked"));
    expect(tone("Manufacturing Lock", rows({ kind: "open" }))).toBe("good");
    expect(value("Manufacturing Lock", rows({ kind: "other", byte: 0x02 }))).toEqual(
      shown("Unexpected value 0x02")
    );
    // A board that has made no mark is a dash, not a sentence.
    expect(value("Manufacturing Lock", rows(undefined))).toEqual(shown("—"));
    // A legacy volume carries no such record.
    expect(value("Manufacturing Lock", rows({ kind: "locked" }, false))).toBeUndefined();

    const unmarked = identified({ mfsVolume: volume(true), manufacturingLock: undefined });
    const waiting = buildSummary(unmarked, { fileTable: true, huffman: false })[0]?.rows ?? [];
    expect(value("Manufacturing Lock", waiting)).toEqual(PENDING);
    expect(value("Manufacturing Lock", tableRows(unmarked))).toEqual(shown("—"));
  });

  // The Summary is English in every language — MEA's console table, which a technician quotes
  // and compares with a report — and its rows keep the console's names: the Manufacturing row is
  // "EOM on First Boot".
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheSummaryIsEnglishAndKeepsItsNames
  it("is English in every language and keeps its names", () => {
    // A catalogue that would translate the row's words, were the Summary to ask for them.
    installCatalogue({
      language: "de",
      entries: {
        "EOM on First Boot": "EOM beim ersten Start",
        "Will not close": "Wird nicht geschlossen",
        "File System State": "Dateisystemzustand",
      },
    });
    const a = csme(16, 1, 25, 1991, {
      manufacturingState: "willNotClose",
      manufacturingBasis: manufacturing({
        flag: false,
        flexible: 0,
        page: "imageConfiguration",
        descriptorOpen: true,
        liveFilesResolved: true,
      }),
    });
    const rows = buildSummary(a)[0]?.rows ?? [];
    const row = rows.find((one) => one.label === "EOM on First Boot");
    expect(row?.value).toEqual(verdictOf("Will not close", "EOM: off, descriptor: open"));
    expect(row === undefined ? undefined : summaryValueText(row.value)).toBe(
      "Will not close (EOM: off, descriptor: open)"
    );
  });

  // The three rows belong to CSME 11 and later. Manufacturing is decided there by the
  // descriptor's access rights — which is how it was done before MFIT grew the flag, and CSME 12
  // is such a generation: it reads a verdict of its own, not `noSwitch`.
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEASummaryTests.swift#MEASummaryTests.testTheBenchRowsBelongToCSME11AndLater
  it("belongs to CSME 11 and later", () => {
    const a = csme(12, 0, 3, 1091, {
      manufacturingState: "willClose",
      manufacturingBasis: manufacturing({ descriptorOpen: false, liveFilesResolved: false }),
      bootGuardProfile: "4",
      oemPublicKeyHash: { kind: "allZeros" },
    });
    const rows = tableRows(a);
    expect(value("EOM on First Boot", rows)).toEqual(
      verdictOf("Will close on the descriptor's rights", "descriptor: locked")
    );
    expect(tone("EOM on First Boot", rows)).toBe("caution");
    // No flag in this image, so the evidence names the descriptor alone.
    expect(text("EOM on First Boot", rows)).toBe(
      "Will close on the descriptor's rights (descriptor: locked)"
    );
    expect(a.manufacturingBasis?.flexible).toBeUndefined();
    expect(value("Boot Guard", rows)).toEqual(shown("4 - FVE"));
    // A profile the boot chain is committed to: the Initialized caution.
    expect(tone("Boot Guard", rows)).toBe("caution");
    // CSME 12 with a zeroed key field: a finding of its own, not silence.
    expect(value("OEM Public Key Hash", rows)).toEqual(shown("Not set (all zeros)"));

    // ME 7 has none of this machinery.
    const me7 = identified({
      family: "me",
      version: versionWith(7, 1, 70, 2264),
      manufacturingState: "noSwitch",
    });
    expect(value("EOM on First Boot", tableRows(me7))).toBeUndefined();
  });
});
