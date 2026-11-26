import { Injectable, signal } from "@angular/core";

/** What a page tells the header: today the name of the site it shows, for the breadcrumb (Location > POONAM). */
@Injectable({ providedIn: "root" })
export class PageDetailService {
  readonly siteName = signal<string | null>(null);
}
