/**
 * Soft blurred orange, amber and rose glows behind the cards. Used on every page of the
 * rider portal and the staff/owner console, so all of them look the same.
 * The page root needs `isolate` so the glows sit above the page color.
 */
export default function PageGlow() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden print:hidden">
      <span className="absolute top-24 left-[8%] md:left-[22%] w-40 h-40 sm:w-80 sm:h-80 rounded-full bg-orange-400/30 blur-3xl" />
      <span className="absolute top-56 right-[6%] w-40 h-40 sm:w-96 sm:h-96 rounded-full bg-amber-300/30 blur-3xl" />
      <span className="absolute -bottom-10 left-1/3 md:left-[45%] w-40 h-40 sm:w-80 sm:h-80 rounded-full bg-rose-300/20 blur-3xl" />
    </div>
  );
}
