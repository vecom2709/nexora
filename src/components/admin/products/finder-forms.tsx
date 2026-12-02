"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { FormMessage } from "@/components/ui/alert";
import { Select, type SelectOption } from "@/components/ui/input";
import { useAdminTranslations } from "@/i18n/admin-client";
import { useActionErrorText, useTAction, type TFormAction } from "./action-kit";

/** Uebernahme eines Kandidaten mit optionaler Kategorie; danach weiter zum Produktentwurf. */
export function ImportCandidateForm({
  action,
  candidateId,
  categoryOptions,
  productsPath,
}: {
  action: TFormAction;
  candidateId: string;
  categoryOptions: SelectOption[];
  productsPath: string;
}) {
  const t = useAdminTranslations("finder");
  const router = useRouter();
  const errorText = useActionErrorText();
  const { result, pending, onSubmit } = useTAction(action, {
    successMessage: t("actions.imported"),
    onSuccess: (data) => {
      const productId = (data as { productId?: string } | null)?.productId;
      if (productId) router.push(`${productsPath}/${productId}?tab=compliance`);
    },
  });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <input type="hidden" name="candidateId" value={candidateId} />
      <Field label={t("actions.importCategory")} className="sm:min-w-56">
        <Select name="categoryId" defaultValue="" placeholder={t("actions.importCategoryAuto")} options={categoryOptions} />
      </Field>
      <Button type="submit" size="sm" loading={pending} className="sm:mb-1">
        {t("actions.import")}
      </Button>
      {result && !result.ok ? <FormMessage className="sm:max-w-xs">{errorText(result)}</FormMessage> : null}
    </form>
  );
}
