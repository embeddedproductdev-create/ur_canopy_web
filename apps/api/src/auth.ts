import { jwtVerify, SignJWT } from "jose";
import type { Claims, UserRole } from "./types.js";

const ROLES: readonly UserRole[] = ["platform_admin", "company_admin", "site_manager", "viewer"];

export interface DevUser extends Claims {
  sub: string;
  name: string;
  email: string;
}

/** Sample users for the development-only login; tenants and sites match the seeded fleet. */
export const DEV_USERS: readonly DevUser[] = [
  { sub: "dev-platform", name: "Aarav Sharma", email: "platform@example.test", tenantId: "tenant-001", role: "platform_admin", siteIds: ["site-001", "site-002"] },
  { sub: "dev-company", name: "Meera Patel", email: "company@example.test", tenantId: "tenant-001", role: "company_admin", siteIds: ["site-001", "site-002"] },
  { sub: "dev-manager", name: "Kabir Rao", email: "manager@example.test", tenantId: "tenant-001", role: "site_manager", siteIds: ["site-001"] },
  { sub: "dev-viewer", name: "Ananya Iyer", email: "viewer@example.test", tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] },
];

const encode = (secret: string) => new TextEncoder().encode(secret);

export async function verifyToken(token: string, secret: string): Promise<Claims | null> {
  try {
    const { payload } = await jwtVerify(token, encode(secret), { algorithms: ["HS256"] });
    const { tenantId, role, siteIds } = payload;
    if (
      typeof tenantId !== "string" ||
      tenantId.length === 0 ||
      typeof role !== "string" ||
      !ROLES.includes(role as UserRole) ||
      !Array.isArray(siteIds) ||
      !siteIds.every((id) => typeof id === "string")
    ) {
      return null;
    }
    return { tenantId, role: role as UserRole, siteIds: siteIds as string[] };
  } catch {
    return null;
  }
}

export async function signDevToken(user: DevUser, secret: string): Promise<string> {
  return new SignJWT({
    name: user.name,
    email: user.email,
    tenantId: user.tenantId,
    role: user.role,
    siteIds: [...user.siteIds],
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.sub)
    .setIssuedAt()
    .setExpirationTime("8h")
    .sign(encode(secret));
}
