/** Logo plus the word mark ("Wise" and "Neosco" in two blues of the logo) and a second line. */
export function Brand({ sub, size = 28, big = false }: { sub?: string; size?: number; big?: boolean }) {
  return (
    <div className={`brand${big ? " big" : ""}`}>
      <img src="./icon.svg" alt="" width={size} height={size} />
      <div>
        <strong className="wordmark">
          <span className="wa">Wise</span> <span className="wb">Neosco</span>
        </strong>
        {sub && <small>{sub}</small>}
      </div>
    </div>
  );
}
