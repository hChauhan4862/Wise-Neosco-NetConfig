/**
 * In-app confirm / prompt dialogs. The browser's confirm() and prompt() are not
 * available in every desktop webview, so the app uses its own.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

interface Request {
  id: number;
  title: string;
  message: string;
  okText: string;
  danger: boolean;
  /** Prompt mode: the text the user must type, or "" for free text. */
  input: { expect?: string; placeholder?: string } | null;
  resolve: (v: string | boolean | null) => void;
}

let current: Request | null = null;
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

function open(r: Omit<Request, "id" | "resolve">): Promise<string | boolean | null> {
  return new Promise((resolve) => {
    current?.resolve(current.input ? null : false);
    current = { ...r, id: ++seq, resolve };
    emit();
  });
}

function close(v: string | boolean | null) {
  const r = current;
  current = null;
  emit();
  r?.resolve(v);
}

