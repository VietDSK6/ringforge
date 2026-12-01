"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { Callout } from "@/components/Callout";
import { DatasetUpload } from "@/components/DatasetUpload";
import { Icon } from "@/components/Icon";
import { ImportExport } from "@/components/ImportExport";
import { RuleSentence } from "@/components/RuleSentence";
import { SopImport } from "@/components/SopImport";
import { VerdictBadge } from "@/components/VerdictBadge";
import { ApiError, api } from "@/lib/api";
import { KIND_VI, STATUS_VI } from "@/lib/format";
import type { Rule, VerifyReport } from "@/lib/types";

/** Workspace: bộ luật của phiên + trạng thái kiểm chứng toàn bộ (docs/07 mục 3.2). */
export function PoliciesView() {
  const { sid } = useParams<{ sid: string }>();
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [report, setReport] = useState<VerifyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0); // tăng sau khi nhập bộ luật để tải lại
  const reload = () => {
    setReport(null);
    setVersion((v) => v + 1);
  };

  // Danh sách luật hiện ngay; kiểm chứng toàn bộ (chậm hơn trên máy chủ miễn phí) chạy song song và điền sau.
  useEffect(() => {
    let alive = true;
    api
      .rules(sid)
      .then((r) => alive && setRules(r.rules))
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : "Không tải được bộ luật."));
    api
      .verify(sid, [])
      .then((v) => alive && setReport(v))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [sid, version]);

  if (error) {
    return (
      <Callout tone="fail" role="alert" title="Không tải được bộ luật">
        <p>{error}</p>
        <Link href="/" className="link">
          Về trang đầu
        </Link>
      </Callout>
    );
  }

  const failed = report?.checks.filter((c) => c.code === "VC-04").map((c) => c.invariant) ?? [];
  const nInv = report?.checked.invariants.length ?? 0;
  const redundant = report?.checks.filter((c) => c.code === "VC-05").map((c) => c.redundant) ?? [];
  const conflicts = report?.checks.filter((c) => c.code === "VC-06").length ?? 0;
  const dead = report?.checks.filter((c) => c.code === "VC-03" && c.severity !== "ERROR").length ?? 0;
  const warnText = [
    redundant.length ? `${redundant.length} luật trùng lặp (${redundant.join(", ")})` : "",
    conflicts ? `${conflicts} luật miễn xác thực làm luật khác mất tác dụng` : "",
    dead ? `${dead} luật không bao giờ khớp` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const nWarn = report?.checks.filter((c) => c.severity === "WARN").length ?? 0;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">Bộ luật</h1>
          <p className="page-lede">Luật đang chạy và luật nháp trong sandbox của bạn.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ImportExport sid={sid} onImported={reload} />
          <Link href={`/s/${sid}/studio`} className="btn btn-primary">
            Thêm luật bằng lời
          </Link>
        </div>
      </header>

      <div
        role="status"
        className="panel flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5"
      >
        {report ? (
          <>
            <VerdictBadge verdict={report.verdict} notes={nWarn} />
            <span className="text-sm leading-6">
              {failed.length === 0 && report.verdict !== "UNKNOWN"
                ? `Bộ luật đáp ứng cả ${nInv} quy định bắt buộc.${warnText ? ` Lưu ý: ${warnText}.` : ""}`
                : report.verdict === "UNKNOWN"
                  ? "Không kết luận được trong thời hạn — không coi là đạt."
                  : `Vi phạm: ${failed.join(", ")}.`}
            </span>
            <span className="num text-xs text-muted sm:ml-auto">Kiểm bằng Z3 trong {report.ms} ms</span>
          </>
        ) : (
          <span className="flex items-center gap-2 text-sm text-muted">
            <span aria-hidden className="size-3.5 animate-spin rounded-full border-2 border-accent border-t-transparent" />
            Đang kiểm chứng bộ luật…
          </span>
        )}
      </div>

      <div tabIndex={0} role="region" aria-labelledby="rules-caption" className="table-wrap">
        <table className="data-table min-w-[760px]">
          <caption id="rules-caption" className="sr-only">
            Danh sách luật
          </caption>
          <thead>
            <tr>
              <th scope="col" className="w-32">ID</th>
              <th scope="col">Luật</th>
              <th scope="col" className="w-28">Loại</th>
              <th scope="col" className="w-32">Trạng thái</th>
              <th scope="col" className="w-24">
                <span className="sr-only">Thao tác</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rules === null && (
              <tr>
                <td colSpan={5} className="py-8 text-center text-muted">
                  Đang tải…
                </td>
              </tr>
            )}
            {rules?.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5 font-mono font-semibold">
                    {r.id}
                    {r.locked && (
                      <span title="Luật pháp lý bị khóa: chỉ đổi qua bộ quy định" className="text-muted">
                        <Icon name="lock" className="size-3.5" />
                        <span className="sr-only">Luật pháp lý bị khóa: chỉ đổi qua bộ quy định</span>
                      </span>
                    )}
                  </span>
                </td>
                <td className="max-w-[60ch]">
                  <p className="font-medium">{r.name}</p>
                  {r.render && <RuleRow render={r.render} />}
                </td>
                <td className="whitespace-nowrap">
                  <span className={`chip text-xs ${r.kind === "REGULATORY" ? "tone-accent" : "text-muted"}`}>{KIND_VI[r.kind]}</span>
                </td>
                <td className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-2 text-sm">
                    <span
                      aria-hidden
                      className={`size-2 rounded-full ${r.status === "ACTIVE" ? "bg-pass" : r.status === "RETIRED" ? "bg-line-strong" : "bg-warn"}`}
                    />
                    {STATUS_VI[r.status]}
                  </span>
                </td>
                <td className="whitespace-nowrap text-right">
                  {r.locked ? (
                    <span className="text-xs text-muted">Bị khóa</span>
                  ) : (
                    <Link href={`/s/${sid}/studio?rule=${encodeURIComponent(r.id)}`} className="btn btn-ghost btn-sm">
                      Kiểm lại
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section aria-labelledby="tools-title" className="space-y-3">
        <h2 id="tools-title" className="section-title">
          Công cụ khác
        </h2>
        <SopImport sid={sid} onSaved={reload} />
        <DatasetUpload sid={sid} />
      </section>
    </div>
  );
}

/** Câu luật thu về một dòng; bấm "Xem đủ" để đọc hết (bảng luật không thành một bức tường chữ). */
function RuleRow({ render }: { render: NonNullable<Rule["render"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-0.5 text-muted">
      <RuleSentence render={render} compact className={open ? "" : "line-clamp-1"} />
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-xs text-muted underline-offset-2 hover:text-foreground hover:underline">
        {open ? "Thu gọn" : "Xem đủ"}
      </button>
    </div>
  );
}
