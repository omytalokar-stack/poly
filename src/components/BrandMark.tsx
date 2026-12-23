interface BrandMarkProps {
  size?: 'sm' | 'md';
}

export function BrandMark({ size = 'md' }: BrandMarkProps) {
  const box = size === 'sm' ? 'h-8 w-8 rounded-xl' : 'h-9 w-9 rounded-[12px]';
  const text = size === 'sm' ? 'text-[17px]' : 'text-[19px]';

  return (
    <div className="inline-flex items-center gap-2.5">
      <div
        className={`${box} relative flex shrink-0 items-center justify-center bg-gradient-to-br from-emerald-500 via-emerald-500 to-indigo-500 text-white shadow-sm shadow-emerald-500/25`}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="h-5 w-5"
        >
          <path
            d="M4.5 16.5V9.2C4.5 8.26 5.26 7.5 6.2 7.5C7.14 7.5 7.9 8.26 7.9 9.2V12.4M7.9 16.5V9.2C7.9 8.26 8.66 7.5 9.6 7.5C10.54 7.5 11.3 8.26 11.3 9.2V16.5M14.2 13.8L16.8 11.2L19.5 13.8M16.8 11.2V16.5"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="16.8" cy="7.2" r="1.4" fill="currentColor" />
        </svg>
      </div>
      <span
        className={`${text} whitespace-nowrap font-extrabold tracking-tight text-slate-900`}
      >
        money
      </span>
    </div>
  );
}
