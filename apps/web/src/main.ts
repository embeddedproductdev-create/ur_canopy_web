import { provideHttpClient, withInterceptors } from "@angular/common/http";
import { bootstrapApplication } from "@angular/platform-browser";
import { provideAnimations } from "@angular/platform-browser/animations";
import { provideRouter } from "@angular/router";
import { provideToastr } from "ngx-toastr";
import { AppComponent } from "./app/app.component";
import { routes } from "./app/app.routes";
import { httpErrorInterceptor } from "./app/core/http-error.interceptor";
import { provideEnergyData } from "./app/core/data/data.providers";

bootstrapApplication(AppComponent, {
  providers: [
    provideRouter(routes),
    provideHttpClient(withInterceptors([httpErrorInterceptor])),
    provideAnimations(),
    provideToastr({ timeOut: 3500, positionClass: "toast-bottom-right" }),
    provideEnergyData()
  ]
}).catch((error: unknown) => {
  console.error("Unable to start Energy Monitor.", error);
});
