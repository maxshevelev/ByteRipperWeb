import { installMapSource, MAP_FILE_NAMES } from "@/firmware/mapData/mapResources";
import { installIntelConfigurationSource } from "@/firmware/me/data/intelConfigurations";

/**
 * Every suite reads the committed map files from disk, as upstream's tests read
 * them from the bundle: a worker's synchronous request has no counterpart in
 * Node. Installed before each file's tests by the test configuration, by a path
 * from the repository root, where every test runs. Node's file system is
 * reached at run time, as `fixtureFile.ts` reaches it: the domain's type-check
 * knows no Node.
 */
const fs = (await import(/* @vite-ignore */ "node:fs" as string)) as {
  readFileSync(path: string): Uint8Array;
};

const readData = (name: string): Uint8Array | undefined => {
  try {
    return new Uint8Array(fs.readFileSync(`src/firmware/mapData/data/${name}`));
  } catch {
    return undefined;
  }
};

installMapSource((family) => readData(MAP_FILE_NAMES[family]));
installIntelConfigurationSource(() => readData("IntelConfigurations.bin"));
