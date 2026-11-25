import { ChangeDetectionStrategy, Component, input, output } from "@angular/core";
import { ModalComponent } from "./modal.component";

/** "Are you sure?" popup, used before anything is removed. Escape or Cancel leaves everything as it was. */
@Component({
  selector: "app-confirm-dialog",
  standalone: true,
  imports: [ModalComponent],
  template: `
    <app-modal [title]="title()" role="alertdialog" [busy]="busy()" style="--modal-width: 440px" (closed)="cancelled.emit()">
      <p class="confirm-message">{{ message() }}</p>
      <div class="confirm-actions">
        <button type="button" class="confirm-no" [disabled]="busy()" (click)="cancelled.emit()">Cancel</button>
        <button type="button" class="confirm-yes" [disabled]="busy()" (click)="confirmed.emit()">{{ confirmLabel() }}</button>
      </div>
    </app-modal>
  `,
  styles: [
    `
      .confirm-message { margin: 0 0 18px; font-size: 14px; line-height: 1.5; }
      .confirm-actions { display: flex; justify-content: flex-end; gap: 10px; }
      .confirm-actions button { display: inline-flex; align-items: center; justify-content: center; border-radius: 10px; padding: 9px 16px; font-size: 13px; font-weight: 600; cursor: pointer; }
      .confirm-no { border: 1px solid var(--u-line, #e5eaed); background: var(--u-card, #fff); color: var(--u-ink, #20384e); }
      .confirm-yes { border: 1px solid #b3263a; background: #b3263a; color: #fff; }
      button:disabled { opacity: .55; cursor: progress; }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ConfirmDialogComponent {
  readonly title = input("Are you sure?");
  readonly message = input.required<string>();
  readonly confirmLabel = input("Remove");
  readonly busy = input(false);
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();
}
