import type { ReactNode } from "react";

import { CounterexampleCard } from "@/components/CounterexampleCard";
import { GroundingLine } from "@/components/GroundingLine";
import { Icon } from "@/components/Icon";
import { VerdictBadge } from "@/components/VerdictBadge";
import { AUTH_VI, DECISION_VI, formatInt, formatVnd } from "@/lib/format";
import type { Catalog, Check, PolicyPack, VerifyReport } from "@/lib/types";

/** Tiêu đề lỗi/lưu ý bằng lời thường; mã kỹ thuật (INV-…, VC-…) chỉ hiện nhỏ bên cạnh. */
export function checkTitle(c: Check): string {
  const unknown = c.status === "UNKNOWN" ? " — Z3 không kết luận được trong thời hạn (không coi là đạt)" : "";
  switch (c.code) {
    case "VC-04":
      return `Vi phạm quy định bắt buộc${unknown}`;
    case "VC-03":
      return `Luật ${c.rule_id} không bao giờ khớp giao dịch nào${unknown}`;
    case "VC-05":
      return `Luật ${c.redundant} trùng lặp: ${c.covered_by} đã xử lý mọi giao dịch nó khớp`;
    case "VC-06":
      return `Luật ${c.rule_id} làm ${c.conflicts_with} mất tác dụng ở một số giao dịch`;
    case "VC-01":
      return "Luật sai cú pháp hoặc sai kiểu dữ liệu";
    default:
      return c.code;
  }
}

/** Mã các luật mà một lỗi/lưu ý nhắc tới. */
export function rulesOf(c: Check): string[] {
  return [...(c.blamed_rules ?? []), c.rule_id, c.redundant, c.covered_by, c.conflicts_with].filter((x): x is string => !!x);
}

/** Câu tóm tắt bằng lời thường, ghép hoàn toàn từ số liệu hệ thống tính (không dùng AI). */
function Summary({ report, errors, ownWarnings, pack }: { report: VerifyReport; errors: Check[]; ownWarnings: number; pack: PolicyPack | null }) {
  const nInv = report.checked.invariants.length;
  if (report.verdict === "UNKNOWN") {
    return <p className="text-[0.9375rem] leading-7">Z3 chưa kết luận được trong thời hạn, nên bộ luật chưa được coi là đạt.</p>;
  }
  if (errors.length === 0) {
    return (
      <p className="text-[0.9375rem] leading-7">
        Với <strong>mọi giao dịch có thể có</strong>, bộ luật đáp ứng cả {nInv} quy định bắt buộc.
        {ownWarnings > 0 && ` Có ${ownWarnings} lưu ý về luật này bên dưới; lưu ý không chặn phê duyệt.`}
      </p>
    );
  }
  const violations = errors.filter((c) => c.code === "VC-04");
  const first = violations.find((c) => c.counterexample) ?? errors[0];
  const tx = first.counterexample;
  const g = first.grounding;
  const sources = [...new Set(violations.map((c) => pack?.invariants.find((i) => i.id === c.invariant)?.source).filter(Boolean))];
  return (
    <div className="space-y-1 text-[0.9375rem] leading-7">
      <p>
        {violations.length > 0 ? (
          <>
            Bộ luật <strong>vi phạm {violations.length} quy định bắt buộc</strong>
            {sources.length > 0 && ` (${sources.join(", ")} — giả lập)`}.
          </>
        ) : (
          <>
            Bộ luật có <strong>{errors.length} lỗi</strong> cần sửa trước khi duyệt.
          </>
        )}
      </p>
      {tx && first.outcome && (
        <p>
          Ví dụ: một giao dịch <strong className="num">{formatVnd(Number(tx.amount))}</strong> vẫn được{" "}
          <strong>
            {DECISION_VI[first.outcome.decision].toLowerCase()}, {AUTH_VI[first.outcome.auth]}
          </strong>
          .
        </p>
      )}
      {g &&
        (g.tx_count > 0 ? (
          <p>
            Trong {g.days.length} ngày dữ liệu tổng hợp có{" "}
            <strong className="num">
              {formatInt(g.tx_count)} giao dịch như vậy, tổng {formatVnd(g.amount_sum)}
            </strong>
            .
          </p>
        ) : (
          <p>
            Trong {g.days.length} ngày dữ liệu chưa có giao dịch nào như vậy: chạy thử trên dữ liệu cũ sẽ không thấy lỗi này, chỉ Z3 bắt
            được.
          </p>
        ))}
    </div>
  );
}

/**
 * Báo cáo kiểm chứng (docs/07 mục 3.4): kết luận + câu tóm tắt + hành động, rồi từng lỗi/lưu ý (chỉ cái đầu mở sẵn).
 * focusRuleIds: luật đang được kiểm (vd. luật vừa viết) — lưu ý không nhắc tới luật nào trong số này được gom vào mục thu gọn.
 */
export function VerifyReportView({
  report,
  pack,
  catalog,
  actions,
  notice,
  focusRuleIds,
  onTryUnseen,
}: {
  report: VerifyReport;
  pack: PolicyPack | null;
  catalog: Catalog | null;
  actions?: ReactNode;
  /** Thông báo đặt trên cùng báo cáo (vd. "Đang dùng bản sửa #1"). */
  notice?: ReactNode;
  focusRuleIds?: string[];
  /** Khi dữ liệu cũ cũng thấy mọi lỗ hổng: mời thử câu có lỗ hổng mà dữ liệu cũ không có. */
  onTryUnseen?: () => void;
}) {
  const source = (id?: string) => pack?.invariants.find((i) => i.id === id)?.source;
  const errors = report.checks.filter((c) => c.severity === "ERROR");
  const warnings = report.checks.filter((c) => c.severity !== "ERROR");
  const related = (c: Check) => !focusRuleIds?.length || rulesOf(c).some((id) => focusRuleIds.includes(id));
  const ownWarnings = warnings.filter(related);
  const otherWarnings = warnings.filter((c) => !related(c));
  const cards = [...errors, ...ownWarnings];

  return (
    <section aria-labelledby="report-title" className="space-y-4">
      {notice}
      <div className="panel space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="space-y-2">
            <h2 id="report-title" className="section-title">
              Kết quả kiểm chứng
            </h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <VerdictBadge verdict={report.verdict} notes={ownWarnings.length} large />
              {errors.length > 0 && <span className="num text-sm text-muted">{errors.length} lỗi cần sửa</span>}
            </div>
          </div>
          <dl className="num flex gap-5 text-sm">
            <div>
              <dt className="label">Quy định bắt buộc</dt>
              <dd className="font-semibold">{report.checked.invariants.length}</dd>
            </div>
            <div>
              <dt className="label">Luật đã xét</dt>
              <dd className="font-semibold">{report.checked.rules.length}</dd>
            </div>
            <div>
              <dt className="label">Thời gian Z3</dt>
              <dd className="font-semibold">{report.ms} ms</dd>
            </div>
          </dl>
        </div>

        <div className="max-w-[72ch]">
          <Summary report={report} errors={errors} ownWarnings={ownWarnings.length} pack={pack} />
        </div>

        <DataVsProof errors={errors} onTryUnseen={onTryUnseen} />

        {actions && <div className="border-t border-line pt-4">{actions}</div>}
      </div>

      {cards.map((c, i) => (
        <CheckCard
          key={i}
          c={c}
          open={i === 0}
          catalog={catalog}
          requirement={pack?.invariants_vi?.[c.invariant ?? ""]}
          source={source(c.invariant)}
        />
      ))}

      {otherWarnings.length > 0 && (
        <details className="group panel text-sm">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 sm:px-5 [&::-webkit-details-marker]:hidden">
            <Icon name="chevron" className="size-3.5 text-muted transition-transform group-open:rotate-90" />
            <span>
              {otherWarnings.length} lưu ý sẵn có của bộ luật đang chạy{" "}
              <span className="text-muted">— không liên quan luật đang kiểm, không chặn phê duyệt</span>
            </span>
          </summary>
          <ul className="space-y-2 border-t border-line px-4 py-3 sm:px-5">
            {otherWarnings.map((c, i) => (
              <li key={i} className="leading-6">
                <span className="font-medium">{checkTitle(c)}.</span> <span className="text-muted">{c.message_vi}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/**
 * Đặt cạnh nhau: chạy thử trên dữ liệu cũ thấy được lỗ hổng nào (có giao dịch thật rơi vào vùng vi phạm)
 * và kiểm chứng hình thức thấy được lỗ hổng nào (luôn kèm một giao dịch cụ thể). Số liệu đều do hệ thống tính.
 */
function DataVsProof({ errors, onTryUnseen }: { errors: Check[]; onTryUnseen?: () => void }) {
  const holes = errors.filter((c) => c.code === "VC-04" && c.grounding);
  if (holes.length === 0) return null;
  const days = holes[0].grounding!.days.length;
  const seen = holes.filter((c) => c.grounding!.tx_count > 0);
  const missed = holes.length - seen.length;
  return (
    <div data-tour="datavsz3" className="space-y-3 border-t border-line pt-4">
      <p className="text-sm font-semibold">Chạy thử trên dữ liệu cũ so với Z3</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className={`rounded-md border p-3.5 ${missed > 0 ? "border-warn-line bg-warn-soft" : "border-line bg-sunken"}`}>
          <p className="text-[0.8125rem] text-muted">Chạy thử trên {days} ngày dữ liệu cũ (cách thường làm)</p>
          <p className="num mt-0.5 text-2xl font-bold tracking-tight">
            Thấy {seen.length}/{holes.length} lỗ hổng
          </p>
          <ul className="mt-2 space-y-1 text-[0.8125rem] leading-5">
            {holes.map((c) => (
              <li key={c.invariant} className="num">
                <span className="font-mono">{c.invariant}</span>:{" "}
                {c.grounding!.tx_count > 0 ? (
                  `${formatInt(c.grounding!.tx_count)} giao dịch trong dữ liệu`
                ) : (
                  <strong className="text-warn">0 giao dịch, bỏ sót</strong>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-md border border-line bg-sunken p-3.5">
          <p className="text-[0.8125rem] text-muted">Z3 xét mọi giao dịch có thể có</p>
          <p className="num mt-0.5 text-2xl font-bold tracking-tight">
            Thấy {holes.length}/{holes.length} lỗ hổng
          </p>
          <ul className="mt-2 space-y-1 text-[0.8125rem] leading-5">
            {holes.map((c) => (
              <li key={c.invariant} className="num">
                <span className="font-mono">{c.invariant}</span>:{" "}
                {c.counterexample ? `ví dụ giao dịch ${formatVnd(Number(c.counterexample.amount))}` : "có giao dịch vi phạm"}
              </li>
            ))}
          </ul>
        </div>
      </div>
      {missed > 0 ? (
        <p data-tour="unseen" className="max-w-[72ch] text-[0.9375rem] leading-7">
          <strong>{missed} lỗ hổng chưa từng xảy ra trong dữ liệu cũ, nên chạy thử trên dữ liệu không báo.</strong> Kẻ gian vẫn có thể tạo
          ra đúng giao dịch đó; chỉ Z3 bắt được trước khi bật luật.
        </p>
      ) : (
        onTryUnseen && (
          <p className="max-w-[72ch] text-sm leading-6 text-muted">
            Lần này dữ liệu cũ cũng có giao dịch rơi vào lỗ hổng, nên chạy thử thường cũng thấy.{" "}
            <button type="button" data-tour="part2" onClick={onTryUnseen} className="link font-medium">
              Thử Demo 1 phần 2
            </button>{" "}
            để xem lỗ hổng mà dữ liệu cũ không có.
          </p>
        )
      )}
    </div>
  );
}

function CheckCard({
  c,
  open,
  catalog,
  requirement,
  source,
}: {
  c: Check;
  open: boolean;
  catalog: Catalog | null;
  requirement?: string;
  source?: string;
}) {
  const err = c.severity === "ERROR";
  const showMessage = !(c.code === "VC-04" && requirement);
  return (
    <details open={open} className={`group panel overflow-hidden ${err ? "border-fail-line" : "border-warn-line"}`}>
      <summary
        className={`flex cursor-pointer list-none items-start gap-2.5 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden ${
          err ? "bg-fail-soft" : "bg-warn-soft"
        }`}
      >
        <Icon
          name="chevron"
          className={`mt-1 size-3.5 transition-transform group-open:rotate-90 ${err ? "text-fail" : "text-warn"}`}
        />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className={`font-semibold leading-6 ${err ? "text-fail" : "text-warn"}`}>
              {err ? "" : "Lưu ý: "}
              {checkTitle(c)}
            </span>
            {c.code === "VC-04" && c.invariant && <span className="font-mono text-xs text-muted">{c.invariant}</span>}
          </span>
          {c.code === "VC-04" && requirement && <span className="block max-w-[80ch] text-sm leading-6">{requirement}</span>}
          {c.code === "VC-04" && source && <span className="block text-[0.8125rem] text-muted">Nguồn: {source} (giả lập)</span>}
        </span>
      </summary>
      <div className={`space-y-4 border-t p-4 sm:p-5 ${err ? "border-fail-line" : "border-warn-line"}`}>
        {showMessage && <p className="max-w-[75ch] text-sm leading-6">{c.message_vi}</p>}
        {c.conflicting_conditions_vi && (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {c.conflicting_conditions_vi.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        )}
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          {c.counterexample && (
            <div data-tour={open ? "cex" : undefined}>
              <CounterexampleCard check={c} catalog={catalog} />
            </div>
          )}
          {(c.grounding || (c.blamed_rules && c.blamed_rules.length > 0)) && (
            <div className="space-y-4">
              {c.grounding && <GroundingLine g={c.grounding} />}
              {c.blamed_rules && c.blamed_rules.length > 0 && (
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted">Luật gây lỗi</span>
                  {c.blamed_rules.map((id) => (
                    <span key={id} className="chip tone-fail font-mono font-semibold">
                      {id}
                    </span>
                  ))}
                </p>
              )}
            </div>
          )}
        </div>
        {c.path && <p className="font-mono text-xs text-muted">{c.path}</p>}
      </div>
    </details>
  );
}
