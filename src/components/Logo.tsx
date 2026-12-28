interface LogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showText?: boolean;
}

export function Logo({ className = '', size = 'lg', showText = true }: LogoProps) {
  const sizeMap = {
    sm: { img: 'w-8 h-8 rounded-xl', text: 'text-base font-medium tracking-tight' },
    md: { img: 'w-11 h-11 rounded-2xl', text: 'text-xl font-semibold tracking-tight' },
    lg: { img: 'w-16 h-16 rounded-[22px] shadow-md', text: 'text-2xl font-semibold tracking-tight' },
    xl: { img: 'w-24 h-24 rounded-[32px] shadow-lg', text: 'text-3xl font-semibold tracking-tight' }
  };

  const current = sizeMap[size] || sizeMap.lg;

  return (
    <div className={`flex items-center gap-4 select-none pointer-events-none cursor-default ${className}`}>
      <div className="relative flex items-center justify-center">
        <img
          src="/logo.png"
          alt="Orea Meet Logo"
          draggable={false}
          className={`${current.img} object-contain`}
          onError={(e) => {
            // Graceful fallback if image fails
            const target = e.currentTarget;
            target.style.display = 'none';
            if (target.nextElementSibling) {
              (target.nextElementSibling as HTMLElement).style.display = 'flex';
            }
          }}
        />
        {/* Clean geometric fallback if image not yet loaded */}
        <div
          style={{ display: 'none' }}
          className={`${current.img} bg-black dark:bg-white text-white dark:text-black flex items-center justify-center font-bold`}
        >
          O
        </div>
      </div>
      {showText && (
        <span className={`${current.text} text-primary font-sans antialiased tracking-tight`}>
          Orea Meet
        </span>
      )}
    </div>
  );
}
