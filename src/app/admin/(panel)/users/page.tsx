import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { ShieldCheck, UserRound } from "lucide-react";
import { createStaffAction, executeErasureAction, inviteStaffAction, rejectGdprRequestAction } from "@/app/admin/(panel)/users/actions";
import { LinkTabs, Section } from "@/components/admin/ops/page-parts";
import { buildHref, enumParam, pageParam, param, type RawSearchParams } from "@/components/admin/ops/search-params";
import { fmtDate, fmtDateTime } from "@/components/admin/ops/system/format";
import { I18nActionButton, I18nForm } from "@/components/admin/ops/system/i18n-form";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { adminUiLocale, pagePermission, paginationLabels } from "@/components/admin/ops/system/server-i18n";
import { UserRowActions } from "@/components/admin/ops/system/user-row-actions";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, Badge, Button, EmptyState, Field, Input, Pagination, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, buttonVariants } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { env } from "@/lib/env";
import { BACKOFFICE_ROLES, USER_ROLES, canAssignRole, isAdminRole, type UserRole } from "@/lib/permissions";
import { pageCountOf } from "@/lib/ui/pagination";
import { PASSWORD_MIN_LENGTH_STAFF, listGdprRequests, listUsers } from "@/server/auth";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("users");
  return { title: t("title") };
}

const BASE = OPS_ROUTES.users;
const PAGE_SIZE = 50;
const TABS = ["users", "gdpr"] as const;
const GDPR_STATUSES = ["pending", "completed", "rejected"] as const;
const GDPR_TYPES = ["export", "erasure"] as const;

export default async function UsersPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const actor = await pagePermission("users.manage");
  const [t, common, locale, labels] = await Promise.all([getAdminTranslations("users"), getAdminTranslations("common"), adminUiLocale(), paginationLabels()]);
  const params = await searchParams;
  const tab = enumParam(params, "tab", TABS) ?? "users";
  const page = pageParam(params);
  const pendingRequests = await listGdprRequests({ status: "pending" });
  const roleLabel = (role: string) => (common.has(`roles.${role}`) ? common(`roles.${role}`) : role);
  const assignable = (target: UserRole | null) =>
    (target === null ? BACKOFFICE_ROLES : USER_ROLES).filter((role) => canAssignRole(actor.role, target, role)).map((value) => ({ value, label: roleLabel(value) }));

  const header = (
    <>
      <AdminPageHeader title={t("title")} description={t("description")} />
      <LinkTabs
        label={t("tabsLabel")}
        items={[
          { href: BASE, label: t("tabs.users"), active: tab === "users" },
          { href: buildHref(BASE, { tab: "gdpr" }), label: t("tabs.gdpr"), active: tab === "gdpr", count: pendingRequests.length },
        ]}
      />
    </>
  );

  if (tab === "gdpr") {
    const status = enumParam(params, "status", GDPR_STATUSES);
    const type = enumParam(params, "type", GDPR_TYPES);
    const requests = status === "pending" && !type ? pendingRequests : await listGdprRequests({ status, type });
    const pageCount = pageCountOf(requests.length, PAGE_SIZE);
    const current = Math.min(page, pageCount);
    const visible = requests.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
    const hasFilter = status !== undefined || type !== undefined;
    const resetHref = buildHref(BASE, { tab: "gdpr" });

    return (
      <AdminIntlProvider namespaces={["ops", "users"]}>
        {header}
        <Alert tone="info" className="mb-6" title={t("gdpr.infoTitle")}>
          {t("gdpr.infoText")}
        </Alert>
        <Form action={BASE} role="search" aria-label={t("gdpr.filterLabel")} className="mb-5 rounded-xl border border-border bg-surface p-4 shadow-xs">
          <input type="hidden" name="tab" value="gdpr" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={t("gdpr.status")}>
              <Select name="status" defaultValue={status ?? ""} placeholder={common("values.all")} options={GDPR_STATUSES.map((value) => ({ value, label: t(`gdpr.statuses.${value}`) }))} />
            </Field>
            <Field label={t("gdpr.type")}>
              <Select name="type" defaultValue={type ?? ""} placeholder={common("values.all")} options={GDPR_TYPES.map((value) => ({ value, label: t(`gdpr.types.${value}`) }))} />
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button type="submit" variant="secondary" size="sm">
              {common("actions.filter")}
            </Button>
            {hasFilter ? (
              <Link href={resetHref} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                {common("actions.resetFilters")}
              </Link>
            ) : null}
          </div>
        </Form>

        {requests.length === 0 ? (
          <EmptyState icon={<ShieldCheck />} title={hasFilter ? common("empty.filtered") : t("gdpr.emptyTitle")} description={hasFilter ? undefined : t("gdpr.emptyText")} />
        ) : (
          <>
            <p className="mb-3 text-sm text-muted-foreground">{common("pagination.results", { count: requests.length })}</p>
            <Table label={t("tabs.gdpr")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("gdpr.colReceived")}</TableHead>
                  <TableHead>{t("gdpr.type")}</TableHead>
                  <TableHead>{t("gdpr.colAccount")}</TableHead>
                  <TableHead>{t("gdpr.status")}</TableHead>
                  <TableHead>{t("gdpr.colNote")}</TableHead>
                  <TableHead>{t("gdpr.colCompleted")}</TableHead>
                  <TableHead align="right">
                    <span className="sr-only">{t("colActions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((request) => {
                  const isOwn = request.userId === actor.id;
                  return (
                    <TableRow key={request.id}>
                      <TableCell className="whitespace-nowrap">{fmtDateTime(request.createdAt, locale)}</TableCell>
                      <TableCell>{t(`gdpr.types.${request.type}`)}</TableCell>
                      <TableCell className="max-w-64 break-all">{request.email}</TableCell>
                      <TableCell>
                        <Badge tone={request.status === "pending" ? "warning" : request.status === "completed" ? "success" : "neutral"}>{t(`gdpr.statuses.${request.status}`)}</Badge>
                      </TableCell>
                      <TableCell className="max-w-72 min-w-40 break-words whitespace-pre-line">{request.note ?? "–"}</TableCell>
                      <TableCell className="whitespace-nowrap">{fmtDateTime(request.completedAt, locale)}</TableCell>
                      <TableCell align="right" className="min-w-64">
                        {request.status === "pending" ? (
                          <div className="flex flex-col items-end gap-3">
                            {request.type === "erasure" && request.userId && !isOwn ? (
                              <I18nActionButton
                                action={executeErasureAction}
                                fields={{ requestId: request.id }}
                                align="end"
                                variant="danger"
                                success={t("gdpr.erased")}
                                confirm={{ title: t("gdpr.eraseTitle"), description: t("gdpr.eraseText", { email: request.email }), confirmLabel: t("gdpr.erase"), cancelLabel: common("actions.cancel") }}
                              >
                                {t("gdpr.execute")}
                              </I18nActionButton>
                            ) : null}
                            {request.type === "erasure" && isOwn ? <span className="text-sm text-muted-foreground">{t("gdpr.ownRequest")}</span> : null}
                            <details className="w-full text-left">
                              <summary className="cursor-pointer text-right text-sm font-medium underline underline-offset-4">{t("gdpr.rejectOpen")}</summary>
                              <div className="mt-3 rounded-lg border border-border p-3">
                                <I18nForm
                                  action={rejectGdprRequestAction}
                                  hidden={{ requestId: request.id }}
                                  submitLabel={t("gdpr.reject")}
                                  submitVariant="outline"
                                  success={t("gdpr.rejected")}
                                  fields={[{ kind: "textarea", name: "note", label: t("gdpr.reason"), hint: t("gdpr.reasonHint"), required: true, maxLength: 1000, rows: 2 }]}
                                />
                              </div>
                            </details>
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Pagination page={current} pageCount={pageCount} hrefFor={(p) => buildHref(BASE, { tab: "gdpr", status, type, page: p })} labels={labels} className="mt-6" />
          </>
        )}
      </AdminIntlProvider>
    );
  }

  const q = param(params, "q")?.slice(0, 100);
  const role = enumParam(params, "role", USER_ROLES);
  const users = await listUsers({ search: q, role, page, pageSize: PAGE_SIZE });
  const hasFilter = q !== undefined || role !== undefined;
  const now = new Date().getTime();
  const smtp = env().SMTP_HOST.trim() !== "";
  const createRoles = assignable(null);

  return (
    <AdminIntlProvider namespaces={["ops", "users"]}>
      {header}
      <Form action={BASE} role="search" aria-label={t("filterLabel")} className="mb-5 rounded-xl border border-border bg-surface p-4 shadow-xs">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t("search")} className="lg:col-span-2">
            <Input type="search" name="q" defaultValue={q ?? ""} placeholder={t("searchPlaceholder")} maxLength={100} autoComplete="off" />
          </Field>
          <Field label={t("role")}>
            <Select name="role" defaultValue={role ?? ""} placeholder={t("allRoles")} options={USER_ROLES.map((value) => ({ value, label: roleLabel(value) }))} />
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" size="sm">
            {common("actions.filter")}
          </Button>
          {hasFilter ? (
            <Link href={BASE} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              {common("actions.resetFilters")}
            </Link>
          ) : null}
        </div>
      </Form>

      <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">
        {common("pagination.results", { count: users.total })}
      </p>

      {users.items.length === 0 ? (
        <EmptyState icon={<UserRound />} title={hasFilter ? common("empty.filtered") : t("emptyTitle")} />
      ) : (
        <>
          <Table label={t("tabs.users")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("colAccount")}</TableHead>
                <TableHead>{t("role")}</TableHead>
                <TableHead>{t("colStatus")}</TableHead>
                <TableHead>{t("colMfa")}</TableHead>
                <TableHead>{t("colCreated")}</TableHead>
                <TableHead align="right">
                  <span className="sr-only">{t("colActions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.items.map((user) => {
                const locked = user.active && user.lockedUntil !== null && user.lockedUntil.getTime() > now;
                const backoffice = (BACKOFFICE_ROLES as readonly string[]).includes(user.role);
                return (
                  <TableRow key={user.id}>
                    <TableCell className="max-w-72">
                      <div className="font-medium break-all text-foreground">{user.email}</div>
                      <div className="text-xs text-muted-foreground">
                        {user.name ?? t("noName")}
                        {user.emailVerified ? "" : ` · ${t("emailUnverified")}`}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge tone={isAdminRole(user.role) ? "accent" : user.role === "customer" ? "neutral" : "info"}>{roleLabel(user.role)}</Badge>
                    </TableCell>
                    <TableCell>
                      {!user.active ? (
                        <Badge tone="danger" dot>
                          {t("statusDeactivated")}
                        </Badge>
                      ) : locked ? (
                        <>
                          <Badge tone="warning" dot>
                            {t("statusLocked")}
                          </Badge>
                          <div className="mt-1 text-xs text-muted-foreground">{t("lockedUntil", { date: fmtDateTime(user.lockedUntil, locale) })}</div>
                        </>
                      ) : (
                        <Badge tone="success" dot>
                          {t("statusActive")}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {user.mfaEnabled ? <Badge tone="success">{t("mfaOn")}</Badge> : backoffice ? <Badge tone="warning">{t("mfaOff")}</Badge> : <span className="text-muted-foreground">–</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{fmtDate(user.createdAt, locale)}</TableCell>
                    <TableCell align="right">
                      <UserRowActions
                        userId={user.id}
                        email={user.email}
                        role={user.role}
                        roleOptions={assignable(user.role)}
                        active={user.active}
                        locked={locked}
                        isSelf={user.id === actor.id}
                        manageable={canAssignRole(actor.role, user.role, user.role)}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Pagination page={page} pageCount={pageCountOf(users.total, PAGE_SIZE)} hrefFor={(p) => buildHref(BASE, { q, role, page: p })} labels={labels} className="mt-6" />
        </>
      )}

      <div className="mt-8 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Section id="invite" title={t("invite.title")} description={t("invite.description")}>
          {!smtp ? (
            <Alert tone="warning" className="mb-4" title={t("invite.noSmtpTitle")}>
              {t("invite.noSmtpText")}
            </Alert>
          ) : null}
          <I18nForm
            action={inviteStaffAction}
            submitLabel={t("invite.submit")}
            successTemplate={t("invite.success")}
            resetOnSuccess
            fields={[
              { kind: "email", name: "email", label: t("fields.email"), required: true, maxLength: 254, half: true },
              { kind: "text", name: "name", label: t("fields.name"), required: true, maxLength: 120, half: true },
              { kind: "select", name: "role", label: t("role"), required: true, defaultValue: "support", options: createRoles, hint: t("roleHint") },
            ]}
          />
        </Section>
        <Section id="create-staff" title={t("create.title")} description={t("create.description")}>
          <I18nForm
            action={createStaffAction}
            submitLabel={t("create.submit")}
            success={t("create.success")}
            resetOnSuccess
            fields={[
              { kind: "email", name: "email", label: t("fields.email"), required: true, maxLength: 254, half: true },
              { kind: "text", name: "name", label: t("fields.name"), required: true, maxLength: 120, half: true },
              { kind: "select", name: "role", label: t("role"), required: true, defaultValue: "support", options: createRoles },
              { kind: "password", name: "password", label: t("fields.password"), hint: t("fields.passwordHint", { min: PASSWORD_MIN_LENGTH_STAFF }), required: true, autoComplete: "new-password", half: true },
              { kind: "password", name: "passwordConfirm", label: t("fields.passwordConfirm"), required: true, autoComplete: "new-password", half: true },
            ]}
          />
        </Section>
      </div>
      <p className="mt-6 text-sm text-muted-foreground">
        {t("securityHint")}{" "}
        <Link href={OPS_ROUTES.security} className="font-medium underline underline-offset-4">
          {t("toSecurity")}
        </Link>
      </p>
    </AdminIntlProvider>
  );
}
