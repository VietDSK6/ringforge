"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useId, useState } from "react";

import { Busy } from "@/components/Busy";
import { Callout } from "@/components/Callout";
import { Icon } from "@/components/Icon";
import { MoreText } from "@/components/MoreText";
import { SourceTag } from "@/components/SourceTag";
import { ApiError, api } from "@/lib/api";
import { formatInt, formatVnd } from "@/lib/format";
import type { RedteamResponse, Tactic, TacticParams, TacticVerdict } from "@/lib/types";

const VERDICT: Record<TacticVerdict, { label: string; tone: string; order: number }> = {
  EVADED: { label: "Lọt hoàn toàn", tone: "tone-fail", order: 0 },
  PARTIAL: { label: "Bị giữ một phần", tone: "tone-warn", order: 1 },
  CAUGHT: { label: "Bị giữ toàn bộ", tone: "tone-pass", order: 2 },
};

// Số thủ đoạn hiện đầy đủ; phần còn lại thu gọn để trang không quá dài.
const TOP = 3;

const CASHOUT_VI: Record<TacticParams["cashout_channel"], string> = {
  P2P: "sang tài khoản trung gian",
  WITHDRAW: "rút về ngân hàng",
  MERCHANT_QR: "qua QR merchant đã xác minh",
};

/** Mô tả tham số thủ đoạn bằng lời thường (không dùng tên trường kỹ thuật). */
function paramChips(p: TacticParams): string[] {
  const who = p.kind === "ATO" ? `${p.n_victims} tài khoản bị chiếm` : `${p.n_victims} nạn nhân`;
  const chips = [
    `${who} × ${p.txs_per_victim} lệnh × ${formatVnd(p.amount_per_tx)}`,
    `${p.n_receivers} tài khoản nhận, mở ${formatInt(p.receiver_age_days)} ngày`,
    `cách nhau ${p.gap_minutes} phút`,
    `bắt đầu ${String(p.hour).padStart(2, "0")}:00`,
  ];
  if (p.kind === "ATO") chips.push(`ngủ đông ${p.dormant_days} ngày`, p.new_device ? "thiết bị mới" : "thiết bị cũ");
  if (p.warmup_transfers > 0) chips.push(`làm quen trước ${p.warmup_transfers} lần`);
  chips.push(
    p.forward_share_pct > 0
      ? `chuyển tiếp ${p.forward_share_pct}% sau ${p.forward_delay_minutes} phút, ${CASHOUT_VI[p.cashout_channel]}`
      : "không chuyển tiếp",
  );
  return chips;
}

function sortTactics(t: Tactic[]): Tactic[] {
  return [...t].sort(
    (a, b) => VERDICT[a.result.verdict].order - VERDICT[b.result.verdict].order || b.result.fn_loss - a.result.fn_loss,
  );
}

export function RedteamView() {
  const { sid } = useParams<{ sid: string }>();
  const uid = useId();
  const [data, setData] = useState<RedteamResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [req, setReq] = useState(0); // tăng khi bấm "Chạy lại"
  const [done, setDone] = useState(-1);
  const running = done !== req;

  useEffect(() => {
    let alive = true;
    api
      .redteam(sid, true)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setError(null);
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : "Không chạy được thử phá luật."))
      .finally(() => alive && setDone(req));
    return () => {
      alive = false;
    };
  }, [sid, req]);

  const tactics = data ? sortTactics(data.tactics) : [];
  const s = data?.summary;

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="page-title">Thử phá luật</h1>
        <p className="page-lede">AI đóng vai kẻ gian thử né bộ luật; hệ thống tính số tiền lọt.</p>
        <MoreText>
          <p>
            AI chỉ nghĩ ra thủ đoạn (dưới dạng tham số). Hệ thống tạo giao dịch theo từng thủ đoạn, cho bộ luật đang chạy xử lý và tính số
            tiền lọt; AI không tính tiền và không tự sửa luật.
          </p>
        </MoreText>
      </header>

      <section aria-labelledby={`${uid}-sum`} aria-busy={running} className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id={`${uid}-sum`} className="section-title">
            Kết quả trên bộ luật hiện tại
          </h2>
          {running ? (
            <Busy label="AI đang nghĩ thủ đoạn; hệ thống tạo giao dịch và chạy bộ luật…" hint="thường 5–30 giây" />
          ) : (
            <p role="status" className="text-sm text-muted">
              {data ? `${data.rules_active} luật · tính trong ${formatInt(data.ms)} ms · hệ thống tính` : ""}
            </p>
          )}
        </div>

        {error && (
          <Callout tone="fail" role="alert" title="Không chạy được">
            <p>{error}</p>
          </Callout>
        )}

        {s && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="panel p-4">
              <p className="label">Thủ đoạn lọt hoàn toàn</p>
              <p className="num mt-1 text-3xl font-semibold text-fail">
                {s.evaded}
                <span className="text-lg font-medium text-muted">/{s.tactics}</span>
              </p>
              <p className="mt-1 text-sm text-muted">
                {s.partial} bị giữ một phần · {s.caught} bị giữ toàn bộ
              </p>
            </div>
            <div className="panel p-4">
              <p className="label">Tiền nạn nhân lọt</p>
              <p className="num mt-1 text-2xl font-semibold whitespace-nowrap sm:text-[1.75rem]">{formatVnd(s.fn_loss_total)}</p>
              <p className="mt-1 text-sm text-muted">trên tổng {formatVnd(s.loss_total)} kẻ gian nhắm tới</p>
            </div>
            <div className="panel p-4">
              <p className="label">Thủ đoạn do AI đề xuất</p>
              <p className="num mt-1 text-3xl font-semibold">{tactics.filter((t) => t.source === "ai").length}</p>
              <p className="mt-1 text-sm text-muted">
                {data.ai.status === "cache"
                  ? "kết quả AI đã lưu cho bộ luật này"
                  : data.ai.status === "used"
                    ? `vừa đề xuất · ${data.ai.model ?? "AI"}`
                    : (data.ai.message_vi ?? "")}
              </p>
            </div>
          </div>
        )}

        {data && data.ai.message_vi && data.ai.status !== "off" && (
          <Callout tone="warn" role="status" title="AI không tham gia lần chạy này">
            <p>{data.ai.message_vi}</p>
          </Callout>
        )}

        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" disabled={running} onClick={() => setReq((n) => n + 1)}>
            Chạy lại với bộ luật hiện tại
          </button>
          <Link href={`/s/${sid}/studio`} className="btn btn-secondary">
            Viết luật mới
          </Link>
        </div>
      </section>

      {data && (
        <section aria-labelledby={`${uid}-list`} className="space-y-4">
          <div>
            <h2 id={`${uid}-list`} className="section-title">
              Các thủ đoạn đã thử
            </h2>
            <p className="section-lede">Nguy hiểm nhất trước.</p>
            <MoreText label="Cách tính">
              <p>
                Xếp theo mức nguy hiểm: lọt hoàn toàn trước, rồi theo số tiền lọt. Lệnh bị giữ lại được tính ngăn{" "}
                {formatInt((tactics[0]?.result.hold_stop_bp ?? 5000) / 100)}% số tiền (giả định chỉnh được ở màn So sánh); yêu cầu sinh trắc
                học không tính là ngăn tiền vì nạn nhân tự xác thực.
              </p>
            </MoreText>
          </div>
          <ol className="space-y-4">
            {tactics.slice(0, TOP).map((t) => (
              <li key={t.id}>
                <TacticCard t={t} sid={sid} />
              </li>
            ))}
          </ol>
          {tactics.length > TOP && (
            <details className="group panel">
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium sm:px-5 [&::-webkit-details-marker]:hidden">
                <Icon name="chevron" className="size-3.5 text-muted transition-transform group-open:rotate-90" />
                Xem thêm {tactics.length - TOP} thủ đoạn ít nguy hiểm hơn
              </summary>
              <ol className="space-y-4 border-t border-line p-4 sm:p-5">
                {tactics.slice(TOP).map((t) => (
                  <li key={t.id}>
                    <TacticCard t={t} sid={sid} />
                  </li>
                ))}
              </ol>
            </details>
          )}
        </section>
      )}
    </div>
  );
}

function TacticCard({ t, sid }: { t: Tactic; sid: string }) {
  const r = t.result;
  const v = VERDICT[r.verdict];
  const stoppedPct = r.loss_total ? Math.round((r.prevented * 100) / r.loss_total) : 0;
  return (
    <article className="panel space-y-4 p-4 sm:p-5" aria-labelledby={`t-${t.id}`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <SourceTag source={t.source === "ai" ? "ai" : "system"} label={t.source === "ai" ? "AI đề xuất" : "Thư viện thủ đoạn"} />
            <span className="font-mono text-xs text-muted">{t.id}</span>
          </div>
          <h3 id={`t-${t.id}`} className="text-base font-semibold">
            {t.name}
          </h3>
        </div>
        <span className={`chip ${v.tone}`}>{v.label}</span>
      </header>

      <p className="text-sm leading-6 text-muted">{t.rationale_vi}</p>

      <p className="num text-sm">
        Tiền nạn nhân lọt{" "}
        <strong className={r.fn_loss > 0 ? "text-fail" : "text-pass"}>{formatVnd(r.fn_loss)}</strong>
        <span className="text-muted">
          {" "}
          / {formatVnd(r.loss_total)} · ngăn được {stoppedPct}%
        </span>
      </p>

      <details className="group text-sm">
        <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 text-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
          <Icon name="chevron" className="size-3 transition-transform group-open:rotate-90" />
          Chi tiết thủ đoạn
        </summary>
        <div className="space-y-4 pt-2">
          <ul className="flex flex-wrap gap-1.5" aria-label="Tham số thủ đoạn">
            {paramChips(t.params).map((c) => (
              <li key={c} className="chip num font-normal">
                {c}
              </li>
            ))}
          </ul>

          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="well p-3">
              <dt className="label">Tiền nạn nhân lọt</dt>
              <dd className={`num mt-0.5 text-lg font-semibold ${r.fn_loss > 0 ? "text-fail" : "text-pass"}`}>{formatVnd(r.fn_loss)}</dd>
              <dd className="num text-xs text-muted">
                trên {formatVnd(r.loss_total)} · ngăn được {stoppedPct}%
              </dd>
            </div>
            <div className="well p-3">
              <dt className="label">Lệnh của nạn nhân bị giữ/chặn</dt>
              <dd className="num mt-0.5 text-lg font-semibold">
                {r.loss_stopped_count}/{r.loss_count}
              </dd>
              {r.loss_auth_biometric > 0 && <dd className="text-xs text-muted">{r.loss_auth_biometric} lệnh phải sinh trắc học</dd>}
            </div>
            <div className="well p-3">
              <dt className="label">Dòng tiền chuyển tiếp bị giữ</dt>
              <dd className="num mt-0.5 text-lg font-semibold">{formatVnd(r.mule_flow_stopped)}</dd>
              <dd className="num text-xs text-muted">trên {formatVnd(r.mule_flow_total)}</dd>
            </div>
          </dl>

          <div className="space-y-1.5">
            <p className="label">Luật khớp với giao dịch của thủ đoạn</p>
            {r.rules_fired.length === 0 ? (
              <p className="text-sm">Không luật nào khớp.</p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {r.rules_fired.map((f) => (
                  <li key={f.rule_id} className={`chip ${f.stops ? "tone-pass" : ""}`}>
                    <span className="font-mono">{f.rule_id}</span>
                    <span className="font-normal">
                      {[f.loss_tx ? `${f.loss_tx} lệnh nạn nhân` : "", f.mule_tx ? `${f.mule_tx} lệnh chuyển tiếp` : ""].filter(Boolean).join(", ")}
                      {f.stops ? " · giữ/chặn" : " · không giữ"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </details>

      {t.counter_rule_vi && (
        <div className="rounded-md border border-accent-line p-3.5">
          <p className="label flex flex-wrap items-center gap-2">
            Luật gợi ý để chặn <SourceTag source="ai" label="AI đề xuất · chưa kiểm chứng" />
          </p>
          <p className="mt-1.5 text-sm leading-6">{t.counter_rule_vi}</p>
          <Link
            href={`/s/${sid}/studio?text=${encodeURIComponent(t.counter_rule_vi)}`}
            className="btn btn-outline-accent btn-sm mt-3"
          >
            Kiểm chứng luật này ở màn Viết & kiểm luật
          </Link>
        </div>
      )}
    </article>
  );
}
