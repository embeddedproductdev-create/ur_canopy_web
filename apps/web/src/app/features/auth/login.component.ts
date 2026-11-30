import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";
import { ActivatedRoute, Router } from "@angular/router";
import { RouterLink } from "@angular/router";
import { environment } from "../../../environments/environment";
import { ApiLoginService } from "../../core/api-login.service";
import { AuthService } from "../../core/auth.service";
import { DEMO_USERS, ROLE_LABELS, type UserRole } from "../../core/models";

@Component({
  selector: "app-login",
  standalone: true,
  imports: [RouterLink],
  templateUrl: "./login.component.html",
  styleUrl: "./login.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly apiLogin = inject(ApiLoginService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly roles = DEMO_USERS.map((user) => ({
    role: user.role,
    name: ROLE_LABELS[user.role],
    email: user.email
  }));
  readonly selectedRole = signal<UserRole>("company_admin");

  readonly errorMessage = signal("");

  login(): void {
    if (environment.dataSource === "api") {
      this.apiLogin.login(this.selectedRole()).subscribe({
        next: () => this.navigateAfterLogin(),
        error: () => this.errorMessage.set("Sign-in failed. Check that the API is running.")
      });
      return;
    }
    this.auth.loginAs(this.selectedRole());
    this.navigateAfterLogin();
  }

  private navigateAfterLogin(): void {
    const requested = this.route.snapshot.queryParamMap.get("returnUrl");
    const safeReturn = requested !== null && requested.startsWith("/") && !requested.startsWith("//")
      ? requested
      : "/analytics";
    void this.router.navigateByUrl(safeReturn);
  }
}
