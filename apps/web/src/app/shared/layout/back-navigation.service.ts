import { Location } from "@angular/common";
import { inject, Injectable } from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";
import { filter } from "rxjs";

/**
 * The back arrows of the pages: go back to the page the user came from. When the page was opened directly
 * (a bookmark, a refresh, a new tab) there is nothing to go back to, so the page's own parent is used.
 */
@Injectable({ providedIn: "root" })
export class BackNavigationService {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private navigations = 0;

  constructor() {
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd)).subscribe(() => (this.navigations += 1));
  }

  back(fallback: readonly string[]): void {
    if (this.navigations > 1) this.location.back();
    else void this.router.navigate([...fallback]);
  }
}
