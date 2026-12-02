import Link from 'next/link';
import PassArt from '@/components/PassArt';
import RevealText from '@/components/motion/RevealText';
import type { Plate } from '@/lib/plates';
import { getVerb } from '@/lib/verbs';

import { LAYERS, type LayerId } from '@/lib/layers';

export { LAYERS, type LayerId };


export function PlateHeader({ plate }: { plate: Plate }) {
  return (
    <section className="plate-head">
      <div className="plate-head-text">
        <p className="plate-kicker">
          <Link href={`/#${plate.verb}`} className="verb-tag">
            <i aria-hidden="true" />
            {getVerb(plate.verb).title}
          </Link>
          <span>
            Plate {plate.no}, {plate.kicker.charAt(0).toLowerCase() + plate.kicker.slice(1)}
          </span>
        </p>
        <RevealText as="h1" text={plate.title} />
        <p className="plate-task">{plate.task}</p>
        <p className="plate-summary">{plate.summary}</p>
      </div>
      <PassArt src={`/samples/${plate.art.sample}`} focus={plate.art.focus} pass={plate.art.pass} alt="" className="plate-head-art" />
    </section>
  );
}

export { default as PlateIndex } from '@/components/PlateIndex';

export function Layer({ id, children }: { id: LayerId; children: React.ReactNode }) {
  const layer = LAYERS.find((l) => l.id === id)!;
  return (
    <section className="layer" id={id}>
      <header>
        <span className="roman">{layer.roman}</span>
        <h2>{layer.title}</h2>
      </header>
      {children}
    </section>
  );
}
