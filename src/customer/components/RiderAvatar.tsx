import { UserProfile } from '../../types/dashboard';
import { riderInitial } from '../navigation';

const SIZES = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-11 h-11 text-base',
  xl: 'w-14 h-14 text-lg',
};

/** The rider's initial on the orange badge (sidebar, phone menu, Profile) */
export default function RiderAvatar({
  profile,
  size = 'md',
  rounded = 'full',
  className = '',
}: {
  profile: UserProfile | null | undefined;
  size?: keyof typeof SIZES;
  rounded?: 'full' | '2xl';
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`${SIZES[size]} ${rounded === 'full' ? 'rounded-full' : 'rounded-2xl'} bg-gradient-to-tr from-orange-500 to-amber-500 text-white font-bold flex items-center justify-center shrink-0 ${className}`}
    >
      {riderInitial(profile)}
    </span>
  );
}
