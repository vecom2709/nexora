"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { deactivateUserAction, reactivateUserAction, setUserRoleAction } from "@/app/admin/(panel)/users/actions";
import { ActionMessage, ConfirmButton, Select, type SelectOption } from "@/components/ui";
import { useAdminTranslations } from "@/i18n/admin-client";
import { I18nActionButton, useActionErrorText } from "./i18n-form";

export type UserRowActionsProps = {
  userId: string;
  email: string;
  role: string;
  /** Rollen, die das handelnde Konto diesem Konto geben darf (serverseitig mit canAssignRole ermittelt). */
  roleOptions: SelectOption[];
  active: boolean;
  locked: boolean;
  isSelf: boolean;
  /** false: Eigentuemer-Konto und das handelnde Konto ist kein Eigentuemer. */
  manageable: boolean;
};

/** Zeilenaktionen der Benutzerliste: Rolle aendern, deaktivieren bzw. reaktivieren (zweisprachig). */
export function UserRowActions({ userId, email, role, roleOptions, active, locked, isSelf, manageable }: UserRowActionsProps) {
  const t = useAdminTranslations("users");
  const common = useAdminTranslations("common");
  const errorText = useActionErrorText();
  const [state, formAction, actionPending] = useActionState(setUserRoleAction, null);
  const [transitionPending, startTransition] = useTransition();
  const pending = actionPending || transitionPending;

  if (isSelf) return <span className="text-sm text-muted-foreground">{t("yourAccount")}</span>;
  if (!manageable) return <span className="text-sm text-muted-foreground">{t("ownerOnly")}</span>;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => formAction(data));
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <form action={formAction} onSubmit={onSubmit} className="flex flex-col items-end gap-2">
        <input type="hidden" name="id" value={userId} />
        <div className="flex items-center gap-2">
          <Select name="role" defaultValue={role} options={roleOptions} aria-label={t("roleOf", { email })} className="h-10" wrapperClassName="w-48" />
          <ConfirmButton
            title={t("changeRoleTitle")}
            description={t("changeRoleText", { email })}
            confirmLabel={t("changeRole")}
            cancelLabel={common("actions.cancel")}
            confirmVariant="primary"
            variant="outline"
            size="sm"
            loading={pending}
          >
            {t("changeRole")}
          </ConfirmButton>
        </div>
        <ActionMessage result={state} success={t("roleChanged")} translate={errorText} className="text-right" />
      </form>
      {active && !locked ? (
        <I18nActionButton
          action={deactivateUserAction}
          fields={{ id: userId }}
          align="end"
          variant="ghost"
          success={t("deactivated")}
          confirm={{ title: t("deactivateTitle"), description: t("deactivateText", { email }), confirmLabel: common("actions.deactivate"), cancelLabel: common("actions.cancel") }}
        >
          {common("actions.deactivate")}
        </I18nActionButton>
      ) : (
        <I18nActionButton action={reactivateUserAction} fields={{ id: userId }} align="end" variant="ghost" success={active ? t("unlocked") : t("activated")}>
          {active ? t("unlock") : common("actions.activate")}
        </I18nActionButton>
      )}
    </div>
  );
}
