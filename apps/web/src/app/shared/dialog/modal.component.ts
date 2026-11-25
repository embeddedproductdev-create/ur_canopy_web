import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  input,
  output,
  viewChild
} from "@angular/core";

/** A popup over the page: title, content, and a way out (close button, backdrop, Escape) unless busy. */
@Component({
  selector: "app-modal",
  standalone: true,
  template: `
    <div class="modal-backdrop" role="presentation" (click)="close()">
      <section
        #dialog
        class="modal-dialog"
        [attr.role]="role()"
        aria-modal="true"
        aria-labelledby="modal-title"
        tabindex="-1"
        (click)="$event.stopPropagation()"
      >
        <header class="modal-head">
          <div>
            <h2 id="modal-title">{{ title() }}</h2>
            @if (subtitle()) { <p class="modal-subtitle">{{ subtitle() }}</p> }
          </div>
          <button type="button" class="modal-close" aria-label="Close" [disabled]="busy()" (click)="close()">
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </header>
        <div class="modal-body"><ng-content /></div>
      </section>
    </div>
  `,
  styles: [
    `
      .modal-backdrop { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; overflow-y: auto; padding: 16px; background: #0b1f3370; }
      .modal-dialog { width: min(100%, var(--modal-width, 720px)); max-height: 92vh; overflow-y: auto; padding: 22px 24px; border-radius: 16px; background: var(--u-card, #fff); box-shadow: 0 20px 50px #0b1f3340; outline: none; }
      .modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
      .modal-head h2 { margin: 0; font-size: 18px; font-weight: 600; }
      .modal-subtitle { margin: 4px 0 0; color: var(--u-muted, #6b7785); font-size: 13px; }
      .modal-close { width: 32px; height: 32px; border: 0; background: transparent; color: var(--u-muted, #6b7785); font-size: 16px; cursor: pointer; }
      .modal-close:disabled { opacity: .4; cursor: progress; }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ModalComponent implements AfterViewInit {
  readonly title = input.required<string>();
  readonly subtitle = input("");
  /** While busy (saving, removing) the popup cannot be dismissed. */
  readonly busy = input(false);
  readonly role = input<"dialog" | "alertdialog">("dialog");
  readonly closed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLElement>>("dialog");

  ngAfterViewInit(): void {
    this.dialog().nativeElement.focus();
  }

  @HostListener("document:keydown.escape")
  close(): void {
    if (!this.busy()) this.closed.emit();
  }
}
