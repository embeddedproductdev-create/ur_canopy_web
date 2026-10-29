import { computed, Injectable, signal } from "@angular/core";
import { DEMO_USERS, type UserClaims, type UserRole } from "./models";

const TOKEN_KEY = "energy-monitor-demo-token";
const ROLE_SET = new Set<UserRole>([
  "platform_admin",
  "company_admin",
  "site_manager",
  "viewer"
]);

@Injectable({ providedIn: "root" })
export class AuthService {
  private readonly claimsState = signal<UserClaims | null>(this.restoreClaims());
  readonly claims = this.claimsState.asReadonly();
  readonly isAuthenticated = computed(() => this.claimsState() !== null);

  loginAs(role: UserRole): UserClaims {
    const user = DEMO_USERS.find((candidate) => candidate.role === role);
    if (user === undefined) {
      throw new Error(`No mock user is configured for role ${role}.`);
    }
    const token = this.createDemoToken(user);
    this.writeToken(token);
    this.claimsState.set(user);
    return user;
  }

  /** Stores a token issued by the API together with the claims it carries. */
  startSession(token: string, claims: UserClaims): void {
    this.writeToken(token);
    this.claimsState.set(claims);
  }

  logout(): void {
    this.removeToken();
    this.claimsState.set(null);
  }

  token(): string | null {
    return this.readToken();
  }

  private restoreClaims(): UserClaims | null {
    const token = this.readToken();
    if (token === null) {
      return null;
    }
    const payload = token.split(".")[1];
    if (payload === undefined) {
      this.removeToken();
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(this.decodeBase64Url(payload));
      if (this.isClaims(parsed)) {
        return parsed;
      }
    } catch {
      this.removeToken();
      return null;
    }
    this.removeToken();
    return null;
  }

  private isClaims(value: unknown): value is UserClaims {
    if (typeof value !== "object" || value === null) {
      return false;
    }
    const record = value as Record<string, unknown>;
    return (
      typeof record["sub"] === "string" &&
      typeof record["name"] === "string" &&
      typeof record["email"] === "string" &&
      typeof record["tenantId"] === "string" &&
      typeof record["role"] === "string" &&
      ROLE_SET.has(record["role"] as UserRole) &&
      Array.isArray(record["siteIds"]) &&
      record["siteIds"].every((siteId: unknown) => typeof siteId === "string")
    );
  }

  private decodeBase64Url(value: string): string {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    return atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  }

  private createDemoToken(claims: UserClaims): string {
    const payload = btoa(JSON.stringify(claims));
    return `demo.${payload}.mock-signature`;
  }

  private readToken(): string | null {
    return typeof sessionStorage === "undefined"
      ? null
      : sessionStorage.getItem(TOKEN_KEY);
  }

  private writeToken(token: string): void {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(TOKEN_KEY, token);
    }
  }

  private removeToken(): void {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(TOKEN_KEY);
    }
  }
}
