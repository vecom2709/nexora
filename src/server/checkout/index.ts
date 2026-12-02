import "server-only";
import type { CheckoutModule } from "@/server/contracts";
import { addToCart, applyDiscountCode, clearCart, getCart, removeCartItem, updateCartItem } from "./cart";
import { listShippingOptions, placeOrder, quoteCheckout } from "./place-order";

export { addToCart, applyDiscountCode, clearCart, getCart, removeCartItem, updateCartItem };
export { listShippingOptions, placeOrder, quoteCheckout };
export { MIN_ORDER_TOTAL_CENTS, SHIPPING_TAX_REF } from "./place-order";
export { resolveCustomerLocale } from "./customer-locale";
export { isPurchasableProduct } from "./visibility";
export { allocateDiscount, computeDiscountCents, MAX_CART_QUANTITY } from "./pricing";
export {
  createDiscountCode,
  createShippingRate,
  deleteDiscountCode,
  deleteShippingRate,
  listDiscountCodes,
  listShippingRates,
  updateDiscountCode,
  updateShippingRate,
} from "./admin";
export type {
  DiscountCodeAdminRow,
  DiscountCodeInput,
  DiscountCodePatch,
  ShippingRateInput,
  ShippingRatePatch,
  ShippingRateRow,
} from "./admin";

const _contract: CheckoutModule = {
  getCart,
  addToCart,
  updateCartItem,
  removeCartItem,
  applyDiscountCode,
  listShippingOptions,
  quoteCheckout,
  placeOrder,
};
void _contract;
