import { APP_NAME } from "../../core/excel";

/** Logo plus the word mark ("Cisco" + "Tool" in the accent colour). */
export function Brand({ sub, size = 28, big = false }: { sub?: string; size?: number; big?: boolean }) {
  const [first, ...rest] = APP_NAME.split(" ");
  return (
    <div className={`brand${big ? " big" : ""}`}>
      <img src="./icon.svg" alt="" width={size} height={size} />
      <div>
        <strong className="wordmark">
          {first}
          {rest.length > 0 && <span className="x"> {rest.join(" ")}</span>}
        </strong>
        {sub && <small>{sub}</small>}
      </div>
    </div>
  );
}
