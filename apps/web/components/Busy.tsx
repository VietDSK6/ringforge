"use client";

import { useEffect, useState } from "react";

/**
 * Báo "đang chạy" ngay cạnh nút vừa bấm: vòng quay + việc đang làm + thời gian thường mất + số giây đã chờ.
 * Máy chủ miễn phí chậm hơn máy dev nhiều lần; đếm giây cho người dùng biết app không bị treo.
 */
export function Busy({ label, hint, className = "" }: { label: string; hint?: string; className?: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <p role="status" aria-live="polite" className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm ${className}`}>
      <span aria-hidden className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" />
      <span className="font-medium text-accent">{label}</span>
      {hint && <span className="text-muted">{hint}</span>}
      {/* Không đọc lại mỗi giây cho trình đọc màn hình. */}
      {seconds >= 3 && (
        <span aria-hidden className="num text-muted">
          {hint ? "· " : ""}đã {seconds} giây
        </span>
      )}
    </p>
  );
}

/** Vòng quay nhỏ đặt trong nút đang chạy. */
export function Spinner() {
  return <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />;
}
