import { Link } from 'react-router-dom';
import { Phone, Mail, MapPin, Navigation, MessageCircle } from 'lucide-react';
import { SHOP_DISPLAY_NAME, SHOP_FACEBOOK_URL, useShopInfo } from '../../utils/shopInfo';
import MotoCareLogo from '../brand/MotoCareLogo';
import FooterWordmark from './FooterWordmark';

const LINKS = [
  { href: '#services', label: 'Services' },
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#why-us', label: 'Why Us' },
  { href: '#reviews', label: 'Reviews' },
  { href: '#team', label: 'Team' },
  { href: '#faq', label: 'FAQ' },
];

export default function Footer() {
  const shop = useShopInfo();
  return (
    <footer className="bg-slate-950 text-slate-400 px-4 sm:px-6 lg:px-8 pt-16 sm:pt-20 overflow-hidden">
      <div className="max-w-7xl mx-auto grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-4 gap-10 text-sm">
        {/* Brand */}
        <div className="space-y-4">
          <MotoCareLogo className="h-16 w-auto text-white" />
          <p className="leading-relaxed">
            The online service system of {SHOP_DISPLAY_NAME}: book a service, track the repair live, and get maintenance reminders.
          </p>
        </div>

        {/* Navigation */}
        <div className="space-y-4">
          <h4 className="text-white font-semibold">Explore</h4>
          <ul className="space-y-2.5">
            {LINKS.map((link) => (
              <li key={link.href}>
                <a href={link.href} className="hover:text-orange-400 transition">
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </div>

        {/* Contact */}
        <div className="space-y-4">
          <h4 className="text-white font-semibold">Workshop</h4>
          <div className="space-y-3">
            {/* Opens the shop in Google Maps */}
            <a
              href={shop.mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-start gap-2.5 hover:text-orange-400 transition"
              title="Open in Google Maps"
            >
              <MapPin className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
              <span className="underline decoration-white/20 underline-offset-4">{shop.address}</span>
            </a>
            <a
              href={`tel:${shop.phone.replace(/[^\d+]/g, '')}`}
              className="flex items-center gap-2.5 hover:text-orange-400 transition"
              title="Call the shop"
            >
              <Phone className="w-4 h-4 text-orange-400 shrink-0" />
              <span>{shop.phone}</span>
            </a>
            <a
              href={SHOP_FACEBOOK_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2.5 hover:text-orange-400 transition"
              title="Open our Facebook page"
            >
              <MessageCircle className="w-4 h-4 text-orange-400 shrink-0" />
              <span className="underline decoration-white/20 underline-offset-4">Facebook: {SHOP_DISPLAY_NAME}</span>
            </a>
            {shop.email && (
              <div className="flex items-center gap-2.5 min-w-0">
                <Mail className="w-4 h-4 text-orange-400 shrink-0" />
                <span className="break-all">{shop.email}</span>
              </div>
            )}
          </div>
          <a
            href={shop.directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition active:scale-95"
          >
            <Navigation className="w-4 h-4" />
            Get directions
          </a>
        </div>

        {/* Hours */}
        <div className="space-y-4">
          <h4 className="text-white font-semibold">Business Hours</h4>
          <p className="leading-relaxed">
            {shop.openDays}
            <br />
            <strong className="text-white font-semibold">{shop.openHours}</strong>
            {shop.closedDays && (
              <>
                <br />
                {shop.closedDays}: Closed
              </>
            )}
          </p>
        </div>
      </div>

      {/* Above the big wordmark below, which reaches up behind this row */}
      <div className="relative z-10 max-w-7xl mx-auto mt-14 pt-6 border-t border-white/10 flex flex-col sm:flex-row justify-between items-center gap-3 text-xs text-slate-500">
        <div>© 2026 {SHOP_DISPLAY_NAME} · MotoCare. All rights reserved.</div>
        <div className="flex items-center gap-1">
          <Link to="/terms" className="px-2 py-1.5 rounded-md hover:text-orange-400 transition">
            Terms
          </Link>
          <span aria-hidden="true">·</span>
          <Link to="/privacy" className="px-2 py-1.5 rounded-md hover:text-orange-400 transition">
            Privacy Policy
          </Link>
        </div>
      </div>

      {/* Big wordmark */}
      <FooterWordmark />
    </footer>
  );
}
