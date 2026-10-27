import { HttpErrorResponse, HttpInterceptorFn } from "@angular/common/http";
import { inject } from "@angular/core";
import { ToastrService } from "ngx-toastr";
import { catchError, throwError } from "rxjs";
import { AuthService } from "./auth.service";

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
            : error.message
          : "An unexpected error occurred.";
      toastr.error(message, "Request failed");
      return throwError(() => error);
    })
  );
};
