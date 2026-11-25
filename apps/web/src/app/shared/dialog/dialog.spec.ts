import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { ConfirmDialogComponent } from "./confirm-dialog.component";
import { ModalComponent } from "./modal.component";

@Component({
  standalone: true,
  imports: [ModalComponent],
  template: `<app-modal title="Command history" subtitle="meter-1" [busy]="busy" (closed)="closes = closes + 1"><p class="inner">Hello</p></app-modal>`
})
class ModalHost {
  busy = false;
  closes = 0;
}

@Component({
  standalone: true,
  imports: [ConfirmDialogComponent],
  template: `<app-confirm-dialog title="Remove meter" message="Remove Main incomer?" confirmLabel="Remove" [busy]="busy" (confirmed)="yes = yes + 1" (cancelled)="no = no + 1" />`
})
class ConfirmHost {
  busy = false;
  yes = 0;
  no = 0;
}

describe("ModalComponent", () => {
  function render() {
    const fixture = TestBed.createComponent(ModalHost);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  afterEach(() => TestBed.resetTestingModule());

  it("shows its title, subtitle and projected content in a dialog", () => {
    const { root } = render();
    const dialog = root.querySelector("[role='dialog']");
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(dialog?.querySelector("h2")?.textContent).toContain("Command history");
    expect(dialog?.textContent).toContain("meter-1");
    expect(dialog?.querySelector(".inner")?.textContent).toBe("Hello");
  });

  it("closes from the close button, the backdrop and Escape", () => {
    const { fixture, root } = render();
    root.querySelector<HTMLElement>(".modal-close")!.click();
    root.querySelector<HTMLElement>(".modal-backdrop")!.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(3);
  });

  it("does not close when the dialog itself is clicked", () => {
    const { fixture, root } = render();
    root.querySelector<HTMLElement>("[role='dialog']")!.click();
    expect(fixture.componentInstance.closes).toBe(0);
  });

  it("cannot be closed while busy", () => {
    const { fixture, root } = render();
    fixture.componentInstance.busy = true;
    fixture.detectChanges();
    root.querySelector<HTMLElement>(".modal-close")!.click();
    root.querySelector<HTMLElement>(".modal-backdrop")!.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(fixture.componentInstance.closes).toBe(0);
  });

  it("moves focus into the dialog", () => {
    const { root } = render();
    expect(root.querySelector("[role='dialog']")?.contains(document.activeElement)).toBeTrue();
  });
});

describe("ConfirmDialogComponent", () => {
  function render() {
    const fixture = TestBed.createComponent(ConfirmHost);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  afterEach(() => TestBed.resetTestingModule());

  it("asks with the message and the confirm label", () => {
    const { root } = render();
    expect(root.querySelector("[role='alertdialog']")).not.toBeNull();
    expect(root.querySelector(".confirm-message")?.textContent).toContain("Remove Main incomer?");
    expect(root.querySelector(".confirm-yes")?.textContent).toContain("Remove");
  });

  it("confirms once and cancels once", () => {
    const { fixture, root } = render();
    root.querySelector<HTMLElement>(".confirm-yes")!.click();
    expect(fixture.componentInstance.yes).toBe(1);
    root.querySelector<HTMLElement>(".confirm-no")!.click();
    expect(fixture.componentInstance.no).toBe(1);
  });

  it("cancels on Escape and disables both buttons while busy", () => {
    const { fixture, root } = render();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(fixture.componentInstance.no).toBe(1);
    fixture.componentInstance.busy = true;
    fixture.detectChanges();
    expect(root.querySelector<HTMLButtonElement>(".confirm-yes")?.disabled).toBeTrue();
    expect(root.querySelector<HTMLButtonElement>(".confirm-no")?.disabled).toBeTrue();
  });
});
