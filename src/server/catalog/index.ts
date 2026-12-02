import "server-only";
import type { CatalogModule } from "@/server/contracts";
import { getCategoryBySlug, getProductBySlug, listCategories, listProducts } from "./storefront";
import { releaseStock, reserveStock } from "./stock";

/**
 * Katalog: Produkte, Varianten, Kategorien, Uebersetzungen, Bestand.
 * Vertragsfunktionen (CatalogModule) plus Verwaltungsfunktionen fuer das Backoffice.
 */
export { listProducts, getProductBySlug, listCategories, getCategoryBySlug, reserveStock, releaseStock };
export {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_OPTION_FILTERS,
  MAX_OPTION_VALUES,
  SHOP_SORTS,
  BESTSELLER_ORDER_STATUSES,
  BESTSELLER_WINDOW_DAYS,
  getVariantsByIds,
  searchProducts,
  getListingFacets,
  getProductSummariesByIds,
  listRelatedProducts,
  getProductShopDetails,
  listBestsellers,
  optionFacets,
} from "./storefront";
export type {
  CatalogVariantDetail,
  ShopSort,
  ShopListQuery,
  ListingFilters,
  ListingFacets,
  ProductListResult,
  SearchResult,
  ProductShopDetails,
} from "./storefront";
export { getCompareItems, attributesFromVariants, MAX_COMPARE_ITEMS } from "./compare";
export { isShopVisible, shopVisibleCondition, SHOP_HIDDEN_APPROVAL_STATES, type ShopVisibilityFields } from "./visibility";
export { slugify } from "./slug";
export { seedCategories, SEED_CATEGORIES, SEED_CATEGORIES_MARKER, type SeedCategoriesResult } from "./seed-categories";
export {
  createProduct,
  updateProduct,
  setProductStatus,
  deleteProduct,
  upsertProductTranslation,
  addProductImage,
  removeProductImage,
  reorderProductImages,
  createVariant,
  updateVariant,
  deleteVariant,
  adjustStock,
  setStock,
  getLowStockVariants,
  adminListProducts,
  adminGetProduct,
  adminListCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  upsertCategoryTranslation,
  isHttpsUrl,
} from "./admin";
export type {
  ProductStatus,
  AdminProduct,
  AdminProductTranslation,
  AdminProductImage,
  AdminVariant,
  AdminProductListItem,
  AdminProductListQuery,
  AdminCategory,
  LowStockVariant,
  CreateProductInput,
  UpdateProductInput,
  ProductTranslationInput,
  ProductImageInput,
  CreateVariantInput,
  UpdateVariantInput,
  CreateCategoryInput,
  UpdateCategoryInput,
  CategoryTranslationInput,
} from "./admin";

const _contract: CatalogModule = { listProducts, getProductBySlug, listCategories, getCategoryBySlug, reserveStock, releaseStock };
void _contract;
