/** A toolbar button with a small panel below it (menus, filter lists). Closes on Escape or a click outside. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function Popover({
  label,
  title,
  className = "",
  active = false,
  children,
}: {
  label: ReactNode;
  title?: string;
  className?: string;
  /** Show the button as "on" (e.g. a filter is applied). */
  active?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || !btn.current || !pop.current) return setPos(null);
    const r = btn.current.getBoundingClientRect();
    const w = pop.current.offsetWidth;
    setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !btn.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", close, true);
    window.addEventListener("resize", () => setOpen(false), { once: true });
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", close, true);
    };
  }, [open]);
  return (
    <>
      <button ref={btn} className={`${className}${active ? " is-on" : ""}`} aria-haspopup="true" aria-expanded={open} title={title} onClick={() => setOpen(!open)}>
        {label} <span aria-hidden>▾</span>
      </button>
      {open &&
        createPortal(
          <div className="menu popover" ref={pop} style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? "visible" : "hidden" }}>
            {children(() => setOpen(false))}
          </div>,
          document.body,
        )}
    </>
  );
}
