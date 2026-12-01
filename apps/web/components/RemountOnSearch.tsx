"use client";

import { useSearchParams } from "next/navigation";
import { Fragment, type ReactNode, useEffect, useState } from "react";

/** Phát sự kiện này để dựng lại trang hiện tại từ đầu (vd. bấm lại đúng demo đang xem để chạy lại từ bước 1). */
export const REMOUNT_EVENT = "rf:remount";

/**
 * Dựng lại trang khi các tham số truy vấn đã nêu đổi (vd. đang ở Studio, bấm "Demo 1" trong thanh bên):
 * App Router giữ nguyên component khi chỉ đổi ?query, nên trạng thái khởi tạo (câu điền sẵn, hướng dẫn) sẽ không chạy lại.
 */
export function RemountOnSearch({ keys, children }: { keys: string[]; children: ReactNode }) {
  const search = useSearchParams();
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const bump = () => setNonce((n) => n + 1);
    window.addEventListener(REMOUNT_EVENT, bump);
    return () => window.removeEventListener(REMOUNT_EVENT, bump);
  }, []);
  const key = `${keys.map((k) => `${k}=${search.get(k) ?? ""}`).join("&")}#${nonce}`;
  return <Fragment key={key}>{children}</Fragment>;
}
