import Link from 'next/link';

type PageHeroProps = {
  eyebrow: string;
  title: string;
  description: string;
  image?: string;
  imageAlt?: string;
};

export default function PageHero({ eyebrow, title, description, image, imageAlt }: PageHeroProps) {
  return (
    <section aria-labelledby="page-hero-heading" className="relative overflow-hidden">
      {/* Background Image */}
      {image && (
        <div className="absolute inset-0 -z-10">
          <img
            src={image}
            alt={imageAlt || ''}
            className="w-full h-full object-cover object-center animate-reveal"
            loading="eager"
            fetchPriority="high"
          />
          {/* Gradient overlay for text readability */}
          <div className="absolute inset-0 bg-gradient-to-b from-brand-espresso/40 via-brand-espresso/20 to-brand-espresso/50" />
          {/* Subtle vignette */}
          <div className="absolute inset-0 bg-gradient-to-r from-brand-espresso/30 via-transparent to-brand-espresso/30" />
          {/* Jaali pattern overlay */}
          <div className="absolute inset-0 bg-jaali-pattern opacity-40" />
        </div>
      )}

      {/* Fallback when no image */}
      {!image && (
        <div className="absolute inset-0 -z-10 bg-brand-warmWhite" />
      )}

      {/* Content */}
      <div className="relative mx-auto max-w-3xl px-5 py-16 sm:px-8 md:py-24 text-center">
        {image && (
          <div className="inline-flex items-center gap-3 px-6 py-2 bg-brand-ivory/10 backdrop-blur-sm border border-brand-antiqueGold/20 rounded-full animate-fade-in mb-8">
            <span className="text-brand-antiqueGold uppercase tracking-widest text-xs font-medium">
              {eyebrow}
            </span>
          </div>
        )}

        {!image && (
          <p className="flex items-center justify-center gap-4 font-sans text-[0.625rem] uppercase tracking-[0.45em] text-brand-espresso/70 mb-8">
            <span aria-hidden="true" className="h-px w-10 bg-brand-antiqueGold" />
            {eyebrow}
          </p>
        )}

        <h1
          id="page-hero-heading"
          className="mt-6 font-display text-[clamp(2.25rem,6vw,4.5rem)] font-light uppercase leading-[1.04] tracking-[-0.01em] text-brand-ivory"
        >
          {title}
        </h1>

        <p className="mt-8 max-w-xl mx-auto font-sans text-editorial-md leading-relaxed text-brand-ivory/90">
          {description}
        </p>

        <Link
          href="/women"
          className="group mt-12 inline-flex items-center gap-3 font-sans text-[0.6875rem] uppercase tracking-[0.25em] text-brand-ivory"
        >
          <span className="relative">
            Discover The Collection
            <span
              aria-hidden="true"
              className="absolute -bottom-1.5 left-0 h-px w-full origin-left scale-x-0 bg-brand-antiqueGold transition-transform duration-500 group-hover:scale-x-100"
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
            className="transition-transform duration-500 group-hover:translate-x-1.5"
          >
            <line x1="4" y1="12" x2="20" y2="12" />
            <polyline points="13 5 20 12 13 19" />
          </svg>
        </Link>
      </div>

      {/* Decorative arch element at bottom */}
      {image && (
        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[300px] h-[150px] bg-arch-pattern opacity-30 pointer-events-none" />
      )}
    </section>
  );
}
