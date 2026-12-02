import "server-only";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import type { ProductPerformance } from "@/server/marketing";
import { marketingFormat } from "./page-parts";

/** Produktauswertung (Menge, Netto, Einkauf, Rohertrag) aus echten Bestellungen. */
export async function ProductTable({ title, rows }: { title: string; rows: ProductPerformance[] }) {
  const [t, fmt] = await Promise.all([getAdminTranslations("marketing"), marketingFormat()]);
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      <Table label={title}>
        <TableHeader>
          <TableRow>
            <TableHead>{t("performance.product")}</TableHead>
            <TableHead className="text-right">{t("performance.quantity")}</TableHead>
            <TableHead className="text-right">{t("performance.productNet")}</TableHead>
            <TableHead className="text-right">{t("performance.cost")}</TableHead>
            <TableHead className="text-right">{t("performance.grossProfit")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.productId ?? row.name}>
              <TableCell>{row.name}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt.number(row.quantity)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt.money(row.netCents)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt.money(row.costCents)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt.money(row.grossProfitCents)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">{t("performance.grossProfitHint")}</p>
    </div>
  );
}

