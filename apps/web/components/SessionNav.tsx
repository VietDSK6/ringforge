"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { Icon, type IconName } from "@/components/Icon";
import { REMOUNT_EVENT } from "@/components/RemountOnSearch";
import { api } from "@/lib/api";

// Thứ tự theo câu chuyện: viết luật → quy định đổi → chọn phương án → thử phá → duyệt; Bộ luật là danh sách tra cứu.
const ITEMS: { href: string; label: string; hint: string; short: string; icon: IconName }[] = [
  { href: "studio", label: "Viết & kiểm luật", hint: "Biên dịch, kiểm chứng, sửa", short: "Viết luật", icon: "studio" },
  { href: "pack", label: "Đổi quy định", hint: "Ngưỡng và tác động", short: "Quy định", icon: "pack" },
  { href: "compare", label: "So sánh phương án", hint: "Chọn luật ít tổn thất", short: "So sánh", icon: "compare" },
  { href: "redteam", label: "Thử phá luật", hint: "AI đóng vai kẻ gian", short: "Phá luật", icon: "target" },
  { href: "review", label: "Duyệt & nhật ký", hint: "Phê duyệt trước khi bật", short: "Duyệt", icon: "review" },
  { href: "policies", label: "Bộ luật", hint: "Luật đang chạy, nhập/xuất", short: "Bộ luật", icon: "rules" },
];

export const DEMOS: { n: number; to: string; query: string; title: string }[] = [
  { n: 1, to: "studio", query: "?demo=1", title: "Bắt lỗi chuyên viên bỏ sót" },
  { n: 2, to: "pack", query: "?demo=2", title: "Quy định thay đổi" },
  { n: 3, to: "compare", query: "?demo=3", title: "Chọn luật ít tổn thất" },
];

/** Mở lại hướng dẫn của demo khi người dùng chủ động chọn demo đó (dù trước đây đã bỏ qua). */
function rearmTour(n: number) {
  try {
    localStorage.removeItem(`rf.tour.demo${n}`);
  } catch {
    /* chế độ riêng tư: hướng dẫn chỉ là tiện ích */
  }
}

/** Lối vào nhanh 3 kịch bản demo + demo tự chạy, ngay trong sandbox. */
export function DemoLinks({ layout }: { layout: "sidebar" | "strip" }) {
  const { sid } = useParams<{ sid: string }>();
  const pathname = usePathname();
  const search = useSearchParams();
  const current = (d: (typeof DEMOS)[number]) => pathname.endsWith(`/${d.to}`) && search.get("demo") === String(d.n) && !search.get("auto");
  const open = (d: (typeof DEMOS)[number]) => {
    rearmTour(d.n);
    // Đang ở đúng demo này: URL không đổi nên phải tự dựng lại trang để chạy lại từ bước 1.
    if (current(d)) {
      window.scrollTo({ top: 0 });
      window.dispatchEvent(new Event(REMOUNT_EVENT));
    }
  };

  if (layout === "strip") {
    return (
      <nav aria-label="Kịch bản demo" className="-mx-4 overflow-x-auto px-4 md:hidden">
        <ul className="flex w-max items-center gap-2 text-sm">
          <li className="text-muted">Demo:</li>
          {DEMOS.map((d) => (
            <li key={d.n}>
              <Link
                href={`/s/${sid}/${d.to}${d.query}`}
                onClick={() => open(d)}
                aria-current={current(d) ? "page" : undefined}
                className={`chip min-h-9 ${current(d) ? "tone-accent font-semibold" : ""}`}
              >
                {d.n} · {d.title}
              </Link>
            </li>
          ))}
          <li>
            <Link href={`/s/${sid}/studio?demo=1&auto=1`} className="chip min-h-9 gap-1.5">
              <Icon name="play" className="size-3.5" />
              Tự chạy
            </Link>
          </li>
        </ul>
      </nav>
    );
  }

  return (
    <div className="mt-4 border-t border-line pt-4">
      <p className="label px-3 pb-1.5">Kịch bản demo</p>
      <ul className="space-y-0.5">
        {DEMOS.map((d) => (
          <li key={d.n}>
            <Link
              href={`/s/${sid}/${d.to}${d.query}`}
              onClick={() => open(d)}
              aria-current={current(d) ? "page" : undefined}
              className={`flex min-h-9 items-baseline gap-2 rounded-md px-3 py-1.5 text-sm ${
                current(d) ? "bg-surface font-semibold text-foreground ring-1 ring-line" : "text-muted hover:bg-sunken hover:text-foreground"
              }`}
            >
              <span className="num font-mono text-xs font-semibold text-accent">{d.n}</span>
              <span>{d.title}</span>
            </Link>
          </li>
        ))}
        <li>
          <Link
            href={`/s/${sid}/studio?demo=1&auto=1`}
            className="flex min-h-9 items-center gap-2 rounded-md px-3 py-1.5 text-sm text-muted hover:bg-sunken hover:text-foreground"
          >
            <Icon name="play" className="size-3.5 text-accent" />
            Xem demo tự chạy (60 giây)
          </Link>
        </li>
      </ul>
    </div>
  );
}

/** Đưa sandbox về ban đầu. Desktop: cuối thanh bên. Mobile: nút nhỏ trên đầu trang (không nằm trong thanh điều hướng dưới). */
export function ResetButton({ compact = false }: { compact?: boolean }) {
  const { sid } = useParams<{ sid: string }>();
  const router = useRouter();
  const [resetting, setResetting] = useState(false);

  async function reset() {
    if (!window.confirm("Đưa sandbox về trạng thái ban đầu? Mọi luật và đề xuất bạn đã tạo trong phiên này sẽ mất.")) return;
    setResetting(true);
    try {
      await api.resetSession(sid);
      router.push(`/s/${sid}/policies`);
      router.refresh();
    } finally {
      setResetting(false);
    }
  }

  if (compact) {
    return (
      <button type="button" onClick={reset} disabled={resetting} className="btn btn-ghost btn-sm -mr-2 gap-1.5 text-muted md:hidden">
        <Icon name="reset" className="size-4" />
        {resetting ? "Đang làm lại…" : "Làm lại từ đầu"}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={reset}
      disabled={resetting}
      className="flex min-h-10 w-full items-center gap-2.5 rounded-md px-3 text-sm text-muted hover:bg-sunken hover:text-foreground disabled:opacity-50"
    >
      <Icon name="reset" className="size-4" />
      {resetting ? "Đang làm lại…" : "Làm lại từ đầu"}
    </button>
  );
}

/** Thanh bên trái (desktop) / thanh dưới (mobile). Đây là điều hướng trang, không phải tab ARIA. */
export function SessionNav() {
  const { sid } = useParams<{ sid: string }>();
  const pathname = usePathname();

  return (
    <nav
      aria-label="Điều hướng sandbox"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:sticky md:top-12 md:z-auto md:h-fit md:w-56 md:shrink-0 md:border-0 md:bg-transparent md:pb-0"
    >
      <ul className="flex md:flex-col md:gap-0.5">
        {ITEMS.map((it) => {
          const href = `/s/${sid}/${it.href}`;
          const active = pathname.startsWith(href);
          return (
            <li key={it.href} className="flex-1">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`relative flex min-h-14 flex-col items-center justify-center gap-1 px-1 text-xs md:min-h-12 md:flex-row md:justify-start md:gap-2.5 md:rounded-md md:px-3 md:py-1.5 md:text-sm ${
                  active
                    ? "font-semibold text-foreground md:bg-surface md:ring-1 md:ring-line"
                    : "text-muted hover:text-foreground md:hover:bg-sunken"
                }`}
              >
                {/* Vạch chỉ báo trang hiện tại: không chỉ dựa vào màu. */}
                {active && <span aria-hidden className="absolute inset-x-3 top-0 h-0.5 bg-foreground md:hidden" />}
                <Icon name={it.icon} className="size-5 md:mt-0.5 md:size-4 md:self-start" />
                <span className="md:hidden">{it.short}</span>
                <span className="hidden md:block">
                  <span className="block leading-5">{it.label}</span>
                  <span className="block text-xs leading-4 font-normal text-muted">{it.hint}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="hidden md:block">
        <DemoLinks layout="sidebar" />
        <div className="mt-3 border-t border-line pt-3">
          <ResetButton />
        </div>
      </div>
    </nav>
  );
}
