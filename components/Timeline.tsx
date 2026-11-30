export interface TimelineStep {
  year: string;
  title: string;
  body: string;
  href?: string;
  /** The author's own work, drawn as a filled marker. */
  mine?: boolean;
}

export default function Timeline({ steps }: { steps: TimelineStep[] }) {
  return (
    <ol className="timeline">
      {steps.map((s) => (
        <li key={s.title} className={s.mine ? 'mine' : undefined}>
          <span className="year">{s.year}</span>
          <h4>{s.href ? <a href={s.href}>{s.title}</a> : s.title}</h4>
          <p>{s.body}</p>
        </li>
      ))}
    </ol>
  );
}
