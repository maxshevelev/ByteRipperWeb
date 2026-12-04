import { useEffect, useRef, useState } from "react";
import { TOPIC, topicLink } from "@/core/help/helpIds";
import type { KeyShortcut } from "@/core/keyBindings/keyShortcut";
import { SHORTCUT_PROFILES, type ShortcutProfileID } from "@/core/keyBindings/shortcutCatalog";
import { displayString } from "@/core/keyBindings/shortcutDisplay";
import {
  conflictResponder,
  findConflicts,
  type ShortcutConflict,
  shortcutProblem,
} from "@/core/keyBindings/shortcutRules";
import { CustomShortcuts, shortcutChoiceFrom } from "@/core/keyBindings/shortcutSettings";
import {
  isBrowserReserved,
  isShellReserved,
  shortcutFromKeyEvent,
} from "@/core/keyBindings/webKeys";
import { L } from "@/core/localization/localization";
import {
  chooseShortcuts,
  chosenBindings,
  commandPath,
  inShellEdition,
  keepCustomShortcuts,
  type MenuCommand,
  menuCommands,
  menuOrder,
  profileName,
  shortcutChoice,
  shortcutConventions,
  shortcutPlatform,
  storedCustomShortcuts,
  toolIdentifiers,
} from "@/state/keyboardShortcuts";
import { settingsStore } from "@/state/settingsStore";
import { useStore } from "@/state/useStore";
import { askAlertChoice } from "@/state/workspaceStore";
import { HelpButton } from "@/ui/help/HelpButton";
import { openContextMenu } from "@/ui/shell/ContextMenu";
import { pauseNativeKeys } from "@/ui/shell/desktopMenu";

/**
 * The Shortcuts tab of Settings (`Design/KEYBOARD_SHORTCUTS.md`): which profile the menus answer
 * to, and the editor of the custom one.
 *
 * The shipped profiles are shown as they are and never change. Changing a shortcut always changes
 * the custom profile, and the custom profile is always based on the shipped profile chosen before
 * it: choosing Custom, or changing a shortcut while Default or HxD is chosen, moves it onto that
 * profile, keeping every shortcut its owner changed (`CustomShortcuts.rebase`). Only Reset Custom
 * To discards changes, and it asks first.
 *
 * A conflict — one shortcut given to two commands — is allowed to stand: it is often the middle of
 * moving a key from one command to another. Both rows are marked, the line under the list says so
 * and offers the next one, and the menus meanwhile give the key to the first of the commands only.
 *
 * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController
 * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.reload
 * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.refreshConflicts
 * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.conflict
 * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.path
 * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.outlineView
 * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutOutlineView
 * @upstream-differs a list of rows under each menu's name rather than an outline view; the profile
 * is read from the settings store, which the tab subscribes to, rather than from a notification
 */
// help: settings.shortcuts
export function ShortcutsTab() {
  // Every change goes through the store, and the tab draws from it.
  useStore(settingsStore);
  const [filter, setFilter] = useState("");
  const [picked, setSelected] = useState<string | undefined>(undefined);
  const [recording, setRecording] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const listRef = useRef<HTMLDivElement | null>(null);

  const platform = shortcutPlatform();
  const browser = !inShellEdition();
  const choice = shortcutChoice();
  const custom = storedCustomShortcuts();
  const bindings = chosenBindings();
  const commands = menuCommands();
  const order = menuOrder();
  const conflicts = findConflicts(bindings, order);
  const conflictOf = (command: string): ShortcutConflict | undefined =>
    conflicts.find((one) => one.commands.includes(command));
  const pathOf = (command: string): string => {
    const found = commands.find((one) => one.id === command);
    return found === undefined ? command : commandPath(found);
  };
  const show = (keyed: KeyShortcut) => displayString(keyed, platform);

  // By the command's name only: a shortcut is a letter or two, and matching on it would keep half
  // the list for any single letter.
  const wanted = filter.trim().toLowerCase();
  const groups: { readonly menu: string; readonly rows: MenuCommand[] }[] = [];
  for (const command of commands) {
    if (wanted !== "" && !command.title.toLowerCase().includes(wanted)) continue;
    const last = groups[groups.length - 1];
    if (last?.menu === command.menu) last.rows.push(command);
    else groups.push({ menu: command.menu, rows: [command] });
  }
  const shown = groups.flatMap((group) => group.rows.map((row) => row.id));
  // A row the filter hides is not selected: no button and no key acts on a command out of sight.
  const selected = picked !== undefined && shown.includes(picked) ? picked : undefined;

  const focusList = () => listRef.current?.focus();
  const rowId = (command: string) => `shortcut-row-${command.replaceAll(".", "-")}`;
  const select = (command: string) => {
    setSelected(command);
    requestAnimationFrame(() =>
      listRef.current
        ?.querySelector(`[data-command="${CSS.escape(command)}"]`)
        ?.scrollIntoView({ block: "nearest" })
    );
  };

  /**
   * Runs `change` on the custom profile and chooses it. With a shipped profile on screen, the
   * custom profile is first moved onto it — made a copy of it, when there is none yet.
   *
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.editCustom
   */
  const editCustom = (change: (custom: CustomShortcuts) => CustomShortcuts): void => {
    let base: CustomShortcuts;
    if (choice !== "custom") {
      base = (custom ?? new CustomShortcuts(choice)).rebase(
        choice,
        toolIdentifiers(),
        shortcutConventions()
      );
    } else {
      base = custom ?? new CustomShortcuts("default");
    }
    keepCustomShortcuts(change(base));
    if (choice !== "custom") chooseShortcuts("custom");
  };

  /**
   * Gives `command` the shortcut typed for it, or none, and says what it now shares the key with.
   *
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.commit
   */
  const commit = (keyed: KeyShortcut | undefined, command: string): void => {
    setRecording(undefined);
    setMessage(undefined);
    editCustom((one) => one.set(keyed, command, toolIdentifiers(), shortcutConventions()));
    if (keyed !== undefined) {
      const after = findConflicts(chosenBindings(), menuOrder()).find((one) =>
        one.commands.includes(command)
      );
      if (after !== undefined) {
        const others = after.commands.filter((one) => one !== command).map(pathOf);
        setMessage(
          L(
            "%1$@ is also the shortcut of %2$@. Only %3$@ responds to it.",
            show(keyed),
            others.join(", "),
            pathOf(conflictResponder(after))
          )
        );
      }
    }
    select(command);
    focusList();
  };

  /**
   * Starts listening for the keys of `command`'s new shortcut.
   *
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.beginRecording
   */
  const beginRecording = (command: string): void => {
    select(command);
    setRecording(command);
    setMessage(L("Type the new shortcut for “%1$@”. ⌫ removes it; Esc cancels.", pathOf(command)));
    focusList();
  };

  /** @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.stopRecording */
  const stopRecording = (): void => {
    if (recording === undefined) return;
    setRecording(undefined);
    setMessage(undefined);
  };

  // In the shell the menu bar answers its own accelerators: they rest while a key is being typed,
  // and come back when the recording ends, or the tab goes.
  const isRecording = recording !== undefined;
  useEffect(() => {
    pauseNativeKeys(isRecording);
    return () => pauseNativeKeys(false);
  }, [isRecording]);

  /**
   * A key pressed while a shortcut is being typed: Esc cancels, ⌫ removes the shortcut, and
   * anything else is the new shortcut — or a sentence on why it cannot be one.
   *
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.recordKey
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.record
   * @upstream-differs read on this keyboard's platform, and a chord the browser keeps for itself is
   * refused: a page never receives it, so a command on it could never be given from the keyboard
   */
  const recordKey = (event: React.KeyboardEvent, command: string): void => {
    event.preventDefault();
    event.stopPropagation();
    const bare = !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey);
    if (event.key === "Escape" && bare) {
      stopRecording();
      return;
    }
    if (event.key === "Backspace" && bare) {
      commit(undefined, command);
      return;
    }
    // A modifier on its own is the start of a chord, not a key.
    if (["Shift", "Control", "Alt", "Meta", "OS", "AltGraph"].includes(event.key)) return;
    const keyed = shortcutFromKeyEvent(event.nativeEvent, platform);
    if (keyed === undefined) {
      setMessage(L("This key cannot be a shortcut. Type another, or press Esc."));
      return;
    }
    const display = show(keyed);
    switch (shortcutProblem(keyed, platform, shortcutConventions())) {
      case "needsCommandModifier":
        setMessage(
          platform === "mac"
            ? L(
                "%1$@ needs ⌘ or ⌃: without them the key is typed into the dump or a text field.",
                display
              )
            : shortcutConventions() === "windows"
              ? L(
                  "%1$@ needs Ctrl or Alt: without them the key is typed into the dump or a text field.",
                  display
                )
              : L(
                  "%1$@ needs Ctrl: without it the key is typed into the dump or a text field.",
                  display
                )
        );
        return;
      case "reservedForCaret":
        setMessage(
          L("%1$@ moves the caret in the dump and cannot be given to a command.", display)
        );
        return;
      case "unavailableOnPlatform":
        return;
      case undefined:
        break;
    }
    if (browser && isBrowserReserved(keyed, platform)) {
      setMessage(
        L(
          "%1$@ cannot be assigned in the browser: the browser uses it itself. Type another, or press Esc.",
          display
        )
      );
      return;
    }
    if (!browser && isShellReserved(keyed, platform)) {
      setMessage(
        L(
          "%1$@ quits, hides or closes the app and cannot be assigned. Type another, or press Esc.",
          display
        )
      );
      return;
    }
    commit(keyed, command);
  };

  /** @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.restoreShortcut */
  const restore = (command: string): void => {
    if (choice !== "custom") return;
    setMessage(undefined);
    editCustom((one) => one.restore(command));
    select(command);
  };

  /** @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.showNextConflict */
  const nextConflict = (): void => {
    const conflicted = new Set(conflicts.flatMap((one) => one.commands));
    if (shown.length === 0) return;
    const start = selected === undefined ? -1 : shown.indexOf(selected);
    for (let step = 1; step <= shown.length; step += 1) {
      const candidate = shown[(start + step + shown.length) % shown.length];
      if (candidate !== undefined && conflicted.has(candidate)) {
        stopRecording();
        setMessage(undefined);
        select(candidate);
        focusList();
        return;
      }
    }
  };

  /**
   * The profile menu: Default and HxD as they are, or Custom — moved onto the shipped profile
   * chosen before it, with the shortcuts its owner changed kept.
   *
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.profileChanged
   */
  const profileChanged = (stored: string): void => {
    const picked = shortcutChoiceFrom(stored);
    if (picked === undefined) return;
    stopRecording();
    setMessage(undefined);
    if (picked === "custom" && choice !== "custom") {
      keepCustomShortcuts(
        (custom ?? new CustomShortcuts(choice)).rebase(
          choice,
          toolIdentifiers(),
          shortcutConventions()
        )
      );
    }
    chooseShortcuts(picked);
  };

  /**
   * Makes the custom profile a fresh copy of `profile` and chooses it — always after asking, since
   * it is the one thing that discards changes.
   *
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.resetChosen
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.replaceCustom
   */
  const replaceCustom = async (profile: ShortcutProfileID): Promise<void> => {
    stopRecording();
    const hasChanges = (custom?.changes.size ?? 0) > 0;
    const go = await askAlertChoice(
      L("Replace the custom profile with a copy of %1$@?", profileName(profile)),
      hasChanges
        ? L("The shortcuts you changed in it are lost.")
        : L("It has no changed shortcuts, so nothing is lost."),
      L("Replace")
    );
    if (!go) {
      setMessage(L("Nothing changed: the custom profile keeps its shortcuts."));
      return;
    }
    setMessage(undefined);
    keepCustomShortcuts(new CustomShortcuts(profile));
    chooseShortcuts("custom");
  };

  /** @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.caption */
  const caption = (): string => {
    switch (choice) {
      case "default":
        return L(
          "The app's own shortcuts: those of a Mac app where the system has one. Changing a shortcut switches to the custom profile, based on this one; the shortcuts already changed there are kept."
        );
      case "hxd":
        // @upstream-differs on a PC keyboard the sentence names the keys as that keyboard has them
        return platform === "mac"
          ? L(
              "The shortcuts of HxD for Windows: F3 and ⇧F3 find the next and the previous match, ⌘G goes to an address, ⌘B pastes over the bytes, ⌘V inserts and ⌦ deletes — both shift the rest of the file and ask first, unless that is turned off in General. HxD's Ctrl is ⌘ here. Changing a shortcut switches to the custom profile, based on this one; the shortcuts already changed there are kept."
            )
          : L(
              "The shortcuts of HxD for Windows: F3 and Shift+F3 find the next and the previous match, Ctrl+G goes to an address, Ctrl+B pastes over the bytes; Ctrl+V inserts, and Del and Backspace delete — these shift the rest of the file and ask first, unless that is turned off in General. Changing a shortcut switches to the custom profile, based on this one; the shortcuts already changed there are kept."
            );
      case "custom":
        return L(
          "Your own shortcuts, based on %1$@. A shortcut you changed is shown in bold.",
          profileName(custom?.base ?? "default")
        );
    }
  };

  /** @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.updateStatus */
  const status = (): { readonly text: string; readonly problem: boolean } => {
    if (message !== undefined) return { text: message, problem: false };
    if (conflicts.length > 0) {
      return {
        text: L(
          "⚠ Some shortcuts are given to more than one command. Only the first of them in the menu responds; the others are marked."
        ),
        problem: true,
      };
    }
    return { text: L("Double-click a shortcut to type a new one; ⌫ removes it."), problem: false };
  };

  const changed = (command: string): boolean =>
    choice === "custom" && custom?.changes.has(command) === true;
  const canClear = selected !== undefined && bindings.has(selected);
  const canRestore = selected !== undefined && changed(selected);

  /**
   * The row's own menu: a new shortcut, or none.
   *
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.fillRowMenu
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.menuNeedsUpdate
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.newShortcutFromMenu
   * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.removeShortcutFromMenu
   */
  // help: settings.shortcuts.editor
  const rowMenu = (event: React.MouseEvent, command: string): void => {
    stopRecording();
    select(command);
    openContextMenu(event, [
      {
        label: L("New Shortcut…"),
        tooltip: L("Type a new shortcut for this command"),
        onSelect: () => beginRecording(command),
      },
      {
        label: L("Remove Shortcut"),
        tooltip: L("Leave this command without a shortcut"),
        disabled: !bindings.has(command),
        onSelect: () => commit(undefined, command),
      },
    ]);
  };

  /** The list's own keys: the arrows move, Return starts typing a shortcut, ⌫ removes it. */
  const listKey = (event: React.KeyboardEvent): void => {
    if (recording !== undefined) {
      recordKey(event, recording);
      return;
    }
    const bare = !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey);
    if (!bare) return;
    const at = selected === undefined ? -1 : shown.indexOf(selected);
    const step = (to: number) => {
      const next = shown[Math.max(0, Math.min(shown.length - 1, to))];
      if (next !== undefined) select(next);
      event.preventDefault();
    };
    switch (event.key) {
      case "ArrowDown":
        step(at + 1);
        return;
      case "ArrowUp":
        step(at < 0 ? 0 : at - 1);
        return;
      case "Enter":
        if (selected !== undefined) {
          event.preventDefault();
          beginRecording(selected);
        }
        return;
      case "Backspace":
      case "Delete":
        if (selected !== undefined && bindings.has(selected)) {
          event.preventDefault();
          commit(undefined, selected);
        }
        return;
    }
  };

  const line = status();

  return (
    <section className="settings-shortcuts">
      {/* help: settings.shortcuts.profiles */}
      <div className="settings-first-row">
        <div className="settings-shortcuts-profile">
          <label htmlFor="settings-shortcut-profile">{L("Profile:")}</label>
          <select
            id="settings-shortcut-profile"
            className="settings-select"
            title={L("Which keyboard shortcuts the menus answer to")}
            value={choice}
            onChange={(event) => profileChanged(event.target.value)}
          >
            {SHORTCUT_PROFILES.map((profile) => (
              <option key={profile} value={profile}>
                {profileName(profile)}
              </option>
            ))}
            <option value="custom">{L("Custom")}</option>
          </select>
          {/* Reset Custom To acts on the custom profile only: with a ready-made profile chosen
              there is nothing on screen for it to reset. */}
          {choice === "custom" ? (
            <select
              className="settings-select"
              title={L("Replace the custom profile with a copy of a shipped one")}
              aria-label={L("Reset Custom To")}
              value=""
              onChange={(event) => {
                const profile = event.target.value;
                if (profile === "default" || profile === "hxd") void replaceCustom(profile);
              }}
            >
              <option value="" disabled>
                {L("Reset Custom To")}
              </option>
              {SHORTCUT_PROFILES.map((profile) => (
                <option key={profile} value={profile}>
                  {profileName(profile)}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        <HelpButton link={topicLink(TOPIC.keyboardShortcuts)} />
      </div>
      <p className="settings-caption">{caption()}</p>
      <input
        type="search"
        className="settings-shortcuts-filter"
        placeholder={L("Command name")}
        title={L("Show only the commands whose name contains this text")}
        value={filter}
        onChange={(event) => {
          stopRecording();
          setFilter(event.target.value);
        }}
      />
      <div className="favorites-table settings-shortcuts-table">
        <div className="shortcuts-row is-head" aria-hidden="true">
          <span>{L("Command")}</span>
          <span>{L("Shortcut")}</span>
        </div>
        {/* The keyboard's place to choose a row and type a shortcut, as upstream's outline view is. */}
        <div
          ref={listRef}
          className="shortcuts-body"
          role="listbox"
          tabIndex={0}
          aria-activedescendant={selected === undefined ? undefined : rowId(selected)}
          aria-label={L(
            "The menu commands and their shortcuts. Double-click a shortcut to type a new one."
          )}
          title={L(
            "The menu commands and their shortcuts. Double-click a shortcut to type a new one."
          )}
          onKeyDown={listKey}
          // Focus moving to a row of the list is still the list's: a click on the row being
          // recorded leaves the recording alone, as upstream's does.
          onBlur={(event) => {
            if (
              event.relatedTarget instanceof Node &&
              listRef.current?.contains(event.relatedTarget)
            )
              return;
            stopRecording();
          }}
        >
          {groups.map((group) => (
            <div key={group.menu} className="shortcuts-group" role="presentation">
              <div className="shortcuts-group-title" role="presentation">
                {group.menu}
              </div>
              {group.rows.map((command) => {
                const keyed = bindings.get(command.id);
                const conflict = conflictOf(command.id);
                const reserved =
                  browser && keyed !== undefined && isBrowserReserved(keyed, platform);
                const tip =
                  conflict !== undefined
                    ? L(
                        "Also the shortcut of %1$@. Only %2$@ responds to it.",
                        conflict.commands
                          .filter((one) => one !== command.id)
                          .map(pathOf)
                          .join(", "),
                        pathOf(conflictResponder(conflict))
                      )
                    : reserved
                      ? L(
                          "This shortcut cannot be assigned in the browser: the browser uses it itself."
                        )
                      : undefined;
                const classes = [
                  "shortcuts-row",
                  selected === command.id ? "is-selected" : "",
                  conflict !== undefined ? "is-conflict" : "",
                ]
                  .filter((one) => one !== "")
                  .join(" ");
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: an option of a listbox, whose keys are the listbox's (`listKey`)
                  <div
                    key={command.id}
                    tabIndex={-1}
                    id={rowId(command.id)}
                    role="option"
                    aria-selected={selected === command.id}
                    data-command={command.id}
                    className={classes}
                    onClick={() => {
                      if (recording !== command.id) stopRecording();
                      setSelected(command.id);
                    }}
                    // A double-click on a shortcut opens it for typing a new one; one on a
                    // command's name only selects it.
                    onDoubleClick={(event) => {
                      if (event.target instanceof Element && event.target.closest(".shortcuts-key"))
                        beginRecording(command.id);
                    }}
                    onContextMenu={(event) => rowMenu(event, command.id)}
                  >
                    <span className="shortcuts-command">{command.title}</span>
                    <span
                      className={`shortcuts-key${changed(command.id) ? " is-changed" : ""}${
                        reserved ? " is-reserved" : ""
                      }`}
                      title={tip}
                    >
                      {recording === command.id ? (
                        <span className="shortcuts-recorder">{L("Type a shortcut…")}</span>
                      ) : keyed === undefined ? (
                        ""
                      ) : (
                        `${conflict !== undefined ? "⚠ " : ""}${show(keyed)}`
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {/* help: settings.shortcuts.conflicts */}
      <div className="favorites-footer">
        <p className={`settings-shortcuts-status${line.problem ? " is-problem" : ""}`}>
          {line.text}
        </p>
        {conflicts.length > 0 ? (
          <button
            type="button"
            className="toolbar-button"
            title={L("Select the next command whose shortcut another command also has")}
            onClick={nextConflict}
          >
            {L("Next Conflict")}
          </button>
        ) : null}
        <button
          type="button"
          className="toolbar-button"
          title={L("Leave the selected command without a shortcut")}
          disabled={!canClear}
          onClick={() => {
            if (selected !== undefined) commit(undefined, selected);
          }}
        >
          {L("Remove Shortcut")}
        </button>
        <button
          type="button"
          className="toolbar-button"
          title={L("Give the selected command back the shortcut of the base profile")}
          disabled={!canRestore}
          onClick={() => {
            if (selected !== undefined) restore(selected);
          }}
        >
          {L("Restore")}
        </button>
      </div>
    </section>
  );
}
