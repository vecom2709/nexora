"use client";

import { useState } from "react";
import { ActionMessage, Badge, Button, Checkbox, ConfirmButton, Field, Input, RadioGroup } from "@/components/ui";
import { useAdminTranslations } from "@/i18n/admin-client";
import { fieldError } from "@/lib/ui/action";
import { ControlActionButton, useControlAction, useControlErrorText, type ControlAction } from "./action-button";

type Mode = "manual" | "semi" | "autopilot";

/** Betriebsmodus: Radiogruppe; der Wechsel in den Autopiloten wird bestaetigt. */
export function ModeForm({ action, mode, disabled }: { action: ControlAction; mode: Mode; disabled?: boolean }) {
  const t = useAdminTranslations("control");
  const tc = useAdminTranslations("common");
  const errorText = useControlErrorText();
  const { state, formAction, onSubmit, pending } = useControlAction(action);
  const [selected, setSelected] = useState<Mode>(mode);
  const options = (["manual", "semi", "autopilot"] as const).map((value) => ({ value, label: t(`mode.${value}`), description: t(`mode.${value}Hint`) }));
  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-4">
      <RadioGroup
        legend={t("mode.legend")}
        hideLegend
        name="mode"
        options={options}
        value={selected}
        onValueChange={(v) => setSelected(v as Mode)}
        variant="cards"
        disabled={disabled}
      />
      <div>
        {selected === "autopilot" && mode !== "autopilot" ? (
          <ConfirmButton
            title={t("mode.confirmTitle")}
            description={t("mode.confirmText")}
            confirmLabel={t("mode.save")}
            cancelLabel={tc("confirm.cancel")}
            closeLabel={tc("actions.close")}
            confirmVariant="primary"
            variant="primary"
            loading={pending}
            disabled={disabled}
          >
            {t("mode.save")}
          </ConfirmButton>
        ) : (
          <Button type="submit" variant="primary" loading={pending} disabled={disabled || selected === mode}>
            {t("mode.save")}
          </Button>
        )}
      </div>
      <ActionMessage result={state} success={t("mode.saved")} translate={errorText} />
    </form>
  );
}

type Area = "purchaseOrders" | "sales" | "adSpend";

/** Not-Aus je Bereich mit Rueckfrage. */
export function KillSwitchList({ action, state, canToggle }: { action: ControlAction; state: Record<Area, boolean>; canToggle: boolean }) {
  const t = useAdminTranslations("control");
  return (
    <ul className="divide-y divide-border">
      {(["purchaseOrders", "sales", "adSpend"] as const).map((area) => {
        const active = state[area];
        const label = t(`killSwitches.${area}`);
        return (
          <li key={area} className="flex flex-wrap items-start justify-between gap-4 py-4 first:pt-0 last:pb-0">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                {label}
                <Badge tone={active ? "danger" : "success"} dot>
                  {active ? t("killSwitches.active") : t("killSwitches.inactive")}
                </Badge>
              </span>
              <span className="text-sm text-muted-foreground">{t(`killSwitches.${area}Hint`)}</span>
            </div>
            {canToggle ? (
              <ControlActionButton
                action={action}
                fields={{ area, active: active ? "false" : "true" }}
                variant={active ? "secondary" : "danger"}
                success={active ? t("killSwitches.disabled") : t("killSwitches.enabled")}
                confirm={{
                  title: active ? t("killSwitches.confirmDisableTitle", { area: label }) : t("killSwitches.confirmEnableTitle", { area: label }),
                  description: active ? t("killSwitches.confirmDisableText") : t("killSwitches.confirmEnableText"),
                  confirmLabel: active ? t("killSwitches.disable") : t("killSwitches.enable"),
                  confirmVariant: active ? "primary" : "danger",
                }}
              >
                {active ? t("killSwitches.disable") : t("killSwitches.enable")}
              </ControlActionButton>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export type LimitsValues = {
  dailySpend: string;
  monthlySpend: string;
  maxPurchaseOrder: string;
  minLiquidityReserve: string;
  approvalAbove: string;
  newProductsRequireApproval: boolean;
};

/** Limits in Euro (Dezimaltext), Freigaberegeln. */
export function LimitsForm({ action, values, disabled }: { action: ControlAction; values: LimitsValues; disabled?: boolean }) {
  const t = useAdminTranslations("control");
  const errorText = useControlErrorText();
  const { state, formAction, onSubmit, pending } = useControlAction(action);
  const fields: { name: keyof Omit<LimitsValues, "newProductsRequireApproval">; label: string; hint?: string }[] = [
    { name: "dailySpend", label: t("limits.dailySpend") },
    { name: "monthlySpend", label: t("limits.monthlySpend") },
    { name: "maxPurchaseOrder", label: t("limits.maxPurchaseOrder") },
    { name: "minLiquidityReserve", label: t("limits.minLiquidityReserve"), hint: t("limits.minLiquidityReserveHint") },
    { name: "approvalAbove", label: t("limits.approvalAbove"), hint: t("limits.approvalAboveHint") },
  ];
  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <fieldset disabled={disabled} className="grid grid-cols-1 gap-x-5 gap-y-4 md:grid-cols-2">
        {fields.map((f) => {
          const error = fieldError(state, f.name);
          return (
            <Field key={f.name} label={f.label} hint={f.hint} error={error ? errorText(error) : undefined}>
              <Input name={f.name} inputMode="decimal" defaultValue={values[f.name]} autoComplete="off" maxLength={16} />
            </Field>
          );
        })}
        <Checkbox
          name="newProductsRequireApproval"
          label={t("limits.newProductsRequireApproval")}
          defaultChecked={values.newProductsRequireApproval}
          className="md:col-span-2"
        />
      </fieldset>
      <div>
        <Button type="submit" variant="primary" loading={pending} disabled={disabled}>
          {t("limits.save")}
        </Button>
      </div>
      <ActionMessage result={state} success={t("limits.saved")} translate={errorText} />
    </form>
  );
}
