export function ConnectionDot({ mark }: { mark: "connected" | "comparison" | "same model" | null }) {
  if (!mark) return null;
  const label = mark === "connected" ? "Connected device" : mark === "comparison" ? "Selected for comparison" : "Same model as connected device";
  return <span className={`connection-dot ${mark === "same model" ? "same-model" : mark}`} role="img" aria-label={label} title={label} />;
}
