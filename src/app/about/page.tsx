import type { Metadata } from 'next';
import Link from 'next/link';
import Newsletter from '@/components/Newsletter';
import Footer from '@/components/Footer';

export const metadata: Metadata = {
  title: 'About — House of Avenya',
  description:
    'House of Avenya brings together the richness of Indian craftsmanship with the clarity of contemporary design.',
};

const PRINCIPLES = [
  {
    label: '01',
    title: 'Thoughtfully Curated',
    body: 'From effortless everyday kurtas to elegant Anarkalis and statement kurta sets, discover silhouettes that bring together timeless charm and contemporary style.',
  },
  {
    label: '02',
    title: 'Dress For Every Moment',
    body: 'Whether it’s a casual day out, a festive celebration or a special occasion, find pieces that make getting dressed feel beautiful and effortless.',
  },
  {
    label: '03',
    title: 'Timeless Style, Always',
    body: 'We believe in pieces that go beyond fleeting trends. Versatile styles, beautiful details and flattering silhouettes designed to be loved and worn on repeat.',
  },
];

export default function AboutPage() {
  return (
    <>
      <main className="min-h-screen overflow-x-clip">
        <section aria-labelledby="about-story-heading" className="bg-brand-ivory px-5 py-16 sm:px-8 md:py-28 lg:py-32">
          <div className="mx-auto max-w-3xl text-center">
            <h2
              id="about-story-heading"
              className="font-display text-[clamp(2rem,4vw,3.75rem)] font-normal leading-[1.15] tracking-[-0.01em] text-brand-espresso"
            >
              Our Story
            </h2>

            <div aria-hidden="true" className="mt-6 flex justify-center">
              <span className="h-px w-16 bg-brand-antiqueGold/60" />
            </div>

            <div className="mt-10 max-w-2xl mx-auto space-y-7 font-sans text-[clamp(1rem,1.5vw,1.125rem)] leading-[1.85] text-brand-espresso/80">
              <p>
                House of Avenya brings together the richness of Indian craftsmanship with the clarity of
                contemporary design.
              </p>
              <p>
                Every silhouette is thoughtfully considered — from the texture of the fabric to the smallest
                embroidered detail — creating pieces that feel rooted in tradition while belonging entirely to
                the present.
              </p>
            </div>

            <p className="mt-12 border-t border-brand-antiqueGold/30 pt-8 font-display text-lg italic leading-snug text-brand-espresso/70">
              Rooted in India. Created for the modern wardrobe.
            </p>
          </div>
        </section>

        <section aria-labelledby="about-principles-heading" className="border-t border-brand-antiqueGold/20 bg-brand-cream px-5 py-20 sm:px-8 md:py-28">
          <div className="mx-auto max-w-7xl">
            <h2
              id="about-principles-heading"
              className="font-display text-[clamp(1.75rem,3.6vw,2.75rem)] font-light uppercase leading-[1.08] tracking-[-0.01em] text-brand-espresso"
            >
              What We Stand For
            </h2>

            <div className="mt-12 grid gap-10 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8">
              {PRINCIPLES.map((principle) => (
                <div key={principle.label} className="border-t border-brand-antiqueGold/30 pt-6">
                  <p className="font-sans text-[0.625rem] uppercase tracking-[0.35em] text-brand-antiqueGoldDark">
                    {principle.label}
                  </p>
                  <h3 className="mt-4 font-display text-xl uppercase tracking-[0.04em] text-brand-espresso">
                    {principle.title}
                  </h3>
                  <p className="mt-3 font-sans text-editorial-sm leading-relaxed text-brand-espresso/75">
                    {principle.body}
                  </p>
                </div>
              ))}
            </div>

            <Link
              href="/collections"
              className="group/cta mt-14 inline-flex items-center gap-3 font-sans text-[0.6875rem] uppercase tracking-[0.25em] text-brand-espresso"
            >
              <span className="relative">
                DISCOVER THE COLLECTION
                <span
                  aria-hidden="true"
                  className="absolute -bottom-1.5 left-0 h-px w-full origin-left scale-x-0 bg-brand-terracotta transition-transform duration-500 group-hover/cta:scale-x-100"
                />
              </span>
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="transition-transform duration-500 group-hover/cta:translate-x-1.5"
              >
                <line x1="4" y1="12" x2="20" y2="12" />
                <polyline points="13 5 20 12 13 19" />
              </svg>
            </Link>
          </div>
        </section>

        <Newsletter />
      </main>

      <Footer />
    </>
  );
}
