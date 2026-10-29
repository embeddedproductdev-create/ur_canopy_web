import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ToastrService } from "ngx-toastr";
import { httpErrorInterceptor, SUPPRESS_ERROR_TOAST } from "./http-error.interceptor";

describe("httpErrorInterceptor", () => {
  let toasts: string[];
  let http: HttpClient;
  let controller: HttpTestingController;

  beforeEach(() => {
    sessionStorage.clear();
    toasts = [];
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([httpErrorInterceptor])),
        provideHttpClientTesting(),
        { provide: ToastrService, useValue: { error: (message: string) => toasts.push(message) } }
      ]
    });
    http = TestBed.inject(HttpClient);
    controller = TestBed.inject(HttpTestingController);
  });

  afterEach(() => sessionStorage.clear());

  it("toasts the API error message", () => {
    http.get("/meters").subscribe({ error: () => undefined });
    controller.expectOne("/meters").flush({ error: "Meter not found." }, { status: 404, statusText: "Not Found" });
    expect(toasts).toEqual(["Meter not found."]);
  });

  it("does not toast when the caller handles the error itself", () => {
    http
      .get("/meters", { context: new HttpContext().set(SUPPRESS_ERROR_TOAST, true) })
      .subscribe({ error: () => undefined });
    controller.expectOne("/meters").flush({ error: "x" }, { status: 422, statusText: "Unprocessable Entity" });
    expect(toasts).toEqual([]);
  });
});
