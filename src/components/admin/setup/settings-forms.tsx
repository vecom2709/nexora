import "server-only";
import { centsToInput, bpToInput } from "@/components/admin/ops/system/format";
import { I18nForm, type I18nField } from "@/components/admin/ops/system/i18n-form";
import { getAdminTranslations } from "@/i18n/admin";
import type { ShopSettings } from "@/server/settings";
import {
  updateComplianceSettingsAction,
  updateControlSettingsAction,
  updateKillSwitchesAction,
  updateMarketingSettingsAction,
  updateNotificationSettingsAction,
  updatePricingSettingsAction,
  updateReservesSettingsAction,
} from "@/app/admin/(panel)/settings/nexora-actions";

/**
 * Formulare der neuen Einstellungsbereiche. Sie werden in den Reitern unter /admin/settings und im
 * Installation Center (/admin/setup) verwendet - dieselben Server Actions, dieselbe Pruefung.
 * Voraussetzung: umgebender <AdminIntlProvider namespaces={["ops"]}>.
 */

type Props<K extends keyof ShopSettings> = { values: ShopSettings[K]; disabled?: boolean; note?: string };

const money = { inputMode: "decimal" as const, suffix: "EUR", half: true, maxLength: 16 };
const percent = { inputMode: "decimal" as const, suffix: "%", half: true, maxLength: 6 };

export async function ControlSettingsForm({ values, disabled, note }: Props<"control">) {
  const t = await getAdminTranslations("settings");
  const fields: I18nField[] = [
    {
      kind: "select",
      name: "mode",
      label: t("control.mode"),
      hint: t("control.modeHint"),
      required: true,
      defaultValue: values.mode,
      options: (["manual", "semi", "autopilot"] as const).map((value) => ({ value, label: t(`control.modes.${value}`) })),
    },
    { kind: "checkbox", name: "confirmAutopilot", label: t("control.confirmAutopilot"), hint: t("control.confirmAutopilotHint") },
    { kind: "heading", name: "limitsHeading", label: t("control.limitsTitle"), hint: t("control.limitsHint") },
    { kind: "text", name: "limits.dailySpendCents", label: t("control.daily"), defaultValue: centsToInput(values.limits.dailySpendCents), ...money },
    { kind: "text", name: "limits.monthlySpendCents", label: t("control.monthly"), defaultValue: centsToInput(values.limits.monthlySpendCents), ...money },
    { kind: "text", name: "limits.maxPurchaseOrderCents", label: t("control.maxPo"), defaultValue: centsToInput(values.limits.maxPurchaseOrderCents), ...money },
    {
      kind: "text",
      name: "limits.minLiquidityReserveCents",
      label: t("control.minLiquidity"),
      defaultValue: centsToInput(values.limits.minLiquidityReserveCents),
      ...money,
    },
    { kind: "heading", name: "approvalHeading", label: t("control.approvalTitle") },
    { kind: "checkbox", name: "requireApproval.newProducts", label: t("control.approveNewProducts"), hint: t("control.approveNewProductsHint"), defaultChecked: values.requireApproval.newProducts },
    {
      kind: "text",
      name: "requireApproval.purchaseOrdersAboveCents",
      label: t("control.approvePoAbove"),
      hint: t("control.approvePoAboveHint"),
      defaultValue: centsToInput(values.requireApproval.purchaseOrdersAboveCents),
      ...money,
    },
  ];
  return <I18nForm action={updateControlSettingsAction} fields={fields} submitLabel={t("save")} success={t("saved")} disabled={disabled} note={note} />;
}

export async function KillSwitchForm({ values, disabled, note }: Props<"control">) {
  const t = await getAdminTranslations("settings");
  const fields: I18nField[] = (["purchaseOrders", "sales", "adSpend"] as const).map((key) => ({
    kind: "checkbox",
    name: key,
    label: t(`control.kill.${key}`),
    hint: t(`control.kill.${key}Hint`),
    defaultChecked: values.killSwitches[key],
  }));
  return (
    <I18nForm
      action={updateKillSwitchesAction}
      fields={fields}
      submitLabel={t("control.kill.save")}
      submitVariant="danger"
      success={t("saved")}
      disabled={disabled}
      note={note}
      confirm={{ title: t("control.kill.confirmTitle"), description: t("control.kill.confirmText"), confirmLabel: t("control.kill.save"), cancelLabel: t("cancel") }}
    />
  );
}

export async function PricingSettingsForm({ values, disabled, note }: Props<"pricing">) {
  const t = await getAdminTranslations("settings");
  return (
    <I18nForm
      action={updatePricingSettingsAction}
      submitLabel={t("save")}
      success={t("saved")}
      disabled={disabled}
      note={note}
      fields={[
        { kind: "text", name: "defaultMinProfitCents", label: t("pricing.minProfit"), hint: t("pricing.minProfitHint"), defaultValue: centsToInput(values.defaultMinProfitCents), ...money },
        { kind: "text", name: "defaultMinMarginBp", label: t("pricing.minMargin"), hint: t("pricing.minMarginHint"), defaultValue: bpToInput(values.defaultMinMarginBp), ...percent },
        { kind: "checkbox", name: "blockNegativeMargin", label: t("pricing.blockNegative"), hint: t("pricing.blockNegativeHint"), defaultChecked: values.blockNegativeMargin },
      ]}
    />
  );
}

export async function ReservesSettingsForm({ values, disabled, note }: Props<"reserves">) {
  const t = await getAdminTranslations("settings");
  const bp = (name: keyof ShopSettings["reserves"]) => ({
    kind: "text" as const,
    name,
    label: t(`reserves.${name}`),
    hint: t(`reserves.${name}Hint`),
    defaultValue: values[name] === 0 ? "" : bpToInput(values[name]),
    ...percent,
  });
  return (
    <I18nForm
      action={updateReservesSettingsAction}
      submitLabel={t("save")}
      success={t("saved")}
      disabled={disabled}
      note={note}
      fields={[
        bp("taxReserveBp"),
        bp("socialReserveBp"),
        bp("refundReserveBp"),
        bp("chargebackReserveBp"),
        {
          kind: "text",
          name: "fixedCostsMonthlyCents",
          label: t("reserves.fixedCostsMonthlyCents"),
          hint: t("reserves.fixedCostsMonthlyCentsHint"),
          defaultValue: values.fixedCostsMonthlyCents === 0 ? "" : centsToInput(values.fixedCostsMonthlyCents),
          ...money,
        },
      ]}
    />
  );
}

export async function NotificationSettingsForm({ values, disabled, note }: Props<"notifications">) {
  const t = await getAdminTranslations("settings");
  return (
    <I18nForm
      action={updateNotificationSettingsAction}
      submitLabel={t("save")}
      success={t("saved")}
      disabled={disabled}
      note={note}
      fields={[
        { kind: "email", name: "emailAdmin", label: t("notifications.emailAdmin"), hint: t("notifications.emailAdminHint"), defaultValue: values.emailAdmin, maxLength: 254 },
        { kind: "heading", name: "telegramHeading", label: t("notifications.telegramTitle"), hint: t("notifications.telegramHint") },
        { kind: "checkbox", name: "telegramEnabled", label: t("notifications.telegramEnabled"), defaultChecked: values.telegramEnabled },
        { kind: "text", name: "telegramChatId", label: t("notifications.telegramChatId"), hint: t("notifications.telegramChatIdHint"), defaultValue: values.telegramChatId, maxLength: 64, half: true },
      ]}
    />
  );
}

export async function MarketingSettingsForm({ values, disabled, note }: Props<"marketing">) {
  const t = await getAdminTranslations("settings");
  return (
    <I18nForm
      action={updateMarketingSettingsAction}
      submitLabel={t("save")}
      success={t("saved")}
      disabled={disabled}
      note={note}
      fields={[
        { kind: "checkbox", name: "abandonedCartEnabled", label: t("marketing.abandonedCart"), hint: t("marketing.abandonedCartHint"), defaultChecked: values.abandonedCartEnabled },
        {
          kind: "text",
          name: "abandonedCartDelayMinutes",
          label: t("marketing.delay"),
          hint: t("marketing.delayHint"),
          defaultValue: String(values.abandonedCartDelayMinutes),
          inputMode: "numeric",
          suffix: t("marketing.minutes"),
          half: true,
          maxLength: 5,
        },
      ]}
    />
  );
}

export async function ComplianceSettingsForm({ values, disabled, note }: Props<"compliance">) {
  const t = await getAdminTranslations("settings");
  return (
    <I18nForm
      action={updateComplianceSettingsAction}
      submitLabel={t("save")}
      success={t("saved")}
      disabled={disabled}
      note={note}
      fields={[
        { kind: "checkbox", name: "blockWithoutGpsr", label: t("compliance.block"), hint: t("compliance.blockHint"), defaultChecked: values.blockWithoutGpsr },
        { kind: "checkbox", name: "confirmDisable", label: t("compliance.confirmDisable"), hint: t("compliance.confirmDisableHint") },
      ]}
    />
  );
}
