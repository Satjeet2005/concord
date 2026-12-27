import pkg from '../../../package.json';

/** The squircle with the sapphire orb, the wordmark and the version from package.json. */
export function Brand({ onClick }: { onClick?: () => void }) {
  const inner = (
    <>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-brand-dark shadow-rail-active">
        <span className="concord-orb size-4 rounded-full" />
      </span>
      <span className="text-[18px] leading-none font-medium tracking-[-0.03em] text-ink">
        Concord
      </span>
      <span className="hidden items-center rounded-full bg-surface/80 px-2 py-0.5 font-mono text-[10px] text-proven-ink shadow-pill sm:inline-flex">
        v{pkg.version}
      </span>
    </>
  );
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0"
    >
      {inner}
    </button>
  ) : (
    <span className="inline-flex items-center gap-2.5">{inner}</span>
  );
}
