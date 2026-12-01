import type { ReactNode } from "react";

import { Icon } from "@/components/Icon";

/** Khung thu gọn cho công cụ phụ: chỉ hiện tiêu đề + một câu mô tả, bấm để mở. Giữ trang chính gọn. */
export function DisclosurePanel({
  title,
  summary,
  children,
  defaultOpen = false,
}: {
  title: string;
  summary: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details open={defaultOpen} className="group panel">
      <summary className="flex min-h-14 cursor-pointer list-none items-start gap-2.5 p-4 sm:px-5 [&::-webkit-details-marker]:hidden">
        <Icon name="chevron" className="mt-1.5 size-4 text-muted transition-transform group-open:rotate-90" />
        <span className="min-w-0 space-y-0.5">
          <h2 className="section-title">{title}</h2>
          <span className="block text-sm text-muted">{summary}</span>
        </span>
      </summary>
      <div className="space-y-4 border-t border-line p-4 sm:p-5">{children}</div>
    </details>
  );
}
