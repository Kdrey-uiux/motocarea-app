import { useEffect, useRef, type PointerEvent } from 'react';
import { motion, type Variants } from 'motion/react';
import { EASE } from './motionVariants';

const LETTERS = 'MOTOCARE'.split('');

/** How far the letter under the pointer lifts, in em */
const LIFT = 0.08;
/** How long a letter takes to light up, and (slower) to fade back, in ms */
const RISE_MS = 130;
const FADE_MS = 380;

const wordVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.055 } },
};
const letterVariants: Variants = {
  hidden: { y: '60%', opacity: 0 },
  show: { y: '0%', opacity: 1, transition: { duration: 1.1, ease: EASE } },
};

/**
 * The big MOTOCARE at the very bottom of the landing page. The letters rise in one after
 * another; then a soft orange glow follows the mouse (or finger) and lifts the letters it passes.
 *
 * Each letter eases toward its own target every frame, so fast moves leave a smooth trail. Only
 * transform and opacity change (the orange is a second copy that fades in), which never repaints.
 */
export default function FooterWordmark() {
  const letters = useRef<(HTMLSpanElement | null)[]>([]);
  const glows = useRef<(HTMLSpanElement | null)[]>([]);
  const strength = useRef<number[]>(LETTERS.map(() => 0));
  const pointerX = useRef<number | null>(null);
  const frame = useRef(0);
  const lastTime = useRef(0);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const tick = (now: number) => {
    const dt = Math.min(48, now - lastTime.current);
    lastTime.current = now;
    const x = pointerX.current;
    // Read every position first, then write, so the browser lays the page out only once
    const rects = letters.current.map((el) => el?.getBoundingClientRect());
    let moving = false;
    rects.forEach((rect, i) => {
      const el = letters.current[i];
      const glow = glows.current[i];
      if (!rect || !el || !glow) return;
      let target = 0;
      if (x !== null) {
        // Bell curve: full on the letter, soft on its neighbors, no hard edge
        const d = (x - (rect.left + rect.width / 2)) / (rect.height * 0.75);
        target = Math.exp(-d * d * 1.6);
      }
      const current = strength.current[i];
      const ease = 1 - Math.exp(-dt / (target > current ? RISE_MS : FADE_MS));
      let next = current + (target - current) * ease;
      if (Math.abs(target - next) < 0.001) next = target;
      else moving = true;
      strength.current[i] = next;
      el.style.transform = `translate3d(0, ${-LIFT * next}em, 0)`;
      glow.style.opacity = String(next);
    });
    frame.current = moving ? requestAnimationFrame(tick) : 0;
  };

  const setPointer = (x: number | null) => {
    pointerX.current = x;
    if (frame.current) return;
    lastTime.current = performance.now();
    frame.current = requestAnimationFrame(tick);
  };
  const follow = (e: PointerEvent) => setPointer(e.clientX);
  const rest = () => setPointer(null);

  return (
    <motion.div
      aria-hidden="true"
      variants={wordVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.2 }}
      onPointerDown={follow}
      onPointerMove={follow}
      onPointerLeave={rest}
      onPointerCancel={rest}
      className="w-fit mx-auto whitespace-nowrap font-display font-extrabold tracking-[-0.05em] leading-[0.8] text-[15.5vw] lg:text-[15rem] text-white/[0.06] select-none cursor-default mt-6 -mb-[0.12em]"
    >
      {LETTERS.map((letter, i) => (
        <motion.span key={i} variants={letterVariants} className="inline-block">
          <span
            ref={(el) => {
              letters.current[i] = el;
            }}
            className="relative inline-block will-change-transform"
          >
            {letter}
            <span
              ref={(el) => {
                glows.current[i] = el;
              }}
              className="absolute inset-0 text-orange-500 opacity-0 will-change-[opacity]"
            >
              {letter}
            </span>
          </span>
        </motion.span>
      ))}
    </motion.div>
  );
}
