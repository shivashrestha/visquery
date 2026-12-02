import type { Metadata } from 'next';
import DeviceCard from '@/components/DeviceCard';
import JsonLd from '@/components/JsonLd';
import Paths from '@/components/home/Paths';
import PlanBand from '@/components/home/PlanBand';
import Story from '@/components/home/Story';
import Tools from '@/components/home/Tools';
import { LAYERS } from '@/lib/layers';
import { SITE_DESCRIPTION, pageMeta, website } from '@/lib/seo';

export const metadata: Metadata = pageMeta({ path: '/', description: SITE_DESCRIPTION });

const LAYER_NOTES: Record<(typeof LAYERS)[number]['id'], string> = {
  play: 'Use the tool on your own pictures.',
  inside: 'See what the model computes, drawn so you can follow it.',
  lineage: 'The papers it comes from, in order.',
  measure: 'A small test on your pictures, so you know how far to trust it.',
};

export default function Home() {
  return (
    <>
      <JsonLd data={website(SITE_DESCRIPTION)} />
      <Story />
      <Tools />
      <PlanBand />
      <Paths />

      <section id="how" className="home-band" aria-labelledby="how-title">
        <div className="band-head">
          <h2 id="how-title">Every tool opens in four layers</h2>
          <p>Stay in the first if you only need the result. Go further when you want to know why it worked.</p>
        </div>
        <ol className="layers-list">
          {LAYERS.map((l) => (
            <li key={l.id}>
              <span className="roman">{l.roman}</span>
              <b>{l.title}</b>
              <p>{LAYER_NOTES[l.id]}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="device" className="home-band" aria-labelledby="device-title">
        <div className="band-head">
          <h2 id="device-title">Will it run on my device?</h2>
          <p>Each tool picks the lightest model your hardware runs well, and tells you the download size before it starts.</p>
        </div>
        <DeviceCard />
      </section>
    </>
  );
}
