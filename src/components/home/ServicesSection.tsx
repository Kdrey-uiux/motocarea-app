import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { motion, useScroll, useTransform } from 'motion/react';
import { Reveal, SectionPill } from './motion';
import { staggerChild, staggerParent } from './motionVariants';
import { useSiteContent } from '../../utils/siteContent';

/** Moves the card's soft light to where the mouse is (CSS variables, no re-render) */
function followPointer(e: React.MouseEvent<HTMLDivElement>) {
  const card = e.currentTarget;
  const box = card.getBoundingClientRect();
  card.style.setProperty('--x', `${e.clientX - box.left}px`);
  card.style.setProperty('--y', `${e.clientY - box.top}px`);
}

export default function ServicesSection() {
  const { services } = useSiteContent();
  // Scroll-linked: the gray sheet rises and grows to full size as it enters the screen
  const sheetRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: sheetRef, offset: ['start end', 'start 0.2'] });
  const sheetScale = useTransform(scrollYProgress, [0, 1], [0.9, 1]);
  const sheetY = useTransform(scrollYProgress, [0, 1], [90, 0]);

  return (
    <section id="services" className="scroll-mt-16 sm:scroll-mt-20 px-2 sm:px-4">
      <motion.div
        ref={sheetRef}
        style={{ scale: sheetScale, y: sheetY }}
        className="bg-slate-50 rounded-[1.75rem] sm:rounded-[2.5rem] px-4 sm:px-8 lg:px-12 py-12 sm:py-20 origin-top"
      >
        <div className="max-w-7xl mx-auto">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
            <Reveal className="max-w-2xl">
              <SectionPill>Services</SectionPill>
              <h2 className="text-balance mt-4 text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-[-0.035em] text-slate-900 leading-[1.02]">
                What we <span className="text-orange-500">fix?</span>
              </h2>
              <p className="mt-4 text-base sm:text-lg text-slate-600 leading-relaxed">
                Cleaning, overhauls, quick jobs, brakes and electrical work. These are the jobs we do every day.
              </p>
            </Reveal>
            <Reveal delay={0.1} className="lg:max-w-sm">
              <div className="rounded-2xl sm:rounded-3xl bg-white border border-orange-200/80 p-4 sm:p-5">
                <p className="text-sm font-bold text-slate-900">Not sure what's wrong?</p>
                <p className="mt-1 text-sm text-slate-500 leading-relaxed">
                  Book a <span className="font-semibold text-slate-700">Check-up / Diagnose</span>. A mechanic checks your
                  motorcycle and tells you the price before any repair.
                </p>
                <Link
                  to="/login"
                  className="mt-3 inline-flex items-center h-9 px-4 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition"
                >
                  Book a check-up
                </Link>
              </div>
            </Reveal>
          </div>

          {/* Two small cards per row on phones, four on desktop */}
          <motion.div
            className="mt-8 sm:mt-14 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4"
            variants={staggerParent}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: '0px 0px -10% 0px' }}
          >
            {services.map((item, index) => (
              <motion.div
                key={index}
                variants={staggerChild}
                onMouseMove={followPointer}
                className="group relative overflow-hidden bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-slate-200/70 hover:border-orange-300 sm:hover:-translate-y-1 hover:shadow-xl hover:shadow-orange-500/10 transition-[transform,box-shadow,border-color] duration-300"
              >
                {/* Soft orange light that follows the mouse inside the card */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100 bg-[radial-gradient(260px_circle_at_var(--x,50%)_var(--y,0%),rgba(249,115,22,0.13),transparent_65%)]"
                />
                {/* Big faint number instead of an icon; it lifts and lights up on hover */}
                <span
                  aria-hidden="true"
                  className="relative block font-display text-3xl sm:text-5xl font-extrabold leading-none tracking-tight text-orange-100 transition-[color,transform] duration-300 motion-safe:group-hover:-translate-y-1 group-hover:text-orange-500"
                >
                  {String(index + 1).padStart(2, '0')}
                </span>
                <h3 className="relative mt-3 sm:mt-5 font-display text-sm sm:text-lg font-bold tracking-tight text-slate-900 leading-snug">
                  {item.title}
                </h3>
                <p className="relative mt-1 sm:mt-1.5 text-xs sm:text-sm text-slate-500 leading-relaxed line-clamp-4 sm:line-clamp-none">
                  {item.description}
                </p>
              </motion.div>
            ))}
          </motion.div>
        </div>
      </motion.div>
    </section>
  );
}
