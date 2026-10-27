import { ChangeDetectionStrategy, Component, computed, input, output, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { NgSelectModule } from "@ng-select/ng-select";
import type { DashboardFilters, Site } from "../../core/models";

function defaultFilters(): DashboardFilters {
  const today = new Date().toISOString().slice(0, 10);
  return { startDate: today.slice(0, 8) + "01", endDate: today, state: "", city: "", zone: "" };
}

@Component({
  selector: "app-filter-bar",
  standalone: true,
  imports: [FormsModule, NgSelectModule],
  template: `
    <section class="filter-bar" aria-label="Dashboard filters">
      <div class="filter-title"><span class="filter-icon"><i class="fa-solid fa-sliders" aria-hidden="true"></i></span><strong>Filters</strong></div>
      <div class="filter-field date-field"><label for="filter-start">From</label><input id="filter-start" type="date" [ngModel]="filters().startDate" (ngModelChange)="update('startDate', $event)" /></div>
      <div class="filter-field date-field"><label for="filter-end">To</label><input id="filter-end" type="date" [ngModel]="filters().endDate" (ngModelChange)="update('endDate', $event)" /></div>
      <div class="filter-field"><label>State</label><ng-select [items]="states()" [ngModel]="filters().state" (ngModelChange)="update('state', $event)" [clearable]="true" placeholder="All states"></ng-select></div>
      <div class="filter-field"><label>City</label><ng-select [items]="cities()" [ngModel]="filters().city" (ngModelChange)="update('city', $event)" [clearable]="true" placeholder="All cities"></ng-select></div>
      <div class="filter-field"><label>Zone</label><ng-select [items]="zones()" [ngModel]="filters().zone" (ngModelChange)="update('zone', $event)" [clearable]="true" placeholder="All zones"></ng-select></div>
      <button class="filter-reset" type="button" (click)="reset()"><i class="fa-solid fa-arrow-rotate-left" aria-hidden="true"></i><span>Reset</span></button>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .filter-bar { display: flex; align-items: end; gap: 12px; padding: 13px 14px; border: 1px solid #e9edf0; border-radius: 11px; background: #fff; }
    .filter-title { display: flex; height: 37px; align-items: center; gap: 8px; padding: 0 10px 0 0; color: #33495d; font-size: 10px; white-space: nowrap; }
    .filter-icon { display: grid; width: 27px; height: 27px; place-items: center; border-radius: 7px; background: #edf6f1; color: #328369; font-size: 10px; }
    .filter-field { display: grid; min-width: 95px; flex: 1 1 115px; gap: 5px; }
    .filter-field label { color: #8995a0; font-size: 8px; font-weight: 650; }
    .filter-field input { width: 100%; height: 34px; padding: 0 8px; border: 1px solid #e7ebee; border-radius: 6px; outline: none; color: #506375; font-size: 9px; }
    .filter-field input:focus { border-color: #63ac91; }
    .filter-field ::ng-deep .ng-select .ng-select-container { min-height: 34px; border-color: #e7ebee; border-radius: 6px; box-shadow: none; color: #506375; font-size: 9px; }
    .filter-field ::ng-deep .ng-select.ng-select-focused .ng-select-container { border-color: #63ac91; }
    .filter-field ::ng-deep .ng-placeholder, .filter-field ::ng-deep .ng-value { color: #657686; }
    .filter-reset { display: flex; height: 34px; align-items: center; gap: 6px; padding: 0 3px; border: 0; background: transparent; color: #628174; font-size: 9px; white-space: nowrap; }
    .filter-reset:hover { color: #25775e; }
    @media (max-width: 900px) { .filter-bar { flex-wrap: wrap; } .filter-title { flex: 1 0 100%; height: auto; } .filter-field { flex-basis: 28%; } }
    @media (max-width: 520px) { .filter-field { flex-basis: 42%; } .date-field { flex-basis: 42%; } .filter-reset { margin-left: auto; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class FilterBarComponent {
  readonly sites = input<readonly Site[]>([]);
  readonly filtersChanged = output<DashboardFilters>();
  readonly filters = signal<DashboardFilters>(defaultFilters());
  readonly states = computed(() => this.unique(this.sites().map((site) => site.state)));
  readonly cities = computed(() => this.unique(this.sites().map((site) => site.city)));
  readonly zones = computed(() => this.unique(this.sites().map((site) => site.zone)));

  update(field: keyof DashboardFilters, value: string): void {
    this.filters.update((current) => ({ ...current, [field]: value }));
    this.filtersChanged.emit(this.filters());
  }

  reset(): void {
    this.filters.set(defaultFilters());
    this.filtersChanged.emit(this.filters());
  }

  private unique(values: readonly string[]): readonly string[] {
    return [...new Set(values)].sort((first, second) => first.localeCompare(second));
  }
}
