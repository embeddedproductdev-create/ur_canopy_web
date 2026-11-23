import { TestBed } from "@angular/core/testing";
import { AuthService } from "../../core/auth.service";
import { UsersComponent } from "./users.component";

describe("UsersComponent", () => {
  function render() {
    TestBed.configureTestingModule({ imports: [UsersComponent] });
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(UsersComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("describes the four access roles with what each can see and do", () => {
    const root = render();
    const names = Array.from(root.querySelectorAll(".role-row .role-name")).map((cell) => cell.textContent?.trim());
    expect(names).toEqual(["Platform admin", "Company admin", "Site manager", "Viewer"]);
    const rows = Array.from(root.querySelectorAll(".role-row"));
    expect(rows.every((row) => (row.querySelector(".role-scope")?.textContent ?? "").trim().length > 0)).toBeTrue();
    expect(rows.every((row) => (row.querySelector(".role-pages")?.textContent ?? "").trim().length > 0)).toBeTrue();
  });

  it("shows who is signed in and highlights their role", () => {
    const root = render();
    const signedIn = root.querySelector(".signed-in")?.textContent ?? "";
    expect(signedIn).toContain("Company admin");
    expect(root.querySelector(".role-row.current .role-name")?.textContent?.trim()).toBe("Company admin");
  });

  it("is honest that accounts are not managed here yet", () => {
    const note = render().querySelector(".users-note")?.textContent ?? "";
    expect(note).toContain("development");
    expect(note).toContain("not managed");
  });
});
