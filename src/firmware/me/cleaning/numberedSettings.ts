/**
 * The settings of files 6 and 7 of CSME 13 and 14, which name a setting by its number: the path it
 * has on every other version, and the low-level file of the volume that holds its running copy
 * (upstream's `Design/ME_CLEANING.md` §6).
 *
 * From the `FTBL` tables of MEAnalyzer's `FileTable.dat`, for the numbers any file 6 upstream has at
 * hand has: the path is the same in every table of the platforms of 13 and 14, and the file too but
 * for one setting, so nothing is downloaded.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings
 */

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.Setting */
export interface NumberedSetting {
  /**
   * As the versions up to 12 write it: `home/pavp/hdcp_ports`.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.Setting.path
   */
  readonly path: string;
  /**
   * By platform; 0 for every other one.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.Setting.files
   */
  readonly files: ReadonlyMap<number, number>;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.Setting.isEncrypted */
  readonly isEncrypted: boolean;
  /**
   * Platform 0x11 keeps this one readable.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.Setting.isReadableOn11
   */
  readonly isReadableOn11: boolean;
  /**
   * Its integrity table there is of the common length, 0x28; the rest have 0x38. (Bit 3 of the access
   * field of `FTBL`.)
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.Setting.isShortOn11
   */
  readonly isShortOn11: boolean;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.Setting.fileIndex */
export const settingFileIndex = (setting: NumberedSetting, platform: number): number | undefined =>
  setting.files.get(platform) ?? setting.files.get(0);

/**
 * Number, low-level file (by platform where they differ), whether it is encrypted (`e`; `m`: not on
 * platform 0x11), or short there (`s`; `m` too), path.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.table
 */
const TABLE = `
10002100 257 - home/ish_srv/INTC_pdt
10002600 262 - home/ish_srv/trace_config
10003400 1886 - home/amt/skip_rtfd/ds.sealdefs
10006100 52 s home/pavp/wv_cek_nvar
10009100 280 - home/mctp/pg_info
10009200 189 - home/mctp/smt1_devices
10009300 190 - home/mctp/smt2_devices
1000b200 124 - home/loadmgr/arben
1000b400 126 - home/iunit/sec_ctl
1000b500 127 - home/iunit/sec_touch
1000b600 128 - home/iunit/camera_mask
1000b700 129 - home/iunit/port_cfg
1000b900 193 - home/policy/msrmnt_sup
1000ba00 132 - home/tcss/tcss_ctrl
1000bb00 133 - home/bup/ct
1000e400 01:248,02:241,05:66,11:66 - home/hotham/filter_cfg
10010000 20 - home/gpio/csme_pins
10017900 263 s home/ptt/ptt_smx_disable
10019400 256 - home/iunit/iunit_oem_cfg
1001a000 1279 - home/amt/skip_rtfd/pki.sec.sfx
1001a100 1280 - home/amt/skip_rtfd/sfx.isSecure
1001a500 1288 - home/amt/skip_rtfd/unprov.rcvry
1001f500 1404 - home/amt/rtfd/hshStr.crt27
1001f600 1405 - home/amt/rtfd/hshStr.crt28
1001f700 1406 - home/amt/rtfd/hshStr.crt29
1001f800 1407 - home/amt/rtfd/hshStr.crt30
10020000 90 - home/mca/eom
10020100 60 - home/mca/manuf_lock
10021400 1436 - home/amt/skip_rtfd/TlsConf
10025400 1519 - home/amt/skip_rtfd/uim.policy
10030000 23 s home/fwupdate/fwuoemid
10030100 26 s home/fwupdate/fwutcss
10037500 281 - home/rbe/DPHY_OEM_MP1
10038600 134 - home/icc/namestr
10038700 136 - home/icc/header
10038900 140 - home/chipsetinit/mphytbl
10038a00 142 - home/icc/profsel
10038b00 144 - home/icc/prof0
10038b01 146 - home/icc/prof1
10038b02 148 - home/icc/prof2
10038b03 150 - home/icc/prof3
10038b04 152 - home/icc/prof4
10038b05 154 - home/icc/prof5
10038b06 156 - home/icc/prof6
10038b07 158 - home/icc/prof7
10038b08 160 - home/icc/prof8
10038b09 162 - home/icc/prof9
10038b0a 164 - home/icc/prof10
10038b0b 166 - home/icc/prof11
10038b0c 168 - home/icc/prof12
10038b0d 170 - home/icc/prof13
10038b0e 172 - home/icc/prof14
10038b0f 174 - home/icc/prof15
10039b00 176 - home/icc/intlrec
10039d00 178 - home/icc/pocdata
1003a200 181 - home/bup/bup_sku/hw_binding
10040000 28 - home/bup/si_features
10050000 125 - home/hotham/dbg_dam_req
10059200 184 s home/bup/bup_sku/plat_n_sku
10060000 278 - home/mctp/device_ports
10060100 191 - home/mctp/smt3_devices
10068800 1767 - home/amt/skip_rtfd/ncsi
10070000 30 m home/pavp/hdcp_ports
10070100 32 m home/pavp/lspcon_port
10080100 1297 - home/amt/rtfd/srv.fqdn
10080200 1271 - home/amt/skip_rtfd/prov.state
10080300 1653 - home/amt/rtfd/re.state
10080400 1062 - home/amt/rtfd/host.fqdn
10080500 1557 - home/amt/rtfd/WDResetState
10080600 1692 - home/amt/rtfd/rsb.state
10080700 1688 - home/amt/rtfd/UC.Config
10080800 1281 - home/amt/rtfd/prv.srv.adr
10080900 1284 - home/amt/rtfd/prv.srv.port
10080a00 1301 - home/amt/rtfd/PrivacyLvl
10080b00 1277 - home/amt/skip_rtfd/pki.suffix
10080c00 1273 - home/amt/skip_rtfd/ehbc.state
10080d00 1697 - home/amt/rtfd/hashes.state
10080e00 1304 - home/amt/rtfd/amt.wol
10081000 1388 - home/amt/rtfd/hshStr.crt19
10081100 1390 - home/amt/skip_rtfd/hshStr.crt20
10081200 1392 - home/amt/skip_rtfd/hshStr.crt21
10081300 1394 - home/amt/skip_rtfd/hshStr.crt22
10081400 1396 - home/amt/rtfd/hshStr.crt23
10081500 1398 - home/amt/rtfd/hshStr.crt24
10081600 1400 - home/amt/rtfd/hshStr.crt25
10081700 1402 - home/amt/rtfd/hshStr.crt26
10090000 1034 e home/policy/pwdmgr/segreto
10090100 70 - home/policy/cfgmgr/cfg_rules
10090200 68 s home/policy/hmrfpo_state
10090300 79 s home/policy/Bist/auto_config
100a0000 130 - home/tcss/iommg_oem
100a0100 131 - home/tcss/tbt_oem
`;

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.Setting.init */
function settingOf(files: string, kind: string, path: string): NumberedSetting {
  const byPlatform = new Map<number, number>();
  for (const part of files.split(",")) {
    const [platform, index] = part.includes(":") ? part.split(":") : ["0", part];
    byPlatform.set(Number.parseInt(platform ?? "", 16), Number(index));
  }
  return {
    path,
    files: byPlatform,
    isEncrypted: kind === "e" || kind === "m",
    isReadableOn11: kind === "m",
    isShortOn11: kind === "m" || kind === "s",
  };
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.byNumber */
export const SETTINGS_BY_NUMBER: ReadonlyMap<number, NumberedSetting> = new Map(
  TABLE.trim()
    .split("\n")
    .map((line) => {
      const [number = "", files = "", kind = "", path = ""] = line.split(" ");
      return [Number.parseInt(number, 16), settingOf(files, kind, path)];
    })
);

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/NumberedSettings.swift#NumberedSettings.byPath */
export const SETTINGS_BY_PATH: ReadonlyMap<string, NumberedSetting> = new Map(
  [...SETTINGS_BY_NUMBER.values()].map((setting) => [setting.path, setting])
);
