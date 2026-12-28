import { useState, useEffect } from 'react';

interface AvatarProps {
  name: string;
  src?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'circle' | 'square';
  className?: string;
}

export function Avatar({ name, src, size = 'md', shape = 'circle', className = '' }: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const sizeClasses = {
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-sm font-semibold',
    lg: 'w-12 h-12 text-base font-semibold',
    xl: 'w-24 h-24 text-2xl font-semibold',
  };

  const shapeClass = shape === 'square' ? 'rounded-lg' : 'rounded-full';

  const initials = (name || 'P')
    .split(' ')
    .filter(Boolean)
    .map(n => n[0])
    .join('')
    .substring(0, 2)
    .toUpperCase();

  return (
    <div
      className={`${shapeClass} overflow-hidden bg-black/[0.06] dark:bg-white/10 border border-black/10 dark:border-white/15 text-black dark:text-white flex items-center justify-center font-sans tracking-wide select-none ${sizeClasses[size]} ${className}`}
      title={name}
    >
      {src && !imgFailed ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span>{initials || 'P'}</span>
      )}
    </div>
  );
}
