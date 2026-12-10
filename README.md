# Bal Sabha Tracker

A browser-only prototype for organizing Bal Sabha rosters, taking Sunday attendance, and reviewing monthly attendance.

## Run locally

From this directory, run `python3 -m http.server 8000` and open `http://localhost:8000`.

## Publish as a website or installable app

This repository is configured to publish through GitHub Pages. In repository settings, choose **Pages → Build and deployment → GitHub Actions**. Then commit and push to `main`; the workflow in `.github/workflows/deploy-pages.yml` publishes the site at `https://sajjupat-afk.github.io/KST-Vibes/`. The included manifest and service worker let visitors install it from a supported mobile browser; HTTPS is required in production. The service worker caches the app shell for offline launch. Netlify is also supported through the included `netlify.toml`.

The published app includes a versioned static copy of the recovered roster. On the first open, an empty browser store loads that seed. Configure the Apps Script web app URL under Google Sheets settings to synchronize Sabha edits, additions, removals, and attendance. The app polls the sheet every 60 seconds and preserves local data if the shared service is unavailable. Because this roster contains minors' names and attendance, do not treat browser-local login as production security.

Create an account with a username and password. To show `Welcome, Sahaj`, sign in with the username `Sahaj`. Accounts and records are stored in the current browser only; they are not shared across devices or users.

## Import a roster

Use **Import sheet tabs** to import the Google Sheet's five tab exports. Export each tab as CSV, then select that file beside its matching Bal Sabha. The importer reads the sheet's `First`, `Middle`, `Last`, and `Grade` rows, plus `All-time Percentage` and `2026 Percentage`. It preserves source percentages above 100%.

For other sources, choose **Import roster CSV** and upload a CSV with columns for full name, Bal Sabha, and grade. A 2026 attendance percentage column is optional. For example:

```csv
Full Name,Bal Sabha,Grade,All-time Percentage,2026 Percentage
Example Balak,Bal 1,2,78.5%,84%
```

The importer classifies Pre-K as Bal 0; KG and grade 1 as Bal 1; grades 2–3 as Bal 2A; grades 4–5 as Bal 2B; and grades 6–7 as Bal 3. Grade 8 rows are excluded. Rows with a blank or unrecognized grade stay in their original sheet tab's Sabha so they are not silently lost; review these entries before taking attendance.

## Attendance and reports

Attendance can only be saved for Sundays, after every balak is marked present, absent, or excused. The attendance view has one Sabha list at a time; the five tabs show each Sabha's marked count, and search is scoped to the selected Sabha. Excused and unrecorded check-ins do not count as absences in attendance percentages. **Export week** downloads the saved attendance as CSV for transfer to the offsite sheet. 2026 percentages come from the roster import; 2027 percentages are calculated from recorded 2027 Sundays.

Monthly reports summarize each Sabha's attendance rate, balaks present for every recorded Sunday that month, and balaks returning after four consecutive recorded absences. A report becomes eligible after the month's last Sunday. The prototype creates eligible reports when it is opened or when attendance is saved; it cannot run a background job while the browser is closed.

## Integration boundary

This prototype does not connect live to Google Sheets, synchronize data between accounts, or provide server-backed authentication. The sheet's column layout is supported through its five CSV tab exports, but roster import is a manual step and weekly attendance only exports a CSV; it does not write back to the source sheet. Direct sheet updates and shared logins require an authorized Google Sheets integration plus a backend for authentication, storage, and scheduled reports.