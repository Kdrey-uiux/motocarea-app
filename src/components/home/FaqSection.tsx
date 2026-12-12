import { useState } from 'react';
import { Phone, Plus } from 'lucide-react';
import { useShopInfo } from '../../utils/shopInfo';
import { MISSED_POLICY_TEXT } from '../../lib/missedPolicy';
import { Reveal, SectionPill } from './motion';

/** Questions riders ask before booking. Answers follow the Terms page (LegalContent): change both together. */
export default function FaqSection() {
  const shop = useShopInfo();
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  const faqs = [
    {
      q: 'Can I walk in without booking?',
      a: `Yes, and you don't need an account. Walk-ins are served when a mechanic is free. To reserve a day and time, sign up and book online. We're open ${shop.hours}.`,
    },
    {
      q: 'How much will my service cost?',
      a: 'You see an estimate for labor before you book. Parts and oil are extra. We confirm the price after checking your motorcycle, and we ask you first before adding any parts.',
    },
    {
      q: 'Do I need to pay online?',
      a: 'No. You pay in cash at the counter when you pick up your motorcycle.',
    },
    {
      q: 'Is my booking confirmed right away?',
      a: 'Most bookings are, and you get an email once it’s accepted. Overhauls and problems not on our service list are checked by the shop first. Days that are full or closed can’t be picked on the calendar.',
    },
    {
      q: 'How do I know when my motorcycle is ready?',
      a: 'Sign in to follow the repair live, from Check-in to Ready. Walk-in? Use the ticket number and date on your slip.',
    },
    {
      q: 'Can I change or cancel my booking?',
      a: 'Yes. You can move or cancel it online until work on your motorcycle starts. After that, message the shop.',
    },
    {
      q: "What if I'm late or miss my booking?",
      a: `We wait 30 minutes after your arrival window ends. After that, the booking is marked as missed. ${MISSED_POLICY_TEXT} You can still walk in.`,
    },
    {
      q: 'Is the work covered by a warranty?',
      a: 'Yes, for 7 days after pickup. If a problem from our work comes back, we fix it with no labor charge. Parts follow their manufacturer’s warranty.',
    },
    {
      q: 'Can I get a record of my motorcycle’s services?',
      a: 'Yes. Your service history is in your dashboard, and we email you when your motorcycle is due for maintenance. Selling your motorcycle? Request a verified maintenance record with a QR code that buyers can scan, then pick it up at the shop.',
    },
  ];

  return (
    <section id="faq" className="scroll-mt-16 sm:scroll-mt-20 bg-white px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
      <div className="max-w-7xl mx-auto grid lg:grid-cols-12 gap-10 lg:gap-16">
        {/* Heading: beside the questions on wide screens, above them on phones */}
        <div className="lg:col-span-5">
          <Reveal>
            <SectionPill>Common questions</SectionPill>
            <h2 className="text-balance mt-4 text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-[-0.035em] text-slate-900 leading-[1.04]">
              Before you <span className="text-orange-500">book</span>
            </h2>
            {shop.phone && (
              <>
                <p className="mt-4 text-base sm:text-lg text-slate-600 leading-relaxed">Have another question?</p>
                <a
                  href={`tel:${shop.phone.replace(/[^\d+]/g, '')}`}
                  className="mt-1.5 inline-flex items-center gap-2 py-1.5 text-base font-semibold text-orange-600 hover:text-orange-700 transition"
                >
                  <Phone className="w-4 h-4" />
                  Call {shop.phone}
                </a>
              </>
            )}
          </Reveal>
        </div>

        <div className="lg:col-span-7 border-t border-slate-200">
          {faqs.map((faq, i) => {
            const isOpen = openIndex === i;
            return (
              <div key={faq.q} className="border-b border-slate-200">
                <h3>
                  <button
                    type="button"
                    id={`faq-q-${i}`}
                    aria-expanded={isOpen}
                    aria-controls={`faq-a-${i}`}
                    onClick={() => setOpenIndex(isOpen ? null : i)}
                    className="group w-full flex items-center justify-between gap-5 py-5 sm:py-7 text-left cursor-pointer rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-500"
                  >
                    <span
                      className={`text-base sm:text-xl font-semibold leading-snug transition-colors group-hover:text-orange-600 ${
                        isOpen ? 'text-orange-600' : 'text-slate-900'
                      }`}
                    >
                      {faq.q}
                    </span>
                    <Plus
                      aria-hidden="true"
                      className={`w-5 h-5 shrink-0 transition-transform duration-300 ${
                        isOpen ? 'rotate-45 text-orange-600' : 'text-slate-500'
                      }`}
                    />
                  </button>
                </h3>
                {/* Slides open; "invisible" keeps a closed answer away from screen readers */}
                <div
                  id={`faq-a-${i}`}
                  role="region"
                  aria-labelledby={`faq-q-${i}`}
                  className={`grid transition-all duration-300 ease-out ${
                    isOpen ? 'grid-rows-[1fr] visible' : 'grid-rows-[0fr] invisible'
                  }`}
                >
                  <div className="overflow-hidden">
                    <p className="pb-6 sm:pb-7 pr-8 sm:pr-14 text-sm sm:text-base text-slate-600 leading-relaxed">{faq.a}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
