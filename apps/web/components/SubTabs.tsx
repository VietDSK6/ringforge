"use client";

import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

export interface SubTab<K extends string> {
  key: K;
  label: ReactNode;
  content: ReactNode;
  /** data-tour của nút tab (cho hướng dẫn từng bước). */
  tour?: string;
}

/**
 * "Màn con" trong một trang: chia nội dung dài thành vài tab, chỉ hiện một phần mỗi lúc.
 * Tab ARIA đầy đủ (mũi tên trái/phải, Home/End). Các panel vẫn nằm trong DOM (ẩn bằng hidden) để giữ trạng thái nhập.
 * Dùng có kiểm soát (value + onChange) khi trang cần tự chuyển tab, ví dụ hướng dẫn từng bước.
 */
export function SubTabs<K extends string>({
  label,
  tabs,
  value,
  onChange,
  className = "",
}: {
  label: string;
  tabs: SubTab<K>[];
  value?: K;
  onChange?: (key: K) => void;
  className?: string;
}) {
  const id = useId();
  const [own, setOwn] = useState<K>(tabs[0].key);
  const active = value ?? own;
  const select = (k: K) => {
    setOwn(k);
    onChange?.(k);
  };

  function onKey(e: KeyboardEvent<HTMLButtonElement>) {
    const i = tabs.findIndex((t) => t.key === active);
    const next =
      e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i - 1 + tabs.length) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    select(tabs[next].key);
    document.getElementById(`${id}-${tabs[next].key}-tab`)?.focus();
  }

  return (
    <div className={className}>
      <div role="tablist" aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`${id}-${t.key}-tab`}
              aria-selected={on}
              aria-controls={`${id}-${t.key}-panel`}
              tabIndex={on ? 0 : -1}
              data-tour={t.tour}
              onClick={() => select(t.key)}
              onKeyDown={onKey}
              className={`-mb-px min-h-11 border-b-2 px-3 text-sm whitespace-nowrap ${
                on ? "border-foreground font-semibold text-foreground" : "border-transparent font-medium text-muted hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {tabs.map((t) => (
        <div
          key={t.key}
          role="tabpanel"
          id={`${id}-${t.key}-panel`}
          aria-labelledby={`${id}-${t.key}-tab`}
          hidden={t.key !== active}
          className="pt-4"
        >
          {t.content}
        </div>
      ))}
    </div>
  );
}
