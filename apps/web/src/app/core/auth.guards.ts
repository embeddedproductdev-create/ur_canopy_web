import { inject } from "@angular/core";
import { CanActivateFn, Router } from "@angular/router";
import { AuthService } from "./auth.service";
import type { UserRole } from "./models";

export const authenticatedGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isAuthenticated()
    ? true
    : router.createUrlTree(["/login"], { queryParams: { returnUrl: state.url } });
};

export const guestGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.isAuthenticated() ? inject(Router).createUrlTree(["/dashboard"]) : true;
};

export const roleGuard: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const claims = auth.claims();
  const allowedRoles = route.data["roles"] as readonly UserRole[] | undefined;
  if (claims === null) {
    return router.createUrlTree(["/login"]);
  }
  return allowedRoles === undefined || allowedRoles.includes(claims.role)
    ? true
    : router.createUrlTree(["/dashboard"]);
};
