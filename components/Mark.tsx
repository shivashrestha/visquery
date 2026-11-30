// VisQuery's mark: a printer's registration target. The three inks only make a picture when
// they line up on this target, and a target is also what a query aims at.

export default function Mark({ size = 22, title }: { size?: number; title?: string }) {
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
      <circle cx="12" cy="12" r="7.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 0.75v22.5M0.75 12h22.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 12V4.75A7.25 7.25 0 0 1 19.25 12Z" fill="var(--c)" style={{ mixBlendMode: 'multiply' }} />
      <path d="M12 12h7.25A7.25 7.25 0 0 1 12 19.25Z" fill="var(--m)" style={{ mixBlendMode: 'multiply' }} />
      <path d="M12 12v7.25A7.25 7.25 0 0 1 4.75 12Z" fill="var(--y)" style={{ mixBlendMode: 'multiply' }} />
    </svg>
  );
}
