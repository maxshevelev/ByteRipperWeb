import { type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import appIcon from "@/assets/appIcon.png";
import { L } from "@/core/localization/localization";
import {
  RESTORE_STEPS,
  type RestoreStep,
  restoreCount,
  restoreStepTitle,
} from "@/core/workspace/restoreProgress";
import { languageStore } from "@/state/settingsStore";
import { useStore } from "@/state/useStore";

/** How the restore stands, as the shell tells the window over the app. */
export interface RestoreWindowState {
  /** The project being opened, or none for the workspace. */
  readonly project?: string | undefined;
  readonly step: RestoreStep;
  readonly done: number;
  readonly total: number;
  readonly fraction: number;
  readonly item: string;
}

/** What the shell's preload gives the window over the app (`desktop/restore-preload.cjs`). */
export interface RestoreWindowBridge {
  /** How the restore stands, now and whenever it changes. */
  onState(callback: (state: RestoreWindowState) => void): () => void;
  /** How tall the page is, in its own pixels: the window is made as tall, at the app's zoom. */
  fit(height: number): void;
}

/** The bridge, where this page is the window over the app; nothing anywhere else. */
export function restoreWindowBridge(): RestoreWindowBridge | undefined {
  return (globalThis as { byteripperRestore?: RestoreWindowBridge }).byteripperRestore;
}

/** The window's title: the project being opened, or the workspace. */
export function restoreWindowTitle(project: string | undefined): string {
  return project === undefined
    ? L("Restoring the workspace")
    : L("Opening the project “%1$@”", project);
}

/**
 * The window over the app while a workspace or a project is put back (`Design/WORKSPACE.md`,
 * "Restoring"): the app's icon, the steps, and what is being opened. The shell holds the rest of
 * the app out of reach under it, and takes it down by itself.
 *
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.update
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.fillSteps
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.content
 * @upstream-differs a page of the app's in a window of the shell's (`desktop/restoreProgress.cjs`)
 */
export function RestoreProgressWindow({ bridge }: { readonly bridge: RestoreWindowBridge }) {
  // Its words follow the app's language.
  useStore(languageStore);
  const [state, setState] = useState<RestoreWindowState | undefined>(undefined);
  const box = useRef<HTMLDivElement | null>(null);
  // Before the state is asked for, which is what shows the window; and again when the page's own
  // height changes, or the zoom, which the page sees as another size of its window.
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const tell = () => bridge.fit(element.getBoundingClientRect().height);
    tell();
    const sizes = new ResizeObserver(tell);
    sizes.observe(element);
    window.addEventListener("resize", tell);
    return () => {
      sizes.disconnect();
      window.removeEventListener("resize", tell);
    };
  }, [bridge]);
  useEffect(() => bridge.onState(setState), [bridge]);
  return <RestoreProgressView state={state} box={box} />;
}

/** What the window shows of `state`. */
export function RestoreProgressView({
  state,
  box,
}: {
  readonly state: RestoreWindowState | undefined;
  readonly box?: Ref<HTMLDivElement>;
}) {
  const step = state?.step ?? "files";
  const at = RESTORE_STEPS.indexOf(step);
  const title = restoreWindowTitle(state?.project);
  const count = state === undefined ? undefined : restoreCount(state.done, state.total);
  // help: workspace.restore-check
  return (
    <div className="restore-window" ref={box}>
      <img className="restore-window-icon" src={appIcon} alt="" width={56} height={56} />
      <div className="restore-window-text">
        <h1 className="restore-window-title">{title}</h1>
        <ul className="restore-window-steps">
          {RESTORE_STEPS.map((one, index) => {
            const mark = index === at ? "current" : index < at ? "done" : "pending";
            return (
              <li key={one} className="restore-window-step" data-mark={mark}>
                {mark === "current" ? (
                  <span
                    className="restore-window-spinner"
                    role="img"
                    aria-label={restoreStepTitle(one)}
                  />
                ) : (
                  <span className="restore-window-mark" aria-hidden="true">
                    {mark === "done" ? "✓" : ""}
                  </span>
                )}
                <span className="restore-window-step-title">{restoreStepTitle(one)}</span>
                <span className="restore-window-count">
                  {mark === "current" ? (count ?? "") : ""}
                </span>
              </li>
            );
          })}
        </ul>
        <progress
          className="restore-window-bar"
          max={1}
          value={state?.fraction ?? 0}
          aria-label={title}
        />
        {/* Never empty, so the window keeps its height. */}
        <p className="restore-window-item">
          {state?.item === undefined || state.item === "" ? " " : state.item}
        </p>
      </div>
    </div>
  );
}
