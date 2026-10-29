import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from "@angular/common/http";
import { inject } from "@angular/core";
import { ToastrService } from "ngx-toastr";
import { catchError, throwError } from "rxjs";
import { AuthService } from "./auth.service";

/** Set on requests whose caller reports failures itself, so no generic toast is shown. */
export const SUPPRESS_ERROR_TOAST = new HttpContextToken<boolean>(() => false);

function apiMessage(error: HttpErrorResponse): string {
  const body: unknown = error.error;
  if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
    return body.error;
  }
  return error.message;
}

export const httpErrorInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthService);
  const toastr = inject(ToastrService);
  const token = auth.token();
  const authorizedRequest =
    token === null
      ? request
      : request.clone({ setHeaders: { Authorization: `Bearer ${token}` } });

  return next(authorizedRequest).pipe(
    catchError((error: unknown) => {
      const message =
        error instanceof HttpErrorResponse
          ? error.status === 0
            ? "The service is unavailable. Check your connection and try again."
            : apiMessage(error)
          : "An unexpected error occurred.";
      if (!request.context.get(SUPPRESS_ERROR_TOAST)) {
        toastr.error(message, "Request failed");
      }
      return throwError(() => error);
    })
  );
};
