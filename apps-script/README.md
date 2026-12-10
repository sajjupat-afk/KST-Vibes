# Google Sheets attendance integration

## Deploy

1. Open <https://script.google.com/> and create a new project.
2. Replace the default `Code.gs` content with `Code.gs` from this folder.
3. In **Project Settings**, set the script timezone to your local timezone.
4. Deploy as **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Copy the web app `/exec` URL.
6. In **Attendance**, click **Google Sheets settings** and paste the URL.

Optional: set a shared secret in Apps Script under **Project Settings → Script properties** as `SYNC_SECRET`, then enter the same secret in the app settings dialog.

## Sheet behavior

When Sunday attendance is saved, the app posts all balak statuses to the matching `BAL 0`, `BAL 1`, `BAL 2A`, `BAL 2B`, or `BAL 3` tab.

The script matches rows by:
- BKMS ID, when available
- First, Middle, and Last name columns as a fallback

It finds the Sunday row in column A and writes `Present`, `Absent`, or `Excused` in the matching balak column.
