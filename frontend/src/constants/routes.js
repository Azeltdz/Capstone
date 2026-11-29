export const CASHIER_LOGIN_PATH = "/";
export const OWNER_LOGIN_PATH = "/owner-login";
export const KITCHEN_LOGIN_PATH = "/kitchen-login";

export const homeFor = (role) => ({ owner: "/owner", kitchen: "/kitchen" })[role] ?? "/cashier";

export const loginPathFor = (allowedRoles) => {
  if (allowedRoles?.includes("owner") && !allowedRoles.includes("cashier")) return OWNER_LOGIN_PATH;
  if (allowedRoles?.length === 1 && allowedRoles[0] === "kitchen") return KITCHEN_LOGIN_PATH;
  return CASHIER_LOGIN_PATH;
};