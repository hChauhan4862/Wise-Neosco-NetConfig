import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { MAX_HISTORY, Store, defaultHistoryLimit } from "../../core/store";
import { masterPasswordProblem, WrongPassword } from "../../core/vault";
import { isNative } from "../../platform/native";
import { capabilities } from "../../platform/links";
import { useApp } from "../state";
import { typeToConfirm } from "../dialog";
import { APP_NAME } from "../../core/excel";
import pkg from "../../../package.json";
import type { Usage } from "../../platform/kv";
import { useAppearance, type Appearance } from "../theme";
import { ShortcutList } from "../components/Shortcuts";
import { RELEASES_URL, autoCheckEnabled, checkForUpdate, installUpdate, setAutoCheck, useUpdate } from "../updates";
import { getActiveConnection } from "../connection";
import { confirmDialog } from "../dialog";

const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;

/** One setting: label and explanation on the left, the control on the right. */
function Row({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-label">
        <b>{label}</b>
        {help && <small className="muted">{help}</small>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

function Section({ title, children, danger = false }: { title: string; children: ReactNode; danger?: boolean }) {
  return (
    <section className={`set-section card${danger ? " danger-zone" : ""}`}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

