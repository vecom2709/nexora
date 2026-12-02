import "server-only";
import type { ComplianceModule } from "@/server/contracts";
import { enqueueJob, registerJobHandler, registerRecurringTask } from "@/server/jobs";
import { checkProduct, recheckAll } from "./service";

/**
 * Compliance (GPSR): Pflichtangaben pruefen, Status/Befunde speichern, bei settings.compliance.blockWithoutGpsr
 * aktive Produkte mit fehlenden Pflichtangaben sperren. Prueft keine Berechtigung (Aufrufer).
 */
export { checkProduct, recheckAll };
export {
  getComplianceView,
  getImageRights,
  gpsrInputSchema,
  safetyTextSchema,
  setImageRights,
  updateProductGpsr,
  updateSafetyTexts,
  IMAGE_RIGHTS_KEY,
  type ComplianceCheckResult,
  type GpsrInput,
  type SafetyTextInput,
} from "./service";
export { CE_HINT_CATEGORY_SLUGS, complianceStatusFor, evaluateCompliance, type ComplianceInput, type ImageRights } from "./rules";
export { detectCountry } from "./country";

registerJobHandler("compliance.recheck", async (payload) => {
  await recheckAll({ productIds: payload.productIds });
});

registerRecurringTask("compliance.nightly", async (now) => {
  await enqueueJob("compliance.recheck", {}, { dedupeKey: `compliance.recheck:${now.toISOString().slice(0, 10)}` });
});

const _contract: ComplianceModule = { checkProduct, recheckAll };
void _contract;
