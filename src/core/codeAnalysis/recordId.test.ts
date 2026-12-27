import { describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { GhidraTools } from "@/core/codeAnalysis/ghidraTools";
import { optionalRecordID, recordID } from "@/core/codeAnalysis/recordId";

describe("the id of a remark, a proposal or a report", () => {
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/RecordIDTests.swift#RecordIDTests.testAnOlderIdIsTakenInTheFormThatIsNoNumber
  it("is taken in the form that is no number", () => {
    for (const id of ["775940e3", "id-775940e3", " ID-775940E3 "]) {
      expect(recordID(new AgentArguments({ id }), "id")).toBe("775940e3");
    }
    expect(optionalRecordID(new AgentArguments({}), "id")).toBeUndefined();
    expect(() => recordID(new AgentArguments({}), "id")).toThrow();
    expect(() => recordID(new AgentArguments({ id: 64897108 }), "id")).toThrow("id-775940e3");
  });
});

// @upstream Packages/GhidraHost/Tests/GhidraHostTests/RecordIDTests.swift#RecordIDTests.testDescriptionsAreTakenAsAnObjectOrItsText
it("takes a proposal's descriptions as an object or its text", () => {
  const object = { SMB_ADDR: "An address." };
  expect(GhidraTools.descriptions(object)).toEqual(object);
  expect(GhidraTools.descriptions(' {"SMB_ADDR": "An address."}')).toEqual(object);
  for (const text of ["An address.", "{ not an object", ""]) {
    expect(GhidraTools.descriptions(text)).toBeUndefined();
  }
});
