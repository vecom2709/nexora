import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ImageOff, Search, Telescope } from "lucide-react";
import { z } from "zod";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { categoryOptions } from "@/components/admin/commerce/lib/catalog";
import { centsToInput, firstParam, hrefWithParams, parsePage } from "@/components/admin/commerce/lib/forms";
import { TActionButton } from "@/components/admin/products/action-kit";
import { ImportCandidateForm } from "@/components/admin/products/finder-forms";
import { intlFormat } from "@/components/admin/products/format";
import { INTELLIGENCE_ROUTES, requirePermissionPage } from "@/components/admin/products/guard";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Pagination } from "@/components/ui/navigation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { pageCountOf } from "@/lib/ui/pagination";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import type { Tone } from "@/lib/ui/status";
import { adminListCategories } from "@/server/catalog";
import type { CandidateStatus } from "@/server/contracts";
import { coverageOf, listCandidates, MIN_COVERAGE, SCORE_WEIGHTS, type ScoreFactorKey } from "@/server/finder";
import { getPricingInputs } from "@/server/pricing";
import { getSettings } from "@/server/settings";
import { listSuppliers } from "@/server/suppliers";
import { enqueueRescoreAction, importCandidateAction, setCandidateStatusAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("finder");
  return { title: t("meta.title") };
}

const PAGE_SIZE = 20;
const STATUSES: readonly CandidateStatus[] = ["new", "shortlisted", "rejected", "imported"];
const SORTS = ["score", "newest", "cost"] as const;
const STATUS_TONE: Record<CandidateStatus, Tone> = { new: "info", shortlisted: "accent", rejected: "neutral", imported: "success" };

function scoreTone(score: number | null): Tone {
  if (score === null) return "neutral";
  if (score >= 70) return "success";
  if (score >= 40) return "warning";
  return "danger";
}

export default async function FinderPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermissionPage("products.read");
  const params = await searchParams;
  const t = await getAdminTranslations("finder");
  const common = await getAdminTranslations("common");
  const f = intlFormat(await getAdminLocale());
  const canWrite = can(user.role, "products.write");

  const statusParam = firstParam(params.status);
  const status = (STATUSES as readonly string[]).includes(statusParam) ? (statusParam as CandidateStatus) : undefined;
  const supplierParam = firstParam(params.supplier);
  const supplierId = z.uuid().safeParse(supplierParam).success ? supplierParam : undefined;
  const minScoreParam = firstParam(params.min);
  const minScore = /^\d{1,3}$/.test(minScoreParam) && Number(minScoreParam) <= 100 ? Number(minScoreParam) : undefined;
  const search = firstParam(params.q).slice(0, 200);
  const sortParam = firstParam(params.sort);
  const sort = (SORTS as readonly string[]).includes(sortParam) ? (sortParam as (typeof SORTS)[number]) : "score";
  const page = parsePage(firstParam(params.page));

  // Nacheinander: die eingebettete Datenbank hat nur eine Verbindung.
  const result = await listCandidates({ status, supplierId, minScore, search: search || undefined, sort, page, pageSize: PAGE_SIZE });
  const suppliers = await listSuppliers();
  const categories = await adminListCategories();
  const settings = await getSettings();
  const inputs = await getPricingInputs();
  const catOptions = categoryOptions(categories, settings.shop.defaultLocale);

  const filters = { q: search || undefined, status, supplier: supplierId, min: minScore, sort: sort === "score" ? undefined : sort };
  const hasFilters = Boolean(filters.q || filters.status || filters.supplier || filters.min !== undefined);
  const pages = pageCountOf(result.total, result.pageSize);
  const factorKeys = Object.keys(SCORE_WEIGHTS) as ScoreFactorKey[];
  const unknown = <Badge title={common("values.unknownHint")}>{common("status.unknown")}</Badge>;
  const amount = (cents: number | null, supplierId: string) => {
    if (cents === null) return unknown;
    const currency = inputs.supplierTerms[supplierId]?.currency ?? "EUR";
    return currency === "EUR" ? f.money(cents) : `${centsToInput(cents)} ${currency}`;
  };

  return (
    <AdminIntlProvider namespaces={["products", "finder"]}>
      <AdminPageHeader
        title={t("header.title")}
        description={t("header.description")}
        actions={
          canWrite ? (
            <TActionButton action={enqueueRescoreAction} fields={{}} successMessage={t("rescore.queued")}>
              {t("rescore.button")}
            </TActionButton>
          ) : undefined
        }
      />

      <div className="flex flex-col gap-6">
        <details className="rounded-xl border border-border bg-surface p-5 shadow-xs">
          <summary className="cursor-pointer text-base font-semibold">{t("method.title")}</summary>
          <p className="mt-3 text-sm text-muted-foreground">{t("method.text", { min: MIN_COVERAGE })}</p>
          <Table label={t("method.title")} wrapperClassName="mt-4">
            <TableHeader>
              <TableRow>
                <TableHead>{t("method.factor")}</TableHead>
                <TableHead align="right">{t("method.weight")}</TableHead>
                <TableHead>{t("method.source")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {factorKeys.map((key) => (
                <TableRow key={key}>
                  <TableCell className="font-medium">{t(`factors.${key}`)}</TableCell>
                  <TableCell align="right" className="tabular-nums">
                    {SCORE_WEIGHTS[key]}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{t(`sources.${key}`)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </details>

        <form
          method="get"
          action={INTELLIGENCE_ROUTES.finder}
          role="search"
          aria-label={t("filters.label")}
          className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 lg:flex-row lg:flex-wrap lg:items-end"
        >
          <Field label={t("filters.search")} className="lg:min-w-64 lg:flex-1">
            <Input name="q" type="search" defaultValue={search} placeholder={t("filters.searchPlaceholder")} maxLength={200} />
          </Field>
          <Field label={t("filters.status")} className="lg:w-44">
            <Select name="status" defaultValue={status ?? ""} placeholder={t("filters.allStatuses")} options={STATUSES.map((value) => ({ value, label: common(`status.candidate.${value}`) }))} />
          </Field>
          <Field label={t("filters.supplier")} className="lg:w-52">
            <Select name="supplier" defaultValue={supplierId ?? ""} placeholder={t("filters.allSuppliers")} options={suppliers.map((s) => ({ value: s.id, label: s.name }))} />
          </Field>
          <Field label={t("filters.minScore")} className="lg:w-32">
            <Input name="min" defaultValue={minScore === undefined ? "" : String(minScore)} inputMode="numeric" maxLength={3} />
          </Field>
          <Field label={t("filters.sort")} className="lg:w-40">
            <Select
              name="sort"
              defaultValue={sort}
              options={[
                { value: "score", label: t("filters.sortScore") },
                { value: "newest", label: t("filters.sortNewest") },
                { value: "cost", label: t("filters.sortCost") },
              ]}
            />
          </Field>
          <div className="flex items-center gap-2">
            <Button type="submit" variant="secondary">
              <Search aria-hidden="true" className="size-4" />
              {t("filters.apply")}
            </Button>
            {hasFilters ? (
              <Link href={INTELLIGENCE_ROUTES.finder} className={buttonVariants({ variant: "ghost" })}>
                {t("filters.reset")}
              </Link>
            ) : null}
          </div>
        </form>

        {result.total === 0 ? (
          <EmptyState
            icon={<Telescope />}
            title={hasFilters ? t("list.emptyFiltered") : t("list.empty")}
            description={hasFilters ? undefined : t("list.emptyText")}
          />
        ) : (
          <section aria-label={t("list.label")} className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {t("list.results", { count: result.total })}
            </p>
            <ul className="flex flex-col gap-4">
              {result.items.map((c) => {
                const coverage = coverageOf(c.scoreBreakdown);
                const image = c.imageUrls[0];
                return (
                  <li key={c.id}>
                    <article className="rounded-xl border border-border bg-surface p-4 shadow-xs" aria-labelledby={`cand-${c.id}`}>
                      <div className="flex flex-col gap-4 sm:flex-row">
                        <span className="relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted text-subtle">
                          {image ? (
                            <Image src={image} alt="" fill sizes="80px" className="object-cover" />
                          ) : (
                            <>
                              <ImageOff aria-hidden="true" className="size-5" />
                              <span className="sr-only">{t("candidate.noImage")}</span>
                            </>
                          )}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-2">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h2 id={`cand-${c.id}`} className="text-base font-semibold text-foreground">
                                {c.title}
                              </h2>
                              <p className="text-sm text-muted-foreground">
                                {c.supplierName} · <span className="font-mono">{t("candidate.sku", { sku: c.supplierSku })}</span>
                                {c.categoryHint ? ` · ${c.categoryHint}` : ""}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone={STATUS_TONE[c.status]}>{common(`status.candidate.${c.status}`)}</Badge>
                              <Badge tone={scoreTone(c.score)} className="text-sm">
                                {t("candidate.score")}: {c.score === null ? t("candidate.notScored") : c.score}
                              </Badge>
                              {coverage !== null ? <span className="text-xs text-muted-foreground">{t("candidate.coverage", { value: coverage })}</span> : null}
                            </div>
                          </div>
                          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3 lg:grid-cols-6">
                            <div>
                              <dt className="text-muted-foreground">{t("candidate.cost")}</dt>
                              <dd className="tabular-nums">{amount(c.costCents, c.supplierId)}</dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">{t("candidate.shipping")}</dt>
                              <dd className="tabular-nums">{amount(c.shippingCents, c.supplierId)}</dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">{t("candidate.stock")}</dt>
                              <dd className="tabular-nums">{c.stock === null ? unknown : c.stock}</dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">{t("candidate.delivery")}</dt>
                              <dd>
                                {c.deliveryDaysMin === null && c.deliveryDaysMax === null
                                  ? unknown
                                  : c.deliveryDaysMin !== null && c.deliveryDaysMax !== null && c.deliveryDaysMin !== c.deliveryDaysMax
                                    ? t("candidate.deliveryDays", { min: c.deliveryDaysMin, max: c.deliveryDaysMax })
                                    : t("candidate.deliveryDay", { days: c.deliveryDaysMax ?? c.deliveryDaysMin ?? 0 })}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">{t("candidate.warehouse")}</dt>
                              <dd>{c.warehouseCountry ? f.country(c.warehouseCountry) : unknown}</dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">{t("candidate.imageRights")}</dt>
                              <dd>{t(`candidate.rights.${c.imageRights}`)}</dd>
                            </div>
                          </dl>

                          {c.scoreBreakdown ? (
                            <details className="text-sm">
                              <summary className="cursor-pointer font-medium text-accent">{t("candidate.breakdown")}</summary>
                              <Table label={t("candidate.breakdownLabel", { title: c.title })} wrapperClassName="mt-2">
                                <TableHeader>
                                  <TableRow>
                                    <TableHead>{t("method.factor")}</TableHead>
                                    <TableHead align="right">{t("method.weight")}</TableHead>
                                    <TableHead align="right">{t("candidate.value")}</TableHead>
                                    <TableHead>{t("candidate.note")}</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {c.scoreBreakdown.factors.map((factor) => (
                                    <TableRow key={factor.key}>
                                      <TableCell>{t.has(`factors.${factor.key}`) ? t(`factors.${factor.key}`) : factor.key}</TableCell>
                                      <TableCell align="right" className="tabular-nums">
                                        {factor.weight}
                                      </TableCell>
                                      <TableCell align="right" className="tabular-nums">
                                        {factor.value === null ? unknown : factor.value}
                                      </TableCell>
                                      <TableCell className="font-mono text-xs text-muted-foreground">{factor.note ?? ""}</TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                              {c.unknownFactors.length > 0 ? (
                                <p className="mt-2 text-muted-foreground">
                                  {t("candidate.unknownFactors", { factors: c.unknownFactors.map((k) => (t.has(`factors.${k}`) ? t(`factors.${k}`) : k)).join(", ") })}
                                </p>
                              ) : null}
                            </details>
                          ) : null}

                          <div className="flex flex-col gap-3 border-t border-border pt-3 lg:flex-row lg:items-end lg:justify-between">
                            <p className="text-xs text-muted-foreground">{t("candidate.firstSeen", { date: f.date(c.firstSeenAt) })}</p>
                            {c.status === "imported" && c.importedProductId ? (
                              <Link href={`${ADMIN_ROUTES.products}/${c.importedProductId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                                {t("candidate.openProduct")}
                              </Link>
                            ) : canWrite ? (
                              <div className="flex flex-col gap-2 lg:flex-row lg:items-end">
                                {c.status !== "rejected" ? (
                                  <ImportCandidateForm action={importCandidateAction} candidateId={c.id} categoryOptions={catOptions} productsPath={ADMIN_ROUTES.products} />
                                ) : null}
                                <div className="flex gap-2">
                                  {c.status !== "shortlisted" && c.status !== "rejected" ? (
                                    <TActionButton action={setCandidateStatusAction} fields={{ candidateId: c.id, status: "shortlisted" }} size="sm" successMessage={t("actions.statusChanged")}>
                                      {t("actions.shortlist")}
                                    </TActionButton>
                                  ) : null}
                                  {c.status !== "rejected" ? (
                                    <TActionButton action={setCandidateStatusAction} fields={{ candidateId: c.id, status: "rejected" }} size="sm" variant="ghost" successMessage={t("actions.statusChanged")}>
                                      {t("actions.reject")}
                                    </TActionButton>
                                  ) : (
                                    <TActionButton action={setCandidateStatusAction} fields={{ candidateId: c.id, status: "new" }} size="sm" successMessage={t("actions.statusChanged")}>
                                      {t("actions.reset")}
                                    </TActionButton>
                                  )}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </article>
                  </li>
                );
              })}
            </ul>
            <Pagination
              page={result.page}
              pageCount={pages}
              hrefFor={(target) => hrefWithParams(INTELLIGENCE_ROUTES.finder, { ...filters, page: target > 1 ? target : undefined })}
              labels={{
                label: common("pagination.label"),
                previous: common("pagination.previous"),
                next: common("pagination.next"),
                page: (p: number) => common("pagination.pageOf", { page: p, pages }),
                current: (p: number) => common("pagination.pageOf", { page: p, pages }),
              }}
            />
          </section>
        )}
      </div>
    </AdminIntlProvider>
  );
}

