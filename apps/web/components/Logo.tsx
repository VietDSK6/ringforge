import Link from "next/link";

/**
 * Con triện RingForge: vòng gian lận gần khép kín, ô vuông ở chỗ hở là phản ví dụ được tìm ra.
 * Hình rút gọn cho cỡ nhỏ (≤ 32px) — giống app/icon.svg; bản đầy đủ có viền trong ở public/brand/ringforge-seal.svg.
 * Màu son #C8372D chỉ dùng cho logo, không dùng cho trạng thái lỗi.
 */
export function SealMark({ size = 26, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect width="32" height="32" rx="6" fill="#C8372D" />
      <path d="M24.81 12.44A9.5 9.5 0 1 1 19.56 7.19" fill="none" stroke="#fff" strokeWidth="4" />
      <rect x="20.92" y="7.48" width="3.6" height="3.6" fill="#fff" />
    </svg>
  );
}

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center gap-2.5 rounded-md text-[1.0625rem] font-bold tracking-[-0.01em]"
    >
      <SealMark />
      RingForge
    </Link>
  );
}
