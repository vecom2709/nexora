import "server-only";
import type { FinderModule } from "@/server/contracts";
import { registerJobHandler } from "@/server/jobs";
import { importCandidate, listCandidates, rescoreCandidates } from "./service";

/**
 * Product Finder: Kandidaten aus Lieferantenfeeds, Opportunity Score 0-100 aus Lieferantendaten und eigenen
 * Verkaufsdaten (Marktdaten ohne Quelle = "unbekannt"), Uebernahme als Produktentwurf.
 * Prueft keine Berechtigung (Aufrufer).
 */
export { importCandidate, listCandidates, rescoreCandidates };
export {
  candidateFeedRowSchema,
  getCandidate,
  resolveCategoryHint,
  setCandidateStatus,
  upsertCandidatesFromFeed,
  type CandidateFeedRow,
} from "./service";
export { ALWAYS_UNKNOWN_FACTORS, coverageOf, MIN_COVERAGE, SCORE_VERSION, SCORE_WEIGHTS, scoreCandidate, type ScoreFactorKey, type ScoreInput } from "./score";

registerJobHandler("finder.rescore", async (payload) => {
  await rescoreCandidates({ supplierId: payload.supplierId, candidateIds: payload.candidateIds });
});

const _contract: FinderModule = { rescoreCandidates, importCandidate, listCandidates };
void _contract;
