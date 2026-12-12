import { useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { Reveal, SectionPill } from './motion';

// A one-minute video about the shop, with soft music (public/media). Each part starts at `at` seconds in the video:
// if the video is made again, change these times with it. The shop details in the video (address, hours)
// are part of the picture, so the video must be made again if they change.
const VIDEO = '/media/motocare-tour.mp4';
const POSTER = '/media/motocare-tour.jpg';
const STEPS = [
  {
    at: 4,
    title: 'What is MotoCare?',
    desc: 'Our workshop, online: book a service, follow the repair and keep your records on your phone.',
  },
  {
    at: 13,
    title: 'Visit the shop',
    desc: 'Where we are, when we are open, walk-ins, cash payment, warranty and parts.',
  },
  {
    at: 23,
    title: 'What we fix',
    desc: 'From a quick oil change to a full engine overhaul.',
  },
  {
    at: 31,
    title: 'How it works',
    desc: 'Book online, drop off your bike, track every stage, then pick it up and pay in cash.',
  },
  {
    at: 49,
    title: 'Our promise',
    desc: 'Why we do what we do.',
  },
];

const clock = (seconds: number) => `0:${String(seconds).padStart(2, '0')}`;

export default function HowItWorksSection() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [step, setStep] = useState(-1); // the part the video is showing; -1 before the first play

  const jumpTo = (index: number) => {
    const video = videoRef.current;
    if (!video) return;
    setStep(index);
    setStarted(true);
    const start = () => {
      video.currentTime = STEPS[index].at + 0.5; // just after the fade-in, so the part is already showing
      // If the browser blocks playing, its own controls are still there
      video.play().catch(() => {});
    };
    // Nothing is downloaded until the first play, so the length is not known yet
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) start();
    else {
      video.addEventListener('loadedmetadata', start, { once: true });
      video.load();
    }
    // On phones the parts are under the video: bring the video back into view
    const top = video.getBoundingClientRect().top;
    if (top < 72) window.scrollBy({ top: top - 96, behavior: 'smooth' });
  };

  const followTime = () => {
    const now = videoRef.current?.currentTime ?? 0;
    let current = -1;
    STEPS.forEach((s, i) => {
      if (now >= s.at - 0.2) current = i;
    });
    setStep(current);
  };

  return (
    <section id="how-it-works" className="scroll-mt-16 sm:scroll-mt-20 px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
      <div className="max-w-7xl mx-auto grid lg:grid-cols-12 gap-x-12 gap-y-8 lg:items-center">
        <Reveal className="lg:col-span-5">
          <SectionPill>Meet MotoCare</SectionPill>
          <h2 className="text-balance mt-4 text-4xl sm:text-5xl font-extrabold tracking-[-0.035em] text-slate-900 leading-[1.04]">
            Get to know us <span className="text-orange-500">in one minute</span>
          </h2>
          <p className="text-balance mt-4 text-base sm:text-lg text-slate-600 leading-relaxed">
            Who we are, what we fix, and how booking works. Soft music, no talking. Tap a part to jump to it.
          </p>
        </Reveal>

        <Reveal delay={0.1} className="lg:col-span-7 lg:row-span-2">
          <div className="relative aspect-video overflow-hidden rounded-2xl sm:rounded-[1.75rem] bg-orange-50 ring-1 ring-slate-900/10 shadow-[0_32px_64px_-32px_rgba(15,23,42,0.35)]">
            <video
              ref={videoRef}
              src={VIDEO}
              poster={POSTER}
              preload="none"
              playsInline
              controls={started}
              onPlay={() => setStarted(true)}
              onTimeUpdate={followTime}
              aria-label="Meet MotoCare: the shop, our services, how booking works, and our promise"
              className="absolute inset-0 h-full w-full object-contain"
            />
            {!started && (
              <button
                type="button"
                onClick={() => jumpTo(0)}
                className="group absolute inset-0 flex items-end justify-start p-4 sm:p-6 focus-visible:outline-none"
              >
                <span className="inline-flex items-center gap-2.5 rounded-full bg-slate-900 group-hover:bg-orange-600 group-focus-visible:ring-4 ring-orange-400 px-5 py-3 text-sm sm:text-base font-semibold text-white shadow-lg transition-colors">
                  <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                  Watch the video
                  <span className="font-medium tabular-nums opacity-70">1:00</span>
                </span>
              </button>
            )}
          </div>
        </Reveal>

        <Reveal delay={0.15} className="lg:col-span-5 lg:self-start">
          <ol className="-mx-3 space-y-1">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <button
                  type="button"
                  onClick={() => jumpTo(i)}
                  aria-current={step === i ? 'step' : undefined}
                  className={`group flex w-full items-start gap-4 rounded-2xl px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 ${
                    step === i ? 'bg-orange-50' : 'hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`mt-0.5 w-9 h-9 shrink-0 rounded-xl flex items-center justify-center font-display text-sm font-bold transition-colors ${
                      step === i ? 'bg-orange-500 text-white' : 'bg-slate-900 text-white'
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900">{s.title}</span>
                      <span className={`text-sm tabular-nums ${step === i ? 'text-orange-600 font-semibold' : 'text-slate-400'}`}>
                        {clock(s.at)}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-sm text-slate-500 leading-relaxed">{s.desc}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </Reveal>
      </div>
    </section>
  );
}
