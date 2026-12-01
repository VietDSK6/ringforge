import type { ReactNode } from "react";

import { Icon } from "@/components/Icon";

/** "Xem thêm" nhỏ, nằm ngay dưới một câu ngắn: giải thích dài chỉ hiện khi người dùng muốn đọc. */
export function MoreText({ children, label = "Xem thêm", className = "" }: { children: ReactNode; label?: string; className?: string }) {
  return (
    <details className={`group max-w-[72ch] text-sm ${className}`}>
      <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 text-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
        <Icon name="chevron" className="size-3 transition-transform group-open:rotate-90" />
        <span className="group-open:hidden">{label}</span>
        <span className="hidden group-open:inline">Thu gọn</span>
      </summary>
      <div className="space-y-2 pt-1 leading-6 text-muted">{children}</div>
    </details>
  );
}
