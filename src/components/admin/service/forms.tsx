"use client";

import { useCallback, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { ConfirmButton } from "@/components/ui/form-buttons";
import { Input, Select, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useAdminTranslations } from "@/i18n/admin-client";
import type { ActionResult } from "@/lib/ui/action";
import {
  adminAssignTicketAction,
  adminDeleteFaqAction,
  adminRefundReturnAction,
  adminReplyTicketAction,
  adminSaveFaqAction,
  adminSetReturnStatusAction,
  adminSetTicketPriorityAction,
  adminSetTicketStatusAction,
  adminTestFaqAction,
  type FaqTestMatch,
} from "./actions";

type Action<T> = (previous: ActionResult<T> | null, formData: FormData) => Promise<ActionResult<T>>;

const KNOWN_ERRORS = [
  "ticket_not_found",
  "ticket_closed",
  "invalid_transition",
  "return_request_not_found",
  "return_invalid_transition",
  "return_not_allowed",
  "refund_exceeds_paid",
  "order_not_paid",
  "stripe_not_configured",
  "not_found",
  "validation",
  "forbidden",
  "rate_limited",
] as const;

/** Fuehrt eine Admin-Action aus; Fehler als uebersetzte Meldung (Namensraum service.errors), Erfolg als Toast. */
function useServiceAction<T>(action: Action<T>, successMessage?: string, onSuccess?: (data: T) => void, resetOnSuccess = false) {
  const t = useAdminTranslations("service");
  const { toast } = useToast();
  const [result, setResult] = useState<ActionResult<T> | null>(null);
  const [pending, startTransition] = useTransition();

  const message = useCallback(
    (failure: Extract<ActionResult<T>, { ok: false }>) => ((KNOWN_ERRORS as readonly string[]).includes(failure.code) ? t(`errors.${failure.code}`) : failure.message ?? t("errors.internal")),
    [t],
  );

  const run = useCallback(
    (formData: FormData, form?: HTMLFormElement | null) => {
      startTransition(async () => {
        let next: ActionResult<T>;
        try {
          next = await action(null, formData);
        } catch (error) {
          unstable_rethrow(error);
          next = { ok: false, code: "internal" };
        }
        setResult(next);
        if (next.ok) {
          if (successMessage) toast({ title: successMessage, tone: "success" });
          onSuccess?.(next.data);
          if (resetOnSuccess) form?.reset();
        }
      });
    },
    [action, onSuccess, resetOnSuccess, successMessage, toast],
  );

  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      run(new FormData(event.currentTarget), event.currentTarget);
    },
    [run],
  );

  const error = result && !result.ok ? message(result) : null;
  return { result, pending, run, onSubmit, error };
}

function ErrorText({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm font-medium text-danger">
      {error}
    </p>
  ) : null;
}

/* ------------------------------------------------------------------ */
/* Tickets                                                             */
/* ------------------------------------------------------------------ */

export function AdminReplyForm({ ticketId, closed }: { ticketId: string; closed: boolean }) {
  const t = useAdminTranslations("service");
  const { pending, onSubmit, error } = useServiceAction(adminReplyTicketAction, t("ticket.sent"), undefined, true);
  const [internal, setInternal] = useState(closed);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="ticketId" value={ticketId} />
      {closed ? <Alert tone="info">{t("ticket.closedHint")}</Alert> : null}
      <Field label={t("ticket.replyLabel")} required>
        <Textarea name="body" rows={6} maxLength={5000} required />
      </Field>
      <Checkbox name="internal" checked={internal} disabled={closed} onChange={(event) => setInternal(event.target.checked)} label={t("ticket.internalCheckbox")} />
      {closed ? <input type="hidden" name="internal" value="on" /> : null}
      <ErrorText error={error} />
      <div>
        <Button type="submit" loading={pending} variant={internal ? "secondary" : "primary"}>
          {internal ? t("ticket.internalBadge") : t("ticket.send")}
        </Button>
      </div>
    </form>
  );
}

function InlineSelectForm({
  action,
  hidden,
  name,
  label,
  options,
  defaultValue,
  submitLabel,
  successMessage,
}: {
  action: Action<null>;
  hidden: Record<string, string>;
  name: string;
  label: string;
  options: { value: string; label: string }[];
  defaultValue: string;
  submitLabel: string;
  successMessage: string;
}) {
  const { pending, onSubmit, error } = useServiceAction(action, successMessage);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      {Object.entries(hidden).map(([key, value]) => (
        <input key={key} type="hidden" name={key} value={value} />
      ))}
      <Field label={label}>
        <Select name={name} defaultValue={defaultValue} options={options} />
      </Field>
      <ErrorText error={error} />
      <div>
        <Button type="submit" size="sm" variant="outline" loading={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function AdminTicketControls({
  ticketId,
  status,
  priority,
  assignedTo,
  agents,
  statusOptions,
  priorityOptions,
}: {
  ticketId: string;
  status: string;
  priority: string;
  assignedTo: string | null;
  agents: { value: string; label: string }[];
  statusOptions: { value: string; label: string }[];
  priorityOptions: { value: string; label: string }[];
}) {
  const t = useAdminTranslations("service");
  return (
    <div className="flex flex-col gap-5">
      <InlineSelectForm
        action={adminSetTicketStatusAction}
        hidden={{ ticketId }}
        name="status"
        label={t("ticket.statusLabel")}
        options={statusOptions}
        defaultValue={status}
        submitLabel={t("ticket.statusSave")}
        successMessage={t("ticket.statusSaved")}
      />
      <InlineSelectForm
        action={adminAssignTicketAction}
        hidden={{ ticketId }}
        name="assigneeId"
        label={t("ticket.assign")}
        options={[{ value: "", label: t("ticket.nobody") }, ...agents]}
        defaultValue={assignedTo ?? ""}
        submitLabel={t("ticket.assignSave")}
        successMessage={t("ticket.assigned")}
      />
      <InlineSelectForm
        action={adminSetTicketPriorityAction}
        hidden={{ ticketId }}
        name="priority"
        label={t("ticket.priority")}
        options={priorityOptions}
        defaultValue={priority}
        submitLabel={t("ticket.prioritySave")}
        successMessage={t("ticket.prioritySaved")}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Retouren                                                            */
/* ------------------------------------------------------------------ */

export function AdminReturnActions({
  returnId,
  status,
  staffNote,
  labelUrl,
  refund,
}: {
  returnId: string;
  status: string;
  staffNote: string;
  labelUrl: string;
  /** null = keine Erstattung moeglich/erlaubt; sonst formatierter Betrag und Berechtigung. */
  refund: { amountLabel: string; allowed: boolean } | null;
}) {
  const t = useAdminTranslations("service");
  const formRef = useRef<HTMLFormElement | null>(null);
  const { pending, run, error } = useServiceAction(adminSetReturnStatusAction, t("returns.detail.saved"));
  const refundAction = useServiceAction(adminRefundReturnAction, t("returns.detail.refundDoneToast"));

  const submit = (nextStatus: string) => {
    if (!formRef.current) return;
    const formData = new FormData(formRef.current);
    formData.set("status", nextStatus);
    run(formData);
  };

  const buttons: ReactNode[] = [];
  if (status === "requested") {
    buttons.push(
      <Button key="approve" type="button" loading={pending} onClick={() => submit("approved")}>
        {t("returns.detail.approve")}
      </Button>,
    );
  }
  if (status === "approved") {
    buttons.push(
      <Button key="received" type="button" loading={pending} onClick={() => submit("received")}>
        {t("returns.detail.markReceived")}
      </Button>,
    );
  }
  if (status === "requested" || status === "approved") {
    buttons.push(
      <ConfirmButton key="reject" variant="outline" title={t("returns.detail.reject")} description={t("returns.detail.rejectConfirm")} confirmLabel={t("returns.detail.reject")} onConfirm={() => submit("rejected")} loading={pending}>
        {t("returns.detail.reject")}
      </ConfirmButton>,
    );
  }
  if (status !== "closed") {
    buttons.push(
      <Button key="note" type="button" variant="ghost" loading={pending} onClick={() => submit(status)}>
        {t("returns.detail.saveNote")}
      </Button>,
    );
  }
  if (["refunded", "rejected", "received"].includes(status)) {
    buttons.push(
      <Button key="close" type="button" variant="ghost" loading={pending} onClick={() => submit("closed")}>
        {t("returns.detail.close")}
      </Button>,
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {status === "closed" ? (
        <p className="text-sm text-muted-foreground">{t("returns.detail.noActions")}</p>
      ) : (
        <form ref={formRef} onSubmit={(event) => event.preventDefault()} className="flex flex-col gap-4">
          <input type="hidden" name="returnId" value={returnId} />
          <Field label={t("returns.detail.staffNote")} hint={t("returns.detail.staffNoteHint")}>
            <Textarea name="staffNote" rows={3} maxLength={2000} defaultValue={staffNote} />
          </Field>
          <Field label={t("returns.detail.labelUrl")} hint={t("returns.detail.labelUrlHint")}>
            <Input name="labelUrl" type="url" inputMode="url" maxLength={2000} defaultValue={labelUrl} placeholder="https://" />
          </Field>
          <ErrorText error={error} />
          <div className="flex flex-wrap gap-2">{buttons}</div>
        </form>
      )}
      {status === "received" && refund ? (
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          {refund.allowed ? (
            <ConfirmButton
              variant="primary"
              confirmVariant="primary"
              title={t("returns.detail.refundConfirmTitle", { amount: refund.amountLabel })}
              description={t("returns.detail.refundConfirmText")}
              confirmLabel={t("returns.detail.refundAction")}
              loading={refundAction.pending}
              onConfirm={() => {
                const formData = new FormData();
                formData.set("returnId", returnId);
                refundAction.run(formData);
              }}
            >
              {t("returns.detail.refundAction")}
            </ConfirmButton>
          ) : (
            <p className="text-sm text-muted-foreground">{t("returns.detail.refundNoPermission")}</p>
          )}
          <ErrorText error={refundAction.error} />
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* FAQ                                                                 */
/* ------------------------------------------------------------------ */

export type FaqFormValues = { id?: string; locale: string; question: string; answer: string; keywords: string; position: number; active: boolean };

export function AdminFaqForm({ values, localeOptions }: { values: FaqFormValues; localeOptions: { value: string; label: string }[] }) {
  const t = useAdminTranslations("service");
  const { pending, onSubmit, error } = useServiceAction(adminSaveFaqAction, t("faq.saved"));

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <input type="hidden" name="id" value={values.id ?? ""} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[12rem_8rem]">
        <Field label={t("faq.locale")} required>
          <Select name="locale" defaultValue={values.locale} options={localeOptions} />
        </Field>
        <Field label={t("faq.position")}>
          <Input name="position" type="number" min={0} max={10000} defaultValue={values.position} />
        </Field>
      </div>
      <Field label={t("faq.question")} required>
        <Input name="question" maxLength={300} defaultValue={values.question} required />
      </Field>
      <Field label={t("faq.answer")} hint={t("faq.answerHint")} required>
        <Textarea name="answer" rows={5} maxLength={4000} defaultValue={values.answer} required />
      </Field>
      <Field label={t("faq.keywords")} hint={t("faq.keywordsHint")}>
        <Input name="keywords" maxLength={2000} defaultValue={values.keywords} />
      </Field>
      <Checkbox name="active" defaultChecked={values.active} label={t("faq.active")} />
      <ErrorText error={error} />
      <div>
        <Button type="submit" loading={pending}>
          {t("faq.save")}
        </Button>
      </div>
    </form>
  );
}

export function AdminFaqDeleteButton({ id }: { id: string }) {
  const t = useAdminTranslations("service");
  const { pending, run, error } = useServiceAction(adminDeleteFaqAction, t("faq.deleted"));
  return (
    <div className="flex flex-col gap-2">
      <ConfirmButton
        variant="outline"
        title={t("faq.deleteConfirm")}
        confirmLabel={t("faq.delete")}
        loading={pending}
        onConfirm={() => {
          const formData = new FormData();
          formData.set("id", id);
          run(formData);
        }}
      >
        {t("faq.delete")}
      </ConfirmButton>
      <ErrorText error={error} />
    </div>
  );
}

export function AdminFaqTester({ localeOptions, answerThreshold }: { localeOptions: { value: string; label: string }[]; answerThreshold: number }) {
  const t = useAdminTranslations("service");
  const [matches, setMatches] = useState<FaqTestMatch[] | null>(null);
  const { pending, run, error } = useServiceAction(adminTestFaqAction, undefined, setMatches);

  return (
    <div className="flex flex-col gap-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run(new FormData(event.currentTarget));
        }}
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <Field label={t("faq.test.question")} className="flex-1">
          <Input name="question" maxLength={1000} required />
        </Field>
        <Field label={t("faq.test.locale")} className="sm:w-40">
          <Select name="locale" defaultValue={localeOptions[0]?.value} options={localeOptions} />
        </Field>
        <Button type="submit" variant="secondary" loading={pending}>
          {t("faq.test.submit")}
        </Button>
      </form>
      <ErrorText error={error} />
      {matches ? (
        matches.length === 0 ? (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {t("faq.test.noMatch")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm" aria-live="polite">
            {matches.map((match, index) => (
              <li key={match.id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{match.question}</span>
                <span className="text-muted-foreground">{t("faq.test.score", { score: match.score })}</span>
                <span className="text-muted-foreground">· {index === 0 && match.score >= answerThreshold ? t("faq.test.answers") : t("faq.test.suggests")}</span>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}
