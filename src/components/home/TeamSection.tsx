import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion, type Variants } from 'motion/react';

interface TeamMember {
  name: string;
  role: string;
  focus: string;
  image: string;
  /** Zoom into the face for photos framed from farther away (1 = as is) */
  zoom?: number;
  /** Which part of the photo stays in the circle (CSS object-position); default 50% 18% */
  position?: string;
  /** Public profiles; a button shows only when the link is set */
  linkedin?: string;
  github?: string;
}

// Project manager first, then the rest of the team (roles from the official team list)
const MEMBERS: TeamMember[] = [
  {
    name: 'Ferdinand Casey Santiago',
    role: 'Project Manager',
    focus: 'Quality Assurance Tester · Researcher',
    image: '/team/ferdinand.jpg',
    linkedin: 'https://www.linkedin.com/in/ferdinand-casey-santiago-5b0022334/',
    github: 'https://github.com/Casey-u',
  },
  {
    name: 'Juliana Alejandria',
    role: 'Database Admin',
    focus: 'Researcher',
    image: '/team/juliana.jpg',
    linkedin: 'https://www.linkedin.com/in/juliana-alejandria-59a101398',
    github: 'https://github.com/Yana1105',
  },
  {
    name: 'Kurt Andrei Alerta',
    role: 'Back-end Developer',
    focus: 'Researcher',
    image: '/team/kurt.jpg',
    linkedin: 'https://www.linkedin.com/in/kurt-andrei-alerta-b3206039a',
    github: 'https://github.com/Kdrey-uiux',
    // Tall photo with space above the head: framed so the whole head shows with a little room on top
    position: '50% 38%',
  },
  {
    name: 'Amytha Marie Bautista',
    role: 'Front-end Developer',
    focus: 'Researcher',
    image: '/team/amytha.jpg',
    linkedin: 'https://www.linkedin.com/in/amytha-marie-bautista-2264aa39b/',
    github: 'https://github.com/amyyyjk',
  },
];

const EASE = [0.22, 1, 0.36, 1] as const;

// Official brand marks (the icon set has no LinkedIn or GitHub logo)
const LINKEDIN_PATH =
  'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z';
const GITHUB_PATH =
  'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12';

/** Small round LinkedIn / GitHub button, opens in a new tab */
function ProfileLink({ href, label, path, hidden }: { href: string; label: string; path: string; hidden: boolean }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      title={label}
      tabIndex={hidden ? -1 : undefined}
      onClick={(e) => e.stopPropagation()}
      className="w-9 h-9 rounded-full border border-slate-200 bg-white text-slate-500 flex items-center justify-center hover:text-white hover:bg-orange-500 hover:border-orange-500 motion-safe:transition-colors motion-safe:duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
    >
      <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor" aria-hidden="true">
        <path d={path} />
      </svg>
    </a>
  );
}

/** First letters of the first and last name, shown only if a photo can't load */
function initials(name: string): string {
  const parts = name.split(' ').filter(Boolean);
  return `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}`.toUpperCase();
}

// Cards rise in one after another; inside each, the photo pops and the text follows
const listVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.12, delayChildren: 0.1 } },
};
const cardVariants: Variants = {
  hidden: { opacity: 0, y: 40, scale: 0.96 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.6, ease: EASE, when: 'beforeChildren', staggerChildren: 0.08 },
  },
};
const bandVariants: Variants = {
  hidden: { scaleY: 0 },
  show: { scaleY: 1, transition: { duration: 0.5, ease: EASE } },
};
const photoVariants: Variants = {
  hidden: { opacity: 0, scale: 0.6, rotate: -8 },
  show: { opacity: 1, scale: 1, rotate: 0, transition: { type: 'spring', stiffness: 260, damping: 18 } },
};
const textVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE } },
};

function TeamPhoto({ member }: { member: TeamMember }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full bg-orange-50 ring-4 ring-white shadow-lg shadow-slate-900/10 overflow-hidden motion-safe:transition-[box-shadow,transform] motion-safe:duration-300 group-hover:ring-orange-200 group-hover:shadow-orange-500/25">
      {failed ? (
        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-2xl font-extrabold text-orange-400">
          {initials(member.name)}
        </span>
      ) : (
        <img
          src={member.image}
          alt={member.name}
          loading="lazy"
          onError={() => setFailed(true)}
          style={{ ['--zoom' as string]: member.zoom ?? 1, objectPosition: member.position ?? '50% 18%', transformOrigin: member.position ?? '50% 25%' }}
          className="w-full h-full object-cover [transform:scale(var(--zoom))] motion-safe:transition-transform motion-safe:duration-500 group-hover:[transform:scale(calc(var(--zoom)*1.08))]"
        />
      )}
    </div>
  );
}

function TeamCard({
  member,
  reduceMotion,
  inCarousel = false,
  copy = false,
}: {
  member: TeamMember;
  reduceMotion: boolean;
  inCarousel?: boolean;
  /** The loop's second copy: hidden from screen readers */
  copy?: boolean;
}) {
  return (
    <motion.li
      variants={cardVariants}
      aria-hidden={copy || undefined}
      // Lift on hover through motion (a CSS transform would fight the entrance animation)
      whileHover={reduceMotion || inCarousel ? undefined : { y: -6, transition: { duration: 0.25, ease: EASE } }}
      className={`group relative bg-white border border-slate-200/90 rounded-3xl overflow-hidden flex flex-col items-center text-center motion-safe:transition-[box-shadow,border-color] motion-safe:duration-300 hover:border-orange-300 hover:shadow-2xl hover:shadow-orange-500/15 ${
        inCarousel ? 'w-[220px] sm:w-[250px] shrink-0 select-none' : ''
      }`}
    >
      {/* Orange band that grows in, the photo sits on its edge */}
      <motion.div
        variants={bandVariants}
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-20 sm:h-24 origin-top bg-gradient-to-br from-orange-400 via-orange-500 to-orange-600 bg-[length:200%_200%] bg-[position:0%_0%] motion-safe:transition-[background-position] motion-safe:duration-700 group-hover:bg-[position:100%_100%]"
      >
        <span className="absolute -right-6 -top-6 w-24 h-24 rounded-full bg-white/10" />
        <span className="absolute -left-4 bottom-[-2.5rem] w-20 h-20 rounded-full bg-white/10" />
      </motion.div>

      <motion.div variants={photoVariants} className="relative mt-6 sm:mt-8">
        <TeamPhoto member={member} />
      </motion.div>

      <motion.div variants={textVariants} className="flex-1 flex flex-col items-center w-full px-3 sm:px-5 pt-3 sm:pt-4 pb-5 sm:pb-6">
        <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug text-balance">{member.name}</h3>
        <p className="mt-1 text-xs sm:text-sm font-semibold text-orange-600">{member.role}</p>
        {/* Short orange line that widens on hover */}
        <span
          aria-hidden="true"
          className="my-2.5 sm:my-3 h-0.5 w-6 rounded-full bg-orange-200 motion-safe:transition-all motion-safe:duration-300 group-hover:w-12 group-hover:bg-orange-500"
        />
        <p className="mt-auto text-[11px] sm:text-xs text-slate-500 leading-relaxed">{member.focus}</p>
        {(member.linkedin || member.github) && (
          <div className="mt-3 flex items-center justify-center gap-2">
            {member.linkedin && (
              <ProfileLink href={member.linkedin} label={`${member.name} on LinkedIn`} path={LINKEDIN_PATH} hidden={copy} />
            )}
            {member.github && (
              <ProfileLink href={member.github} label={`${member.name} on GitHub`} path={GITHUB_PATH} hidden={copy} />
            )}
          </div>
        )}
      </motion.div>
    </motion.li>
  );
}

/** Pixels per second the carousel moves on its own */
const CAROUSEL_SPEED = 36;
/** After the swipe has fully stopped (momentum included), wait this long before moving again */
const RESUME_AFTER_MS = 700;
/** Time to speed back up from a standstill, so it never jumps */
const RAMP_MS = 900;

/**
 * Phones and tablets: the cards slide sideways on their own, in a loop. Touching,
 * swiping or scrolling with the mouse stops it; shortly after the swipe settles it
 * eases back into motion from where the person left it.
 */
function TeamCarousel({ reduceMotion }: { reduceMotion: boolean }) {
  const scroller = useRef<HTMLUListElement>(null);
  // Reduce motion on the device: the cards stay still (people can still swipe)
  const paused = reduceMotion;
  // 'auto' = moving on its own, 'held' = finger down, 'settling' = let go, momentum may still run
  const mode = useRef<'auto' | 'held' | 'settling'>('auto');
  const lastUserScroll = useRef(0);
  const resumedAt = useRef(0);
  const position = useRef(0);

  useEffect(() => {
    if (paused) return;
    let frame = 0;
    let last = performance.now();
    const el = scroller.current;
    if (el) position.current = el.scrollLeft;
    const tick = (now: number) => {
      const node = scroller.current;
      const dt = Math.min(64, now - last);
      last = now;
      if (node) {
        // Let go and the swipe has come to rest: carry on from where it stopped
        if (mode.current === 'settling' && now - lastUserScroll.current > RESUME_AFTER_MS) {
          mode.current = 'auto';
          resumedAt.current = now;
          position.current = node.scrollLeft;
        }
        if (mode.current === 'auto') {
          const half = node.scrollWidth / 2;
          // Ease in after a stop (0 -> full speed)
          const ramp = Math.min(1, (now - resumedAt.current) / RAMP_MS);
          const eased = ramp * ramp * (3 - 2 * ramp);
          position.current += (CAROUSEL_SPEED * eased * dt) / 1000;
          // The list is doubled: jump back by one copy so the loop has no seam
          if (position.current >= half) position.current -= half;
          node.scrollLeft = position.current;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [paused]);

  // The person is touching or scrolling: stop; it resumes once their swipe settles
  const hold = () => {
    mode.current = 'held';
    lastUserScroll.current = performance.now();
  };
  const release = () => {
    if (mode.current === 'held') mode.current = 'settling';
    lastUserScroll.current = performance.now();
  };
  const onScroll = () => {
    // Only the person's own scrolling (and its momentum) counts, not the auto movement
    if (mode.current !== 'auto') lastUserScroll.current = performance.now();
  };

  return (
    <>
      {/* Faded edges hint that there is more */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-8 sm:w-16 bg-gradient-to-r from-slate-50 to-transparent z-10" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 sm:w-16 bg-gradient-to-l from-slate-50 to-transparent z-10" />

      <motion.ul
        ref={scroller}
        variants={listVariants}
        initial={reduceMotion ? 'show' : 'hidden'}
        whileInView="show"
        viewport={{ once: true, margin: '0px 0px -10% 0px' }}
        onScroll={onScroll}
        onPointerDown={hold}
        onPointerUp={release}
        onPointerCancel={release}
        onTouchStart={hold}
        onTouchEnd={release}
        onWheel={() => {
          hold();
          release();
        }}
        onFocus={hold}
        onBlur={release}
        className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar px-4 sm:px-6 py-3 overscroll-x-contain"
        aria-label="Project team"
      >
        {MEMBERS.map((member) => (
          <TeamCard key={member.name} member={member} reduceMotion={reduceMotion} inCarousel />
        ))}
        {/* Second copy for the seamless loop (hidden from screen readers) */}
        {MEMBERS.map((member) => (
          <TeamCard key={`copy-${member.name}`} member={member} reduceMotion={reduceMotion} inCarousel copy />
        ))}
      </motion.ul>

    </>
  );
}

export default function TeamSection() {
  const reduceMotion = useReducedMotion();
  const start = reduceMotion ? 'show' : 'hidden';

  return (
    <section id="team" className="relative scroll-mt-16 sm:scroll-mt-20 py-16 sm:py-24 bg-slate-50 overflow-hidden">
      {/* Soft orange glow behind the cards */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 w-[60rem] max-w-[140%] h-[30rem] rounded-full bg-[radial-gradient(closest-side,rgba(249,115,22,0.10),transparent)]"
      />

      <div className="relative max-w-6xl mx-auto px-4 sm:px-6 space-y-10 sm:space-y-14">
        {/* Header */}
        <motion.div
          className="text-center max-w-3xl mx-auto"
          initial={reduceMotion ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '0px 0px -15% 0px' }}
          transition={{ duration: 0.6, ease: EASE }}
        >
          <span className="inline-flex items-center px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium bg-orange-100/70 text-orange-700">
            Project Authors
          </span>
          <h2 className="text-balance mt-4 text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-[-0.035em] text-slate-900 leading-[1.04]">
            The <span className="text-orange-500">team</span> behind MotoCare
          </h2>
          <p className="mt-4 text-base sm:text-lg text-slate-600 leading-relaxed">
            The people who designed and built the MotoCare Service Management System.
          </p>
        </motion.div>

        {/* Wide screens: 4 cards in a row */}
        <motion.ul
          className="hidden lg:grid grid-cols-4 gap-6"
          variants={listVariants}
          initial={start}
          whileInView="show"
          viewport={{ once: true, margin: '0px 0px -10% 0px' }}
        >
          {MEMBERS.map((member) => (
            <TeamCard key={member.name} member={member} reduceMotion={!!reduceMotion} />
          ))}
        </motion.ul>
      </div>

      {/* Phones and tablets: cards slide by on their own; a touch or swipe stops them */}
      <div className="lg:hidden relative mt-10">
        <TeamCarousel reduceMotion={!!reduceMotion} />
      </div>
    </section>
  );
}
