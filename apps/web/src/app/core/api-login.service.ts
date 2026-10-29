import { HttpClient } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { map, type Observable } from "rxjs";
import { environment } from "../../environments/environment";
import { AuthService } from "./auth.service";
import type { UserClaims, UserRole } from "./models";

interface DevLoginResponse {
  readonly token: string;
  readonly user: UserClaims;
}

/** Signs in through the API's development login so requests carry a verifiable JWT. */
@Injectable({ providedIn: "root" })
export class ApiLoginService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  login(role: UserRole): Observable<UserClaims> {
    return this.http
      .post<DevLoginResponse>(`${environment.apiBaseUrl}/auth/dev-login`, { role })
      .pipe(
        map((response) => {
          this.auth.startSession(response.token, response.user);
          return response.user;
        })
      );
  }
}
