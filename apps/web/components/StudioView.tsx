"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { AutoPlay } from "@/components/AutoPlay";
import { Busy, Spinner } from "@/components/Busy";
import { Callout } from "@/components/Callout";
import { STRATEGY_VI } from "@/components/CandidateCard";
import { GuidedTour, type TourStep } from "@/components/GuidedTour";
import { RepairPanel } from "@/components/RepairPanel";
import { RuleSentence } from "@/components/RuleSentence";
import { type Source, SourceTag } from "@/components/SourceTag";
import { VerifyReportView } from "@/components/VerifyReportView";
import { ApiError, api } from "@/lib/api";
import { KIND_VI } from "@/lib/format";
import type { Catalog, CompileResult, PolicyPack, RepairCandidate, RepairResponse, Rule, VerifyReport } from "@/lib/types";

const DEMO1 =
  "Để giảm phiền hà cho khách thân thiết: tài khoản trên 1 năm, chuyển cho người nhận quen thì không cần xác thực thêm.";

// Demo 1, phần 2: lỗ hổng mà dữ liệu cũ không có giao dịch nào rơi vào (cache AI ghi sẵn, có test so khớp).
const DEMO1_PART2 = "Thanh toán QR cho merchant đã xác minh thì miễn xác thực thêm.";
const AUTO_TEXTS: [string, string] = [DEMO1, DEMO1_PART2];
const SAMPLE_TAG: Record<string, string> = { [DEMO1]: "Demo 1", [DEMO1_PART2]: "Demo 1 · phần 2" };

const SUGGESTIONS = [
  "Tài khoản mới dưới 7 ngày nhận tiền từ 5 người trong 1 giờ rồi chuyển đi gần hết thì giữ lại 2 phút.",
  "Chuyển tiền từ 5 triệu trở lên lúc nửa đêm cho tài khoản nhận mới mở dưới 3 ngày thì gắn cờ giám sát.",
  "Thanh toán QR cho merchant đã xác minh dưới 500 nghìn thì miễn xác thực thêm.",
];

// Mẫu để viết luật bằng JSON khi AI không khả dụng (do người viết, không phải kết quả AI).
const JSON_TEMPLATE = {
  id: "DRAFT-0001",
  name: "Luật viết tay",
  kind: "FRICTION",
  status: "CANDIDATE",
  when: {
    all: [
      { field: "sender_account_age_days", op: ">", value: 365 },
      { field: "receiver_is_familiar", op: "==", value: true },
    ],
  },
  then: { exempt_auth: true },
};

// Mỗi bước một câu ≤ 15 từ (docs/07 mục 4). Phần 1: luật khách thân thiết; phần 2: lỗ hổng dữ liệu cũ không có.
const TOUR: TourStep[] = [
  { target: "req", text: "Câu Demo 1 đã điền sẵn; bạn có thể sửa câu chữ.", placement: "right" },
  { target: "compile", text: "Bấm Biên dịch: AI chuyển câu thành luật có cấu trúc.", advanceOn: "click", placement: "right" },
  {
    target: "verify",
    text: "Bấm Kiểm chứng: Z3 xét mọi giao dịch có thể có.",
    advanceOn: "click",
    waiting: "Chờ luật biên dịch xong (AI tắt thì dùng mẫu JSON).",
  },
  { target: "cex", text: "Một giao dịch cụ thể lọt qua sinh trắc học, trái quy định.", waiting: "Chờ kết quả kiểm chứng…" },
  { target: "repair", text: "Bấm Sửa bằng AI: mọi bản sửa đều được kiểm chứng lại.", advanceOn: "click" },
  {
    target: "candidates",
    text: "Mọi bản sửa đã qua kiểm chứng; bấm Dùng bản này ở một bản.",
    advanceOn: "click",
    waiting: "AI đang đề xuất bản sửa (thường 15–40 giây)…",
    placement: "corner",
  },
  {
    target: "part2",
    text: "Phần 2: một luật QR nghe rất an toàn. Bấm Thử phần 2.",
    advanceOn: "click",
    waiting: "Chờ kết quả kiểm chứng…",
  },
  {
    target: "unseen",
    text: "Lỗ hổng này không có trong dữ liệu cũ; Z3 vẫn tìm ra.",
    waiting: "Bấm Biên dịch, rồi Kiểm chứng…",
  },
];

type Phase = "idle" | "compiling" | "compiled" | "verifying" | "done" | "repairing";

function withoutRender(rule: Rule): Omit<Rule, "render"> {
  const { render: _render, ...rest } = rule;
  void _render;
  return rest;
}

export function StudioView() {
  const { sid } = useParams<{ sid: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const auto = search.get("auto") === "1";
  // ?rule= : mở một luật có sẵn từ màn Bộ luật để kiểm chứng lại / sửa.
  const ruleParam = search.get("rule");
  // ?text= : câu luật mang sang từ màn khác (ví dụ luật gợi ý của red team) — vẫn phải biên dịch và kiểm chứng như thường.
  const [text, setText] = useState(() => (search.get("demo") === "1" ? DEMO1 : (search.get("text") ?? "").slice(0, 1000)));
  const [phase, setPhase] = useState<Phase>("idle");
  const [compiled, setCompiled] = useState<CompileResult | null>(null);
  const [rule, setRule] = useState<Rule | null>(null);
  const [jsonText, setJsonText] = useState("");
  const [jsonDirty, setJsonDirty] = useState(false);
  const [manual, setManual] = useState(false);
  const [report, setReport] = useState<VerifyReport | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [pack, setPack] = useState<PolicyPack | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [verified, setVerified] = useState<Record<string, unknown>[]>([]);
  const [repair, setRepair] = useState<RepairResponse | null>(null);
  const [used, setUsed] = useState<RepairCandidate | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  const repairRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    api.pack(sid).then(setPack).catch(() => undefined);
    api.catalog().then(setCatalog).catch(() => undefined);
  }, [sid]);

  useEffect(() => {
    if (!ruleParam) return;
    let alive = true;
    api
      .rules(sid)
      .then(({ rules }) => {
        const r = rules.find((x) => x.id === ruleParam);
        if (!alive) return;
        if (!r) {
          setError(`Không tìm thấy luật ${ruleParam} trong bộ luật của phiên.`);
          return;
        }
        setRule(r);
        setJsonText(JSON.stringify(withoutRender(r), null, 2));
        setJsonDirty(false);
        setOpened(r.id);
        setPhase("compiled");
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : "Không tải được luật."));
    return () => {
      alive = false;
    };
  }, [sid, ruleParam]);

  function startManualJson(message: string | null) {
    setBanner(message);
    setManual(true);
    setRule(null);
    setCompiled(null);
    setOpened(null);
    setJsonText(JSON.stringify(JSON_TEMPLATE, null, 2));
    setJsonDirty(true);
    setPhase("compiled");
  }

  async function onCompile(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) {
      setInputError("Nhập yêu cầu luật, hoặc bấm chọn một câu mẫu bên dưới.");
      inputRef.current?.focus();
      return;
    }
    setInputError(null);
    setPhase("compiling");
    setError(null);
    setBanner(null);
    setReport(null);
    setRepair(null);
    setUsed(null);
    setSavedNote(null);
    setManual(false);
    setOpened(null);
    try {
      const res = await api.compile(sid, text);
      setCompiled(res);
      setRule(res.rule);
      setJsonText(res.rule ? JSON.stringify(withoutRender(res.rule), null, 2) : "");
      setJsonDirty(false);
      setPhase("compiled");
    } catch (err) {
      if (err instanceof ApiError && (err.code === "LLM_UNAVAILABLE" || err.code === "LLM_QUOTA")) {
        startManualJson(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : "Biên dịch thất bại.");
        setPhase("idle");
      }
    }
  }

  async function verifyRules(bodies: Record<string, unknown>[]) {
    setError(null);
    setSavedNote(null);
    setPhase("verifying");
    try {
      const rep = await api.verify(sid, bodies);
      setReport(rep);
      setVerified(bodies);
      setPhase("done");
      // Đưa người dùng tới kết luận: cuộn tới đầu báo cáo rồi chuyển focus (không để focus tự cuộn tới giữa chừng).
      requestAnimationFrame(() => {
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        reportRef.current?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
        reportRef.current?.focus({ preventScroll: true });
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Kiểm chứng thất bại.");
      setPhase("compiled");
    }
  }

  async function onVerify() {
    let body: Record<string, unknown>;
    try {
      body = jsonDirty || !rule ? JSON.parse(jsonText) : withoutRender(rule);
    } catch {
      setError("JSON không hợp lệ — kiểm tra lại dấu ngoặc, dấu phẩy.");
      return;
    }
    setRepair(null);
    setUsed(null);
    await verifyRules([body]);
  }

  async function onRepair() {
    if (verified.length === 0) return;
    setError(null);
    setPhase("repairing");
    try {
      setRepair(await api.repair(sid, verified[0]));
      requestAnimationFrame(() => repairRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tạo được bản sửa.");
    } finally {
      setPhase("done");
    }
  }

  async function onUse(c: RepairCandidate) {
    const [first] = c.rules;
    setRule(first);
    setManual(false);
    setJsonText(JSON.stringify(withoutRender(first), null, 2));
    setJsonDirty(false);
    setUsed(c);
    await verifyRules(c.rules.map((r) => withoutRender(r) as unknown as Record<string, unknown>));
  }

  async function onSave() {
    try {
      const results = await Promise.all(verified.map((r) => api.saveRule(sid, r)));
      const ids = results.filter((r) => r.saved && r.rule).map((r) => `${r.rule!.id} v${r.rule!.version}`);
      setSavedNote(
        ids.length
          ? { ok: true, text: `Đã lưu ${ids.join(", ")} vào Bộ luật dưới dạng nháp (chưa bật). Muốn bật luật: bấm Gửi duyệt.` }
          : { ok: false, text: "Không lưu được luật." },
      );
    } catch (err) {
      setSavedNote({ ok: false, text: err instanceof ApiError ? err.message : "Không lưu được luật." });
    }
  }

  async function onChangeSet() {
    setSending(true);
    try {
      const cs = await api.createChangeSet(
        sid,
        verified.map((r) => ({ rule: r })),
        text ? `Tạo từ màn Viết & kiểm luật: “${text.slice(0, 200)}”` : "Tạo từ màn Viết & kiểm luật",
      );
      router.push(`/s/${sid}/review?cs=${cs.id}`);
    } catch (err) {
      setSavedNote({ ok: false, text: err instanceof ApiError ? err.message : "Không tạo được đề xuất thay đổi." });
      setSending(false);
    }
  }

  function tryPart2() {
    setText(DEMO1_PART2);
    setInputError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-tour="compile"]')?.focus({ preventScroll: true }));
  }

  const nInv = pack?.invariants.length ?? 3;
  const busy = phase === "verifying" || phase === "compiling" || phase === "repairing";
  const canVerify = (rule !== null || manual) && !busy;
  const draftId = verified[0]?.id;
  const blamed = report?.checks.some((c) => c.code === "VC-04" && c.blamed_rules?.includes(String(draftId))) ?? false;
  const passed = report !== null && (report.verdict === "PASS" || report.verdict === "PASS_WITH_WARNINGS");

  const done = [text.trim() !== "" || opened !== null, rule !== null || manual, report !== null, repair !== null || passed];
  const running = phase === "compiling" ? 1 : phase === "verifying" ? 2 : phase === "repairing" ? 3 : -1;
  const current = running >= 0 ? running : done.indexOf(false);

  const notice = used ? (
    <Callout tone={passed ? "pass" : "warn"} role="status" title={`Đang dùng bản sửa #${used.rank} · ${STRATEGY_VI[used.strategy]}`}>
      <p>
        Luật đã được thay bằng bản sửa và kiểm chứng lại toàn bộ bộ luật.{" "}
        {passed ? "Bước tiếp: bấm Gửi duyệt để người duyệt xem và bật luật." : "Bản này vẫn chưa đạt; thử bản sửa khác bên dưới."}
      </p>
      {passed && text !== DEMO1_PART2 && (
        <p>
          Trong Demo 1 còn phần 2: một luật nghe rất an toàn nhưng có lỗ hổng mà dữ liệu cũ không có.{" "}
          <button type="button" data-tour="part2" onClick={tryPart2} className="link font-medium">
            Thử phần 2
          </button>
        </p>
      )}
    </Callout>
  ) : opened ? (
    <Callout tone="info" role="status" title={`Kiểm chứng lại luật ${opened} từ Bộ luật`}>
      <p>Kết quả xét cả bộ luật đang chạy, với luật {opened} theo nội dung ở trên.</p>
    </Callout>
  ) : null;

  return (
    <div className="space-y-6">
      <GuidedTour id="demo1" steps={TOUR} enabled={search.get("demo") === "1" && !auto} />
      <AutoPlay enabled={auto} sid={sid} texts={AUTO_TEXTS} setText={setText} report={report} />
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <h1 className="page-title">Viết & kiểm luật</h1>
          <p className="page-lede">
            Viết luật bằng tiếng Việt → AI chuyển thành luật có cấu trúc → Z3 (bộ chứng minh toán học) kiểm luật với các quy định bắt buộc.
          </p>
        </div>
        <Stepper steps={["Viết yêu cầu", "Biên dịch", "Kiểm chứng", "Sửa & gửi duyệt"]} done={done} current={current} running={running >= 0} />
      </header>

      {banner && (
        <Callout tone="warn" role="alert">
          {banner}
        </Callout>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        {/* Cột trái: yêu cầu tiếng Việt */}
        <section aria-labelledby="req-title" className="panel">
          <form onSubmit={onCompile} noValidate className="space-y-3 p-4 sm:p-5">
            <label id="req-title" htmlFor="requirement" className="section-title block">
              Yêu cầu luật (tiếng Việt)
            </label>
            <textarea
              ref={inputRef}
              id="requirement"
              data-tour="req"
              name="requirement"
              rows={5}
              maxLength={1000}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (e.target.value.trim()) setInputError(null);
              }}
              placeholder="Mô tả điều kiện (số tiền, kênh, giờ, tài khoản…) và hành động (giữ lại, chặn, yêu cầu xác thực…). Hoặc chọn một câu mẫu bên dưới."
              aria-describedby="req-help"
              aria-invalid={inputError ? true : undefined}
              aria-errormessage={inputError ? "req-error" : undefined}
              className="field resize-y leading-7"
            />
            {inputError && (
              <p id="req-error" role="alert" className="text-sm font-medium text-fail">
                {inputError}
              </p>
            )}
            <p id="req-help" className="text-[0.8125rem] text-muted">
              Tối đa 1.000 ký tự. AI chỉ đề xuất luật; kết luận đạt hay không do Z3 tính.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button type="submit" data-tour="compile" disabled={busy} className="btn btn-primary">
                {phase === "compiling" && <Spinner />}
                {phase === "compiling" ? "Đang biên dịch…" : "Biên dịch"}
              </button>
              <button type="button" onClick={() => startManualJson(null)} disabled={busy} className="btn btn-ghost btn-sm">
                Hoặc viết luật bằng JSON
              </button>
            </div>
          </form>

          <div className="border-t border-line p-4 sm:p-5">
            <p className="label mb-2">Câu mẫu (bấm để điền)</p>
            <ul className="-mx-2 space-y-0.5">
              {[DEMO1, DEMO1_PART2, ...SUGGESTIONS].map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => {
                      setText(s);
                      setInputError(null);
                    }}
                    aria-pressed={text === s}
                    className={`block w-full rounded-md px-2 py-2 text-left text-sm leading-6 ${
                      text === s ? "bg-sunken font-medium text-foreground" : "text-muted hover:bg-sunken hover:text-foreground"
                    }`}
                  >
                    {SAMPLE_TAG[s] && <span className="mr-2 font-mono text-xs font-semibold text-accent">{SAMPLE_TAG[s]}</span>}
                    <span>{s}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Cột phải: thẻ luật */}
        <section aria-labelledby="rule-title" className="space-y-3">
          <h2 id="rule-title" className="sr-only">
            Luật sau biên dịch
          </h2>
          {phase === "compiling" && <Busy label="AI đang biên dịch câu thành luật…" hint="thường 5–20 giây" />}
          {error && (
            <Callout tone="fail" role="alert">
              {error}
            </Callout>
          )}
          {phase === "idle" && !error && !ruleParam && (
            <div className="empty p-5">
              <p className="max-w-md">
                Luật sau khi biên dịch sẽ hiện ở đây, kèm cách AI hiểu câu của bạn để bạn kiểm tra trước khi kiểm chứng.
              </p>
            </div>
          )}
          {compiled && compiled.status !== "OK" && <CompileNotice result={compiled} />}
          {(rule || manual) && (
            <RuleCard
              key={`${rule?.id}-${rule?.version}-${manual}-${used?.rank ?? ""}`}
              rule={rule}
              compiled={used || opened ? null : compiled}
              manual={manual}
              jsonText={jsonText}
              jsonDirty={jsonDirty}
              onJsonChange={(v) => {
                setJsonText(v);
                setJsonDirty(true);
              }}
            />
          )}
          {(rule || manual) && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={onVerify}
                data-tour="verify"
                disabled={!canVerify}
                className="btn btn-primary min-h-14 w-full text-lg font-semibold"
              >
                {phase === "verifying" && <Spinner />}
                {phase === "verifying" ? "Đang kiểm chứng…" : report ? "Kiểm chứng lại" : "Kiểm chứng"}
              </button>
              {phase === "verifying" ? (
                <Busy label={`Z3 đang kiểm luật với ${nInv} quy định bắt buộc…`} hint="thường dưới 5 giây" />
              ) : (
                !report && (
                  <p className="text-[0.8125rem] text-muted">
                    Z3 xét mọi giao dịch có thể có, không chỉ dữ liệu cũ; có lỗ hổng thì chỉ ra một giao dịch cụ thể.
                  </p>
                )
              )}
            </div>
          )}
        </section>
      </div>

      {report && (
        <div ref={reportRef} tabIndex={-1} className="scroll-mt-16 outline-none">
          <VerifyReportView
            report={report}
            focusRuleIds={verified.map((r) => String(r.id))}
            pack={pack}
            catalog={catalog}
            notice={notice}
            onTryUnseen={text !== DEMO1_PART2 ? tryPart2 : undefined}
            actions={
              <ReportActions
                blamed={blamed}
                passed={passed}
                phase={phase}
                sending={sending}
                hasRepair={repair !== null}
                unchanged={opened !== null && !jsonDirty && !used}
                onRepair={onRepair}
                onSave={onSave}
                onChangeSet={onChangeSet}
                savedNote={savedNote}
              />
            }
          />
        </div>
      )}

      {repair && (
        <div ref={repairRef} className="scroll-mt-16">
          <RepairPanel data={repair} onUse={onUse} busy={busy} usedRank={used ? `${used.source}-${used.rank}` : null} />
        </div>
      )}
    </div>
  );
}

/** Hành động sau kiểm chứng: một nút chính theo tình huống, nút phụ nhỏ hơn và có giải thích. */
function ReportActions({
  blamed,
  passed,
  phase,
  sending,
  hasRepair,
  unchanged,
  onRepair,
  onSave,
  onChangeSet,
  savedNote,
}: {
  blamed: boolean;
  passed: boolean;
  phase: Phase;
  sending: boolean;
  hasRepair: boolean;
  /** Luật mở từ Bộ luật mà chưa sửa gì: không có gì để gửi duyệt. */
  unchanged: boolean;
  onRepair: () => void;
  onSave: () => void;
  onChangeSet: () => void;
  savedNote: { ok: boolean; text: string } | null;
}) {
  const busy = phase === "repairing" || phase === "verifying" || phase === "compiling";
  return (
    <div className="space-y-3">
      {passed && unchanged ? (
        <p className="text-sm text-muted">
          Luật đang chạy đúng như trong Bộ luật. Muốn thay đổi: sửa ở tab JSON phía trên, bấm Kiểm chứng lại rồi gửi duyệt.
        </p>
      ) : passed ? (
        <>
          <p className="text-sm font-semibold">Bước tiếp theo</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={onChangeSet} disabled={busy || sending} className="btn btn-primary btn-lg">
              {sending && <Spinner />}
              Gửi duyệt
            </button>
            <button type="button" onClick={onSave} disabled={busy} className="btn btn-ghost">
              Chỉ lưu nháp vào Bộ luật
            </button>
          </div>
          <p className="max-w-[72ch] text-[0.8125rem] leading-5 text-muted">
            Gửi duyệt: người duyệt xem kết quả kiểm chứng, tổn thất trên dữ liệu rồi bấm phê duyệt để bật luật. Lưu nháp: luật nằm trong
            Bộ luật nhưng chưa chạy.
          </p>
        </>
      ) : (
        <>
          {blamed && <p className="text-sm font-semibold">Bước tiếp theo: sửa luật cho đạt quy định</p>}
          <div className="flex flex-wrap items-center gap-3">
            {blamed && (
              <button type="button" onClick={onRepair} data-tour="repair" disabled={busy} className="btn btn-primary btn-lg">
                {phase === "repairing" && <Spinner />}
                {phase === "repairing" ? "Đang sửa…" : hasRepair ? "Đề xuất lại bản sửa" : "Sửa bằng AI"}
              </button>
            )}
            <button type="button" onClick={onChangeSet} disabled={busy || sending} className="btn btn-ghost">
              Vẫn gửi duyệt (sẽ không phê duyệt được)
            </button>
          </div>
          {phase === "repairing" && (
            <Busy
              label="AI đang đề xuất bản sửa; hệ thống kiểm chứng lại và tính tổn thất từng bản…"
              hint="thường 15–40 giây"
            />
          )}
        </>
      )}
      {savedNote && (
        <p role="status" className={`text-sm ${savedNote.ok ? "text-pass" : "text-fail"}`}>
          {savedNote.text}
        </p>
      )}
    </div>
  );
}

/** Tiến trình pipeline của Studio: viết → biên dịch → kiểm chứng → sửa. */
function Stepper({ steps, done, current, running }: { steps: string[]; done: boolean[]; current: number; running: boolean }) {
  return (
    <ol aria-label="Tiến trình" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem]">
      {steps.map((s, i) => {
        const isCurrent = i === current;
        const isDone = done[i] && !isCurrent;
        return (
          <li
            key={s}
            aria-current={isCurrent ? "step" : undefined}
            className={`flex items-baseline gap-1.5 border-b-2 pb-1 ${
              isCurrent ? "border-foreground font-semibold text-foreground" : isDone ? "border-transparent text-foreground" : "border-transparent text-faint"
            } ${isCurrent && running ? "animate-pulse" : ""}`}
          >
            <span className={`num ${isDone ? "text-pass" : ""}`}>{isDone ? "✓" : `${i + 1}.`}</span>
            {s}
            <span className="sr-only">{isDone ? " (xong)" : isCurrent ? " (bước hiện tại)" : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}

function CompileNotice({ result }: { result: CompileResult }) {
  if (result.status === "OUT_OF_SCOPE") {
    return (
      <Callout tone="info">
        Mình chưa hiểu đây là luật rủi ro giao dịch. Thử mô tả điều kiện (số tiền, kênh, thời gian, tài khoản…) và hành động (giữ lại,
        chặn, yêu cầu xác thực…), ví dụ: “{SUGGESTIONS[0]}”
      </Callout>
    );
  }
  if (result.status === "NEEDS_CLARIFICATION") {
    return (
      <Callout tone="warn" title="Cần làm rõ:">
        <ul className="list-disc pl-5">
          {result.clarifying_questions.map((q) => (
            <li key={q}>{q}</li>
          ))}
        </ul>
        <p>Viết lại câu cho rõ rồi bấm Biên dịch lần nữa.</p>
      </Callout>
    );
  }
  return (
    <Callout tone="fail" title="AI chưa tạo được luật hợp lệ sau 2 lần thử:">
      <ul className="list-disc pl-5">
        {result.errors.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
      <p>Bạn có thể viết lại câu cho rõ hơn, hoặc viết luật bằng JSON.</p>
    </Callout>
  );
}

function RuleCard({
  rule,
  compiled,
  manual,
  jsonText,
  jsonDirty,
  onJsonChange,
}: {
  rule: Rule | null;
  compiled: CompileResult | null;
  manual: boolean;
  jsonText: string;
  jsonDirty: boolean;
  onJsonChange: (v: string) => void;
}) {
  const [tab, setTab] = useState<"sentence" | "json">(manual ? "json" : "sentence");
  const id = useId();
  const tabs = [
    { key: "sentence" as const, label: "Câu tiếng Việt" },
    { key: "json" as const, label: "JSON" },
  ];

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next = tab === "sentence" ? "json" : "sentence";
    const target = e.key === "Home" ? "sentence" : e.key === "End" ? "json" : next;
    setTab(target);
    document.getElementById(`${id}-${target}-tab`)?.focus();
  }

  const by = rule?.provenance?.created_by;
  const source: { kind: Source; label: string } = manual
    ? { kind: "human", label: "Người viết (JSON)" }
    : by === "det_repair"
      ? { kind: "det", label: "Sửa tự động (không dùng AI)" }
      : by === "ai_repair"
        ? { kind: "ai", label: "AI sửa" }
        : by === "human"
          ? { kind: "human", label: "Người viết" }
          : compiled?.source === "cache"
            ? { kind: "cache", label: "AI · kết quả đã lưu" }
            : { kind: "ai", label: "AI đề xuất" };

  return (
    <article className="panel">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 sm:px-5">
        {rule && <span className="font-mono text-sm font-semibold">{rule.id}</span>}
        {rule && <span className="font-semibold">{rule.name}</span>}
        {rule && <span className="chip text-muted">{KIND_VI[rule.kind]}</span>}
        <SourceTag source={source.kind} label={source.label} className="ml-auto" />
      </header>

      <div role="tablist" aria-label="Cách xem luật" className="mt-3 flex gap-5 border-b border-line px-4 sm:px-5">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`${id}-${t.key}-tab`}
            aria-selected={tab === t.key}
            tabIndex={tab === t.key ? 0 : -1}
            onClick={() => setTab(t.key)}
            onKeyDown={onTabKey}
            className={`min-h-11 text-sm font-medium ${tab === t.key ? "" : "text-muted hover:text-foreground"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" aria-labelledby={`${id}-sentence-tab`} hidden={tab !== "sentence"} className="p-4 sm:p-5">
        <div className="space-y-4">
          {rule?.render ? (
            <RuleSentence render={rule.render} />
          ) : (
            <p className="text-sm text-muted">
              Luật viết bằng JSON (mẫu điền sẵn do người viết cho câu Demo 1, không phải kết quả AI) — câu tiếng Việt sẽ hiện trong kết quả
              kiểm chứng.
            </p>
          )}
          {jsonDirty && rule && (
            <p className="flex items-center gap-2 text-[0.8125rem] text-warn">
              JSON đã được sửa; bản sửa sẽ được dùng khi kiểm chứng.
            </p>
          )}
          {compiled && compiled.assumptions.length > 0 && (
            <div className="border-t border-line pt-4">
              <p className="label">AI đã hiểu câu của bạn như sau</p>
              <p className="mb-2 text-[0.8125rem] text-muted">Hiểu sai thì sửa câu bên trái rồi biên dịch lại, hoặc sửa ở tab JSON.</p>
              <ul className="flex flex-wrap gap-2">
                {compiled.assumptions.map((a) => (
                  <li key={a.phrase} className="rounded-md border border-warn-line bg-warn-soft px-2.5 py-1 text-[0.8125rem] leading-5">
                    <span className="font-semibold">“{a.phrase}”</span> = {a.interpretation}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {compiled && compiled.unsupported_parts.length > 0 && (
            <Callout tone="warn" title="Phần chưa biểu diễn được:">
              <ul className="list-disc pl-5">
                {compiled.unsupported_parts.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </Callout>
          )}
        </div>
      </div>

      <div role="tabpanel" aria-labelledby={`${id}-json-tab`} hidden={tab !== "json"} className="p-4 sm:p-5">
        <label htmlFor={`${id}-json`} className="sr-only">
          Luật dạng JSON
        </label>
        <textarea
          id={`${id}-json`}
          value={jsonText}
          onChange={(e) => onJsonChange(e.target.value)}
          rows={14}
          spellCheck={false}
          className="field field-mono bg-sunken"
        />
      </div>
    </article>
  );
}
