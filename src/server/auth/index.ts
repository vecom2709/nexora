import "server-only";
import type { AuthModule } from "@/server/contracts";
import { audit } from "./audit";
import { decryptSecret, encryptSecret, hashToken, randomToken } from "./crypto";
import { rateLimit } from "./rate-limit";
import { getCurrentUser, requireAdmin, requireStaff, requireUser } from "./sessions";

/* Vertragsfunktionen (AuthModule) */
export { getCurrentUser, requireUser, requireStaff, requireAdmin, audit, rateLimit, encryptSecret, decryptSecret, hashToken, randomToken };

/* Sitzungen */
export {
  SESSION_POLICY,
  sessionCookieName,
  sessionCookieOptions,
  requireUserOrRedirect,
  requireStaffOrRedirect,
  requireAdminOrRedirect,
  logoutAll,
  listSessions,
  revokeSession,
  cleanupExpiredAuthData,
  type SessionInfo,
} from "./sessions";

/* Rollen und Berechtigungen */
export {
  USER_ROLES,
  BACKOFFICE_ROLES,
  STAFF_ROLES,
  ADMIN_ROLES,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  can,
  canAny,
  canAssignRole,
  permissionsFor,
  isUserRole,
  isPermission,
  isBackofficeRole,
  isStaffRole,
  isAdminRole,
  requirePermission,
  requireAnyPermission,
  requireBackoffice,
  requirePermissionOrRedirect,
  requireBackofficeOrRedirect,
  type UserRole,
  type BackofficeRole,
  type Permission,
} from "./permissions";

/* Verwaltungssprache */
export { setAdminLocale, ADMIN_LOCALE_COOKIE } from "./admin-locale";

/* Anmeldung und zweiter Faktor */
export {
  LOGIN_MAX_FAILURES,
  LOGIN_LOCK_MINUTES,
  login,
  logout,
  verifyTotp,
  beginTotpEnrollment,
  confirmTotpEnrollment,
  disableTotp,
} from "./login";

/* Registrierung, E-Mail-Bestaetigung, Passwort-Reset */
export {
  PASSWORD_RESET_TTL_MINUTES,
  EMAIL_VERIFY_TTL_HOURS,
  register,
  requestEmailVerification,
  verifyEmail,
  requestPasswordReset,
  resetPassword,
  type RegisterInput,
} from "./registration";

/* Passwoerter */
export {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MIN_LENGTH_STAFF,
  PASSWORD_MAX_LENGTH,
  hashPassword,
  verifyPassword,
  needsRehash,
  assertPasswordPolicy,
} from "./password";

/* Anfragekontext und CSRF */
export { getClientIp, getUserAgent, clientIpFromHeaders, assertSameOrigin } from "./request";

/* Audit */
export { sanitizeAuditData, listAuditLog, type AuditLogEntry, type AuditLogFilter, type AuditLogPage } from "./audit";

/* Kundenkonto */
export {
  getProfile,
  updateProfile,
  changePassword,
  listAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
  setDefaultAddress,
  type Address,
  type AddressInput,
  type ProfileInput,
  type UserProfile,
} from "./account";

/* DSGVO */
export {
  exportUserData,
  requestErasure,
  eraseUser,
  listGdprRequests,
  rejectGdprRequest,
  type GdprRequest,
  type UserDataExport,
} from "./gdpr";

/* Benutzerverwaltung */
export {
  listUsers,
  createStaffUser,
  setUserRole,
  deactivateUser,
  reactivateUser,
  countOtherActiveAdmins,
  type AdminUserView,
  type CreateStaffInput,
  type ListUsersQuery,
} from "./admin";

const _contract: AuthModule = {
  getCurrentUser,
  requireUser,
  requireStaff,
  requireAdmin,
  audit,
  rateLimit,
  encryptSecret,
  decryptSecret,
  hashToken,
  randomToken,
};
void _contract;
