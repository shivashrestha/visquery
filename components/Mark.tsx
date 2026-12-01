// VisQuery's mark: a frame split by a wipe. On the left the picture, solid; on the right the
// transparency checkerboard every designer knows from a cut-out, where a model has taken
// something away. The wipe handle is the one spot of accent colour.

export default function Mark({ size = 22, title }: { size?: number; title?: string }) {
  const cells: [number, number][] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 2; c++) if ((r + c) % 2 === 0) cells.push([12 + c * 5, 2 + r * 5]);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className="mark"
    >
      <rect x="2" y="2" width="10" height="20" fill="currentColor" />
      {cells.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="5" height="5" fill="currentColor" opacity="0.3" />
      ))}
      <rect x="2.75" y="2.75" width="18.5" height="18.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path className="mark-wipe" d="M12 0v24" stroke="var(--wipe-colour)" strokeWidth="1.75" />
      <circle className="mark-wipe" cx="12" cy="12" r="2.6" fill="var(--wipe-colour)" />
    </svg>
  );
}
