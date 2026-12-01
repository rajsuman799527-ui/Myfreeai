import { cn } from '@/lib/utils'

interface BrandLogoProps {
  /** Pixel size of the (square) logo. */
  size?: number
  className?: string
  /** Soft breathing glow behind the mark; used on hero screens. */
  aura?: boolean
}

// The MyFree AI bird mark. The PNG lives in client/public/logo.png and already
// has rounded, transparent corners, so it drops onto any white surface.
export function BrandLogo({ size = 32, className, aura = false }: BrandLogoProps) {
  const src = `${import.meta.env.BASE_URL}logo.png`
  return (
    <span className={cn('relative inline-flex shrink-0 items-center justify-center', className)} style={{ width: size, height: size }}>
      {aura && <span aria-hidden className="mf-aura pointer-events-none absolute -inset-[70%] rounded-full" />}
      <img
        src={src}
        alt="MyFree AI"
        width={size}
        height={size}
        draggable={false}
        className="relative select-none rounded-[22.5%]"
        style={{ width: size, height: size }}
      />
    </span>
  )
}
